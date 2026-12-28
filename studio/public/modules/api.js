import { handlePreviewFetch, isPreviewMode } from './preview.js';
import { makeFallbackThumbUri, runtime, state } from './state.js';
import { renderLogs } from './views-posts.js';

/* ===================================================================
   API Client, Upload Tracking, Logging & Save Status
   =================================================================== */
export async function apiFetch(urlPath, options = {}) {
  if (isPreviewMode()) {
    return handlePreviewFetch(urlPath, options);
  }
  const headers = { ...(options.headers || {}) };
  if (state.authToken) {
    headers['X-Studio-Token'] = state.authToken;
  }
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(urlPath, {
    method: options.method || (options.json !== undefined || options.body !== undefined ? 'POST' : 'GET'),
    headers,
    credentials: 'same-origin',
    body: options.json !== undefined ? JSON.stringify(options.json) : options.body,
  });

  if (res.status === 401) {
    document.getElementById('authModal')?.classList.remove('hidden');
    document.getElementById('authTokenInput')?.focus();
    throw new Error('需要验证访问口令');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `请求失败 (${res.status})`);
    err.statusCode = res.status;
    throw err;
  }
  return data;
}

export function trackUpload(promise) {
  state.pendingUploads.add(promise);
  promise.finally(() => state.pendingUploads.delete(promise));
  return promise;
}

export async function waitForPendingUploads() {
  while (state.pendingUploads.size > 0) {
    await Promise.allSettled([...state.pendingUploads]);
  }
}

export function showToast(msg) {
  const el = document.getElementById('toastPill');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(runtime.toastTimer);
  runtime.toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

export function addLog(msg) {
  const d = new Date();
  const ts = [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  state.logs.unshift(`[${ts}] ${msg}`);
  if (state.logs.length > 300) state.logs.length = 300;
  renderLogs();
}

export function setSaveIndicator(status, label) {
  const dot = document.getElementById('saveDot');
  const txt = document.getElementById('saveText');
  if (!dot || !txt) return;
  if (status === 'saving') {
    dot.className = 'sd wait';
    txt.textContent = label || '保存中...';
  } else if (status === 'error') {
    dot.className = 'sd bad';
    txt.textContent = label || '保存失败';
  } else if (status === 'dirty') {
    dot.className = 'sd wait';
    txt.textContent = label || '待保存';
  } else {
    dot.className = 'sd ok';
    txt.textContent = label || '已保存';
  }
}

export function autoGrow(el, minH = 28) {
  if (!el) return;
  const scroller = document.getElementById('stageScroll');
  const prev = scroller ? scroller.scrollTop : 0;
  el.style.height = 'auto';
  el.style.height = `${Math.max(el.scrollHeight, minH)}px`;
  if (scroller) scroller.scrollTop = prev;
}

export function resolveDisplayImageUrl(rawUrl, fallbackKind = 'post', fallbackTitle = '') {
  const u = String(rawUrl || '').trim();
  if (!u) return '';
  if (
    u.startsWith('http://') ||
    u.startsWith('https://') ||
    u.startsWith('/') ||
    u.startsWith('blob:') ||
    u.startsWith('data:')
  ) {
    return u;
  }
  if (u.startsWith('images/')) {
    return `/${u}`;
  }
  return makeFallbackThumbUri(fallbackKind, fallbackTitle || 'Image', u);
}

export function uploadMediaFile(file, scope = 'posts') {
  const p = (async () => {
    setSaveIndicator('saving', '上传图片中...');
    const data = await apiFetch('/api/media/upload', {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name || 'image.png'),
        'X-Scope': scope,
      },
      body: file,
    });
    setSaveIndicator('ok', '图片已就绪');
    const asset = data.asset || {};
    const url = asset.url || asset.publicUrl || asset.localUrl || '';
    addLog(`已载入图片: ${file.name} -> ${url}`);
    return { url, fileName: file.name || 'image', asset };
  })();
  return trackUpload(p);
}

export function promptLocalFile(cb) {
  state.pickerCallback = cb;
  const inp = document.getElementById('hiddenImagePicker');
  if (!inp) return;
  inp.value = '';
  inp.click();
}
