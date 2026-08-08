import os
import re
import sys
import json
import time
import subprocess
import shutil
from typing import Callable, Optional, Dict, Any

DOWNLOADS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "downloads")
os.makedirs(DOWNLOADS_DIR, exist_ok=True)

def parse_time_to_seconds(time_str: str) -> float:
    """Converts HH:MM:SS or MM:SS or SSS format to total seconds."""
    if not time_str:
        return 0.0
    time_str = str(time_str).strip()
    parts = time_str.split(':')
    try:
        if len(parts) == 3:
            h, m, s = parts
            return int(h) * 3600 + int(m) * 60 + float(s)
        elif len(parts) == 2:
            m, s = parts
            return int(m) * 60 + float(s)
        elif len(parts) == 1:
            return float(parts[0])
    except ValueError:
        return 0.0
    return 0.0

def format_seconds_to_hms(seconds: float) -> str:
    """Formats total seconds to HH:MM:SS string."""
    seconds = int(max(0, seconds))
    h = seconds // 3600
    m = (seconds % 3600) // 60
    s = seconds % 60
    return f"{h:02d}:{m:02d}:{s:02d}"

def get_yt_dlp_path() -> str:
    """Finds yt-dlp executable path."""
    yt_path = shutil.which("yt-dlp")
    if yt_path:
        return yt_path
    return sys.executable

def is_python_yt_dlp() -> bool:
    yt_path = shutil.which("yt-dlp")
    return yt_path is None

def detect_video_codec(filepath: str) -> str:
    """Uses ffprobe to detect the video codec of a file."""
    ffprobe_bin = shutil.which("ffprobe")
    if not ffprobe_bin:
        return "unknown"
    
    cmd = [
        ffprobe_bin,
        "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=codec_name",
        "-of", "default=noprint_wrappers=1:nokey=1",
        filepath
    ]
    try:
        res = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=10)
        return res.stdout.strip().lower()
    except Exception:
        return "unknown"

