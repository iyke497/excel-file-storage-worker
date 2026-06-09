export interface Env {
  UPLOAD_TOKEN: string;
  UPLOAD_KV: KVNamespace;
  UPLOAD_BUCKET: R2Bucket;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/') {
      return new Response(HTML, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    if (request.method === 'POST' && url.pathname === '/upload') {
      return handleUpload(request, env, ctx);
    }

    if (request.method === 'GET' && url.pathname === '/history') {
      return handleHistory(request, env);
    }

    if (request.method === 'GET' && url.pathname.startsWith('/file/')) {
      return serveFile(request, env);
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        },
      });
    }

    return new Response('Not Found', { status: 404 });
  },
};

async function handleUpload(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const token = url.searchParams.get('token');
  const rowId = url.searchParams.get('rowid') || '';

  if (!env.UPLOAD_TOKEN) {
    return json({ error: { message: 'Server misconfigured: UPLOAD_TOKEN not set' }, status_code: 500 }, 500);
  }

  if (!token || token !== env.UPLOAD_TOKEN) {
    return json({ error: { message: 'Invalid or missing token' }, status_code: 401 }, 401);
  }

  try {
    const formData = await request.formData();
    const uploadFile = formData.get('file');

    if (!uploadFile || !(uploadFile instanceof File)) {
      return json({ error: { message: 'No file provided' }, status_code: 400 }, 400);
    }

    if (uploadFile.size > 100 * 1024 * 1024) {
      return json({ error: { message: 'File exceeds 100 MB limit' }, status_code: 413 }, 413);
    }

    const timestamp = Date.now();
    const safeName = uploadFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const key = 'uploads/' + rowId + '/' + timestamp + '-' + safeName;

    await env.UPLOAD_BUCKET.put(key, uploadFile.stream(), {
      httpMetadata: { contentType: uploadFile.type || 'application/octet-stream' },
      customMetadata: { originalName: uploadFile.name, rowId },
    });

    const baseUrl = new URL(request.url);
    const fileUrl = baseUrl.origin + '/file/' + key;

    console.log(JSON.stringify({
      rowid: rowId,
      timestamp: new Date().toISOString(),
      success: true,
      filename: uploadFile.name,
      size: uploadFile.size,
    }));

    if (rowId) {
      ctx.waitUntil(appendToHistory(env.UPLOAD_KV, rowId, {
        url: fileUrl,
        filename: uploadFile.name,
        size: uploadFile.size,
        timestamp: new Date().toISOString(),
      }));
    }

    return json({
      success: true,
      data: { url: fileUrl, filename: uploadFile.name, size: uploadFile.size },
    }, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Upload error';
    console.error('Upload error:', message);
    return json({ error: { message }, status_code: 500 }, 500);
  }
}

async function handleHistory(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const token = url.searchParams.get('token');
  const rowId = url.searchParams.get('rowid') || '';

  if (!token || token !== env.UPLOAD_TOKEN) {
    return json({ error: { message: 'Invalid or missing token' }, status_code: 401 }, 401);
  }

  if (!rowId) {
    return json([], 200);
  }

  try {
    const raw = await env.UPLOAD_KV.get('upload:' + rowId, 'json');
    const history: HistoryEntry[] = Array.isArray(raw) ? raw : [];
    return json(history, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'KV read error';
    return json({ error: { message }, status_code: 500 }, 500);
  }
}

interface HistoryEntry {
  url: string;
  filename: string;
  size: number;
  timestamp: string;
}

async function appendToHistory(kv: KVNamespace, rowId: string, entry: HistoryEntry): Promise<void> {
  const key = 'upload:' + rowId;
  const raw = await kv.get(key, 'json');
  const history: HistoryEntry[] = Array.isArray(raw) ? raw : [];
  history.push(entry);
  await kv.put(key, JSON.stringify(history));
}

async function serveFile(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const key = decodeURIComponent(url.pathname.slice(6));

  if (!key) {
    return new Response('Not Found', { status: 404 });
  }

  try {
    const object = await env.UPLOAD_BUCKET.get(key);

    if (!object) {
      return new Response('Not Found', { status: 404 });
    }

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set('Cache-Control', 'public, max-age=31536000');

    return new Response(object.body, {
      headers,
    });
  } catch (err) {
    return new Response('Not Found', { status: 404 });
  }
}

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>File Uploader</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root {
      --bg: #f0f2f5;
      --card: #ffffff;
      --primary: #2563eb;
      --primary-hover: #1d4ed8;
      --success: #16a34a;
      --error: #dc2626;
      --text: #1f2937;
      --text-secondary: #6b7280;
      --border: #e5e7eb;
      --radius: 10px;
      --shadow: 0 1px 3px rgba(0,0,0,.08), 0 1px 2px rgba(0,0,0,.06);
    }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      min-height: 100vh;
      display: flex;
      justify-content: center;
      padding: 24px 16px;
    }
    .container { width: 100%; max-width: 640px; }
    header {
      background: var(--card);
      border-radius: var(--radius);
      padding: 20px 24px;
      margin-bottom: 16px;
      box-shadow: var(--shadow);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    header h1 { font-size: 1.25rem; font-weight: 600; }
    .row-badge {
      background: #eff6ff;
      color: var(--primary);
      padding: 4px 12px;
      border-radius: 999px;
      font-size: .8rem;
      font-weight: 600;
    }

    .drop-zone {
      background: var(--card);
      border: 2px dashed var(--border);
      border-radius: var(--radius);
      padding: 40px 24px;
      text-align: center;
      cursor: pointer;
      transition: border-color .2s, background .2s;
      margin-bottom: 16px;
    }
    .drop-zone:hover, .drop-zone.drag-over {
      border-color: var(--primary);
      background: #f8faff;
    }
    .drop-zone svg { width: 40px; height: 40px; color: var(--text-secondary); margin-bottom: 8px; }
    .drop-zone p { font-size: .9rem; color: var(--text-secondary); }
    .drop-zone .sub { font-size: .78rem; margin-top: 4px; }

    .file-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 12px;
      margin-bottom: 16px;
    }
    @media (max-width: 520px) { .file-grid { grid-template-columns: repeat(2, 1fr); } }

    .file-card {
      background: var(--card);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      overflow: hidden;
      position: relative;
      transition: box-shadow .2s;
    }
    .file-card .thumb {
      width: 100%;
      aspect-ratio: 1;
      object-fit: cover;
      display: block;
      background: #f3f4f6;
    }
    .file-card .file-icon {
      width: 100%;
      aspect-ratio: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      background: #f3f4f6;
      font-weight: 700;
      gap: 4px;
    }
    .file-card .file-icon .ext-badge {
      font-size: .7rem;
      padding: 3px 8px;
      border-radius: 4px;
      color: #fff;
      text-transform: uppercase;
      letter-spacing: .5px;
    }
    .file-card .file-icon .ext-label { font-size: .6rem; color: var(--text-secondary); }
    .file-card .info {
      padding: 8px 10px;
    }
    .file-card .name {
      font-size: .72rem;
      font-weight: 500;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      display: block;
      margin-bottom: 4px;
    }
    .file-card .status {
      font-size: .68rem;
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .file-card .status.pending { color: var(--text-secondary); }
    .file-card .status.uploading { color: var(--primary); }
    .file-card .status.done { color: var(--success); }
    .file-card .status.error { color: var(--error); }

    .file-card .remove-btn {
      position: absolute;
      top: 4px;
      right: 4px;
      width: 22px;
      height: 22px;
      border-radius: 50%;
      border: none;
      background: rgba(0,0,0,.5);
      color: #fff;
      font-size: .8rem;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      line-height: 1;
      opacity: 0;
      transition: opacity .15s;
    }
    .file-card:hover .remove-btn { opacity: 1; }
    .file-card.status-uploading .remove-btn,
    .file-card.status-done .remove-btn,
    .file-card.status-error .remove-btn { display: none; }

    .file-card .overlay {
      position: absolute;
      inset: 0;
      background: rgba(255,255,255,.7);
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .spinner {
      width: 24px;
      height: 24px;
      border: 3px solid var(--border);
      border-top-color: var(--primary);
      border-radius: 50%;
      animation: spin .6s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }

    .actions {
      display: flex;
      gap: 8px;
      margin-bottom: 16px;
    }
    .btn {
      padding: 10px 20px;
      border: none;
      border-radius: var(--radius);
      font-size: .88rem;
      font-weight: 600;
      cursor: pointer;
      transition: background .15s;
    }
    .btn:disabled { opacity: .5; cursor: not-allowed; }
    .btn-primary { background: var(--primary); color: #fff; }
    .btn-primary:hover:not(:disabled) { background: var(--primary-hover); }
    .btn-outline { background: var(--card); color: var(--text); border: 1px solid var(--border); }
    .btn-outline:hover:not(:disabled) { background: #f9fafb; }

    .results {
      background: var(--card);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 20px 24px;
      margin-bottom: 16px;
    }
    .results h2 { font-size: 1rem; margin-bottom: 12px; }
    .result-item {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 0;
      border-bottom: 1px solid var(--border);
      font-size: .8rem;
    }
    .result-item:last-child { border-bottom: none; }
    .result-item img,
    .result-item .file-icon { width: 48px; height: 48px; object-fit: cover; border-radius: 4px; flex-shrink: 0; }
    .result-item .file-icon {
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      background: #f3f4f6; font-weight: 700; gap: 2px;
    }
    .result-item .file-icon .ext-badge { font-size: .6rem; padding: 2px 6px; border-radius: 4px; color: #fff; text-transform: uppercase; }
    .result-item .url {
      flex: 1;
      font-family: 'SF Mono', Monaco, monospace;
      font-size: .7rem;
      color: var(--text-secondary);
      word-break: break-all;
      max-height: 2.8em;
      overflow: hidden;
    }
    .result-item .copy-btn {
      padding: 4px 10px;
      border: 1px solid var(--border);
      border-radius: 4px;
      background: var(--card);
      cursor: pointer;
      font-size: .72rem;
      flex-shrink: 0;
      transition: background .15s;
    }
    .result-item .copy-btn:hover { background: #f3f4f6; }
    .result-item .copy-btn.copied { background: var(--success); color: #fff; border-color: var(--success); }

    .history {
      background: var(--card);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 16px 20px;
      margin-bottom: 16px;
    }
    .history h2 { font-size: .9rem; margin-bottom: 10px; display: flex; align-items: center; gap: 6px; }
    .history h2 .count { background: #eff6ff; color: var(--primary); font-size: .7rem; padding: 2px 8px; border-radius: 999px; }
    .history-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 10px; }
    @media (max-width: 520px) { .history-grid { grid-template-columns: repeat(3, 1fr); } }
    .history-card { border-radius: 6px; overflow: hidden; border: 1px solid var(--border); position: relative; }
    .history-card img,
    .history-card .file-icon { width: 100%; aspect-ratio: 1; object-fit: cover; display: block; }
    .history-card .file-icon {
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      background: #f3f4f6; font-weight: 700; gap: 2px;
    }
    .history-card .file-icon .ext-badge { font-size: .55rem; padding: 2px 5px; border-radius: 3px; color: #fff; text-transform: uppercase; }
    .history-card .h-filename { font-size: .6rem; padding: 3px 6px; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .history-card .h-copy {
      position: absolute; bottom: 4px; right: 4px;
      background: rgba(0,0,0,.6); color: #fff; border: none; border-radius: 4px;
      font-size: .6rem; padding: 2px 6px; cursor: pointer; opacity: 0; transition: opacity .15s;
    }
    .history-card:hover .h-copy { opacity: 1; }
    .copy-all-bar {
      display: flex;
      gap: 8px;
      margin-top: 12px;
      padding-top: 12px;
      border-top: 1px solid var(--border);
    }
    .copy-all-bar .all-urls {
      flex: 1;
      font-family: 'SF Mono', Monaco, monospace;
      font-size: .68rem;
      padding: 6px 10px;
      border: 1px solid var(--border);
      border-radius: 4px;
      background: #f9fafb;
      color: var(--text-secondary);
      word-break: break-all;
      max-height: 3em;
      overflow: hidden;
      resize: none;
    }

    .toast {
      position: fixed;
      bottom: 24px;
      left: 50%;
      transform: translateX(-50%);
      background: var(--text);
      color: #fff;
      padding: 10px 20px;
      border-radius: 999px;
      font-size: .82rem;
      font-weight: 500;
      z-index: 999;
      opacity: 0;
      pointer-events: none;
      transition: opacity .25s;
    }
    .toast.show { opacity: 1; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>File Uploader</h1>
      <span class="row-badge" id="rowBadge">—</span>
    </header>

    <div class="history" id="history" style="display:none">
      <h2>Previous uploads <span class="count" id="historyCount"></span></h2>
      <div class="history-grid" id="historyGrid"></div>
      <div class="copy-all-bar">
        <textarea class="all-urls" id="historyAllUrls" readonly rows="1"></textarea>
        <button class="btn btn-primary" id="copyHistoryBtn" style="flex-shrink:0;font-size:.75rem;padding:6px 14px">Copy All</button>
      </div>
    </div>

    <div class="drop-zone" id="dropZone">
      <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5">
        <path stroke-linecap="round" stroke-linejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
      </svg>
      <p>Drop files here</p>
      <p class="sub">or click to browse &mdash; select multiple at once</p>
    </div>
    <input type="file" id="fileInput" multiple style="position:fixed;top:-100vh;left:-100vw;opacity:0">

    <div class="file-grid" id="fileGrid"></div>

    <div class="actions" id="actions" style="display:none">
      <button class="btn btn-primary" id="uploadBtn">Upload All</button>
      <button class="btn btn-outline" id="clearBtn">Clear</button>
    </div>

    <div class="results" id="results" style="display:none">
      <h2>Upload results</h2>
      <div id="resultList"></div>
      <div class="copy-all-bar" id="copyAllBar" style="display:none">
        <textarea class="all-urls" id="allUrls" readonly rows="1"></textarea>
        <button class="btn btn-primary" id="copyAllBtn" style="flex-shrink:0;font-size:.75rem;padding:6px 14px">Copy All</button>
      </div>
    </div>
  </div>

  <div class="toast" id="toast"></div>

  <script>
    (function () {
      var params = new URLSearchParams(window.location.search);
      var rowId = params.get('rowid') || '';
      var token = params.get('token') || '';

      var badge = document.getElementById('rowBadge');
      if (rowId) {
        badge.textContent = 'Row ' + rowId;
      } else {
        badge.textContent = 'Ready';
      }

      var files = [];
      var uploading = false;
      var historyData = null;

      var dropZone = document.getElementById('dropZone');
      var fileInput = document.getElementById('fileInput');
      var fileGrid = document.getElementById('fileGrid');
      var actions = document.getElementById('actions');
      var uploadBtn = document.getElementById('uploadBtn');
      var clearBtn = document.getElementById('clearBtn');
      var results = document.getElementById('results');
      var resultList = document.getElementById('resultList');
      var copyAllBar = document.getElementById('copyAllBar');
      var allUrls = document.getElementById('allUrls');
      var copyAllBtn = document.getElementById('copyAllBtn');
      var toast = document.getElementById('toast');
      var historyEl = document.getElementById('history');
      var historyGrid = document.getElementById('historyGrid');
      var historyCount = document.getElementById('historyCount');
      var historyAllUrls = document.getElementById('historyAllUrls');
      var copyHistoryBtn = document.getElementById('copyHistoryBtn');

      if (rowId && token) {
        loadHistory();
      }

      copyHistoryBtn.addEventListener('click', function () {
        var urls = [];
        for (var h = 0; h < (historyData || []).length; h++) {
          urls.push(historyData[h].url);
        }
        copyToClipboard(urls.join(', '), copyHistoryBtn);
      });

      async function loadHistory() {
        try {
          var resp = await fetch('/history?rowid=' + encodeURIComponent(rowId) + '&token=' + encodeURIComponent(token));
          var data = await resp.json();
          if (Array.isArray(data) && data.length > 0) {
            historyData = data;
            renderHistory();
          }
        } catch (e) {
          // silently ignore load errors
        }
      }

      function renderHistory() {
        if (!historyData || historyData.length === 0) {
          historyEl.style.display = 'none';
          return;
        }
        historyEl.style.display = 'block';
        historyCount.textContent = '(' + historyData.length + ')';

        var html = '';
        for (var i = 0; i < historyData.length; i++) {
          var h = historyData[i];
          var isImage = /\.(jpg|jpeg|png|gif|webp|bmp|svg)$/i.test(h.filename);
          html += '<div class="history-card">';
          if (isImage) {
            html += '<img src="' + escapeHtml(h.url) + '" alt="' + escapeHtml(h.filename || '') + '" loading="lazy">';
          } else {
            html += fileIconHtml(h.filename || 'file');
          }
          html += '<div class="h-filename" title="' + escapeHtml(h.filename || '') + '">' + escapeHtml(h.filename || '') + '</div>';
          html += '<button class="h-copy" data-hcopy="' + i + '">Copy</button>';
          html += '</div>';
        }
        historyGrid.innerHTML = html;

        var hButtons = historyGrid.querySelectorAll('[data-hcopy]');
        for (var j = 0; j < hButtons.length; j++) {
          hButtons[j].addEventListener('click', function () {
            var idx = parseInt(this.getAttribute('data-hcopy'));
            if (historyData && historyData[idx]) {
              copyToClipboard(historyData[idx].url, this);
            }
          });
        }

        var urls = [];
        for (var k = 0; k < historyData.length; k++) {
          urls.push(historyData[k].url);
        }
        historyAllUrls.value = urls.join(', ');
      }

      dropZone.addEventListener('click', function () { fileInput.click(); });
      dropZone.addEventListener('dragover', function (e) { e.preventDefault(); dropZone.classList.add('drag-over'); });
      dropZone.addEventListener('dragleave', function () { dropZone.classList.remove('drag-over'); });
      dropZone.addEventListener('drop', function (e) {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
        if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
      });
      fileInput.addEventListener('change', function () {
        if (fileInput.files) addFiles(fileInput.files);
        fileInput.value = '';
      });

      uploadBtn.addEventListener('click', uploadAll);
      clearBtn.addEventListener('click', clearAll);
      copyAllBtn.addEventListener('click', copyAllUrls);

      function addFiles(fileList) {
        for (var i = 0; i < fileList.length; i++) {
          var file = fileList[i];
          var id = Date.now() + '_' + Math.random().toString(36).slice(2);
          var isImage = file.type && file.type.startsWith('image/');
          var previewUrl = isImage ? URL.createObjectURL(file) : null;
          files.push({ id: id, file: file, isImage: isImage, previewUrl: previewUrl, status: 'pending', url: null, error: null });
        }
        render();
      }

      function removeFile(id) {
        if (uploading) return;
        var idx = -1;
        for (var i = 0; i < files.length; i++) {
          if (files[i].id === id) { idx = i; break; }
        }
        if (idx < 0) return;
        if (files[idx].previewUrl) URL.revokeObjectURL(files[idx].previewUrl);
        files.splice(idx, 1);
        render();
      }

      function clearAll() {
        if (uploading) return;
        for (var i = 0; i < files.length; i++) {
          if (files[i].previewUrl) URL.revokeObjectURL(files[i].previewUrl);
        }
        files = [];
        results.style.display = 'none';
        resultList.innerHTML = '';
        copyAllBar.style.display = 'none';
        render();
      }

      function statusIcon(status) {
        if (status === 'uploading') return '<span class="spinner" style="width:12px;height:12px;border-width:2px;display:inline-block"></span>';
        if (status === 'done') return '&#10003;';
        if (status === 'error') return '&#10007;';
        return '&#9679;';
      }

      function statusLabel(status) {
        if (status === 'pending') return 'Ready';
        if (status === 'uploading') return 'Uploading...';
        if (status === 'done') return 'Done';
        if (status === 'error') return 'Failed';
        return '';
      }

      function formatSize(bytes) {
        if (bytes < 1024) return bytes + ' B';
        if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
        return (bytes / 1048576).toFixed(1) + ' MB';
      }

      var extColors = {
        pdf: '#dc2626', doc: '#2563eb', docx: '#2563eb',
        xls: '#16a34a', xlsx: '#16a34a',
        ppt: '#ea580c', pptx: '#ea580c',
        txt: '#6b7280', csv: '#6b7280',
        jpg: '#7c3aed', jpeg: '#7c3aed', png: '#7c3aed', gif: '#7c3aed', webp: '#7c3aed',
      };
      function fileIconHtml(filename) {
        var parts = filename.split('.');
        var ext = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : 'file';
        var color = extColors[ext] || '#6b7280';
        return '<div class="file-icon"><span class="ext-badge" style="background:' + color + '">' + escapeHtml(ext) + '</span></div>';
      }

      function render() {
        if (files.length === 0) {
          fileGrid.innerHTML = '';
          actions.style.display = 'none';
          updateResults();
          return;
        }

        actions.style.display = 'flex';
        uploadBtn.disabled = uploading;
        clearBtn.disabled = uploading;

        var html = '';
        for (var i = 0; i < files.length; i++) {
          var f = files[i];
          var isUploading = f.status === 'uploading';
          html += '<div class="file-card status-' + f.status + '">';
          if (f.isImage && f.previewUrl) {
            html += '<img class="thumb" src="' + f.previewUrl + '" alt="' + escapeHtml(f.file.name) + '">';
          } else {
            html += fileIconHtml(f.file.name);
          }
          if (isUploading) {
            html += '<div class="overlay"><div class="spinner"></div></div>';
          }
          if (f.status === 'pending') {
            html += '<button class="remove-btn" data-remove="' + f.id + '">&times;</button>';
          }
          html += '<div class="info">';
          html += '<span class="name" title="' + escapeHtml(f.file.name) + '">' + escapeHtml(f.file.name) + '</span>';
          html += '<span class="status ' + f.status + '">' + statusIcon(f.status) + ' ' + statusLabel(f.status) + '</span>';
          html += '</div>';
          html += '</div>';
        }
        fileGrid.innerHTML = html;

        var removeButtons = fileGrid.querySelectorAll('[data-remove]');
        for (var j = 0; j < removeButtons.length; j++) {
          removeButtons[j].addEventListener('click', function (e) {
            e.stopPropagation();
            removeFile(this.getAttribute('data-remove'));
          });
        }

        updateResults();
      }

      function updateResults() {
        var doneFiles = [];
        for (var i = 0; i < files.length; i++) {
          if (files[i].status === 'done' && files[i].url) doneFiles.push(files[i]);
        }

        if (doneFiles.length === 0) {
          results.style.display = 'none';
          resultList.innerHTML = '';
          copyAllBar.style.display = 'none';
          return;
        }

        results.style.display = 'block';

        var urls = [];
        var html = '';
        for (var j = 0; j < doneFiles.length; j++) {
          var f = doneFiles[j];
          urls.push(f.url);
          html += '<div class="result-item">';
          if (f.isImage) {
            html += '<img src="' + escapeHtml(f.url) + '" alt="' + escapeHtml(f.file.name) + '">';
          } else {
            html += fileIconHtml(f.file.name);
          }
          html += '<span class="url">' + escapeHtml(f.url) + '</span>';
          html += '<button class="copy-btn" data-copy="' + f.id + '">Copy</button>';
          html += '</div>';
        }
        resultList.innerHTML = html;

        var copyButtons = resultList.querySelectorAll('[data-copy]');
        for (var k = 0; k < copyButtons.length; k++) {
          copyButtons[k].addEventListener('click', function () {
            var id = this.getAttribute('data-copy');
            var target = null;
            for (var m = 0; m < files.length; m++) {
              if (files[m].id === id) { target = files[m]; break; }
            }
            if (target) copyToClipboard(target.url, this);
          });
        }

        copyAllBar.style.display = 'flex';
        allUrls.value = urls.join(', ');
      }

      function copyAllUrls() {
        var urls = [];
        for (var i = 0; i < files.length; i++) {
          if (files[i].status === 'done' && files[i].url) urls.push(files[i].url);
        }
        var text = urls.join(', ');
        copyToClipboard(text, copyAllBtn);
      }

      async function uploadAll() {
        if (uploading || files.length === 0) return;
        uploading = true;
        render();

        var hadError = false;

        for (var i = 0; i < files.length; i++) {
          var f = files[i];
          if (f.status === 'done') continue;
          if (f.status === 'uploading') continue;

          f.status = 'uploading';
          render();

          try {
            var formData = new FormData();
            formData.append('file', f.file);

            var uploadUrl = '/upload' + window.location.search;

            var resp = await fetch(uploadUrl, {
              method: 'POST',
              body: formData,
            });

            var data = await resp.json();

            if (data.success && data.data) {
              f.status = 'done';
              f.url = data.data.url;
            } else {
              f.status = 'error';
              f.error = (data.error && data.error.message) || 'Upload rejected';
              hadError = true;
            }
          } catch (err) {
            f.status = 'error';
            f.error = err.message || 'Network error';
            hadError = true;
          }

          render();
        }

        uploading = false;
        uploadBtn.disabled = false;
        clearBtn.disabled = false;

        var doneCount = 0;
        for (var j = 0; j < files.length; j++) {
          if (files[j].status === 'done') doneCount++;
        }
        if (doneCount > 0) {
          showToast(doneCount + ' file' + (doneCount > 1 ? 's' : '') + ' uploaded successfully' + (hadError ? ' (some failed)' : ''));
        } else {
          showToast('Upload failed');
        }

        render();
      }

      function copyToClipboard(text, btn) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            if (btn) {
              btn.textContent = 'Copied!';
              btn.classList.add('copied');
              setTimeout(function () {
                btn.textContent = btn.getAttribute('data-copy') ? 'Copy' : 'Copy All';
                btn.classList.remove('copied');
              }, 1500);
            }
            showToast('Copied to clipboard');
          }).catch(function () {
            fallbackCopy(text, btn);
          });
        } else {
          fallbackCopy(text, btn);
        }
      }

      function fallbackCopy(text, btn) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch (e) {}
        document.body.removeChild(ta);
        if (btn) {
          btn.textContent = 'Copied!';
          btn.classList.add('copied');
          setTimeout(function () {
            btn.textContent = btn.getAttribute('data-copy') ? 'Copy' : 'Copy All';
            btn.classList.remove('copied');
          }, 1500);
        }
        showToast('Copied to clipboard');
      }

      var toastTimer = null;
      function showToast(msg) {
        toast.textContent = msg;
        toast.classList.add('show');
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
          toast.classList.remove('show');
          toastTimer = null;
        }, 2000);
      }

      function escapeHtml(str) {
        var div = document.createElement('div');
        div.appendChild(document.createTextNode(str));
        return div.innerHTML;
      }
    })();
  </script>
</body>
</html>`;
