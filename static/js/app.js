// Global App State
let socket = null;
let ytPlayer = null;
let videoData = null;
let isPlayerReady = false;
let currentVideoId = '';
let loopInterval = null;

// Helper: Format seconds to HH:MM:SS
function formatSecondsToHMS(seconds) {
    seconds = Math.max(0, Math.floor(seconds));
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// Helper: Parse HH:MM:SS to seconds
function parseHMSToSeconds(hms) {
    if (!hms) return 0;
    const parts = String(hms).trim().split(':').map(Number);
    if (parts.length === 3) {
        return (parts[0] * 3600) + (parts[1] * 60) + parts[2];
    } else if (parts.length === 2) {
        return (parts[0] * 60) + parts[1];
    } else if (parts.length === 1) {
        return parts[0];
    }
    return 0;
}

// Helper: Extract YouTube Video ID
function extractVideoId(url) {
    if (!url) return null;
    const regExp = /^.*(?:youtu\.be\/|v\/|u\/\w\/|embed\/|watch\?v=|&v=|live\/|shorts\/)([^#&?]*).*/;
    const match = String(url).trim().match(regExp);
    return (match && match[1].length === 11) ? match[1] : null;
}

document.addEventListener('DOMContentLoaded', () => {
    initSocket();
    initEventListeners();
    loadClipsLibrary();
});

// Initialize Socket.IO connection
function initSocket() {
    try {
        socket = io();

        socket.on('connect', () => {
            console.log('WebSocket connected to server.');
        });

        socket.on('download_progress', (data) => {
            handleDownloadProgress(data);
        });

        socket.on('clips_updated', () => {
            loadClipsLibrary();
        });
    } catch (e) {
        console.warn('Socket.IO initialization error:', e);
    }
}

// Event Listeners Initialization
function initEventListeners() {
    // URL Form Submission
    const urlForm = document.getElementById('url-form');
    if (urlForm) {
        urlForm.addEventListener('submit', (e) => {
            e.preventDefault();
            fetchVideoDetails();
        });
    }

    // Paste Button
    const btnPaste = document.getElementById('btn-paste');
    if (btnPaste) {
        btnPaste.addEventListener('click', async () => {
            try {
                const text = await navigator.clipboard.readText();
                if (text) {
                    document.getElementById('yt-url').value = text;
                }
            } catch (err) {
                console.log('Clipboard read error:', err);
            }
        });
    }

    // Marker Buttons
    const btnStart = document.getElementById('btn-set-start');
    if (btnStart) {
        btnStart.addEventListener('click', () => {
            if (ytPlayer && isPlayerReady && ytPlayer.getCurrentTime) {
                try {
                    const sec = Math.floor(ytPlayer.getCurrentTime());
                    document.getElementById('start-time-input').value = formatSecondsToHMS(sec);
                    updateTimelineUI();
                } catch (e) {}
            }
        });
    }

    const btnEnd = document.getElementById('btn-set-end');
    if (btnEnd) {
        btnEnd.addEventListener('click', () => {
            if (ytPlayer && isPlayerReady && ytPlayer.getCurrentTime) {
                try {
                    const sec = Math.ceil(ytPlayer.getCurrentTime());
                    document.getElementById('end-time-input').value = formatSecondsToHMS(sec);
                    updateTimelineUI();
                } catch (e) {}
            }
        });
    }

    const btnLoop = document.getElementById('btn-preview-loop');
    if (btnLoop) btnLoop.addEventListener('click', toggleLoopPreview);

    // Stepper Buttons (-5s, +1s, etc.)
    document.querySelectorAll('.btn-step').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const target = e.target.dataset.target;
            const delta = parseInt(e.target.dataset.delta);
            const input = document.getElementById(`${target}-time-input`);
            if (input) {
                let currentSec = parseHMSToSeconds(input.value);
                currentSec = Math.max(0, currentSec + delta);
                input.value = formatSecondsToHMS(currentSec);
                updateTimelineUI();
            }
        });
    });

    // Inputs change
    const startInput = document.getElementById('start-time-input');
    const endInput = document.getElementById('end-time-input');
    if (startInput) startInput.addEventListener('change', updateTimelineUI);
    if (endInput) endInput.addEventListener('change', updateTimelineUI);

    // Mode Selector (Video vs Audio)
    const modeSelect = document.getElementById('mode-select');
    if (modeSelect) {
        modeSelect.addEventListener('change', (e) => {
            const isAudio = e.target.value === 'audio';
            const qualityField = document.getElementById('quality-field');
            const codecField = document.getElementById('codec-field');
            const formatSelect = document.getElementById('format-select');

            if (isAudio) {
                if (qualityField) qualityField.classList.add('hidden');
                if (codecField) codecField.classList.add('hidden');
                if (formatSelect) {
                    formatSelect.innerHTML = `
                        <option value="mp3">MP3 Audio</option>
                        <option value="m4a">M4A Audio</option>
                        <option value="wav">WAV Audio</option>
                    `;
                }
            } else {
                if (qualityField) qualityField.classList.remove('hidden');
                if (codecField) codecField.classList.remove('hidden');
                if (formatSelect) {
                    formatSelect.innerHTML = `
                        <option value="mp4">MP4 Video</option>
                        <option value="mkv">MKV Video</option>
                        <option value="webm">WebM Video</option>
                    `;
                }
            }
        });
    }

    // Download Action Button
    const btnDl = document.getElementById('btn-download-clip');
    if (btnDl) btnDl.addEventListener('click', startClipDownload);

    // Modal Controls
    const btnCloseModal = document.getElementById('btn-close-modal');
    if (btnCloseModal) {
        btnCloseModal.addEventListener('click', () => {
            document.getElementById('progress-modal').classList.add('hidden');
        });
    }

    const btnClearLogs = document.getElementById('btn-clear-logs');
    if (btnClearLogs) {
        btnClearLogs.addEventListener('click', () => {
            document.getElementById('console-logs').innerHTML = '';
        });
    }

    const btnRefresh = document.getElementById('btn-refresh-library');
    if (btnRefresh) btnRefresh.addEventListener('click', loadClipsLibrary);

    // Preview Modal Close
    const btnClosePreview = document.getElementById('btn-close-preview');
    if (btnClosePreview) {
        btnClosePreview.addEventListener('click', () => {
            document.getElementById('preview-modal').classList.add('hidden');
            const v = document.getElementById('preview-video-player');
            const a = document.getElementById('preview-audio-player');
            if (v) v.pause();
            if (a) a.pause();
        });
    }
}

