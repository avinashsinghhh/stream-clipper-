import os
import uuid
import threading
from flask import Flask, render_template, request, jsonify, send_from_directory, abort
from flask_socketio import SocketIO, emit

from downloader import (
    fetch_video_info,
    process_clip_download,
    transcode_to_h264,
    get_saved_clips,
    DOWNLOADS_DIR
)

app = Flask(__name__)
app.config['SECRET_KEY'] = 'yt_streamcutter_secret_key_2026'
socketio = SocketIO(app, cors_allowed_origins="*", async_mode="threading")

active_jobs = {}

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/api/info', methods=['POST'])
def video_info():
    data = request.get_json() or {}
    url = data.get('url', '').strip()
    if not url:
        return jsonify({"error": "YouTube URL is required"}), 400
        
    try:
        info = fetch_video_info(url)
        return jsonify({"success": True, "info": info})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/api/start-download', methods=['POST'])
def start_download_http():
    data = request.get_json() or {}
    url = data.get('url', '').strip()
    if not url:
        return jsonify({"error": "YouTube URL is required"}), 400
        
    job_id = str(uuid.uuid4())[:8]
    start_time = data.get('start_time', '00:00:00')
    end_time = data.get('end_time', '00:00:10')
    quality = data.get('quality', 'Best Available')
    format_choice = data.get('format', 'mp4')
    audio_only = data.get('audio_only', False)
    cut_mode = data.get('cut_mode', 'fast')
    codec_choice = data.get('codec_choice', 'h264')

    def noop_cb(update):
        pass

    try:
        result = process_clip_download(
            job_id=job_id,
            url=url,
            start_time=start_time,
            end_time=end_time,
            quality=quality,
            format_choice=format_choice,
            audio_only=audio_only,
            cut_mode=cut_mode,
            codec_choice=codec_choice,
            progress_cb=noop_cb
        )
        return jsonify({"success": True, "result": result})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/api/clips', methods=['GET'])
def list_clips():
    try:
        clips = get_saved_clips()
        return jsonify({"success": True, "clips": clips})
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/api/fix-premiere/<filename>', methods=['POST'])
def fix_premiere(filename):
    safe_filename = os.path.basename(filename)
    filepath = os.path.join(DOWNLOADS_DIR, safe_filename)
    if not os.path.exists(filepath):
        return jsonify({"error": "File not found"}), 404
        
    try:
        new_filepath = transcode_to_h264(filepath)
        new_filename = os.path.basename(new_filepath)
        return jsonify({
            "success": True,
            "message": "File converted to Premiere Pro H.264 MP4 successfully!",
            "filename": new_filename,
            "download_url": f"/api/download/{new_filename}"
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/api/download/<filename>')
def download_file(filename):
    safe_filename = os.path.basename(filename)
    filepath = os.path.join(DOWNLOADS_DIR, safe_filename)
    if not os.path.exists(filepath):
        return abort(404, "File not found")
    return send_from_directory(DOWNLOADS_DIR, safe_filename, as_attachment=True)

@app.route('/api/stream/<filename>')
def stream_file(filename):
    safe_filename = os.path.basename(filename)
    filepath = os.path.join(DOWNLOADS_DIR, safe_filename)
    if not os.path.exists(filepath):
        return abort(404, "File not found")
    return send_from_directory(DOWNLOADS_DIR, safe_filename)

@app.route('/api/delete/<filename>', methods=['DELETE'])
def delete_file(filename):
    safe_filename = os.path.basename(filename)
    filepath = os.path.join(DOWNLOADS_DIR, safe_filename)
    if os.path.exists(filepath):
        try:
            os.remove(filepath)
            return jsonify({"success": True, "message": "File deleted successfully"})
        except Exception as e:
            return jsonify({"error": str(e)}), 500
    return jsonify({"error": "File not found"}), 404

# WebSocket Handlers
@socketio.on('connect')
def handle_connect():
    print(f"Client connected: {request.sid}")
    emit('connected', {'status': 'connected', 'sid': request.sid})

@socketio.on('start_download')
def handle_start_download(data):
    job_id = str(uuid.uuid4())[:8]
    url = data.get('url')
    start_time = data.get('start_time', '00:00:00')
    end_time = data.get('end_time', '00:00:10')
    quality = data.get('quality', 'Best Available')
    format_choice = data.get('format', 'mp4')
    audio_only = data.get('audio_only', False)
    cut_mode = data.get('cut_mode', 'fast')
    codec_choice = data.get('codec_choice', 'h264')
    client_sid = request.sid

    def progress_callback(update_data):
        socketio.emit('download_progress', update_data, to=client_sid)

    def worker():
        try:
            result = process_clip_download(
                job_id=job_id,
                url=url,
                start_time=start_time,
                end_time=end_time,
                quality=quality,
                format_choice=format_choice,
                audio_only=audio_only,
                cut_mode=cut_mode,
                codec_choice=codec_choice,
                progress_cb=progress_callback
            )
            socketio.emit('clips_updated', {}, to=client_sid)
        except Exception as e:
            socketio.emit('download_progress', {
                'job_id': job_id,
                'status': 'error',
                'error': str(e),
                'log': f"Error: {str(e)}"
            }, to=client_sid)

    thread = threading.Thread(target=worker, daemon=True)
    active_jobs[job_id] = thread
    thread.start()
    
    emit('download_started', {'job_id': job_id})

if __name__ == '__main__':
    print("Starting YT StreamCutter Pro Web Server on http://127.0.0.1:5000")
    socketio.run(app, host='127.0.0.1', port=5000, debug=False, allow_unsafe_werkzeug=True)