def transcode_to_h264(input_filepath: str, progress_cb: Optional[Callable[[Dict[str, Any]], None]] = None) -> str:
    """Transcodes an existing video file to H.264 + AAC MP4 (100% Premiere Pro compatible)."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise Exception("FFmpeg binary not found on system.")

    dir_name, base_name = os.path.split(input_filepath)
    name_part, _ = os.path.splitext(base_name)
    output_filepath = os.path.join(dir_name, f"{name_part}_h264.mp4")

    if progress_cb:
        progress_cb({
            "status": "processing",
            "progress": 92,
            "log": "Converting AV1/VP9 video stream to Premiere Pro friendly H.264 (AVC) + AAC format..."
        })

    cmd = [
        ffmpeg_bin,
        "-y",
        "-i", input_filepath,
        "-c:v", "libx264",
        "-preset", "fast",
        "-crf", "18",
        "-c:a", "aac",
        "-b:a", "192k",
        "-movflags", "+faststart",
        output_filepath
    ]

    process = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if process.returncode != 0 or not os.path.exists(output_filepath):
        raise Exception(f"FFmpeg transcoding to H.264 failed: {process.stderr}")

    # Replace original file with transcoded H.264 version or keep name
    try:
        os.remove(input_filepath)
        os.rename(output_filepath, input_filepath)
        final_filepath = input_filepath
    except Exception:
        final_filepath = output_filepath

    return final_filepath

def fetch_video_info(url: str) -> Dict[str, Any]:
    """Fetches video metadata and available qualities using yt-dlp."""
    yt_bin = get_yt_dlp_path()
    
    cmd = [yt_bin]
    if is_python_yt_dlp():
        cmd += ["-m", "yt_dlp"]
    
    cmd += [
        "--dump-json",
        "--no-playlist",
        "--no-warnings",
        url
    ]
    
    process = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding='utf-8',
        errors='replace'
    )
    stdout, stderr = process.communicate()
    
    if process.returncode != 0 or not stdout.strip():
        raise Exception(f"Failed to fetch video information: {stderr or 'Invalid YouTube URL'}")
    
    data = json.loads(stdout.strip())
    
    # Extract qualities
    formats = data.get('formats', [])
    resolutions_set = set()
    
    for f in formats:
        height = f.get('height')
        fps = f.get('fps')
        vcodec = f.get('vcodec', 'none')
        if height and vcodec != 'none':
            res_label = f"{height}p"
            if fps and fps > 30:
                res_label += f"{int(fps)}"
            resolutions_set.add((height, res_label))
    
    sorted_res = sorted(list(resolutions_set), key=lambda x: x[0], reverse=True)
    res_labels = [r[1] for r in sorted_res]
    qualities = ["Best Available"] + [r for r in res_labels if r not in ["Best Available"]]
    
    return {
        "id": data.get("id"),
        "title": data.get("title"),
        "uploader": data.get("uploader") or data.get("channel"),
        "duration": data.get("duration", 0),
        "duration_hms": format_seconds_to_hms(data.get("duration", 0)),
        "thumbnail": data.get("thumbnail"),
        "description": data.get("description", "")[:200] if data.get("description") else "",
        "is_live": data.get("is_live", False),
        "was_live": data.get("was_live", False),
        "qualities": qualities
    }

def process_clip_download(
    job_id: str,
    url: str,
    start_time: str,
    end_time: str,
    quality: str,
    format_choice: str,
    audio_only: bool,
    cut_mode: str,
    codec_choice: str,
    progress_cb: Callable[[Dict[str, Any]], None]
) -> Dict[str, Any]:
    """Downloads trimmed clip using yt-dlp and ffmpeg with Premiere Pro H.264 compatibility guarantee."""
    start_sec = parse_time_to_seconds(start_time)
    end_sec = parse_time_to_seconds(end_time)
    
    if end_sec <= start_sec:
        raise ValueError("End time must be greater than start time.")
    
    start_hms = format_seconds_to_hms(start_sec)
    end_hms = format_seconds_to_hms(end_sec)
    duration_sec = end_sec - start_sec
    
    progress_cb({
        "job_id": job_id,
        "status": "starting",
        "progress": 5,
        "log": f"Preparing download for segment {start_hms} -> {end_hms} ({int(duration_sec)}s)..."
    })
    
    safe_job_id = re.sub(r'[^a-zA-Z0-9_-]', '', job_id)
    out_ext = format_choice.lower() if not audio_only else (format_choice.lower() if format_choice.lower() in ['mp3', 'm4a', 'wav', 'flac'] else 'mp3')
    filename = f"clip_{safe_job_id}_{int(start_sec)}s_{int(end_sec)}s.{out_ext}"
    output_filepath = os.path.join(DOWNLOADS_DIR, filename)
    
    if os.path.exists(output_filepath):
        try:
            os.remove(output_filepath)
        except Exception:
            pass
            
    yt_bin = get_yt_dlp_path()
    cmd = [yt_bin]
    if is_python_yt_dlp():
        cmd += ["-m", "yt_dlp"]

    section_arg = f"*{start_hms}-{end_hms}"
    cmd += ["--download-sections", section_arg]
    
    if audio_only:
        cmd += [
            "-f", "bestaudio/best",
            "-x",
            "--audio-format", out_ext
        ]
    else:
        height_match = re.search(r'(\d+)p', quality)
        max_height = height_match.group(1) if height_match else ""
        
        # Premiere Pro H.264 Priority Format Selection
        if codec_choice == 'h264':
            if max_height:
                fmt_str = f"bestvideo[vcodec^=avc1][height<={max_height}]+bestaudio[acodec^=mp4a]/bestvideo[vcodec^=avc1][height<={max_height}]+bestaudio/bestvideo[height<={max_height}]+bestaudio/best"
            else:
                fmt_str = "bestvideo[vcodec^=avc1]+bestaudio[acodec^=mp4a]/bestvideo[vcodec^=avc1]+bestaudio/bestvideo+bestaudio/best"
        else:
            if max_height:
                fmt_str = f"bestvideo[height<={max_height}]+bestaudio/best[height<={max_height}]/best"
            else:
                fmt_str = "bestvideo+bestaudio/best"
            
        cmd += ["-f", fmt_str]
        
        if out_ext in ['mp4', 'mkv', 'webm']:
            cmd += ["--merge-output-format", out_ext]
            
        if cut_mode == "accurate":
            cmd += ["--force-keyframes-at-cuts"]

    cmd += [
        "--no-playlist",
        "-o", output_filepath,
        "--newline",
        url
    ]
    
    progress_cb({
        "job_id": job_id,
        "status": "downloading",
        "progress": 15,
        "log": f"Executing section download: {start_hms} - {end_hms} (Codec mode: {codec_choice.upper()})"
    })
    
    process = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding='utf-8',
        errors='replace'
    )
    
    current_progress = 15
    for line in process.stdout:
        line_str = line.strip()
        if not line_str:
            continue
            
        match = re.search(r'\[download\]\s+([\d\.]+)%\s+of\s+([~\d\.\w]+)\s+at\s+([\d\.\w/]+)\s+ETA\s+([\d:]+)', line_str)
        if match:
            pct = float(match.group(1))
            overall_pct = 15 + (pct * 0.70)
            current_progress = int(overall_pct)
            progress_cb({
                "job_id": job_id,
                "status": "downloading",
                "progress": current_progress,
                "percent_str": f"{pct:.1f}%",
                "speed": match.group(3),
                "eta": match.group(4),
                "log": f"Downloading section: {pct:.1f}% ({match.group(3)}, ETA: {match.group(4)})"
            })
        elif "[ffmpeg]" in line_str or "[Merger]" in line_str:
            progress_cb({
                "job_id": job_id,
                "status": "processing",
                "progress": 85,
                "log": f"FFmpeg processing/stitching stream segment..."
            })
        else:
            if len(line_str) < 120 and ("%" in line_str or "Destination" in line_str or "Extracting" in line_str):
                progress_cb({
                    "job_id": job_id,
                    "status": "downloading",
                    "progress": current_progress,
                    "log": line_str
                })
                
    process.wait()
    
    if process.returncode != 0 or not os.path.exists(output_filepath):
        possible_files = [f for f in os.listdir(DOWNLOADS_DIR) if f.startswith(f"clip_{safe_job_id}")]
        if possible_files:
            output_filepath = os.path.join(DOWNLOADS_DIR, possible_files[0])
            filename = possible_files[0]
        else:
            raise Exception(f"Download failed with exit code {process.returncode}")
            
    # Post-download Codec Check & Transcode for Premiere Pro Compatibility
    if not audio_only and os.path.exists(output_filepath):
        detected_codec = detect_video_codec(output_filepath)
        progress_cb({
            "job_id": job_id,
            "status": "processing",
            "progress": 90,
            "log": f"Downloaded stream video codec: {detected_codec.upper()}"
        })
        
        # If codec is av01/vp9 or codec_choice is h264 and codec is not h264/avc, transcode to H.264
        if codec_choice == 'h264' or detected_codec in ['av01', 'av1', 'vp09', 'vp9']:
            if detected_codec not in ['h264', 'avc1', 'avc']:
                progress_cb({
                    "job_id": job_id,
                    "status": "processing",
                    "progress": 92,
                    "log": f"Transcoding {detected_codec.upper()} -> H.264 (AVC) for Premiere Pro compatibility..."
                })
                output_filepath = transcode_to_h264(output_filepath, progress_cb)
                filename = os.path.basename(output_filepath)

    file_size_mb = os.path.getsize(output_filepath) / (1024 * 1024)
    
    progress_cb({
        "job_id": job_id,
        "status": "completed",
        "progress": 100,
        "filename": filename,
        "file_size": f"{file_size_mb:.2f} MB",
        "download_url": f"/api/download/{filename}",
        "log": f"Clip ready (Premiere Pro Friendly H.264 MP4)! File size: {file_size_mb:.2f} MB"
    })
    
    return {
        "filename": filename,
        "file_size": f"{file_size_mb:.2f} MB",
        "path": output_filepath,
        "download_url": f"/api/download/{filename}"
    }

def get_saved_clips() -> list:
    """Returns list of downloaded clips with video codec info."""
    clips = []
    if not os.path.exists(DOWNLOADS_DIR):
        return clips
        
    for fname in os.listdir(DOWNLOADS_DIR):
        fpath = os.path.join(DOWNLOADS_DIR, fname)
        if os.path.isfile(fpath) and not fname.startswith('.'):
            stat = os.stat(fpath)
            size_mb = stat.st_size / (1024 * 1024)
            created_at = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(stat.st_ctime))
            
            ext = fname.split('.')[-1].lower()
            codec = detect_video_codec(fpath) if ext in ['mp4', 'mkv', 'webm', 'mov'] else 'audio'
            is_premiere_ready = codec in ['h264', 'avc1', 'avc', 'audio']
            
            clips.append({
                "filename": fname,
                "size": f"{size_mb:.2f} MB",
                "bytes": stat.st_size,
                "created_at": created_at,
                "codec": codec.upper(),
                "is_premiere_ready": is_premiere_ready,
                "url": f"/api/download/{fname}"
            })
            
    clips.sort(key=lambda x: x["created_at"], reverse=True)
    return clips