// Fetch Video Details from API
async function fetchVideoDetails() {
    const urlInputElem = document.getElementById('yt-url');
    const urlInput = urlInputElem ? urlInputElem.value.trim() : '';
    const errorBanner = document.getElementById('url-error');
    const spinner = document.getElementById('spinner-fetch');
    const btnText = document.querySelector('#btn-fetch .btn-text');

    if (!urlInput) {
        alert('Please enter a YouTube video or stream URL');
        return;
    }

    if (errorBanner) errorBanner.classList.add('hidden');
    if (spinner) spinner.classList.remove('hidden');
    if (btnText) btnText.textContent = 'Loading...';

    try {
        const response = await fetch('/api/info', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: urlInput })
        });
        const data = await response.json();

        if (!data.success) {
            throw new Error(data.error || 'Failed to retrieve video details');
        }

        videoData = data.info;
        currentVideoId = extractVideoId(urlInput) || videoData.id;

        renderVideoWorkspace();
    } catch (err) {
        if (document.getElementById('url-error-msg')) {
            document.getElementById('url-error-msg').textContent = err.message;
        }
        if (errorBanner) errorBanner.classList.remove('hidden');
    } finally {
        if (spinner) spinner.classList.add('hidden');
        if (btnText) btnText.textContent = 'Inspect & Load';
    }
}

// Render Loaded Video Workspace
function renderVideoWorkspace() {
    const workspace = document.getElementById('workspace');
    if (workspace) workspace.classList.remove('hidden');

    if (document.getElementById('meta-title')) document.getElementById('meta-title').textContent = videoData.title;
    if (document.getElementById('meta-uploader')) document.getElementById('meta-uploader').innerHTML = `<i class="fa-solid fa-user-circle"></i> ${videoData.uploader}`;
    if (document.getElementById('meta-thumb')) document.getElementById('meta-thumb').src = videoData.thumbnail;

    const qualitySelect = document.getElementById('quality-select');
    if (qualitySelect) {
        qualitySelect.innerHTML = '';
        (videoData.qualities || ['Best Available']).forEach(q => {
            const opt = document.createElement('option');
            opt.value = q;
            opt.textContent = q;
            qualitySelect.appendChild(opt);
        });
    }

    if (document.getElementById('start-time-input')) document.getElementById('start-time-input').value = '00:00:00';
    const initEndSec = Math.min(15, videoData.duration || 15);
    if (document.getElementById('end-time-input')) document.getElementById('end-time-input').value = formatSecondsToHMS(initEndSec);

    if (document.getElementById('total-duration')) document.getElementById('total-duration').textContent = videoData.duration_hms;
    if (document.getElementById('timeline-end-label')) document.getElementById('timeline-end-label').textContent = videoData.duration_hms;

    loadYTPlayer(currentVideoId);
    updateTimelineUI();
}

// Load YouTube Player IFrame API with fallback for restricted embedding
function loadYTPlayer(videoId) {
    const placeholder = document.getElementById('player-placeholder');
    const playerContainer = document.getElementById('yt-player-container');
    
    if (placeholder) placeholder.classList.add('hidden');
    if (playerContainer) {
        playerContainer.classList.remove('hidden');
        playerContainer.innerHTML = '<div id="yt-player"></div>';
    }

    try {
        ytPlayer = new YT.Player('yt-player', {
            height: '100%',
            width: '100%',
            videoId: videoId,
            playerVars: {
                'autoplay': 0,
                'controls': 1,
                'rel': 0,
                'modestbranding': 1,
                'enablejsapi': 1,
                'origin': window.location.origin
            },
            events: {
                'onReady': () => {
                    isPlayerReady = true;
                    startTimeTracker();
                },
                'onError': (e) => {
                    console.warn('YouTube Player Embedding Error Code:', e.data);
                    showPlayerEmbedFallback(videoId);
                }
            }
        });
    } catch (err) {
        showPlayerEmbedFallback(videoId);
    }
}

// Fallback UI when YouTube owner disables third-party iframe embedding
function showPlayerEmbedFallback(videoId) {
    const playerContainer = document.getElementById('yt-player-container');
    if (!playerContainer) return;

    const thumbUrl = videoData ? videoData.thumbnail : `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
    const ytWatchUrl = `https://www.youtube.com/watch?v=${videoId}`;

    playerContainer.innerHTML = `
        <div class="embed-fallback-card" style="background: url('${thumbUrl}') center/cover no-repeat; width:100%; height:100%; position:relative; display:flex; flex-direction:column; align-items:center; justify-content:center; border-radius:12px; overflow:hidden;">
            <div style="position:absolute; inset:0; background:rgba(10, 14, 23, 0.85); backdrop-filter:blur(8px);"></div>
            <div style="position:relative; z-index:2; text-align:center; padding:20px; max-width:480px;">
                <i class="fa-brands fa-youtube" style="font-size:48px; color:#ff0000; margin-bottom:12px;"></i>
                <h4 style="font-size:16px; font-weight:700; margin-bottom:8px;">Inline Player Disabled by YouTube Owner</h4>
                <p style="font-size:13px; color:#94a3b8; margin-bottom:16px;">The creator disabled embedded playback on third-party websites. You can still cut & download clips normally below!</p>
                <a href="${ytWatchUrl}" target="_blank" class="btn-secondary" style="display:inline-flex; align-items:center; gap:8px; text-decoration:none; padding:8px 16px; font-size:13px; border-radius:6px;">
                    <i class="fa-solid fa-arrow-up-right-from-square"></i> Open & Watch on YouTube
                </a>
            </div>
        </div>
    `;
}

function startTimeTracker() {
    setInterval(() => {
        if (ytPlayer && isPlayerReady && ytPlayer.getCurrentTime) {
            try {
                const sec = ytPlayer.getCurrentTime();
                if (document.getElementById('current-time')) {
                    document.getElementById('current-time').textContent = formatSecondsToHMS(sec);
                }
            } catch (e) {}
        }
    }, 500);
}

function updateTimelineUI() {
    const totalSec = videoData ? videoData.duration : 100;
    const startInput = document.getElementById('start-time-input');
    const endInput = document.getElementById('end-time-input');
    
    const startSec = parseHMSToSeconds(startInput ? startInput.value : '00:00:00');
    const endSec = parseHMSToSeconds(endInput ? endInput.value : '00:00:10');

    const diffSec = Math.max(0, endSec - startSec);
    const label = document.getElementById('timeline-duration-label');
    if (label) {
        label.textContent = `Selected: ${formatSecondsToHMS(diffSec)} (${diffSec}s)`;
    }

    if (totalSec > 0) {
        const startPct = Math.min(100, (startSec / totalSec) * 100);
        const endPct = Math.min(100, (endSec / totalSec) * 100);
        const widthPct = Math.max(1, endPct - startPct);

        const rangeFill = document.getElementById('timeline-range');
        if (rangeFill) {
            rangeFill.style.left = `${startPct}%`;
            rangeFill.style.width = `${widthPct}%`;
        }
    }
}

function toggleLoopPreview() {
    if (!ytPlayer || !isPlayerReady || !ytPlayer.seekTo) return;

    const startSec = parseHMSToSeconds(document.getElementById('start-time-input').value);
    const endSec = parseHMSToSeconds(document.getElementById('end-time-input').value);

    ytPlayer.seekTo(startSec, true);
    ytPlayer.playVideo();

    if (loopInterval) clearInterval(loopInterval);

    loopInterval = setInterval(() => {
        if (ytPlayer && ytPlayer.getCurrentTime) {
            if (ytPlayer.getCurrentTime() >= endSec) {
                ytPlayer.seekTo(startSec, true);
            }
        }
    }, 250);
}

// Start Clip Download Handler (Supports SocketIO + HTTP Fallback)
async function startClipDownload() {
    const urlElem = document.getElementById('yt-url');
    const url = urlElem ? urlElem.value.trim() : '';

    if (!url) {
        alert('Please enter a YouTube video or stream URL');
        return;
    }

    const startTime = document.getElementById('start-time-input')?.value.trim() || '00:00:00';
    const endTime = document.getElementById('end-time-input')?.value.trim() || '00:00:10';
    const mode = document.getElementById('mode-select')?.value || 'video';
    const quality = document.getElementById('quality-select')?.value || 'Best Available';
    const codecChoice = document.getElementById('codec-select')?.value || 'h264';
    const format = document.getElementById('format-select')?.value || 'mp4';
    const cutMode = document.getElementById('cut-mode-select')?.value || 'fast';

    const startSec = parseHMSToSeconds(startTime);
    const endSec = parseHMSToSeconds(endTime);

    if (endSec <= startSec) {
        alert('End time must be greater than start time.');
        return;
    }

    // Reset & Open Progress Modal
    const modal = document.getElementById('progress-modal');
    if (modal) modal.classList.remove('hidden');

    document.getElementById('progress-fill').style.width = '5%';
    document.getElementById('progress-percent').textContent = '5%';
    document.getElementById('progress-status').textContent = 'Initializing request...';
    document.getElementById('progress-speed').textContent = '--';
    document.getElementById('progress-eta').textContent = '--';
    document.getElementById('modal-completed-actions').classList.add('hidden');
    document.getElementById('console-logs').innerHTML = '<p class="log-line">> Job submitted to server (H.264 Premiere Pro mode)...</p>';

    const jobData = {
        url: url,
        start_time: startTime,
        end_time: endTime,
        quality: quality,
        format: format,
        audio_only: mode === 'audio',
        cut_mode: cutMode,
        codec_choice: codecChoice
    };

    // Try WebSocket emit first
    if (socket && socket.connected) {
        socket.emit('start_download', jobData);
    } else {
        // HTTP REST API Fallback
        console.warn('Socket not connected, falling back to HTTP REST download API...');
        try {
            const response = await fetch('/api/start-download', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(jobData)
            });
            const data = await response.json();

            if (data.success && data.result) {
                handleDownloadProgress({
                    status: 'completed',
                    progress: 100,
                    filename: data.result.filename,
                    download_url: data.result.download_url,
                    log: `Download completed via HTTP API! File size: ${data.result.file_size}`
                });
            } else {
                handleDownloadProgress({
                    status: 'error',
                    log: `Error: ${data.error || 'Failed to download clip'}`
                });
            }
        } catch (err) {
            handleDownloadProgress({
                status: 'error',
                log: `Network/Server Error: ${err.message}`
            });
        }
    }
}

function handleDownloadProgress(data) {
    if (data.progress !== undefined) {
        document.getElementById('progress-fill').style.width = `${data.progress}%`;
        document.getElementById('progress-percent').textContent = `${data.progress}%`;
    }

    if (data.status) {
        document.getElementById('progress-status').textContent = data.status.toUpperCase();
    }

    if (data.speed) {
        document.getElementById('progress-speed').textContent = data.speed;
    }

    if (data.eta) {
        document.getElementById('progress-eta').textContent = data.eta;
    }

    if (data.log) {
        const consoleLogs = document.getElementById('console-logs');
        if (consoleLogs) {
            const p = document.createElement('p');
            p.className = 'log-line';
            p.textContent = `> ${data.log}`;
            consoleLogs.appendChild(p);
            consoleLogs.scrollTop = consoleLogs.scrollHeight;
        }
    }

    if (data.status === 'completed') {
        document.getElementById('modal-completed-actions').classList.remove('hidden');
        const dlBtn = document.getElementById('btn-save-file');
        if (dlBtn) {
            dlBtn.href = data.download_url;
            dlBtn.setAttribute('download', data.filename);
        }
        loadClipsLibrary();
    }

    if (data.status === 'error') {
        document.getElementById('progress-status').textContent = 'ERROR FAILED';
        document.getElementById('progress-fill').style.backgroundColor = '#ff3b30';
    }
}

async function loadClipsLibrary() {
    const clipsGrid = document.getElementById('clips-grid');
    if (!clipsGrid) return;

    try {
        const response = await fetch('/api/clips');
        const data = await response.json();

        if (!data.success || !data.clips.length) {
            clipsGrid.innerHTML = `
                <div class="empty-state">
                    <i class="fa-solid fa-film"></i>
                    <p>No downloaded clips yet. Cut your first YouTube segment above!</p>
                </div>
            `;
            return;
        }

        clipsGrid.innerHTML = '';
        data.clips.forEach(clip => {
            const card = document.createElement('div');
            card.className = 'clip-card';
            
            const codecBadge = clip.is_premiere_ready
                ? `<span class="badge-codec ready"><i class="fa-solid fa-check-circle"></i> ${clip.codec} (Premiere Ready)</span>`
                : `<span class="badge-codec warning"><i class="fa-solid fa-triangle-exclamation"></i> ${clip.codec} (Incompatible AV1)</span>`;

            const fixBtn = !clip.is_premiere_ready || clip.codec.includes('AV01') || clip.codec.includes('VP9')
                ? `<button class="btn-xs btn-fix" onclick="fixPremiereClip('${clip.filename}')" title="Transcode to Premiere Pro H.264">
                    <i class="fa-solid fa-wand-magic-sparkles"></i> Fix for Premiere
                   </button>`
                : '';

            card.innerHTML = `
                <div class="clip-title" title="${clip.filename}">${clip.filename}</div>
                <div class="clip-meta">
                    <span><i class="fa-solid fa-hard-drive"></i> ${clip.size}</span>
                    ${codecBadge}
                </div>
                <div class="clip-actions">
                    <button class="btn-xs btn-play" onclick="previewClip('${clip.filename}')">
                        <i class="fa-solid fa-play"></i> Preview
                    </button>
                    ${fixBtn}
                    <a href="${clip.url}" download class="btn-xs btn-dl">
                        <i class="fa-solid fa-download"></i> Save
                    </a>
                    <button class="btn-xs btn-del" onclick="deleteClip('${clip.filename}')">
                        <i class="fa-solid fa-trash"></i> Delete
                    </button>
                </div>
            `;
            clipsGrid.appendChild(card);
        });
    } catch (err) {
        console.error('Failed to load clips library:', err);
    }
}

async function fixPremiereClip(filename) {
    if (!confirm(`Convert "${filename}" to Premiere Pro H.264 format?`)) return;

    document.getElementById('progress-modal').classList.remove('hidden');
    document.getElementById('progress-fill').style.width = '10%';
    document.getElementById('progress-percent').textContent = '10%';
    document.getElementById('progress-status').textContent = 'Transcoding to H.264...';
    document.getElementById('console-logs').innerHTML = `<p class="log-line">> Converting ${filename} from AV1/VP9 to H.264 (AVC) for Premiere Pro...</p>`;

    try {
        const response = await fetch(`/api/fix-premiere/${filename}`, { method: 'POST' });
        const data = await response.json();

        if (data.success) {
            document.getElementById('progress-fill').style.width = '100%';
            document.getElementById('progress-percent').textContent = '100%';
            document.getElementById('progress-status').textContent = 'COMPLETED';
            document.getElementById('modal-completed-actions').classList.remove('hidden');
            const dlBtn = document.getElementById('btn-save-file');
            if (dlBtn) {
                dlBtn.href = data.download_url;
                dlBtn.setAttribute('download', data.filename);
            }
            loadClipsLibrary();
        } else {
            alert(data.error || 'Transcoding failed');
        }
    } catch (err) {
        alert('Error during video transcoding');
    }
}

function previewClip(filename) {
    const modal = document.getElementById('preview-modal');
    const vPlayer = document.getElementById('preview-video-player');
    const aPlayer = document.getElementById('preview-audio-player');
    const title = document.getElementById('preview-filename');

    if (title) title.textContent = filename;
    if (modal) modal.classList.remove('hidden');

    const ext = filename.split('.').pop().toLowerCase();
    const isAudio = ['mp3', 'm4a', 'wav', 'flac'].includes(ext);

    if (isAudio) {
        if (vPlayer) vPlayer.style.display = 'none';
        if (aPlayer) {
            aPlayer.style.display = 'block';
            aPlayer.src = `/api/stream/${filename}`;
            aPlayer.play();
        }
    } else {
        if (aPlayer) aPlayer.style.display = 'none';
        if (vPlayer) {
            vPlayer.style.display = 'block';
            vPlayer.src = `/api/stream/${filename}`;
            vPlayer.play();
        }
    }
}

async function deleteClip(filename) {
    if (!confirm(`Are you sure you want to delete "${filename}"?`)) return;

    try {
        const response = await fetch(`/api/delete/${filename}`, { method: 'DELETE' });
        const data = await response.json();
        if (data.success) {
            loadClipsLibrary();
        } else {
            alert(data.error || 'Failed to delete clip');
        }
    } catch (err) {
        alert('Error deleting clip');
    }
}
