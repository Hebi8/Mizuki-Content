/* Mizuki Studio Frontend — Lossless Rendered WYSIWYG Surface, Live Previews, Settings & Pre-Publish Diff */

const DIRECTIVES = [
  { key: 'x', syntax: '::x', label: 'X 推文卡片', attr: 'url', defaultVal: 'https://x.com/user/status/1900000000' },
  { key: 'tg', syntax: '::tg', label: 'Telegram 消息卡片', attr: 'url', defaultVal: 'https://t.me/channel/1' },
  { key: 'github', syntax: '::github', label: 'GitHub 仓库卡片', attr: 'repo', defaultVal: 'Hebi8/Mizuki' },
  { key: 'site', syntax: '::site', label: '网页链接卡片', attr: 'url', defaultVal: 'https://dreaife.tokyo/' },
  { key: 'tip', syntax: ':::tip', label: '技巧提示框', isCallout: true, kind: 'tip', title: '提示' },
  { key: 'note', syntax: ':::note', label: '补充说明框', isCallout: true, kind: 'note', title: '说明' },
  { key: 'warning', syntax: ':::warning', label: '注意事项框', isCallout: true, kind: 'warning', title: '注意' },
];

const DEFAULT_PROVIDER_MODELS = {
  'codex-cli': ['gpt-5.4', 'gpt-5.3-codex', 'gpt-6.3-astra', 'o4-mini'],
  'openai-api': ['gpt-5.4', 'gpt-5.4-mini', 'gpt-4.1', 'o4-mini'],
  'anthropic-api': ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5'],
  'gemini-api': ['gemini-3.1-pro-preview', 'gemini-3-flash-preview', 'gemini-2.5-pro'],
};

const PROVIDER_DEFAULT_API_BASES = {
  'codex-cli': 'https://api.openai.com/v1',
  'openai-api': 'https://api.openai.com/v1',
  'anthropic-api': 'https://api.anthropic.com/v1',
  'gemini-api': 'https://generativelanguage.googleapis.com/v1beta',
};

const KNOWN_TECH_STACK = [
  'TypeScript', 'JavaScript', 'Next.js', 'Astro', 'React', 'TailwindCSS',
  'Go', 'SQLite', 'Python', 'Docker', 'Cloudflare', 'Telegram', 'yt-dlp',
  'Node.js', 'Rust', 'Solidity', 'Web3', 'KLineChart', 'local-first',
];

function makeClientId() {
  return globalThis.crypto?.randomUUID?.() || `cid-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function makeFallbackThumbUri(kind, title, subtitle) {
  const palettes = {
    post: ['#172234', '#263c5c', '#88a4c3'],
    project: ['#192534', '#29445e', '#7fb4ca'],
    artwork: ['#2b2030', '#4d3252', '#e09bb6'],
    diary: ['#1c2726', '#2b4744', '#7fc29b'],
    friend: ['#232834', '#384154', '#9fb6d2'],
    about: ['#242220', '#3d3732', '#e08a5f'],
    deleted: ['#2a1c20', '#4a2931', '#e07d7d'],
  };
  const [c1, c2, acc] = palettes[kind] || palettes.post;
  const safeT = escapeHtml(String(title || 'Mizuki').slice(0, 18));
  const safeS = escapeHtml(String(subtitle || '').slice(0, 32));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs>
    <rect width="320" height="200" fill="url(#g)"/>
    <circle cx="265" cy="46" r="56" fill="${acc}" fill-opacity="0.14"/>
    <text x="22" y="102" fill="#f3f6fb" font-family="-apple-system,BlinkMacSystemFont,sans-serif" font-size="21" font-weight="650">${safeT}</text>
    <text x="22" y="132" fill="${acc}" font-family="ui-monospace,SFMono-Regular,Menlo,monospace" font-size="12.5">${safeS}</text>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const state = {
  authToken: localStorage.getItem('mizuki_studio_token') || '',
  palette: localStorage.getItem('mizuki_studio_palette') || 'cool',
  theme: localStorage.getItem('mizuki_studio_theme') || 'dark',
  section: 'posts',       // 'posts' | 'create' | 'diary' | 'pages'
  createTab: 'projects',  // 'projects' | 'artworks'
  pagesTab: 'friends',    // 'friends' | 'about'
  settingsOpen: false,
  settingsTab: 'site',    // 'site' | 'llm' | 's3' | 'taxonomy'
  publishReview: {
    open: false,
    loading: false,
    submitting: false,
    error: '',
    filter: 'all',
    changes: [],
    counts: { all: 0, added: 0, modified: 0, deleted: 0 },
    expandedKeys: {},
    viewTabs: {},
    draftPublishMap: {},
  },
  rawMdMode: false,
  yamlMode: false,
  showCoverUrlBar: false,
  leftCollapsed: false,
  rightOpen: false,
  filter: 'all',
  search: '',
  activeLocale: 'zh',
  aboutLocale: 'zh',
  showSecretKey: false,

  pickerCallback: null,
  activeNodeEl: null,
  wysMutated: false,
  pendingUploads: new Set(),
  selectPostSeq: 0,
  postEditGen: 0,
  projectsEditGen: 0,
  artworkEditGen: 0,
  diariesEditGen: 0,
  friendsEditGen: 0,
  aboutEditGen: 0,
  settingsEditGen: 0,
  modelProbeSeq: 0,
  changesFetchSeq: 0,
  changesAppliedSeq: 0,
  activeReviewReqSeq: 0,
  activeProjectClientId: '',
  activeFriendClientId: '',
  providerKeyDrafts: {
    'openai-api': '',
    'anthropic-api': '',
    'gemini-api': '',
  },
  clearProviderKeys: {},

  catSuggest: { query: '', selectedIdx: 0, matches: [] },
  tagSuggest: { open: false, targetKind: 'post', inputEl: null, items: [], selectedIdx: 0, rawQuery: '' },
  ymdPicker: { open: false, targetKind: 'post', value: todayIsoDate(), viewYear: 2026, viewMonth: 12, triggerEl: null },
  caretMenu: { open: false, items: [], selectedIdx: 0, textNode: null, triggerOffset: 0, endOffset: 0 },

  previewStatus: { running: false, port: 4321 },
  settings: {
    mizukiSourceMode: 'dir',
    mizukiDir: '../Mizuki',
    resolvedMizukiDir: '',
    mizukiRepoUrl: 'git@github.com:Hebi8/Mizuki.git',
    mizukiRepoBranch: 'master',
    contentSourceMode: 'dir',
    contentRepoUrl: 'git@github.com:Hebi8/Mizuki-Content.git',
    previewPort: 4321,
    previewIdleMinutes: 15,
    pagesProject: 'mizuki',
    pagesBranch: 'master',
    gitPushOnPublish: false,
    runIndexNowOnPublish: true,
    studioToken: '',
    transEnabled: true,
    llmBackend: 'codex-cli',
    llmApiBase: 'https://api.openai.com/v1',
    llmApiKey: '',
    providerHasKeys: {},
    codexBin: 'codex',
    llmModel: '',
    detectedModels: [...DEFAULT_PROVIDER_MODELS['codex-cli']],
    lastProbeStatus: '',
    transLangs: ['en', 'ja'],
    preserveExistingDescriptions: true,
    seoAutoGenerate: true,
    seoMaxChars: 140,
    seoPrompt: '',
    r2Enabled: false,
    r2Configured: false,
    r2Endpoint: '',
    r2Region: 'auto',
    r2Bucket: '',
    r2Prefix: 'studio/assets',
    r2PublicBaseUrl: '',
    r2AccessKeyId: '',
    r2SecretAccessKey: '',
    r2CacheControl: 'public, max-age=31536000, immutable',
  },
  categories: {},
  tags: {},

  postsList: [],
  activeSlug: '',
  currentPost: null,
  postDirty: false,

  projects: [],
  activeProjectId: '',
  projectsDirty: false,

  artworks: [],
  activeArtworkFile: '',
  artworkDirty: false,

  diaries: [],
  newDiaryImages: [],
  diariesDirty: false,

  friends: [],
  activeFriendId: 0,
  friendsDirty: false,

  about: {
    zh: '',
    revision: '',
    variants: {
      en: { body: '', revision: '' },
      ja: { body: '', revision: '' },
    },
  },
  aboutDirty: false,

  logs: [],
  seenJobLogCounts: {},
  watchedJobs: new Set(),
};

let isComposing = false;
let toastTimer = null;
let jobPollTimer = null;
let postSaveChain = Promise.resolve();

const postSaveTimers = new Map();
const dirtyPostsSet = new Set();

const saveTimers = {
  projects: null,
  artwork: null,
  diaries: null,
  friends: null,
  about: null,
  settings: null,
};

/* ===================================================================
   API Client, Upload Tracking, Logging & Save Status
   =================================================================== */
async function apiFetch(urlPath, options = {}) {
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

function trackUpload(promise) {
  state.pendingUploads.add(promise);
  promise.finally(() => state.pendingUploads.delete(promise));
  return promise;
}

async function waitForPendingUploads() {
  while (state.pendingUploads.size > 0) {
    await Promise.allSettled([...state.pendingUploads]);
  }
}

function showToast(msg) {
  const el = document.getElementById('toastPill');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

function addLog(msg) {
  const d = new Date();
  const ts = [d.getHours(), d.getMinutes(), d.getSeconds()]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
  state.logs.unshift(`[${ts}] ${msg}`);
  if (state.logs.length > 300) state.logs.length = 300;
  renderLogs();
}

function setSaveIndicator(status, label) {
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

function autoGrow(el, minH = 28) {
  if (!el) return;
  const scroller = document.getElementById('stageScroll');
  const prev = scroller ? scroller.scrollTop : 0;
  el.style.height = 'auto';
  el.style.height = `${Math.max(el.scrollHeight, minH)}px`;
  if (scroller) scroller.scrollTop = prev;
}

function resolveDisplayImageUrl(rawUrl, fallbackKind = 'post', fallbackTitle = '') {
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

function uploadMediaFile(file, scope = 'posts') {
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

function promptLocalFile(cb) {
  state.pickerCallback = cb;
  const inp = document.getElementById('hiddenImagePicker');
  if (!inp) return;
  inp.value = '';
  inp.click();
}

/* ===================================================================
   Taxonomy Adapter
   =================================================================== */
function applyServerTaxonomy(taxonomy) {
  const cats = {};
  for (const [k, v] of Object.entries(taxonomy?.categories || {})) {
    cats[k] = {
      zh: v.labels?.zh_CN || k,
      en: v.labels?.en || k,
      ja: v.labels?.ja || v.labels?.zh_CN || k,
      aliases: Array.isArray(v.aliases) ? v.aliases.join(', ') : '',
    };
  }
  const tgs = {};
  for (const [k, v] of Object.entries(taxonomy?.tags || {})) {
    tgs[k] = {
      zh: v.labels?.zh_CN || k,
      en: v.labels?.en || k,
      ja: v.labels?.ja || v.labels?.zh_CN || k,
      aliases: Array.isArray(v.aliases) ? v.aliases.join(', ') : '',
    };
  }
  state.categories = cats;
  state.tags = tgs;
}

function resolveCategoryKey(rawCat) {
  const val = String(rawCat || '').trim();
  if (!val) return Object.keys(state.categories)[0] || 'notes';
  if (state.categories[val]) return val;
  const hit = Object.entries(state.categories).find(
    ([k, v]) => k === val.toLowerCase() || v.zh === val || v.en.toLowerCase() === val.toLowerCase()
  );
  return hit ? hit[0] : val;
}

function resolveTagKey(rawTag) {
  const val = String(rawTag || '').trim();
  if (!val) return '';
  if (state.tags[val]) return val;
  const low = val.toLowerCase();
  const hit = Object.entries(state.tags).find(([k, v]) => {
    if (k === low || v.zh.toLowerCase() === low || v.en.toLowerCase() === low) return true;
    const aliases = (v.aliases || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    return aliases.includes(low);
  });
  return hit ? hit[0] : val;
}

/* ===================================================================
   KaTeX Multi-Line & Offline Fallback Math Renderer
   =================================================================== */
function fallbackTypesetLatex(tex) {
  let t = escapeHtml(tex);
  t = t.replace(/\\begin\{pmatrix\}([\s\S]*?)\\end\{pmatrix\}/g, (_, body) => {
    const rows = body
      .trim()
      .split(/\\\\/)
      .map(
        (r) =>
          `<tr>${r
            .split('&amp;')
            .map((c) => `<td>${fallbackTypesetLatex(c.trim())}</td>`)
            .join('')}</tr>`
      )
      .join('');
    return `<table class="math-matrix">${rows}</table>`;
  });
  t = t.replace(/\\begin\{cases\}([\s\S]*?)\\end\{cases\}/g, (_, body) => {
    const rows = body
      .trim()
      .split(/\\\\/)
      .map(
        (r) =>
          `<tr>${r
            .split('&amp;')
            .map((c) => `<td style="text-align:left;">${fallbackTypesetLatex(c.trim())}</td>`)
            .join('')}</tr>`
      )
      .join('');
    return `<span style="display:inline-flex;align-items:center;"><span style="font-size:1.8em;font-weight:300;margin-right:4px;">{</span><table>${rows}</table></span>`;
  });
  t = t.replace(/\\begin\{aligned\}([\s\S]*?)\\end\{aligned\}/g, (_, body) =>
    body
      .trim()
      .split(/\\\\/)
      .map((r) => fallbackTypesetLatex(r.replace(/&amp;/g, '')))
      .join('<br/>')
  );
  for (let k = 0; k < 3; k += 1) {
    t = t.replace(
      /\\frac\{([^{}]+)\}\{([^{}]+)\}/g,
      '<span class="math-frac"><span class="math-frac-num">$1</span><span class="math-frac-den">$2</span></span>'
    );
  }
  const bbMap = { F: '𝔽', R: 'ℝ', Z: 'ℤ', N: 'ℕ', Q: 'ℚ', C: 'ℂ', E: '𝔼' };
  t = t.replace(/\\mathbb\{([A-Z])\}/g, (_, ch) => bbMap[ch] || ch);
  t = t.replace(/\\mathcal\{O\}/g, '𝒪');
  t = t.replace(/\\pmod\s*\{?([a-zA-Z0-9]+)\}?/g, ' (mod <i>$1</i>)');
  t = t.replace(/\\bmod\b/g, ' mod ');
  t = t
    .replace(/\\equiv/g, ' ≡ ')
    .replace(/\\quad/g, '&emsp;')
    .replace(/\\,/g, ' ')
    .replace(/\\in\b/g, ' ∈ ')
    .replace(/\\cup\b/g, ' ∪ ')
    .replace(/\\cap\b/g, ' ∩ ')
    .replace(/\\mid\b/g, ' ∣ ')
    .replace(/\\cdot\b/g, ' · ')
    .replace(/\\ge\b/g, ' ≥ ')
    .replace(/\\le\b/g, ' ≤ ')
    .replace(/\\neq\b/g, ' ≠ ')
    .replace(/\\approx\b/g, ' ≈ ')
    .replace(/\\sum/g, '∑')
    .replace(/\\int/g, '∫')
    .replace(/\\infty/g, '∞')
    .replace(/\\nabla/g, '∇')
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\theta/g, 'θ')
    .replace(/\\lambda/g, 'λ')
    .replace(/\\pi/g, 'π')
    .replace(/\\sigma/g, 'σ')
    .replace(/\\omega/g, 'ω')
    .replace(/\\\{/g, '{')
    .replace(/\\\}/g, '}');
  t = t.replace(/\^\{([^{}]+)\}/g, '<sup>$1</sup>').replace(/\^([a-zA-Z0-9+-])/g, '<sup>$1</sup>');
  t = t.replace(/_\{([^{}]+)\}/g, '<sub>$1</sub>').replace(/_([a-zA-Z0-9])/g, '<sub>$1</sub>');
  return `<span class="math-fb">${t}</span>`;
}

function splitDisplayLatexLines(clean) {
  if (/\\begin\{/.test(clean)) return [clean];
  return clean
    .split(/(?:\\\\|\r?\n)+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function renderLatexToHtml(latex, displayMode) {
  const clean = String(latex || '').trim();
  if (!clean) return '<span style="color:var(--faint);">点击输入公式</span>';
  const lines = displayMode ? splitDisplayLatexLines(clean) : [clean];
  if (window.katex && typeof window.katex.renderToString === 'function') {
    try {
      if (displayMode && lines.length > 1) {
        const gathered = `\\begin{gathered}\n${lines.join(' \\\\ ')}\n\\end{gathered}`;
        return window.katex.renderToString(gathered, {
          displayMode: true,
          throwOnError: false,
          strict: false,
        });
      }
      return window.katex.renderToString(clean, {
        displayMode: Boolean(displayMode),
        throwOnError: false,
        strict: false,
      });
    } catch {
      // Fall through to HTML math renderer
    }
  }
  if (displayMode && lines.length > 1) {
    return `<div class="math-lines-stack">${lines.map((l) => `<div>${fallbackTypesetLatex(l)}</div>`).join('')}</div>`;
  }
  return fallbackTypesetLatex(clean);
}

/* ===================================================================
   Notion-Style Rendered WYSIWYG Builder & Per-Block Lossless Serializer
   =================================================================== */
function buildCardInnerHtml(kind, targetVal) {
  const map = {
    x: { ico: '𝕏', name: 'X 推文卡片', badge: '::x' },
    tg: { ico: 'TG', name: 'Telegram 消息卡片', badge: '::tg' },
    github: { ico: 'GH', name: 'GitHub 仓库卡片', badge: '::github' },
    site: { ico: '↗', name: '链接引用卡片', badge: '::site' },
  };
  const info = map[kind] || map.site;
  return `
    <div class="mz-card-ico">${info.ico}</div>
    <div class="mz-card-body">
      <div class="mz-card-head"><span>${info.name}</span><span class="mz-card-badge">${info.badge}</span></div>
      <div class="mz-card-url">${escapeHtml(targetVal)}</div>
    </div>`;
}

function hasComplexInlineConstructs(line) {
  // Raw HTML tags, autolinks <https://...>, escaped Markdown punctuation, inline images, footnotes, or leading/non-breaking whitespace
  if (/^[ \t\u00a0]/.test(line)) return true;
  if (/\\[[\]*_`$<>\\]/.test(line)) return true;
  if (/<[a-zA-Z!/][^>]*>|<https?:\/\/[^>]+>/.test(line)) return true;
  if (/!\[[^\]]*\]\([^)]+\)/.test(line) && !/^!\[[^\]]*\]\([^)]+\)$/.test(line.trim())) return true;
  if (/\[\^[^\]]+\]/.test(line)) return true;
  return false;
}

function renderInlineToWysHtml(text) {
  const codes = [];
  let out = String(text || '').replace(/`([^`\n]+)`/g, (_, c) => {
    const idx = codes.push(`<code class="wys-inline-code">${escapeHtml(c)}</code>`) - 1;
    return `\u0000C${idx}\u0000`;
  });

  const maths = [];
  out = out.replace(/(?<!\\)\$(?!\$)([^$\n]+?)(?<!\\)\$/g, (_, tex) => {
    const idx =
      maths.push(
        `<span class="wys-math-inline" contenteditable="false" data-wys-node="math-inline" data-latex="${escapeHtml(tex)}">${renderLatexToHtml(tex, false)}</span>`
      ) - 1;
    return `\u0000M${idx}\u0000`;
  });

  const links = [];
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    const idx =
      links.push(
        `<a class="wys-link" href="${escapeHtml(href)}" data-wys-node="link" data-href="${escapeHtml(href)}">${escapeHtml(label)}</a>`
      ) - 1;
    return `\u0000L${idx}\u0000`;
  });

  out = escapeHtml(out)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

  out = out.replace(/\u0000L(\d+)\u0000/g, (_, i) => links[Number(i)] || '');
  out = out.replace(/\u0000M(\d+)\u0000/g, (_, i) => maths[Number(i)] || '');
  out = out.replace(/\u0000C(\d+)\u0000/g, (_, i) => codes[Number(i)] || '');
  return out;
}

function buildRichBlockPreviewHtml(rawMd, label = '结构块') {
  const trimmed = rawMd.trim();
  const lines = trimmed.split('\n');
  if (lines.length >= 2 && lines[0].includes('|') && /^\s*\|?[\s:-]+\|/.test(lines[1])) {
    const parseRow = (r) =>
      r
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim());
    const headers = parseRow(lines[0]);
    const bodyRows = lines.slice(2).filter((l) => l.trim()).map(parseRow);
    return `
      <div class="mz-card-head" style="margin-bottom:6px;">
        <span>表格（点击编辑 Markdown）</span>
        <span class="mz-card-badge">Table · ${bodyRows.length} 行</span>
      </div>
      <div style="overflow-x:auto;">
        <table class="tax-table" style="margin:0;">
          <thead><tr>${headers.map((h) => `<th>${renderInlineToWysHtml(h)}</th>`).join('')}</tr></thead>
          <tbody>${bodyRows
            .map((r) => `<tr>${r.map((c) => `<td>${renderInlineToWysHtml(c)}</td>`).join('')}</tr>`)
            .join('')}</tbody>
        </table>
      </div>`;
  }

  return `
    <div class="mz-card-head" style="margin-bottom:5px;">
      <span>${escapeHtml(label)}（点击在浮框中无损编辑）</span>
      <span class="mz-card-badge">${lines.length} 行</span>
    </div>
    <pre class="mono" style="margin:0;font-size:12px;color:var(--fg2);white-space:pre-wrap;max-height:190px;overflow:auto;">${escapeHtml(trimmed)}</pre>`;
}

function wrapRichBlockNode(rawMd, label) {
  return `<div class="mz-card" style="flex-direction:column;align-items:stretch;" contenteditable="false" data-wys-node="rich-block" data-label="${escapeHtml(label)}" data-orig-md="${escapeHtml(rawMd)}" data-raw-md="${escapeHtml(rawMd)}">${buildRichBlockPreviewHtml(rawMd, label)}</div>`;
}

function injectSepBeforeAttr(blockHtml, sepBefore) {
  return blockHtml.replace(/^(\s*<[a-zA-Z0-9-]+)/, `$1 data-sep-before="${escapeHtml(sepBefore)}"`);
}

function buildWysDomFromMarkdown(md, { readOnly = false } = {}) {
  const normalizedMd = String(md ?? '').replace(/\r\n/g, '\n');
  if (normalizedMd === '') {
    const ce = readOnly ? 'false' : 'true';
    return `<p contenteditable="${ce}" data-wys-edited="1" data-placeholder="输入正文，或键入 :: 插入卡片..."></p>`;
  }
  const hasTrailingNewline = normalizedMd.endsWith('\n');
  const bodyCore = hasTrailingNewline ? normalizedMd.slice(0, -1) : normalizedMd;
  const lines = bodyCore.split('\n');
  const htmlParts = [];
  let i = 0;
  let lastBlockEndLine = 0;
  let pendingSepBefore = '';
  const pushBlock = (rawBlockHtml) => {
    htmlParts.push(injectSepBeforeAttr(rawBlockHtml, pendingSepBefore));
    lastBlockEndLine = i;
  };

  while (i < lines.length) {
    while (i < lines.length && !lines[i].trim()) {
      i += 1;
    }
    if (i >= lines.length) break;

    pendingSepBefore =
      htmlParts.length === 0
        ? i > 0
          ? `${lines.slice(0, i).join('\n')}\n`
          : ''
        : ['', ...lines.slice(lastBlockEndLine, i), ''].join('\n');

    const line = lines[i];
    const t = line.trim();

    // 1. Top-level unindented fenced code block (``` or ~~~)
    const fenceMatch = line.match(/^(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const startIdx = i;
      const fenceChars = fenceMatch[1];
      const fenceChar = fenceChars[0];
      const fenceLen = fenceChars.length;
      const lang = fenceMatch[2].trim() || '';
      const buf = [];
      i += 1;
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      while (i < lines.length && !closeRe.test(lines[i])) {
        buf.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const origMd = lines.slice(startIdx, i).join('\n');
      const codeStr = buf.join('\n');
      const preHtmlContent = escapeHtml(codeStr.startsWith('\n') ? `\n${codeStr}` : codeStr);
      pushBlock(`
        <div class="orbit-codeblock" data-wys-block="code" data-orig-md="${escapeHtml(origMd)}" data-fence="${escapeHtml(fenceChars)}" data-lang="${escapeHtml(lang)}">
          <div class="orbit-code-lang" contenteditable="false">${escapeHtml(lang || 'text')}</div>
          <pre contenteditable="true" spellcheck="false">${preHtmlContent}</pre>
        </div>`);
      continue;
    }

    // 2. Display math $$...$$
    if (line.startsWith('$$')) {
      const startIdx = i;
      let tex = '';
      if (t.length > 4 && t.endsWith('$$')) {
        tex = t.slice(2, -2).trim();
        i += 1;
      } else {
        const buf = [];
        if (t.length > 2) buf.push(t.slice(2));
        i += 1;
        while (i < lines.length && !lines[i].trim().endsWith('$$')) {
          buf.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) {
          const lastTrim = lines[i].trim();
          if (lastTrim !== '$$') buf.push(lastTrim.slice(0, -2));
          i += 1;
        }
        tex = buf.join('\n').trim();
      }
      const origMd = lines.slice(startIdx, i).join('\n');
      pushBlock(
        `<div class="wys-math-block" contenteditable="false" data-wys-node="math-block" data-orig-md="${escapeHtml(origMd)}" data-latex="${escapeHtml(tex)}">${renderLatexToHtml(tex, true)}</div>`
      );
      continue;
    }

    // 3. Container directive :::tip / :::note / :::warning / :::grid / etc.
    const containerMatch = line.match(/^(:{3,})([a-zA-Z0-9_-]+)(.*)$/);
    if (containerMatch) {
      const colons = containerMatch[1];
      const kind = containerMatch[2].toLowerCase();
      const rest = containerMatch[3] || '';
      const rawLines = [line];
      const innerLines = [];
      i += 1;
      const closeDirRe = new RegExp(`^:{${colons.length},}\\s*$`);
      while (i < lines.length && lines[i].trim() !== colons && !closeDirRe.test(lines[i])) {
        rawLines.push(lines[i]);
        innerLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        rawLines.push(lines[i]);
        i += 1;
      }
      const origMd = rawLines.join('\n');
      const isSimpleAdmonition =
        ['tip', 'note', 'warning', 'caution', 'important'].includes(kind) &&
        (!rest || /^\[[^\]]*\]$/.test(rest.trim())) &&
        !innerLines.some((l) => !l.trim() || /^(`{3,}|~{3,}|:{2,}|\|)/.test(l.trim()) || hasComplexInlineConstructs(l));

      if (isSimpleAdmonition) {
        const titleMatch = rest.trim().match(/^\[([^\]]*)\]$/);
        const hasTitleBracket = Boolean(titleMatch);
        const title = titleMatch ? titleMatch[1] : '';
        pushBlock(`
          <div class="mz-admonition ${kind === 'warning' || kind === 'caution' ? 'warn' : ''}" data-wys-block="callout" data-orig-md="${escapeHtml(origMd)}" data-kind="${escapeHtml(kind)}" data-has-bracket="${hasTitleBracket ? '1' : '0'}">
            <div class="mz-admonition-title" contenteditable="true">${escapeHtml(title || kind.toUpperCase())}</div>
            <div class="mz-admonition-body" contenteditable="true">${innerLines.map(renderInlineToWysHtml).join('<br/>')}</div>
          </div>`);
      } else {
        pushBlock(wrapRichBlockNode(origMd, `:::${kind} 容器块`));
      }
      continue;
    }

    // 4. Leaf directive ::x / ::tg / ::telegram / ::github / ::site
    const dm = line.match(/^::(x|tg|telegram|github|site)\{([^}]*)\}$/);
    if (dm) {
      const rawKind = dm[1];
      const kind = rawKind === 'telegram' ? 'tg' : rawKind;
      const attrMatch = dm[2].match(/([a-zA-Z0-9_-]+)\s*=\s*"([^"]*)"/);
      const attr = attrMatch ? attrMatch[1] : kind === 'github' ? 'repo' : 'url';
      const val = attrMatch ? attrMatch[2] : '';
      i += 1;
      if (dm[2].trim() === `${attr}="${val}"`) {
        pushBlock(
          `<div class="mz-card" contenteditable="false" data-wys-node="card" data-orig-md="${escapeHtml(line)}" data-raw-directive="${escapeHtml(rawKind)}" data-kind="${escapeHtml(kind)}" data-attr="${escapeHtml(attr)}" data-val="${escapeHtml(val)}">${buildCardInnerHtml(kind, val)}</div>`
        );
      } else {
        pushBlock(wrapRichBlockNode(line, `::${rawKind} 卡片`));
      }
      continue;
    }

    // 5. Markdown Table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const tbl = [line, lines[i + 1]];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        tbl.push(lines[i]);
        i += 1;
      }
      pushBlock(wrapRichBlockNode(tbl.join('\n'), '表格'));
      continue;
    }

    // 6. Raw HTML block (<details>, <div>, <iframe>, etc.)
    if (/^<[a-zA-Z!][^>]*>/.test(t) && !/^<https?:\/\//.test(t)) {
      const tagMatch = t.match(/^<([a-zA-Z0-9-]+)\b/);
      const tagName = tagMatch ? tagMatch[1].toLowerCase() : '';
      const closeTagRe = tagName ? new RegExp(`</${tagName}>`, 'i') : null;
      const htmlBuf = [line];
      i += 1;
      if (closeTagRe && !closeTagRe.test(t) && !/\/>$/.test(t)) {
        while (i < lines.length) {
          htmlBuf.push(lines[i]);
          if (closeTagRe.test(lines[i])) {
            i += 1;
            break;
          }
          i += 1;
        }
      }
      pushBlock(wrapRichBlockNode(htmlBuf.join('\n'), `HTML <${tagName || 'block'}>`));
      continue;
    }

    // 7. Standalone Markdown Image ![alt](src)
    const imgM = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (imgM) {
      const alt = imgM[1] || '';
      const src = imgM[2];
      const displaySrc = resolveDisplayImageUrl(src, 'post', alt || '图片');
      i += 1;
      pushBlock(`
        <figure class="wys-figure" contenteditable="false" data-wys-node="image" data-orig-md="${escapeHtml(line)}" data-src="${escapeHtml(src)}" data-alt="${escapeHtml(alt)}">
          <img src="${escapeHtml(displaySrc)}" alt="${escapeHtml(alt)}" />
          <figcaption>${escapeHtml(alt || '图片')} · <span class="mono">${escapeHtml(src)}</span></figcaption>
        </figure>`);
      continue;
    }

    // 8. Heading (# .. ######)
    const hm = line.match(/^(#{1,6})\s+([\s\S]+)$/);
    if (hm && !hasComplexInlineConstructs(hm[2])) {
      const lvl = hm[1].length;
      i += 1;
      pushBlock(
        `<h${lvl} contenteditable="true" data-orig-md="${escapeHtml(line)}">${renderInlineToWysHtml(hm[2])}</h${lvl}>`
      );
      continue;
    }

    // 9. Blockquote (> ...)
    if (/^>\s?/.test(line)) {
      const qBuf = [];
      let complexQuote = false;
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        const stripped = lines[i].replace(/^>\s?/, '');
        if (!stripped.trim() || hasComplexInlineConstructs(stripped) || /^([#`>-]|:{2,})/.test(stripped.trim())) {
          complexQuote = true;
        }
        qBuf.push(lines[i]);
        i += 1;
      }
      const origMd = qBuf.join('\n');
      if (complexQuote) {
        pushBlock(wrapRichBlockNode(origMd, '引用块'));
      } else {
        const cleanLines = qBuf.map((l) => l.replace(/^>\s?/, ''));
        pushBlock(
          `<blockquote contenteditable="true" data-orig-md="${escapeHtml(origMd)}">${cleanLines.map(renderInlineToWysHtml).join('<br/>')}</blockquote>`
        );
      }
      continue;
    }

    // 9b. Leading-whitespace / tab-indented block (indented lists or indented code blocks)
    if (/^[ \t]+\S/.test(line)) {
      const indBuf = [line];
      i += 1;
      while (i < lines.length) {
        if (/^[ \t]+\S/.test(lines[i])) {
          indBuf.push(lines[i]);
          i += 1;
          continue;
        }
        if (!lines[i].trim()) {
          let look = i + 1;
          while (look < lines.length && !lines[look].trim()) look += 1;
          if (look < lines.length && /^[ \t]+\S/.test(lines[look])) {
            while (i < look) {
              indBuf.push(lines[i]);
              i += 1;
            }
            continue;
          }
        }
        break;
      }
      pushBlock(wrapRichBlockNode(indBuf.join('\n'), '缩进结构块'));
      continue;
    }

    // 10. Unordered or Ordered List — keep multi-paragraph / indented-fence lists intact!
    if (/^([-*]|\d+\.)\s+/.test(line)) {
      const isOrdered = /^\d+\.\s+/.test(line);
      const rawList = [];
      let isComplexList = false;
      let inIndentedFence = false;
      let indentedFenceRe = null;

      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();

        if (inIndentedFence) {
          rawList.push(cur);
          if (indentedFenceRe.test(curTrim)) {
            inIndentedFence = false;
            indentedFenceRe = null;
          }
          i += 1;
          continue;
        }

        if (curTrim === '') {
          // Peek ahead to next non-blank line: if indented continuation or same list type, absorb blank lines into this list!
          let look = i + 1;
          while (look < lines.length && lines[look].trim() === '') look += 1;
          if (
            look < lines.length &&
            (/^[ \t]+\S/.test(lines[look]) ||
              (isOrdered ? /^\d+\.\s+/.test(lines[look]) : /^[-*]\s+/.test(lines[look])))
          ) {
            isComplexList = true;
            while (i < look) {
              rawList.push(lines[i]);
              i += 1;
            }
            continue;
          }
          break;
        }

        const topItemMatch = isOrdered ? /^\d+\.\s+/.test(cur) : /^[-*]\s+/.test(cur);
        const indentedCont = /^[ \t]+\S/.test(cur);
        if (!topItemMatch && !indentedCont) break;

        if (indentedCont) {
          isComplexList = true;
          const subFence = curTrim.match(/^(`{3,}|~{3,})/);
          if (subFence) {
            inIndentedFence = true;
            indentedFenceRe = new RegExp(`^${subFence[1][0]}{${subFence[1].length},}\\s*$`);
          }
        } else {
          if (/^[-*]\s+\[[ xX]\]/.test(curTrim)) isComplexList = true;
          const contentPart = cur.replace(/^([-*]|\d+\.)\s+/, '');
          if (hasComplexInlineConstructs(contentPart)) isComplexList = true;
        }

        rawList.push(cur);
        i += 1;
      }

      // Check sequential numbering on ordered list (1, 2, 3...)
      if (!isComplexList && isOrdered) {
        rawList.forEach((l, idx) => {
          const num = Number.parseInt(l, 10);
          if (num !== idx + 1) isComplexList = true;
        });
      }

      const origMd = rawList.join('\n');
      if (isComplexList) {
        pushBlock(wrapRichBlockNode(origMd, '复合列表'));
      } else {
        const tag = isOrdered ? 'ol' : 'ul';
        const stripRe = isOrdered ? /^\d+\.\s+/ : /^[-*]\s+/;
        const markerAttr = !isOrdered && rawList[0].startsWith('* ') ? '*' : '-';
        const liHtml = rawList
          .map((l) => `<li contenteditable="true">${renderInlineToWysHtml(l.replace(stripRe, ''))}</li>`)
          .join('');
        pushBlock(`<${tag} data-orig-md="${escapeHtml(origMd)}" data-bullet="${markerAttr}">${liHtml}</${tag}>`);
      }
      continue;
    }

    // 11. Separator or paragraph
    const paraLines = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^[ \t]+\S/.test(lines[i]) &&
      !/^(#{1,6}\s|`{3,}|~{3,}|\$\$|:{2,}|>\s?|([-*]|\d+\.)\s+|!\[|<[a-zA-Z!])/.test(lines[i].trim()) &&
      !(lines[i].includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }

    const origMd = paraLines.join('\n');
    if (
      paraLines.some(hasComplexInlineConstructs) ||
      /^(-{3,}|\*{3,}|={3,})$/.test(t)
    ) {
      pushBlock(wrapRichBlockNode(origMd, 'Markdown 块'));
    } else {
      pushBlock(
        `<p contenteditable="true" data-orig-md="${escapeHtml(origMd)}" data-placeholder="输入正文，或键入 :: 插入卡片...">${paraLines.map(renderInlineToWysHtml).join('<br/>')}</p>`
      );
    }
  }

  const trailingAfterLast =
    lastBlockEndLine < lines.length
      ? `${['', ...lines.slice(lastBlockEndLine)].join('\n')}${hasTrailingNewline ? '\n' : ''}`
      : hasTrailingNewline
        ? '\n'
        : '';

  if (!htmlParts.length) {
    htmlParts.push('<p contenteditable="true" data-wys-edited="1" data-placeholder="输入正文，或键入 :: 插入卡片..."></p>');
  } else if (trailingAfterLast) {
    htmlParts[htmlParts.length - 1] = htmlParts[htmlParts.length - 1].replace(
      /^(\s*<[a-zA-Z0-9-]+)/,
      `$1 data-trailing-ws="${escapeHtml(trailingAfterLast)}"`
    );
  }

  const joined = htmlParts.join('');
  return readOnly ? joined.replace(/contenteditable="true"/g, 'contenteditable="false"') : joined;
}

function serializeCodePreNode(preEl) {
  if (!preEl) return '';
  let out = '';
  const walk = (node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        out += child.nodeValue;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.tagName === 'BR') {
          out += '\n';
        } else if (child.tagName === 'DIV' || child.tagName === 'P') {
          if (out.length > 0 && !out.endsWith('\n')) out += '\n';
          walk(child);
        } else {
          walk(child);
        }
      }
    });
  };
  walk(preEl);
  // Only drop Chromium's phantom trailing <br> cursor placeholder, preserving real trailing blank lines in text nodes
  const endsWithPhantomBr =
    preEl.lastChild?.nodeType === Node.ELEMENT_NODE && preEl.lastChild.tagName === 'BR';
  return endsWithPhantomBr ? out.replace(/\n$/, '') : out;
}

function serializeInlineNode(el) {
  let out = '';
  el.childNodes.forEach((n) => {
    if (n.nodeType === Node.TEXT_NODE) {
      out += n.nodeValue;
    } else if (n.nodeType === Node.ELEMENT_NODE) {
      if (n.dataset.wysNode === 'math-inline') {
        out += `$${n.dataset.latex || ''}$`;
      } else if (n.dataset.wysNode === 'link') {
        out += `[${n.textContent}](${n.dataset.href || n.getAttribute('href') || ''})`;
      } else if (n.tagName === 'CODE') {
        out += `\`${n.textContent}\``;
      } else if (n.tagName === 'STRONG' || n.tagName === 'B') {
        out += `**${serializeInlineNode(n)}**`;
      } else if (n.tagName === 'DEL' || n.tagName === 'S') {
        out += `~~${serializeInlineNode(n)}~~`;
      } else if (n.tagName === 'EM' || n.tagName === 'I') {
        out += `*${serializeInlineNode(n)}*`;
      } else if (n.tagName === 'BR') {
        out += '\n';
      } else if (n.tagName === 'DIV' || n.tagName === 'P') {
        if (out.length > 0 && !out.endsWith('\n')) out += '\n';
        out += serializeInlineNode(n);
      } else {
        out += serializeInlineNode(n);
      }
    }
  });
  return out;
}

function serializeWysSurfaceToMarkdown() {
  const surface = document.getElementById('wysSurface');
  if (!surface) return '';
  const blocks = [];
  const seps = [];
  let trailingWs = '';

  Array.from(surface.children).forEach((child, idx) => {
    const sep =
      child.dataset.sepBefore !== undefined
        ? child.dataset.sepBefore
        : idx === 0
          ? ''
          : '\n\n';
    if (child.dataset.trailingWs) trailingWs = child.dataset.trailingWs;

    // Preserve untouched blocks verbatim byte-for-byte!
    if (child.dataset.wysEdited !== '1' && child.dataset.origMd !== undefined) {
      seps.push(sep);
      blocks.push(child.dataset.origMd);
      return;
    }

    const tag = child.tagName;
    if (child.dataset.wysNode === 'rich-block') {
      blocks.push(child.dataset.rawMd || '');
    } else if (tag === 'H1') {
      blocks.push(`# ${serializeInlineNode(child).trim()}`);
    } else if (tag === 'H2') {
      blocks.push(`## ${serializeInlineNode(child).trim()}`);
    } else if (tag === 'H3') {
      blocks.push(`### ${serializeInlineNode(child).trim()}`);
    } else if (tag === 'H4') {
      blocks.push(`#### ${serializeInlineNode(child).trim()}`);
    } else if (tag === 'H5') {
      blocks.push(`##### ${serializeInlineNode(child).trim()}`);
    } else if (tag === 'H6') {
      blocks.push(`###### ${serializeInlineNode(child).trim()}`);
    } else if (tag === 'BLOCKQUOTE') {
      const qLines = serializeInlineNode(child)
        .split('\n')
        .map((l) => `> ${l}`.trimEnd());
      blocks.push(qLines.join('\n'));
    } else if (tag === 'UL') {
      const bullet = child.dataset.bullet === '*' ? '*' : '-';
      const prefix = `${bullet} `;
      const lines = Array.from(child.querySelectorAll(':scope > li')).map((li) =>
        serializeInlineNode(li)
          .trim()
          .split('\n')
          .map((l, k) => (k === 0 ? `${prefix}${l}` : `${' '.repeat(prefix.length)}${l}`))
          .join('\n')
      );
      blocks.push(lines.join('\n'));
    } else if (tag === 'OL') {
      const lines = Array.from(child.querySelectorAll(':scope > li')).map((li, idx) => {
        const prefix = `${idx + 1}. `;
        return serializeInlineNode(li)
          .trim()
          .split('\n')
          .map((l, k) => (k === 0 ? `${prefix}${l}` : `${' '.repeat(prefix.length)}${l}`))
          .join('\n');
      });
      blocks.push(lines.join('\n'));
    } else if (child.dataset.wysNode === 'math-block') {
      blocks.push(`$$\n${child.dataset.latex || ''}\n$$`);
    } else if (child.dataset.wysNode === 'card') {
      const dirName = child.dataset.rawDirective || child.dataset.kind || 'site';
      blocks.push(`::${dirName}{${child.dataset.attr || 'url'}="${child.dataset.val || ''}"}`);
    } else if (child.dataset.wysNode === 'image') {
      blocks.push(`![${child.dataset.alt || ''}](${child.dataset.src || ''})`);
    } else if (child.dataset.wysBlock === 'code') {
      const lang = child.dataset.lang || '';
      const pre = child.querySelector('pre');
      const codeBody = serializeCodePreNode(pre);
      let fence = child.dataset.fence || '```';
      while (codeBody.includes(fence)) {
        fence += fence[0];
      }
      blocks.push(`${fence}${lang}\n${codeBody}\n${fence}`);
    } else if (child.dataset.wysBlock === 'callout') {
      const kind = child.dataset.kind || 'tip';
      const titleText = child.querySelector('.mz-admonition-title')?.textContent.trim() || '';
      const defaultUpper = kind.toUpperCase();
      const showBracket =
        child.dataset.hasBracket === '1' || (titleText && titleText !== defaultUpper);
      const bEl = child.querySelector('.mz-admonition-body');
      const body = bEl ? serializeInlineNode(bEl).trim() : '';
      blocks.push(`:::${kind}${showBracket && titleText ? `[${titleText}]` : ''}\n${body}\n:::`);
    } else {
      const txt = serializeInlineNode(child).trim();
      if (txt) {
        seps.push(sep);
        blocks.push(txt);
      }
      return;
    }
    seps.push(sep);
  });

  let out = '';
  for (let k = 0; k < blocks.length; k += 1) {
    out += (k === 0 ? seps[0] || '' : seps[k] ?? '\n\n') + blocks[k];
  }
  return out + trailingWs;
}

function markTopWysBlockEdited(targetNode) {
  if (!targetNode) return;
  const el =
    targetNode.nodeType === Node.ELEMENT_NODE
      ? targetNode
      : targetNode.parentElement;
  const topBlock = el?.closest('#wysSurface > *');
  if (topBlock) {
    topBlock.dataset.wysEdited = '1';
  }
  state.wysMutated = true;
}

/* ===================================================================
   Active Post Helpers & Concurrency-Safe Persistence
   =================================================================== */
function normalizeUiPostLocale(rawLoc) {
  const clean = String(rawLoc || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-');
  if (!clean || ['zh', 'zh-cn', 'cn', 'zh-hans'].includes(clean)) return 'zh';
  if (clean === 'ja' || clean === 'jp' || clean === 'ja-jp') return 'ja';
  if (clean === 'en' || clean.startsWith('en-')) return 'en';
  if (clean === 'zh-tw' || clean === 'tw' || clean === 'zh-hant') return 'zh-tw';
  return clean;
}

function recordVariantBase(vv) {
  if (!vv || typeof vv !== 'object') return vv;
  vv._baseSnap = {
    title: String(vv.frontmatter?.title ?? ''),
    description: String(vv.frontmatter?.description ?? ''),
    body: String(vv.body ?? ''),
  };
  return vv;
}

function recordAllVariantBases(post) {
  if (!post?.variants) return post;
  for (const [vk, vv] of Object.entries(post.variants)) {
    const normVk = normalizeUiPostLocale(vk);
    if (normVk !== vk) {
      delete post.variants[vk];
      post.variants[normVk] = vv;
    }
    recordVariantBase(vv);
  }
  return post;
}

function variantMatchesRecordedBase(localVar, serverVar) {
  if (!localVar?._baseSnap || !serverVar) return false;
  return (
    localVar._baseSnap.title === String(serverVar.frontmatter?.title ?? '') &&
    localVar._baseSnap.description === String(serverVar.frontmatter?.description ?? '') &&
    localVar._baseSnap.body === String(serverVar.body ?? '')
  );
}

function activeDocFields(post = state.currentPost, rawLocale = state.activeLocale) {
  if (!post) return { title: '', description: '', body: '' };
  const locale = normalizeUiPostLocale(rawLocale);
  if (locale === 'zh') {
    return {
      get title() { return post.frontmatter.title; },
      set title(v) { post.frontmatter.title = v; },
      get description() { return post.frontmatter.description; },
      set description(v) { post.frontmatter.description = v; },
      get body() { return post.body; },
      set body(v) { post.body = v; },
    };
  }
  if (!post.variants[locale]) {
    post.variants[locale] = recordVariantBase({
      lang: locale,
      exists: false,
      revision: '__MISSING__',
      status: 'missing',
      frontmatter: {
        ...post.frontmatter,
        title: post.frontmatter.title,
        description: post.frontmatter.description,
      },
      body: '',
    });
  }
  const v = post.variants[locale];
  if (!v.frontmatter) {
    v.frontmatter = {
      ...post.frontmatter,
      title: post.frontmatter.title,
      description: post.frontmatter.description,
    };
  }
  return {
    get title() { return v.frontmatter.title; },
    set title(val) { v.frontmatter.title = val; },
    get description() { return v.frontmatter.description; },
    set description(val) { v.frontmatter.description = val; },
    get body() { return v.body; },
    set body(val) { v.body = val; },
  };
}

function updateSummaryFromCurrentPost(post = state.currentPost, prevSlug = '') {
  if (!post) return;
  const idx = state.postsList.findIndex(
    (item) =>
      (post._clientId && item._clientId === post._clientId) ||
      (prevSlug && item.slug === prevSlug) ||
      item.slug === post.slug
  );
  const prevSummary = idx >= 0 ? state.postsList[idx] : null;
  const translationStatus = { ...(prevSummary?.translationStatus || {}) };
  for (const sp of getConfiguredPostLocaleSpecs()) {
    translationStatus[sp.key] = post.variants?.[sp.key]?.status || 'missing';
  }
  for (const [vk, vv] of Object.entries(post.variants || {})) {
    const normVk = normalizeUiPostLocale(vk);
    if (normVk !== 'zh') {
      translationStatus[normVk] = vv?.status || 'missing';
    }
  }
  const summary = {
    _clientId: post._clientId,
    slug: post.slug,
    relativePath: post.relativePath || `${post.slug}.md`,
    title: post.frontmatter.title || post.slug,
    published: post.frontmatter.published,
    updated: post.frontmatter.updated || post.frontmatter.published,
    description: post.frontmatter.description,
    permalink: post.frontmatter.permalink,
    image: post.frontmatter.image,
    tags: post.frontmatter.tags,
    category: post.frontmatter.category,
    draft: post.frontmatter.draft,
    publishExclude: Boolean(post.frontmatter.publishExclude),
    pinned: post.frontmatter.pinned,
    encrypted: post.frontmatter.encrypted,
    translationStatus,
    previewPaths: post.previewPaths,
  };
  if (idx >= 0) state.postsList[idx] = summary;
  else state.postsList.unshift(summary);
}

function markAllPostVariantsStaleOnSourceEdit(post) {
  if (!post?.variants) return;
  for (const vv of Object.values(post.variants)) {
    if (vv?.exists) vv.status = 'stale';
  }
}

function syncWysToState() {
  if (state.rawMdMode || !state.currentPost || !state.wysMutated) return;
  const md = serializeWysSurfaceToMarkdown();
  const doc = activeDocFields();
  if (doc.body === md) return;
  doc.body = md;
  if (state.activeLocale === 'zh') {
    markAllPostVariantsStaleOnSourceEdit(state.currentPost);
  }
  schedulePostSave();
}

function ensurePostDirtyMap(post) {
  if (!post._clientId) post._clientId = makeClientId();
  if (!post._dirtyByLoc) post._dirtyByLoc = {};
  if (!post._genByLoc) post._genByLoc = {};
}

function hasAnyDirtyLocale(post) {
  if (!post?._dirtyByLoc) return false;
  return Object.values(post._dirtyByLoc).some(Boolean);
}

function markPostLocaleDirty(post, loc = state.activeLocale) {
  if (!post) return;
  ensurePostDirtyMap(post);
  const key = post.isNewUnsaved ? 'zh' : normalizeUiPostLocale(loc);
  post._dirtyByLoc[key] = true;
  post._genByLoc[key] = (post._genByLoc[key] || 0) + 1;
}

function cancelPostSaveTimer(post) {
  if (!post?._clientId) return;
  const t = postSaveTimers.get(post._clientId);
  if (t) {
    clearTimeout(t);
    postSaveTimers.delete(post._clientId);
  }
}

function schedulePostSave(prevSlug = '', targetLocale = state.activeLocale, targetPost = state.currentPost) {
  if (!targetPost) return;
  ensurePostDirtyMap(targetPost);
  state.postEditGen += 1;
  markPostLocaleDirty(targetPost, targetLocale);
  dirtyPostsSet.add(targetPost);
  if (targetPost === state.currentPost) {
    state.postDirty = true;
  }
  setSaveIndicator('dirty', '待保存');
  updateSummaryFromCurrentPost(targetPost, prevSlug);
  renderLeftList();
  renderWordCount();
  cancelPostSaveTimer(targetPost);
  const timer = setTimeout(() => {
    postSaveTimers.delete(targetPost._clientId);
    flushPostSave(targetPost).catch((err) => showToast(err.message));
  }, 650);
  postSaveTimers.set(targetPost._clientId, timer);
}

function flushPostSave(explicitTargetPost = null) {
  const targetRef = explicitTargetPost || state.currentPost;
  if (targetRef) cancelPostSaveTimer(targetRef);

  const run = async () => {
    const post = targetRef || state.currentPost;
    if (!post) return;
    cancelPostSaveTimer(post);
    ensurePostDirtyMap(post);
    if (!hasAnyDirtyLocale(post) && !(post === state.currentPost && state.postDirty)) {
      dirtyPostsSet.delete(post);
      return;
    }

    if (post.frontmatter.encrypted && !String(post.frontmatter.password || '').trim()) {
      setSaveIndicator('error', '需填写加密密码');
      throw new Error('启用密码加密时必须先填写访问密码');
    }

    if (!hasAnyDirtyLocale(post)) {
      markPostLocaleDirty(post, post.isNewUnsaved ? 'zh' : state.activeLocale);
    }

    const clientId = post._clientId;
    setSaveIndicator('saving');

    try {
      while (hasAnyDirtyLocale(post)) {
        const dirtyLocs = Object.keys(post._dirtyByLoc).filter((k) => post._dirtyByLoc[k]);
        // Save 'zh' first so newly created posts exist before any variant save
        dirtyLocs.sort((a, b) => (a === 'zh' ? -1 : b === 'zh' ? 1 : 0));
        const loc = dirtyLocs[0];
        const genAtSave = post._genByLoc[loc] || 0;
        const oldSlug = post.slug;
        const wasNew = Boolean(post.isNewUnsaved);

        let saved;
        if (loc === 'zh' || wasNew) {
          const payload = {
            slug: post.slug,
            createOnly: wasNew,
            ...(wasNew ? {} : { expectedRevision: post.revision }),
            frontmatter: structuredClone(post.frontmatter),
            body: post.body,
          };
          const res = await apiFetch('/api/post', { json: payload });
          saved = res.post;
        } else {
          const v = post.variants[loc];
          const res = await apiFetch('/api/post/variant', {
            json: {
              slug: post.slug,
              lang: loc,
              title: v?.frontmatter?.title ?? post.frontmatter.title,
              description: v?.frontmatter?.description ?? post.frontmatter.description,
              body: v?.body || '',
              expectedVariantRevision: v?.revision || '',
            },
          });
          saved = res.post;
        }

        saved._clientId = clientId;
        post.slug = saved.slug;
        post.relativePath = saved.relativePath;
        post.revision = saved.revision;
        post.isNewUnsaved = false;
        post.previewPaths = saved.previewPaths;

        let replacedActiveCleanVariant = false;
        for (const [rawVk, vv] of Object.entries(saved.variants || {})) {
          const vk = normalizeUiPostLocale(rawVk);
          const localV = post.variants[vk];
          const isThisSavedAndSettled = vk === loc && (post._genByLoc[vk] || 0) === genAtSave;
          if (!localV || !post._dirtyByLoc[vk] || isThisSavedAndSettled) {
            const hadDifferentBodyOrFm =
              Boolean(localV) &&
              (localV.body !== vv.body ||
                (localV.frontmatter?.title || '') !== (vv.frontmatter?.title || '') ||
                (localV.frontmatter?.description || '') !== (vv.frontmatter?.description || ''));
            post.variants[vk] = recordVariantBase(vv);
            if (!post._dirtyByLoc[vk] && vk === state.activeLocale && hadDifferentBodyOrFm) {
              replacedActiveCleanVariant = true;
            }
          } else if (vk === loc) {
            // Same variant had additional typing while its own save was in flight: advance expected revision to our own write
            localV.revision = vv.revision;
            localV.exists = vv.exists;
            localV.relativePath = vv.relativePath;
            recordVariantBase(vv);
            localV._baseSnap = vv._baseSnap;
          } else if (variantMatchesRecordedBase(localV, vv)) {
            // Independently dirty variant whose disk body/title/desc was NOT externally changed (only shared frontmatter synced)
            localV.revision = vv.revision;
            localV.exists = vv.exists;
            localV.relativePath = vv.relativePath;
          }
          // Otherwise, an external/background translation modified vk on disk while vk was also dirty locally:
          // keep localV.revision untouched so savePostVariant detects the 409 VARIANT_REVISION_CONFLICT!
        }

        if ((post._genByLoc[loc] || 0) === genAtSave) {
          post._dirtyByLoc[loc] = false;
        }
        updateSummaryFromCurrentPost(post, oldSlug);
        if (replacedActiveCleanVariant && state.currentPost?._clientId === clientId && state.section === 'posts') {
          renderPostEditor(true);
        }
      }

      if (!hasAnyDirtyLocale(post)) {
        dirtyPostsSet.delete(post);
      }

      if (state.currentPost?._clientId === clientId) {
        state.activeSlug = post.slug;
        state.postDirty = hasAnyDirtyLocale(post);
        if (!state.postDirty) {
          state.wysMutated = false;
          setSaveIndicator('ok', '已保存');
        }
        renderPostLocaleIndicators();
      }
      renderLeftList();
      refreshPublishBadgeSilently();
    } catch (err) {
      setSaveIndicator('error', '保存冲突或失败');
      addLog(`保存文章失败: ${err.message}`);
      throw err;
    }
  };

  const next = postSaveChain.then(run, run);
  postSaveChain = next.catch(() => {});
  return next;
}

async function flushAllDirtyPosts() {
  const targets = new Set([...dirtyPostsSet]);
  if (state.currentPost) targets.add(state.currentPost);
  for (const p of targets) {
    cancelPostSaveTimer(p);
    if (hasAnyDirtyLocale(p) || (p === state.currentPost && state.postDirty)) {
      await flushPostSave(p);
    } else {
      dirtyPostsSet.delete(p);
    }
  }
}

function scheduleProjectsSave() {
  state.projectsEditGen += 1;
  state.projectsDirty = true;
  setSaveIndicator('dirty', '待保存');
  renderLeftList();
  clearTimeout(saveTimers.projects);
  saveTimers.projects = setTimeout(() => {
    flushProjectsSave().catch((err) => showToast(err.message));
  }, 650);
}

async function flushProjectsSave() {
  clearTimeout(saveTimers.projects);
  saveTimers.projects = null;
  if (!state.projectsDirty) return;

  // Validate unique project IDs (including any pending draftId) before persisting
  const seenIds = new Set();
  for (const p of state.projects) {
    const candidateId = p.draftId !== undefined ? p.draftId.trim() : p.id;
    if (!candidateId) {
      setSaveIndicator('error', '项目标识不能为空');
      throw new Error('项目标识不能为空');
    }
    if (seenIds.has(candidateId)) {
      setSaveIndicator('error', `项目标识重复: ${candidateId}`);
      throw new Error(`项目标识 "${candidateId}" 已存在，请使用唯一标识`);
    }
    seenIds.add(candidateId);
  }

  const genAtSave = state.projectsEditGen;
  const clientIdsByOrder = state.projects.map((p) => p._clientId || makeClientId());
  setSaveIndicator('saving');
  const serializedItems = state.projects.map((p) => {
    const finalId = p.draftId !== undefined ? p.draftId.trim() : p.id;
    const prevId = p._prevId || (finalId !== p.id ? p.id : undefined);
    const translations = {};
    if (String(p.enDesc || '').trim()) {
      translations.en = {
        title: p.translations?.en?.title || p.title,
        description: String(p.enDesc).trim(),
      };
    } else if (p.translations?.en || p._editedTranslations) {
      translations.en = null;
    }
    if (String(p.jaDesc || '').trim()) {
      translations.ja = {
        title: p.translations?.ja?.title || p.title,
        description: String(p.jaDesc).trim(),
      };
    } else if (p.translations?.ja || p._editedTranslations) {
      translations.ja = null;
    }
    const { _clientId: _cid, draftId: _did, enDesc: _en, jaDesc: _ja, _editedTranslations: _et, ...cleanP } = p;
    return {
      ...cleanP,
      id: finalId,
      ...(prevId ? { _prevId: prevId } : {}),
      translations: Object.keys(translations).length ? translations : undefined,
    };
  });
  const res = await apiFetch('/api/data/projects', { json: { items: serializedItems } });
  if (state.projectsEditGen === genAtSave) {
    state.projects = normalizeProjectsFromServer(res.items || [], clientIdsByOrder);
    const activeProj =
      state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects[0];
    if (activeProj) {
      state.activeProjectClientId = activeProj._clientId;
      state.activeProjectId = activeProj.id;
    }
    state.projectsDirty = false;
    setSaveIndicator('ok');
  } else {
    scheduleProjectsSave();
  }
  refreshPublishBadgeSilently();
}

function scheduleArtworkSave(targetArt = null) {
  const art = targetArt || state.artworks.find((a) => a.file === state.activeArtworkFile);
  if (art) {
    art._dirty = true;
    art._editGen = (art._editGen || 0) + 1;
  }
  state.artworkEditGen += 1;
  state.artworkDirty = true;
  setSaveIndicator('dirty', '待保存');
  renderLeftList();
  clearTimeout(saveTimers.artwork);
  saveTimers.artwork = setTimeout(() => {
    flushArtworkSave().catch((err) => showToast(err.message));
  }, 650);
}

let artworkSaveChain = Promise.resolve();
function flushArtworkSave() {
  clearTimeout(saveTimers.artwork);
  saveTimers.artwork = null;

  const run = async () => {
    while (state.artworks.some((a) => a._dirty)) {
      const art = state.artworks.find((a) => a._dirty);
      if (!art) break;
      const itemGenAtSave = art._editGen || 0;
      const origFile = art.file;
      const proposedFile = art.draftFile !== undefined ? art.draftFile.trim() : origFile;
      setSaveIndicator('saving');
      try {
        const res = await apiFetch('/api/artworks/update', {
          json: {
            file: origFile,
            nextFile: proposedFile && proposedFile !== origFile ? proposedFile : '',
            title: art.title,
            alt: art.alt,
            publishedAt: art.publishedAt,
            description: art.description,
            hidden: Boolean(art.hidden),
          },
        });
        const newFile = res.artwork?.file || origFile;
        art.file = newFile;
        if (state.activeArtworkFile === origFile) {
          state.activeArtworkFile = newFile;
        }
        if ((art._editGen || 0) === itemGenAtSave) {
          art._dirty = false;
          art._metaDirty = false;
          art._fileDirty = false;
          delete art.draftFile;
          // Merge clean server artworks while preserving any other dirty in-memory artwork objects!
          const dirtyMap = new Map(
            state.artworks.filter((x) => x._dirty).map((x) => [x.file, x])
          );
          state.artworks = (res.artworks || []).map((srv) => dirtyMap.get(srv.file) || srv);
        }
      } catch (err) {
        if (proposedFile && proposedFile !== origFile) {
          delete art.draftFile;
          art._fileDirty = false;
          art._dirty = Boolean(art._metaDirty);
        }
        state.artworkDirty = state.artworks.some((x) => x._dirty);
        setSaveIndicator('error', '作品保存失败');
        if (state.section === 'create' && state.createTab === 'artworks') renderCreateView();
        throw err;
      }
    }
    state.artworkDirty = false;
    setSaveIndicator('ok');
    renderLeftList();
    if (state.section === 'create' && state.createTab === 'artworks') {
      document.getElementById('crumbLeaf').textContent = state.activeArtworkFile;
    }
    refreshPublishBadgeSilently();
  };

  const next = artworkSaveChain.then(run, run);
  artworkSaveChain = next.catch(() => {});
  return next;
}

let diaryMutationChain = Promise.resolve();
function runSerializedDiaryMutation(fn) {
  const next = diaryMutationChain.then(fn, fn);
  diaryMutationChain = next.catch(() => {});
  return next;
}

function scheduleDiariesSave() {
  state.diariesEditGen += 1;
  state.diariesDirty = true;
  setSaveIndicator('dirty', '待保存');
  clearTimeout(saveTimers.diaries);
  saveTimers.diaries = setTimeout(() => {
    flushDiariesSave().catch((err) => showToast(err.message));
  }, 650);
}

async function flushDiariesSaveUnlocked() {
  clearTimeout(saveTimers.diaries);
  saveTimers.diaries = null;
  if (!state.diariesDirty) return;
  const genAtSave = state.diariesEditGen;
  setSaveIndicator('saving');
  const items = state.diaries.map((d) => {
    const translations = {};
    if (String(d.en || '').trim()) {
      translations.en = { ...(d.translations?.en || {}), content: String(d.en).trim() };
    } else if (d.translations?.en || d._editedTranslations) {
      translations.en = null;
    }
    if (String(d.ja || '').trim()) {
      translations.ja = { ...(d.translations?.ja || {}), content: String(d.ja).trim() };
    } else if (d.translations?.ja || d._editedTranslations) {
      translations.ja = null;
    }
    const { _clientId: _cid, en: _en, ja: _ja, _editedTranslations: _et, ...cleanD } = d;
    return {
      ...cleanD,
      translations: Object.keys(translations).length ? translations : undefined,
    };
  });
  const res = await apiFetch('/api/data/diary', { json: { items } });
  if (state.diariesEditGen === genAtSave) {
    state.diaries = normalizeDiariesFromServer(res.items || []);
    state.diariesDirty = false;
    setSaveIndicator('ok');
  } else {
    scheduleDiariesSave();
  }
  renderLeftList();
  refreshPublishBadgeSilently();
}

function flushDiariesSave() {
  clearTimeout(saveTimers.diaries);
  saveTimers.diaries = null;
  return runSerializedDiaryMutation(async () => {
    while (state.diariesDirty) {
      await flushDiariesSaveUnlocked();
    }
  });
}

function scheduleFriendsSave() {
  state.friendsEditGen += 1;
  state.friendsDirty = true;
  setSaveIndicator('dirty', '待保存');
  renderLeftList();
  clearTimeout(saveTimers.friends);
  saveTimers.friends = setTimeout(() => {
    flushFriendsSave().catch((err) => showToast(err.message));
  }, 650);
}

async function flushFriendsSave() {
  clearTimeout(saveTimers.friends);
  saveTimers.friends = null;
  if (!state.friendsDirty) return;
  const genAtSave = state.friendsEditGen;
  const sentCids = state.friends.map((f) => f._clientId || makeClientId());
  const activeCid =
    (state.activeFriendClientId &&
      state.friends.find((f) => f._clientId === state.activeFriendClientId)?._clientId) ||
    state.friends.find((f) => f.id === state.activeFriendId)?._clientId ||
    sentCids[0];
  setSaveIndicator('saving');
  const cleanPayload = state.friends.map(({ _clientId: _c, ...rest }) => rest);
  const res = await apiFetch('/api/data/friends', { json: { items: cleanPayload } });
  if (state.friendsEditGen === genAtSave) {
    state.friends = normalizeFriendsFromServer(res.items || [], sentCids);
    const matched = state.friends.find((f) => f._clientId === activeCid) || state.friends[0];
    state.activeFriendClientId = matched?._clientId || '';
    state.activeFriendId = matched?.id || 0;
    state.friendsDirty = false;
    setSaveIndicator('ok');
  } else {
    scheduleFriendsSave();
  }
  renderLeftList();
  refreshPublishBadgeSilently();
}

function scheduleAboutSave() {
  state.aboutEditGen += 1;
  state.aboutDirty = true;
  setSaveIndicator('dirty', '待保存');
  clearTimeout(saveTimers.about);
  saveTimers.about = setTimeout(() => {
    flushAboutSave().catch((err) => showToast(err.message));
  }, 650);
}

async function flushAboutSave() {
  clearTimeout(saveTimers.about);
  saveTimers.about = null;
  if (!state.aboutDirty) return;
  const genAtSave = state.aboutEditGen;
  setSaveIndicator('saving');
  const res = await apiFetch('/api/about', {
    json: {
      body: state.about.zh,
      expectedSourceRevision: state.about.revision || '',
      variants: {
        en: state.about.variants.en?.body ?? '',
        ja: state.about.variants.ja?.body ?? '',
      },
      expectedVariantRevisions: {
        ...(state.about.variants.en?.revision ? { en: state.about.variants.en.revision } : {}),
        ...(state.about.variants.ja?.revision ? { ja: state.about.variants.ja.revision } : {}),
      },
    },
  });
  if (state.aboutEditGen === genAtSave) {
    applyServerAbout(res.about);
    state.aboutDirty = false;
    setSaveIndicator('ok');
  } else {
    state.about.revision = res.about?.revision || state.about.revision;
    if (res.about?.variants?.en && state.about.variants.en) {
      state.about.variants.en.revision = res.about.variants.en.revision;
    }
    if (res.about?.variants?.ja && state.about.variants.ja) {
      state.about.variants.ja.revision = res.about.variants.ja.revision;
    }
    scheduleAboutSave();
  }
  refreshPublishBadgeSilently();
}

function scheduleSettingsSave() {
  state.settingsEditGen += 1;
  clearTimeout(saveTimers.settings);
  saveTimers.settings = setTimeout(() => {
    flushSettingsSave().catch((err) => showToast(err.message));
  }, 550);
}

const pendingTaxonomyTimers = new Map();
const inFlightTaxonomySaves = new Map();

function flushSingleTaxonomyKey(mapKey) {
  const rec = pendingTaxonomyTimers.get(mapKey);
  if (!rec) return inFlightTaxonomySaves.get(mapKey) || Promise.resolve();
  clearTimeout(rec.timer);
  pendingTaxonomyTimers.delete(mapKey);
  const p = apiFetch('/api/taxonomy/upsert', { json: rec.payload })
    .then((res) => {
      applyServerTaxonomy(res.taxonomy);
      refreshPublishBadgeSilently();
    })
    .finally(() => {
      if (inFlightTaxonomySaves.get(mapKey) === p) inFlightTaxonomySaves.delete(mapKey);
    });
  inFlightTaxonomySaves.set(mapKey, p);
  return p;
}

async function cancelPendingTaxonomyKey(mapKey) {
  const rec = pendingTaxonomyTimers.get(mapKey);
  if (rec) {
    clearTimeout(rec.timer);
    pendingTaxonomyTimers.delete(mapKey);
  }
  const inf = inFlightTaxonomySaves.get(mapKey);
  if (inf) await inf.catch(() => {});
}

async function flushAllPendingTaxonomySaves() {
  const keys = [...pendingTaxonomyTimers.keys()];
  await Promise.all([
    ...keys.map((k) => flushSingleTaxonomyKey(k)),
    ...inFlightTaxonomySaves.values(),
  ]);
}

function syncProviderKeyDraftsFromServer(srvSettings) {
  if (!srvSettings) return;
  const hasMap = srvSettings.providerHasKeys || {};
  for (const prov of ['openai-api', 'anthropic-api', 'gemini-api']) {
    state.providerKeyDrafts[prov] = hasMap[prov] ? '••••••••' : '';
  }
  state.clearProviderKeys = {};
  state.settings.llmApiKey =
    srvSettings.llmBackend === 'codex-cli'
      ? ''
      : state.providerKeyDrafts[srvSettings.llmBackend] || '';
}

async function flushSettingsSave() {
  clearTimeout(saveTimers.settings);
  saveTimers.settings = null;
  const genAtStart = state.settingsEditGen;
  const snapshot = {
    ...structuredClone(state.settings),
    providerKeyDrafts: structuredClone(state.providerKeyDrafts),
    clearProviderKeys: structuredClone(state.clearProviderKeys),
  };
  setSaveIndicator('saving', '保存设置...');
  const res = await apiFetch('/api/settings', { json: snapshot });
  if (snapshot.studioToken !== undefined && snapshot.studioToken !== '••••••••') {
    state.authToken = String(snapshot.studioToken || '');
    if (state.authToken) localStorage.setItem('mizuki_studio_token', state.authToken);
    else localStorage.removeItem('mizuki_studio_token');
  }
  if (res.preview) {
    state.previewStatus = res.preview;
  }
  if (res.settings && state.settingsEditGen === genAtStart) {
    const prevDetected = state.settings.detectedModels;
    const prevProbe = state.settings.lastProbeStatus;
    Object.assign(state.settings, res.settings);
    syncProviderKeyDraftsFromServer(res.settings);
    state.settings.detectedModels = prevDetected;
    state.settings.lastProbeStatus = prevProbe;
  }
  setSaveIndicator('ok', '设置已保存');
  renderThemeAndShell();
  if (state.section === 'posts') {
    renderLeftList();
    renderPostLocaleIndicators();
  }
}

async function flushAllPendingSaves() {
  await waitForPendingUploads();
  if (!state.rawMdMode && state.section === 'posts' && state.wysMutated) {
    syncWysToState();
  }
  await Promise.all([
    flushAllDirtyPosts(),
    flushProjectsSave(),
    flushArtworkSave(),
    flushDiariesSave(),
    flushFriendsSave(),
    flushAboutSave(),
    flushAllPendingTaxonomySaves(),
    saveTimers.settings ? flushSettingsSave() : Promise.resolve(),
  ]);
}

/* ===================================================================
   Data Normalizers, Clean Refresh & Bootstrap Loader
   =================================================================== */
function normalizeProjectsFromServer(items, clientIdsByOrder = []) {
  return (items || []).map((p, idx) => ({
    ...p,
    _clientId: p._clientId || clientIdsByOrder[idx] || makeClientId(),
    techStack: Array.isArray(p.techStack) ? p.techStack : [],
    enDesc: p.translations?.en?.description || '',
    jaDesc: p.translations?.ja?.description || '',
  }));
}

function normalizeFriendsFromServer(items, clientIdsByOrder = []) {
  return (items || []).map((f, idx) => ({
    ...f,
    _clientId: f._clientId || clientIdsByOrder[idx] || makeClientId(),
  }));
}

function normalizeDiariesFromServer(items, prevItems = state.diaries) {
  const prevByDate = new Map();
  for (const prev of prevItems || []) {
    if (prev?.date && prev?._clientId && !prevByDate.has(prev.date)) {
      prevByDate.set(prev.date, prev._clientId);
    }
  }
  return (items || []).map((d) => ({
    ...d,
    _clientId: d._clientId || prevByDate.get(d.date) || makeClientId(),
    en: d.translations?.en?.content || '',
    ja: d.translations?.ja?.content || '',
  }));
}

function applyServerAbout(about) {
  if (!about) return;
  state.about = {
    zh: about.body || '',
    revision: about.revision || '',
    variants: {
      en: {
        body: about.variants?.en?.body || '',
        revision: about.variants?.en?.revision || '',
      },
      ja: {
        body: about.variants?.ja?.body || '',
        revision: about.variants?.ja?.revision || '',
      },
    },
  };
}

async function drainCurrentPostEdits() {
  while (true) {
    await waitForPendingUploads();
    if (!state.rawMdMode && state.wysMutated) syncWysToState();
    const cur = state.currentPost;
    if (!cur || (!state.postDirty && !hasAnyDirtyLocale(cur))) break;
    await flushPostSave(cur);
  }
}

async function selectPost(slug, initialLocale = '', { forceReload = false } = {}) {
  if (!slug) return;
  const hasExplicitLocale = Boolean(String(initialLocale || '').trim());
  const normLocale = normalizeUiPostLocale(
    hasExplicitLocale
      ? initialLocale
      : state.currentPost?.slug === slug
        ? state.activeLocale
        : 'zh'
  );
  const reqSeq = ++state.selectPostSeq;

  // Same already-loaded saved post clicked in left tree: drain edits without a redundant GET that could overwrite late typing!
  if (
    !forceReload &&
    !hasExplicitLocale &&
    state.currentPost &&
    !state.currentPost.isNewUnsaved &&
    state.currentPost.slug === slug
  ) {
    await drainCurrentPostEdits();
    if (reqSeq !== state.selectPostSeq) return;
    closeNodePopover();
    state.activeLocale = normLocale;
    renderLeftList();
    renderPostEditor(true);
    return;
  }

  await drainCurrentPostEdits();
  if (reqSeq !== state.selectPostSeq) return;
  closeNodePopover();
  const editGenBeforeGet = state.postEditGen;
  let data = await apiFetch(`/api/post?slug=${encodeURIComponent(slug)}`);
  if (reqSeq !== state.selectPostSeq) return;
  // Drain any late typing made in the outgoing post (or detached save) while GET /api/post was in flight!
  await drainCurrentPostEdits();
  if (reqSeq !== state.selectPostSeq) return;
  if (state.postEditGen !== editGenBeforeGet) {
    await flushAllDirtyPosts();
    if (reqSeq !== state.selectPostSeq) return;
    data = await apiFetch(`/api/post?slug=${encodeURIComponent(slug)}`);
    if (reqSeq !== state.selectPostSeq) return;
  }
  data.post._clientId = makeClientId();
  ensurePostDirtyMap(data.post);
  recordAllVariantBases(data.post);
  state.currentPost = data.post;
  state.activeSlug = data.post.slug;
  state.activeLocale = normLocale;
  state.postDirty = false;
  state.wysMutated = false;
  state.showCoverUrlBar = false;
  updateSummaryFromCurrentPost(data.post);
  renderLeftList();
  renderPostEditor(true);
}

async function requestWorkspaceChanges({ interactive = false } = {}) {
  const reqSeq = ++state.changesFetchSeq;
  if (interactive) {
    state.activeReviewReqSeq = reqSeq;
    state.publishReview.open = true;
    state.publishReview.loading = true;
    state.publishReview.error = '';
    renderPublishReviewModal();
  }
  try {
    const report = await apiFetch('/api/changes');
    if (interactive) {
      if (reqSeq !== state.activeReviewReqSeq) return report;
      state.activeReviewReqSeq = 0;
      state.changesAppliedSeq = Math.max(state.changesAppliedSeq, reqSeq);
      state.publishReview.changes = report.changes || [];
      state.publishReview.counts = report.counts || { all: 0, added: 0, modified: 0, deleted: 0 };
      state.publishReview.loading = false;
      state.publishReview.error = '';
      updatePublishBadgeDom();
      renderPublishReviewModal();
      return report;
    }

    // Background / badge refresh: never overwrite an active loading interactive review or a newer applied response!
    if (state.publishReview.loading && state.activeReviewReqSeq > 0) {
      return report;
    }
    if (reqSeq < state.changesAppliedSeq) {
      return report;
    }
    state.changesAppliedSeq = reqSeq;
    state.publishReview.changes = report.changes || [];
    state.publishReview.counts = report.counts || { all: 0, added: 0, modified: 0, deleted: 0 };
    state.publishReview.error = '';
    updatePublishBadgeDom();
    if (state.publishReview.open) {
      renderPublishReviewModal();
    }
    return report;
  } catch (err) {
    if (interactive && reqSeq === state.activeReviewReqSeq) {
      state.activeReviewReqSeq = 0;
      state.publishReview.loading = false;
      state.publishReview.error = err.message || '加载失败';
      renderPublishReviewModal();
    }
    if (interactive) throw err;
    return null;
  }
}

async function refreshPublishBadgeSilently() {
  await requestWorkspaceChanges({ interactive: false });
}

function updatePublishBadgeDom() {
  const badge = document.getElementById('pubCountBadge');
  if (!badge) return;
  const total = state.publishReview.changes.length;
  badge.textContent = String(total);
  badge.classList.toggle('hidden', total === 0);
}

async function refreshCleanWorkspaceSlices() {
  const slugAtStart = state.activeSlug;
  const cidAtStart = state.currentPost?._clientId;
  const seqAtStart = state.selectPostSeq;
  const editGenAtStart = state.postEditGen;
  const canFetchPost = !state.postDirty && !state.currentPost?.isNewUnsaved && Boolean(slugAtStart);

  const [
    statusRes,
    postsRes,
    freshPostRes,
    projRes,
    artRes,
    diaryRes,
    friendsRes,
    aboutRes,
  ] = await Promise.all([
    apiFetch('/api/status'),
    apiFetch('/api/posts'),
    canFetchPost
      ? apiFetch(`/api/post?slug=${encodeURIComponent(slugAtStart)}`).catch(() => null)
      : Promise.resolve(null),
    !state.projectsDirty ? apiFetch('/api/data/projects').catch(() => null) : Promise.resolve(null),
    !state.artworkDirty ? apiFetch('/api/artworks').catch(() => null) : Promise.resolve(null),
    !state.diariesDirty ? apiFetch('/api/data/diary').catch(() => null) : Promise.resolve(null),
    !state.friendsDirty ? apiFetch('/api/data/friends').catch(() => null) : Promise.resolve(null),
    !state.aboutDirty ? apiFetch('/api/about').catch(() => null) : Promise.resolve(null),
    requestWorkspaceChanges({ interactive: false }),
  ]);

  applyServerTaxonomy(statusRes.taxonomy);
  state.previewStatus = statusRes.preview || state.previewStatus;

  let refreshedActivePost = false;
  if (!state.postDirty && !state.currentPost?.isNewUnsaved && !state.wysMutated) {
    state.postsList = postsRes.posts || [];
    if (
      freshPostRes?.post &&
      state.postsList.some((p) => p.slug === slugAtStart) &&
      state.activeSlug === slugAtStart &&
      state.currentPost?._clientId === cidAtStart &&
      state.selectPostSeq === seqAtStart &&
      state.postEditGen === editGenAtStart
    ) {
      freshPostRes.post._clientId = cidAtStart || makeClientId();
      ensurePostDirtyMap(freshPostRes.post);
      recordAllVariantBases(freshPostRes.post);
      state.currentPost = freshPostRes.post;
      state.wysMutated = false;
      updateSummaryFromCurrentPost(freshPostRes.post);
      refreshedActivePost = true;
    }
  }
  if (projRes && !state.projectsDirty) {
    state.projects = normalizeProjectsFromServer(projRes.items);
  }
  if (artRes && !state.artworkDirty) {
    state.artworks = artRes.artworks || [];
  }
  if (diaryRes && !state.diariesDirty) {
    state.diaries = normalizeDiariesFromServer(diaryRes.items);
  }
  if (friendsRes && !state.friendsDirty) {
    state.friends = normalizeFriendsFromServer(friendsRes.items);
    const activeF =
      (state.activeFriendClientId &&
        state.friends.find((x) => x._clientId === state.activeFriendClientId)) ||
      state.friends.find((x) => x.id === state.activeFriendId) ||
      state.friends[0];
    state.activeFriendClientId = activeF?._clientId || '';
    state.activeFriendId = activeF?.id || 0;
  }
  if (aboutRes?.about && !state.aboutDirty) {
    applyServerAbout(aboutRes.about);
  }

  renderThemeAndShell();
  renderSectionNav();
  renderLeftList();
  if (state.section === 'posts' && (refreshedActivePost || (!state.postDirty && !state.wysMutated))) {
    renderPostEditor(true);
  } else if (state.section === 'create') {
    if (state.createTab === 'projects' && !state.projectsDirty) renderCreateView();
    if (state.createTab === 'artworks' && !state.artworkDirty) renderCreateView();
  } else if (state.section === 'diary' && !state.diariesDirty) {
    renderDiaryView();
  } else if (state.section === 'pages') {
    if (state.pagesTab === 'friends' && !state.friendsDirty) renderPagesView();
    if (state.pagesTab === 'about' && !state.aboutDirty) renderPagesView();
  }
  renderSettingsModal();
  renderPublishReviewModal();
}

async function loadWorkspaceData(keepSelection = false) {
  const initChangesSeq = ++state.changesFetchSeq;
  const [statusRes, settingsRes, postsRes, projRes, artRes, diaryRes, friendsRes, aboutRes, changesRes] =
    await Promise.all([
      apiFetch('/api/status'),
      apiFetch('/api/settings'),
      apiFetch('/api/posts'),
      apiFetch('/api/data/projects').catch(() => ({ items: [] })),
      apiFetch('/api/artworks').catch(() => ({ artworks: [] })),
      apiFetch('/api/data/diary').catch(() => ({ items: [] })),
      apiFetch('/api/data/friends').catch(() => ({ items: [] })),
      apiFetch('/api/about').catch(() => ({ about: null })),
      apiFetch('/api/changes').catch(() => ({ changes: [], counts: { all: 0 } })),
    ]);

  applyServerTaxonomy(statusRes.taxonomy);
  state.previewStatus = statusRes.preview || state.previewStatus;

  if (settingsRes.settings) {
    const prevDetected = state.settings.detectedModels;
    const prevProbeMsg = state.settings.lastProbeStatus;
    Object.assign(state.settings, settingsRes.settings);
    syncProviderKeyDraftsFromServer(settingsRes.settings);
    const defaultList =
      DEFAULT_PROVIDER_MODELS[state.settings.llmBackend] || DEFAULT_PROVIDER_MODELS['codex-cli'];
    const mergedModels = [
      ...new Set([state.settings.llmModel, ...(prevDetected || []), ...defaultList].filter(Boolean)),
    ];
    state.settings.detectedModels = mergedModels;
    state.settings.lastProbeStatus = prevProbeMsg;
  }

  state.postsList = postsRes.posts || [];
  state.projects = normalizeProjectsFromServer(projRes.items);
  state.artworks = artRes.artworks || [];
  state.diaries = normalizeDiariesFromServer(diaryRes.items);
  state.friends = normalizeFriendsFromServer(friendsRes.items);
  applyServerAbout(aboutRes.about);

  if (!state.publishReview.loading && initChangesSeq >= state.changesAppliedSeq) {
    state.changesAppliedSeq = initChangesSeq;
    state.publishReview.changes = changesRes.changes || [];
    state.publishReview.counts = changesRes.counts || { all: 0, added: 0, modified: 0, deleted: 0 };
    updatePublishBadgeDom();
  }

  if (!keepSelection || !state.activeProjectId || !state.projects.some((p) => p.id === state.activeProjectId)) {
    state.activeProjectId = state.projects[0]?.id || '';
    state.activeProjectClientId = state.projects[0]?._clientId || '';
  } else {
    state.activeProjectClientId =
      state.projects.find((p) => p.id === state.activeProjectId)?._clientId ||
      state.projects[0]?._clientId ||
      '';
  }
  if (!keepSelection || !state.activeArtworkFile || !state.artworks.some((a) => a.file === state.activeArtworkFile)) {
    state.activeArtworkFile = state.artworks[0]?.file || '';
  }
  if (!keepSelection || !state.activeFriendId || !state.friends.some((f) => f.id === state.activeFriendId)) {
    state.activeFriendId = state.friends[0]?.id || 0;
    state.activeFriendClientId = state.friends[0]?._clientId || '';
  } else {
    state.activeFriendClientId =
      state.friends.find((f) => f.id === state.activeFriendId)?._clientId ||
      state.friends[0]?._clientId ||
      '';
  }

  const targetSlug =
    keepSelection && state.activeSlug && state.postsList.some((p) => p.slug === state.activeSlug)
      ? state.activeSlug
      : state.postsList[0]?.slug || '';

  if (targetSlug) {
    await selectPost(targetSlug);
  } else {
    state.currentPost = null;
    state.activeSlug = '';
  }

  renderAll(true);

  apiFetch('/api/settings/probe-models', {
    json: { llmBackend: state.settings.llmBackend },
  })
    .then((probe) => {
      if (Array.isArray(probe.models) && probe.models.length) {
        state.settings.detectedModels = [
          ...new Set([state.settings.llmModel, ...probe.models].filter(Boolean)),
        ];
      }
      state.settings.lastProbeStatus = probe.message || '';
      if (state.settingsOpen && state.settingsTab === 'llm') renderSettingsModal();
    })
    .catch(() => {});
}

/* ===================================================================
   Background Job Poller
   =================================================================== */
function watchBackgroundJob(job) {
  if (!job?.id) return;
  state.watchedJobs.add(job.id);
  state.rightOpen = true;
  renderThemeAndShell();
  addLog(`任务开始: ${job.title}`);
  if (!jobPollTimer) {
    jobPollTimer = setInterval(pollWatchedJobs, 950);
  }
}

async function pollWatchedJobs() {
  if (state.watchedJobs.size === 0) {
    clearInterval(jobPollTimer);
    jobPollTimer = null;
    return;
  }
  for (const jobId of [...state.watchedJobs]) {
    try {
      const { job } = await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}`);
      const prevIdx = state.seenJobLogCounts[jobId] || 0;
      const logs = Array.isArray(job.logs) ? job.logs : [];
      for (let i = prevIdx; i < logs.length; i += 1) {
        const line = typeof logs[i] === 'string' ? logs[i] : logs[i]?.message || '';
        if (line) addLog(line);
      }
      state.seenJobLogCounts[jobId] = logs.length;

      if (job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled') {
        state.watchedJobs.delete(jobId);
        if (job.status === 'succeeded') {
          showToast(`已完成：${job.title}`);
          await refreshCleanWorkspaceSlices();
        } else {
          const errMsg = job.error || '执行异常';
          addLog(`任务失败 (${job.title}): ${errMsg}`);
          showToast(`任务失败：${errMsg}`);
          await refreshPublishBadgeSilently();
        }
      }
    } catch {
      state.watchedJobs.delete(jobId);
    }
  }
}

/* ===================================================================
   Floating Node Popover (Math / Card / Link / Image / Rich Block)
   =================================================================== */
function closeNodePopover() {
  if (state.activeNodeEl) {
    state.activeNodeEl.classList.remove('is-active-node');
    state.activeNodeEl = null;
  }
  document.getElementById('nodePopover')?.classList.add('hidden');
}

function positionPopoverNearElement(el) {
  const pop = document.getElementById('nodePopover');
  if (!pop || !el) return;
  const r = el.getBoundingClientRect();
  const w = Number.parseInt(pop.style.width, 10) || 390;
  const top =
    r.bottom + 8 + 230 > window.innerHeight ? Math.max(52, r.top - 205) : Math.max(52, r.bottom + 8);
  const left = Math.min(window.innerWidth - w - 16, Math.max(12, r.left));
  pop.style.top = `${top}px`;
  pop.style.left = `${left}px`;
}

function openNodePopover(nodeEl) {
  closeCaretMenu();
  if (state.activeNodeEl) state.activeNodeEl.classList.remove('is-active-node');
  state.activeNodeEl = nodeEl;
  nodeEl.classList.add('is-active-node');

  const pop = document.getElementById('nodePopover');
  const kind = nodeEl.dataset.wysNode;

  if (kind === 'math-inline' || kind === 'math-block') {
    const tex = nodeEl.dataset.latex || '';
    const isBlock = kind === 'math-block';
    pop.style.width = isBlock ? '436px' : '380px';
    pop.innerHTML = `
      <div class="np-head">
        <span>${isBlock ? '多行公式块（回车换行 · ⌘↩ 完成）' : '行内公式'}</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="quiet-link-btn" data-action="toggle-math-display">${isBlock ? '转为行内' : '转为独立块'}</button>
          <button type="button" class="quiet-link-btn" data-action="remove-active-node" style="color:var(--bad);">删除</button>
          <button type="button" class="quiet-link-btn" data-action="close-node-pop" style="color:var(--accent);">完成</button>
        </div>
      </div>
      ${
        isBlock
          ? `<textarea id="npMathInput" class="np-textarea" rows="3" spellcheck="false" placeholder="每行一条公式，或使用 \\\\ 换行...">${escapeHtml(tex)}</textarea>`
          : `<input type="text" id="npMathInput" class="np-input" value="${escapeHtml(tex)}" placeholder="输入行内 LaTeX..." />`
      }
      <div class="np-chips">
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\frac{a}{b}">分式</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\sum_{i=1}^{n}">求和</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\int_{a}^{b}">积分</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\equiv">≡</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\pmod p">pmod</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\mathbb{F}_p">𝔽ₚ</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}">多行对齐</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}">矩阵</button>
      </div>`;
    pop.classList.remove('hidden');
    positionPopoverNearElement(nodeEl);
    const inp = document.getElementById('npMathInput');
    if (isBlock) autoGrow(inp, 76);
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
    return;
  }

  if (kind === 'rich-block') {
    const rawMd = nodeEl.dataset.rawMd || '';
    const label = nodeEl.dataset.label || '结构块';
    pop.style.width = '460px';
    pop.innerHTML = `
      <div class="np-head">
        <span>${escapeHtml(label)}（⌘↩ 完成）</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="quiet-link-btn" data-action="remove-active-node" style="color:var(--bad);">删除</button>
          <button type="button" class="quiet-link-btn" data-action="close-node-pop" style="color:var(--accent);">完成</button>
        </div>
      </div>
      <textarea id="npRichMdInput" class="np-textarea" rows="5" spellcheck="false">${escapeHtml(rawMd)}</textarea>`;
    pop.classList.remove('hidden');
    positionPopoverNearElement(nodeEl);
    const inp = document.getElementById('npRichMdInput');
    autoGrow(inp, 100);
    inp.focus();
    return;
  }

  pop.style.width = '380px';

  if (kind === 'card') {
    const cKind = nodeEl.dataset.kind || 'site';
    const val = nodeEl.dataset.val || '';
    pop.innerHTML = `
      <div class="np-head">
        <div class="seg">
          <button type="button" class="${cKind === 'site' ? 'on' : ''}" data-action="set-card-kind" data-ck="site">::site</button>
          <button type="button" class="${cKind === 'x' ? 'on' : ''}" data-action="set-card-kind" data-ck="x">::x</button>
          <button type="button" class="${cKind === 'tg' ? 'on' : ''}" data-action="set-card-kind" data-ck="tg">::tg</button>
          <button type="button" class="${cKind === 'github' ? 'on' : ''}" data-action="set-card-kind" data-ck="github">::github</button>
        </div>
        <button type="button" class="quiet-link-btn" data-action="remove-active-node" style="color:var(--bad);">删除</button>
      </div>
      <input type="text" id="npCardInput" class="np-input" value="${escapeHtml(val)}" placeholder="${cKind === 'github' ? 'owner/repo' : 'https://...'}" />`;
    pop.classList.remove('hidden');
    positionPopoverNearElement(nodeEl);
    const inp = document.getElementById('npCardInput');
    inp.focus();
    inp.select();
    return;
  }

  if (kind === 'link') {
    const href = nodeEl.dataset.href || nodeEl.getAttribute('href') || '';
    const text = nodeEl.textContent || '';
    pop.innerHTML = `
      <div class="np-head">
        <span>编辑链接</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="quiet-link-btn" data-action="convert-link-to-card" style="color:var(--accent);">转为嵌入卡片</button>
          <button type="button" class="quiet-link-btn" data-action="close-node-pop">完成</button>
        </div>
      </div>
      <input type="text" id="npLinkText" class="np-input" style="font-family:var(--sans);" value="${escapeHtml(text)}" placeholder="显示文字" />
      <input type="text" id="npLinkHref" class="np-input" value="${escapeHtml(href)}" placeholder="https://..." />`;
    pop.classList.remove('hidden');
    positionPopoverNearElement(nodeEl);
    document.getElementById('npLinkHref')?.focus();
    return;
  }

  if (kind === 'image') {
    const src = nodeEl.dataset.src || '';
    const alt = nodeEl.dataset.alt || '';
    pop.innerHTML = `
      <div class="np-head">
        <span>图片属性</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="quiet-link-btn" data-action="replace-node-img" style="color:var(--accent);">上传替换图片</button>
          <button type="button" class="quiet-link-btn" data-action="remove-active-node" style="color:var(--bad);">删除</button>
        </div>
      </div>
      <input type="text" id="npImgAlt" class="np-input" style="font-family:var(--sans);" value="${escapeHtml(alt)}" placeholder="图片说明" />
      <input type="text" id="npImgSrc" class="np-input" value="${escapeHtml(src)}" placeholder="图片 URL" />`;
    pop.classList.remove('hidden');
    positionPopoverNearElement(nodeEl);
  }
}

/* ===================================================================
   WYSIWYG Typing Shortcuts (# Heading, :: Card Menu, $$ Equation)
   =================================================================== */
function checkWysTypingShortcuts() {
  if (isComposing) return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
  const range = sel.getRangeAt(0);
  const node = range.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) return;

  const textBefore = node.nodeValue.slice(0, range.startOffset);
  const blockEl = node.parentElement?.closest(
    '#wysSurface > p, #wysSurface > h1, #wysSurface > h2, #wysSurface > h3, #wysSurface > h4, #wysSurface > h5, #wysSurface > h6'
  );

  if (blockEl && blockEl.tagName === 'P' && node === blockEl.firstChild) {
    const hm = textBefore.match(/^(#{1,6})\s$/);
    if (hm) {
      const lvl = hm[1].length;
      const h = document.createElement(`h${lvl}`);
      h.contentEditable = 'true';
      h.dataset.wysEdited = '1';
      node.nodeValue = node.nodeValue.slice(hm[0].length);
      while (blockEl.firstChild) h.appendChild(blockEl.firstChild);
      blockEl.replaceWith(h);
      const nr = document.createRange();
      nr.setStart(h.firstChild || h, 0);
      nr.collapse(true);
      sel.removeAllRanges();
      sel.addRange(nr);
      state.wysMutated = true;
      syncWysToState();
      return;
    }
  }

  const mathM = textBefore.match(/(?:^|\s)(\$\$|￥￥)$/);
  if (mathM && blockEl) {
    const tokLen = mathM[1].length;
    const startOff = range.startOffset - tokLen;
    const fullLine = blockEl.textContent.trim();
    node.nodeValue = node.nodeValue.slice(0, startOff) + node.nodeValue.slice(range.startOffset);
    state.wysMutated = true;

    if (fullLine === '$$' || fullLine === '￥￥') {
      const mathBlock = document.createElement('div');
      mathBlock.className = 'wys-math-block';
      mathBlock.contentEditable = 'false';
      mathBlock.dataset.wysNode = 'math-block';
      mathBlock.dataset.wysEdited = '1';
      mathBlock.dataset.latex = '';
      mathBlock.innerHTML = renderLatexToHtml('', true);
      blockEl.replaceWith(mathBlock);
      syncWysToState();
      openNodePopover(mathBlock);
    } else {
      blockEl.dataset.wysEdited = '1';
      const span = document.createElement('span');
      span.className = 'wys-math-inline';
      span.contentEditable = 'false';
      span.dataset.wysNode = 'math-inline';
      span.dataset.latex = '';
      span.innerHTML = renderLatexToHtml('', false);
      const afterText = node.splitText(startOff);
      node.parentNode.insertBefore(span, afterText);
      syncWysToState();
      openNodePopover(span);
    }
    return;
  }

  const dirM = textBefore.match(/(?:^|\s)(::|：：|:：|：:)([a-zA-Z]*)$/);
  if (dirM) {
    const query = (dirM[2] || '').toLowerCase();
    const tokLen = dirM[1].length + dirM[2].length;
    const items = DIRECTIVES.filter(
      (d) => !query || d.key.includes(query) || d.syntax.includes(query)
    );
    if (items.length) {
      const rect = range.getBoundingClientRect();
      state.caretMenu = {
        open: true,
        items,
        selectedIdx: 0,
        textNode: node,
        triggerOffset: range.startOffset - tokLen,
        endOffset: range.startOffset,
      };
      const menu = document.getElementById('caretMenu');
      menu.style.top = `${Math.min(window.innerHeight - 260, Math.max(52, rect.bottom + 6))}px`;
      menu.style.left = `${Math.min(window.innerWidth - 304, Math.max(12, rect.left))}px`;
      menu.classList.remove('hidden');
      renderCaretMenuList();
      return;
    }
  }

  closeCaretMenu();
}

function closeCaretMenu() {
  state.caretMenu.open = false;
  document.getElementById('caretMenu')?.classList.add('hidden');
}

function renderCaretMenuList() {
  const el = document.getElementById('caretMenuList');
  if (!el) return;
  el.innerHTML = state.caretMenu.items
    .map(
      (item, idx) => `
      <button type="button" class="cmenu-item ${idx === state.caretMenu.selectedIdx ? 'active' : ''}" data-action="pick-directive" data-didx="${idx}">
        <span class="cmenu-syntax">${escapeHtml(item.syntax)}</span>
        <span class="cmenu-desc">${escapeHtml(item.label)}</span>
      </button>`
    )
    .join('');
}

function insertRenderedDirectiveFromMenu(idx) {
  const cm = state.caretMenu;
  const item = cm.items[idx];
  if (!item) return;

  let anchorBlock = null;
  if (cm.textNode && cm.textNode.parentNode) {
    anchorBlock = cm.textNode.parentElement?.closest('#wysSurface > *');
    if (anchorBlock) anchorBlock.dataset.wysEdited = '1';
    cm.textNode.nodeValue =
      cm.textNode.nodeValue.slice(0, cm.triggerOffset) + cm.textNode.nodeValue.slice(cm.endOffset);
  }
  closeCaretMenu();

  const surface = document.getElementById('wysSurface');
  let insertedEl;
  if (item.isCallout) {
    insertedEl = document.createElement('div');
    insertedEl.className = `mz-admonition${item.kind === 'warning' ? ' warn' : ''}`;
    insertedEl.dataset.wysBlock = 'callout';
    insertedEl.dataset.wysEdited = '1';
    insertedEl.dataset.kind = item.kind;
    insertedEl.dataset.hasBracket = '1';
    insertedEl.innerHTML = `<div class="mz-admonition-title" contenteditable="true">${escapeHtml(item.title)}</div><div class="mz-admonition-body" contenteditable="true">输入内容...</div>`;
  } else {
    insertedEl = document.createElement('div');
    insertedEl.className = 'mz-card';
    insertedEl.contentEditable = 'false';
    insertedEl.dataset.wysNode = 'card';
    insertedEl.dataset.wysEdited = '1';
    insertedEl.dataset.rawDirective = item.key;
    insertedEl.dataset.kind = item.key;
    insertedEl.dataset.attr = item.attr;
    insertedEl.dataset.val = item.defaultVal;
    insertedEl.innerHTML = buildCardInnerHtml(item.key, item.defaultVal);
  }

  if (anchorBlock && anchorBlock.textContent.trim() === '') {
    anchorBlock.replaceWith(insertedEl);
  } else if (anchorBlock && anchorBlock.nextSibling) {
    surface.insertBefore(insertedEl, anchorBlock.nextSibling);
  } else {
    surface.appendChild(insertedEl);
  }

  if (!insertedEl.nextElementSibling) {
    const nextP = document.createElement('p');
    nextP.contentEditable = 'true';
    nextP.dataset.wysEdited = '1';
    nextP.dataset.placeholder = '继续输入...';
    surface.appendChild(nextP);
  }

  state.wysMutated = true;
  syncWysToState();
  if (!item.isCallout) openNodePopover(insertedEl);
}

/* ===================================================================
   Tag / TechStack Prefix Autocomplete & Custom YYYY-MM-DD Calendar
   =================================================================== */
function highlightPrefix(text, q) {
  if (!q) return escapeHtml(text);
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return escapeHtml(text);
  return (
    escapeHtml(text.slice(0, idx)) +
    `<span class="tsug-match">${escapeHtml(text.slice(idx, idx + q.length))}</span>` +
    escapeHtml(text.slice(idx + q.length))
  );
}

function closeTagSuggest() {
  state.tagSuggest.open = false;
  document.getElementById('tagSuggestMenu')?.classList.add('hidden');
}

function computeTagSuggestions(targetKind, query) {
  const q = String(query || '').trim().toLowerCase();
  if (targetKind === 'post') {
    const existing = new Set((state.currentPost?.frontmatter?.tags || []).map(resolveTagKey));
    const entries = Object.entries(state.tags)
      .filter(([k]) => !existing.has(k))
      .map(([k, v]) => ({
        key: k,
        label: v.zh,
        sub: k,
        score: !q
          ? 1
          : k.startsWith(q) || v.zh.toLowerCase().startsWith(q)
            ? 0
            : k.includes(q) || v.zh.toLowerCase().includes(q) || (v.aliases || '').toLowerCase().includes(q)
              ? 1
              : 99,
      }))
      .filter((it) => it.score < 99)
      .sort((a, b) => a.score - b.score || a.key.localeCompare(b.key));
    if (q && !entries.some((e) => e.key === q || e.label.toLowerCase() === q)) {
      entries.push({ key: '__create__', raw: query.trim(), label: `＋ 新建「${query.trim()}」`, sub: '回车创建' });
    }
    return entries.slice(0, 8);
  }

  const proj = (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
  const used = new Set((proj?.techStack || []).map((t) => t.toLowerCase()));
  const pool = [...new Set([...KNOWN_TECH_STACK, ...state.projects.flatMap((p) => p.techStack || [])])];
  const entries = pool
    .filter((t) => !used.has(t.toLowerCase()))
    .map((t) => ({
      key: t,
      label: t,
      sub: '技术栈',
      score: !q ? 1 : t.toLowerCase().startsWith(q) ? 0 : t.toLowerCase().includes(q) ? 1 : 99,
    }))
    .filter((it) => it.score < 99)
    .sort((a, b) => a.score - b.score);
  if (q && !entries.some((e) => e.label.toLowerCase() === q)) {
    entries.push({ key: '__create__', raw: query.trim(), label: `＋ 添加「${query.trim()}」`, sub: '回车添加' });
  }
  return entries.slice(0, 8);
}

function renderTagSuggestMenu() {
  const ts = state.tagSuggest;
  const menu = document.getElementById('tagSuggestMenu');
  if (!menu) return;
  if (!ts.open || !ts.items.length || !ts.inputEl) {
    menu.classList.add('hidden');
    return;
  }
  const r = ts.inputEl.getBoundingClientRect();
  menu.style.top = `${Math.min(window.innerHeight - 230, r.bottom + 5)}px`;
  menu.style.left = `${Math.min(window.innerWidth - 248, Math.max(12, r.left))}px`;
  menu.innerHTML = ts.items
    .map(
      (it, idx) => `
      <button type="button" class="tsug-item ${idx === ts.selectedIdx ? 'active' : ''}" data-action="pick-tag-sug" data-sidx="${idx}">
        <span>${it.key === '__create__' ? escapeHtml(it.label) : highlightPrefix(it.label, ts.rawQuery)}</span>
        <span class="mono" style="color:var(--faint);font-size:10.5px;">${escapeHtml(it.sub)}</span>
      </button>`
    )
    .join('');
  menu.classList.remove('hidden');
}

async function ensureTaxonomyTermRegistered(kind, rawInput) {
  const parts = String(rawInput || '').trim().split(/[:：]/);
  const first = (parts[0] || '').trim();
  if (!first) return '';
  const existingKey = kind === 'categories' ? resolveCategoryKey(first) : resolveTagKey(first);
  const registry = kind === 'categories' ? state.categories : state.tags;
  if (registry[existingKey]) return existingKey;

  let cleanKey = first.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!cleanKey || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanKey)) {
    cleanKey = `${kind === 'categories' ? 'cat' : 'tag'}-${Date.now().toString(36).slice(-4)}`;
  }
  const zh = (parts[1] || first).trim();
  const en = (parts[2] || cleanKey).trim();
  const ja = (parts[3] || zh).trim();

  const res = await apiFetch('/api/taxonomy/upsert', {
    json: { kind, key: cleanKey, zh_CN: zh, en, ja },
  });
  applyServerTaxonomy(res.taxonomy);
  refreshPublishBadgeSilently();
  return cleanKey;
}

async function addPostTagsFromInput(raw) {
  const originId = state.currentPost?._clientId;
  if (!originId) return;
  const tokens = String(raw || '').split(/[,，、]+/).map((s) => s.trim()).filter(Boolean);
  for (const tok of tokens) {
    const key = await ensureTaxonomyTermRegistered('tags', tok);
    if (state.currentPost?._clientId !== originId) return;
    if (key && !state.currentPost.frontmatter.tags.includes(key)) {
      state.currentPost.frontmatter.tags.push(key);
    }
  }
  schedulePostSave();
  renderPostEditor(false);
  document.getElementById('tagInlineAdd')?.focus();
}

async function commitPickedTagSuggestion(idx) {
  const ts = state.tagSuggest;
  const item = ts.items[idx];
  if (!item) return;
  const targetKind = ts.targetKind;
  closeTagSuggest();

  if (targetKind === 'post') {
    if (!state.currentPost) return;
    if (item.key === '__create__') {
      await addPostTagsFromInput(item.raw);
    } else {
      if (!state.currentPost.frontmatter.tags.includes(item.key)) {
        state.currentPost.frontmatter.tags.push(item.key);
      }
      schedulePostSave();
      renderPostEditor(false);
      document.getElementById('tagInlineAdd')?.focus();
    }
    return;
  }

  const proj = (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
  if (proj) {
    const val = item.key === '__create__' ? item.raw : item.key;
    if (val && !proj.techStack.includes(val)) proj.techStack.push(val);
    scheduleProjectsSave();
    renderCreateView();
    document.getElementById('projTechAddInput')?.focus();
  }
}

function wireTagAutocompleteInput(inp, targetKind) {
  if (!inp) return;
  const refresh = () => {
    const items = computeTagSuggestions(targetKind, inp.value);
    state.tagSuggest = {
      open: items.length > 0,
      targetKind,
      inputEl: inp,
      items,
      selectedIdx: 0,
      rawQuery: inp.value.trim(),
    };
    renderTagSuggestMenu();
  };
  inp.addEventListener('focus', refresh);
  inp.addEventListener('input', refresh);
  inp.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Backspace' && inp.value === '') {
      e.preventDefault();
      closeTagSuggest();
      if (targetKind === 'post' && state.currentPost?.frontmatter?.tags?.length) {
        state.currentPost.frontmatter.tags.pop();
        schedulePostSave();
        renderPostEditor(false);
        document.getElementById('tagInlineAdd')?.focus();
      } else if (targetKind === 'project') {
        const proj = (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
        if (proj && proj.techStack.length) {
          proj.techStack.pop();
          scheduleProjectsSave();
          renderCreateView();
          document.getElementById('projTechAddInput')?.focus();
        }
      }
      return;
    }
    if (state.tagSuggest.open && state.tagSuggest.items.length) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.tagSuggest.selectedIdx = (state.tagSuggest.selectedIdx + 1) % state.tagSuggest.items.length;
        renderTagSuggestMenu();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.tagSuggest.selectedIdx =
          (state.tagSuggest.selectedIdx - 1 + state.tagSuggest.items.length) % state.tagSuggest.items.length;
        renderTagSuggestMenu();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        if (inp.value.trim() || e.key === 'Enter') {
          e.preventDefault();
          commitPickedTagSuggestion(state.tagSuggest.selectedIdx).catch((err) => showToast(err.message));
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeTagSuggest();
        return;
      }
    }
    if ((e.key === 'Enter' || e.key === ',') && inp.value.trim()) {
      e.preventDefault();
      const val = inp.value.trim();
      inp.value = '';
      if (targetKind === 'post') {
        addPostTagsFromInput(val).catch((err) => showToast(err.message));
      } else {
        const proj = (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
        if (proj && !proj.techStack.includes(val)) {
          proj.techStack.push(val);
          scheduleProjectsSave();
          renderCreateView();
          document.getElementById('projTechAddInput')?.focus();
        }
      }
    }
  });
}

function renderCategoryPopoverList() {
  const q = state.catSuggest.query.trim().toLowerCase();
  const curCat = resolveCategoryKey(state.currentPost?.frontmatter?.category);
  const matches = Object.entries(state.categories)
    .map(([k, v]) => ({
      key: k,
      zh: v.zh,
      score: !q
        ? 1
        : k.startsWith(q) || v.zh.toLowerCase().startsWith(q)
          ? 0
          : k.includes(q) || v.zh.toLowerCase().includes(q)
            ? 1
            : 99,
    }))
    .filter((it) => it.score < 99)
    .sort((a, b) => a.score - b.score);

  if (q && !matches.some((m) => m.key === q || m.zh.toLowerCase() === q)) {
    matches.push({
      key: '__new__',
      raw: state.catSuggest.query.trim(),
      zh: `＋ 新建分类「${state.catSuggest.query.trim()}」`,
    });
  }
  state.catSuggest.matches = matches;
  if (state.catSuggest.selectedIdx >= matches.length) state.catSuggest.selectedIdx = 0;

  document.getElementById('catOptionsList').innerHTML = matches
    .map(
      (m, idx) => `
      <button type="button" class="cat-opt ${idx === state.catSuggest.selectedIdx || curCat === m.key ? 'on' : ''}" data-action="pick-cat" data-cat="${escapeHtml(m.key)}" data-raw="${escapeHtml(m.raw || '')}">
        <span>${m.key === '__new__' ? escapeHtml(m.zh) : highlightPrefix(m.zh, q)}</span>
        <span class="mono" style="color:var(--faint);">${m.key === '__new__' ? '回车' : highlightPrefix(m.key, q)}</span>
      </button>`
    )
    .join('');
}

/* Custom Theme-Adapted YYYY-MM-DD Date Picker */
function getYmdTargetValue(targetKind) {
  if (targetKind === 'post') return state.currentPost?.frontmatter?.published || todayIsoDate();
  if (targetKind === 'project') {
    return (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId))?.startDate || todayIsoDate();
  }
  if (targetKind === 'artwork') {
    return state.artworks.find((x) => x.file === state.activeArtworkFile)?.publishedAt || todayIsoDate();
  }
  return todayIsoDate();
}

function applyYmdTargetValue(targetKind, ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return;
  if (targetKind === 'post' && state.currentPost) {
    state.currentPost.frontmatter.published = ymd;
    schedulePostSave();
    renderPostEditor(false);
  } else if (targetKind === 'project') {
    const proj = (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
    if (proj) {
      proj.startDate = ymd;
      scheduleProjectsSave();
      renderCreateView();
    }
  } else if (targetKind === 'artwork') {
    const art = state.artworks.find((x) => x.file === state.activeArtworkFile);
    if (art) {
      art.publishedAt = ymd;
      art._metaDirty = true;
      scheduleArtworkSave(art);
      renderCreateView();
    }
  }
}

function closeYmdPicker() {
  if (state.ymdPicker.triggerEl) state.ymdPicker.triggerEl.classList.remove('is-open');
  state.ymdPicker.open = false;
  state.ymdPicker.triggerEl = null;
  document.getElementById('datePickerPopover')?.classList.add('hidden');
}

function openYmdPicker(triggerEl, targetKind) {
  const cur = getYmdTargetValue(targetKind);
  const [yStr, mStr] = cur.split('-');
  const now = new Date();
  const year = Number(yStr) || now.getFullYear();
  const month = Number(mStr) || now.getMonth() + 1;
  if (state.ymdPicker.triggerEl) state.ymdPicker.triggerEl.classList.remove('is-open');
  triggerEl.classList.add('is-open');
  state.ymdPicker = { open: true, targetKind, value: cur, viewYear: year, viewMonth: month, triggerEl };

  const pop = document.getElementById('datePickerPopover');
  const r = triggerEl.getBoundingClientRect();
  pop.style.top = `${Math.min(window.innerHeight - 310, r.bottom + 6)}px`;
  pop.style.left = `${Math.min(window.innerWidth - 278, Math.max(12, r.left))}px`;
  pop.classList.remove('hidden');
  renderYmdPopover();
}

function renderYmdPopover() {
  const pk = state.ymdPicker;
  const pop = document.getElementById('datePickerPopover');
  if (!pop) return;
  const y = pk.viewYear;
  const m = pk.viewMonth;
  const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(y, m, 0).getDate();
  const prevMonthDays = new Date(y, m - 1, 0).getDate();
  const todayStr = todayIsoDate();

  const fmt = (yy, mm, dd) => {
    const dObj = new Date(yy, mm - 1, dd);
    return `${dObj.getFullYear()}-${String(dObj.getMonth() + 1).padStart(2, '0')}-${String(dObj.getDate()).padStart(2, '0')}`;
  };

  const cells = [];
  for (let i = firstDow - 1; i >= 0; i -= 1) {
    const d = prevMonthDays - i;
    cells.push(`<button type="button" class="ymd-day other-month" data-action="pick-ymd-day" data-ymd="${fmt(y, m - 1, d)}">${d}</button>`);
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    const iso = fmt(y, m, d);
    const cls = ['ymd-day', iso === todayStr ? 'is-today' : '', iso === pk.value ? 'is-selected' : '']
      .filter(Boolean)
      .join(' ');
    cells.push(`<button type="button" class="${cls}" data-action="pick-ymd-day" data-ymd="${iso}">${d}</button>`);
  }
  while (cells.length % 7 !== 0) {
    const nextD = cells.length - (firstDow + daysInMonth) + 1;
    cells.push(`<button type="button" class="ymd-day other-month" data-action="pick-ymd-day" data-ymd="${fmt(y, m + 1, nextD)}">${nextD}</button>`);
  }

  pop.innerHTML = `
    <div class="ymd-top-inp-row">
      <input type="text" id="ymdDirectInput" class="ymd-direct-inp" value="${escapeHtml(pk.value)}" placeholder="YYYY-MM-DD" maxlength="10" />
      <button type="button" class="btn-mini" data-action="pick-ymd-today" style="height:26px;">今天</button>
    </div>
    <div class="ymd-nav">
      <div class="ymd-nav-btns">
        <button type="button" class="ymd-nav-btn" data-action="ymd-step" data-dy="-1" data-dm="0" title="上一年">«</button>
        <button type="button" class="ymd-nav-btn" data-action="ymd-step" data-dy="0" data-dm="-1" title="上一月">‹</button>
      </div>
      <span class="mono">${y}-${String(m).padStart(2, '0')}</span>
      <div class="ymd-nav-btns">
        <button type="button" class="ymd-nav-btn" data-action="ymd-step" data-dy="0" data-dm="1" title="下一月">›</button>
        <button type="button" class="ymd-nav-btn" data-action="ymd-step" data-dy="1" data-dm="0" title="下一年">»</button>
      </div>
    </div>
    <div class="ymd-weekdays"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
    <div class="ymd-days">${cells.join('')}</div>`;
}

/* ===================================================================
   View Renderers
   =================================================================== */
function renderThemeAndShell() {
  document.documentElement.setAttribute('data-palette', state.palette);
  document.documentElement.setAttribute('data-mode', state.theme);
  document.getElementById('palCoolBtn')?.classList.toggle('on', state.palette === 'cool');
  document.getElementById('palWarmBtn')?.classList.toggle('on', state.palette === 'warm');
  const themeBtn = document.getElementById('themeToggleBtn');
  if (themeBtn) themeBtn.textContent = state.theme === 'dark' ? '深色' : '浅色';

  const ws = document.getElementById('workspaceGrid');
  ws?.classList.toggle('left-collapsed', state.leftCollapsed);
  ws?.classList.toggle('right-open', state.rightOpen);
  document.getElementById('toggleLeftBtn')?.classList.toggle('on', !state.leftCollapsed);
  document.getElementById('toggleRightBtn')?.classList.toggle('on', state.rightOpen);

  const storageEl = document.getElementById('storageReadout');
  if (storageEl) {
    storageEl.innerHTML = state.settings.r2Enabled
      ? `<span class="sd ok" style="margin-right:5px;"></span>R2`
      : `<span class="sd wait" style="margin-right:5px;"></span>本地图片`;
  }

  const prevEl = document.getElementById('previewReadout');
  const stopBtn = document.getElementById('stopPreviewBtn');
  if (prevEl) {
    prevEl.innerHTML = state.previewStatus?.running
      ? `<span class="sd ok" style="margin-right:5px;"></span>预览运行中 :${state.previewStatus.port || state.settings.previewPort}`
      : '预览休眠';
  }
  stopBtn?.classList.toggle('hidden', !state.previewStatus?.running);
}

function renderSectionNav() {
  document.querySelectorAll('#sectionSwitch button').forEach((b) => {
    b.classList.toggle('on', b.dataset.sec === state.section);
  });

  const subNav = document.getElementById('sideSubNav');
  const listTools = document.getElementById('sideListTools');
  const filterStrip = document.getElementById('postFilterStrip');
  document.getElementById('rawToggleBtn')?.classList.toggle('hidden', state.section !== 'posts');
  filterStrip?.classList.toggle('hidden', state.section !== 'posts');

  // Hide top prep button on non-translatable views (artworks & friends)
  const noPrepApplicable =
    (state.section === 'create' && state.createTab === 'artworks') ||
    (state.section === 'pages' && state.pagesTab === 'friends');
  document.getElementById('prepActionBtn')?.classList.toggle('hidden', noPrepApplicable);

  if (state.section === 'create') {
    subNav.classList.remove('hidden');
    subNav.innerHTML = `
      <button type="button" class="sub-pill ${state.createTab === 'projects' ? 'on' : ''}" data-action="set-create-tab" data-ctab="projects">项目 (${state.projects.length})</button>
      <button type="button" class="sub-pill ${state.createTab === 'artworks' ? 'on' : ''}" data-action="set-create-tab" data-ctab="artworks">画廊 (${state.artworks.length})</button>`;
    listTools.classList.remove('hidden');
  } else if (state.section === 'pages') {
    subNav.classList.remove('hidden');
    subNav.innerHTML = `
      <button type="button" class="sub-pill ${state.pagesTab === 'friends' ? 'on' : ''}" data-action="set-pages-tab" data-ptab="friends">友链 (${state.friends.length})</button>
      <button type="button" class="sub-pill ${state.pagesTab === 'about' ? 'on' : ''}" data-action="set-pages-tab" data-ptab="about">关于</button>`;
    listTools.classList.toggle('hidden', state.pagesTab === 'about');
  } else if (state.section === 'posts') {
    subNav.classList.add('hidden');
    listTools.classList.remove('hidden');
  } else {
    subNav.classList.add('hidden');
    listTools.classList.add('hidden');
  }

  document.getElementById('viewPosts')?.classList.toggle('hidden', state.section !== 'posts');
  document.getElementById('viewCreate')?.classList.toggle('hidden', state.section !== 'create');
  document.getElementById('viewDiary')?.classList.toggle('hidden', state.section !== 'diary');
  document.getElementById('viewPages')?.classList.toggle('hidden', state.section !== 'pages');

  const titles = { posts: '文章', create: '创作', diary: '动态', pages: '页面' };
  document.getElementById('crumbSection').textContent = titles[state.section] || '文章';
}

function getConfiguredPostLocaleSpecs() {
  const rawList = Array.isArray(state.settings.transLangs) ? state.settings.transLangs : ['en', 'ja'];
  const specs = [];
  const seen = new Set();
  for (const raw of rawList) {
    const norm = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    if (!norm) continue;
    let key = norm;
    let badge = norm.toUpperCase();
    if (norm === 'ja' || norm === 'jp' || norm === 'ja-jp') {
      key = 'ja';
      badge = 'JA';
    } else if (norm === 'en' || norm.startsWith('en-')) {
      key = 'en';
      badge = 'EN';
    } else if (norm === 'zh-tw' || norm === 'tw') {
      key = 'zh-tw';
      badge = 'TW';
    }
    if (!seen.has(key)) {
      seen.add(key);
      specs.push({ key, statusKey: key === 'zh-tw' ? 'zh_TW' : key, badge });
    }
  }
  return specs;
}

function isPostLocaleSynced(post, spec) {
  const ts = post.translationStatus || {};
  return ts[spec.key] === 'synced' || ts[spec.statusKey] === 'synced';
}

function renderLeftList() {
  const box = document.getElementById('leftItemList');
  if (!box) return;
  const q = state.search.trim().toLowerCase();

  if (state.section === 'posts') {
    const langSpecs = getConfiguredPostLocaleSpecs();
    const items = state.postsList.filter((p) => {
      const allSynced = langSpecs.every((sp) => isPostLocaleSynced(p, sp));
      if (state.filter === 'draft' && !p.draft) return false;
      if (state.filter === 'stale' && (langSpecs.length === 0 || allSynced)) return false;
      return !q || (p.title || '').toLowerCase().includes(q) || p.slug.toLowerCase().includes(q);
    });
    box.innerHTML = items
      .map((p) => {
        const allSynced = langSpecs.every((sp) => isPostLocaleSynced(p, sp));
        const dot = p.draft || !allSynced ? 'wait' : 'ok';
        const catKey = resolveCategoryKey(p.category);
        const catName = state.categories[catKey]?.zh || p.category || '未分类';
        const chipsHtml = langSpecs
          .map(
            (sp) =>
              `<span class="loc-chip ${isPostLocaleSynced(p, sp) ? 'ok' : 'stale'}">${escapeHtml(sp.badge)}</span>`
          )
          .join('');
        return `
          <button type="button" class="tree-item ${p.slug === state.activeSlug ? 'on' : ''}" data-action="select-post" data-slug="${escapeHtml(p.slug)}">
            <div class="tree-col">
              <div class="tree-item-top"><span class="sd ${dot}"></span><span class="tree-title">${escapeHtml(p.title || p.slug)}</span>${p.publishExclude ? '<span class="tree-lock-tag">不发</span>' : ''}</div>
              <div class="tree-sub" style="padding-left:13px;">
                <span>${escapeHtml(catName)}</span><span>·</span><span class="mono">${escapeHtml(p.published || '')}</span>
                ${chipsHtml ? `<span class="locale-mini">${chipsHtml}</span>` : ''}
              </div>
            </div>
          </button>`;
      })
      .join('');
    return;
  }

  if (state.section === 'create' && state.createTab === 'projects') {
    const items = state.projects.filter(
      (p) => !q || (p.title || '').toLowerCase().includes(q) || (p.id || '').toLowerCase().includes(q)
    );
    box.innerHTML = items
      .map((p) => {
        const thumb = resolveDisplayImageUrl(p.image, 'project', p.title) || makeFallbackThumbUri('project', p.title, p.category);
        const isOn = state.activeProjectClientId
          ? p._clientId === state.activeProjectClientId
          : p.id === state.activeProjectId;
        return `
          <button type="button" class="tree-item ${isOn ? 'on' : ''}" data-action="select-project" data-id="${escapeHtml(p.id)}" data-cid="${escapeHtml(p._clientId || '')}">
            <img class="tree-thumb" src="${escapeHtml(thumb)}" alt="" />
            <div class="tree-col">
              <div class="tree-item-top"><span class="tree-title">${escapeHtml(p.title || p.id)}</span></div>
              <div class="tree-sub"><span>${escapeHtml(p.category || 'other')}</span><span>·</span><span class="mono">${escapeHtml(p.startDate || '')}</span></div>
            </div>
          </button>`;
      })
      .join('');
    return;
  }

  if (state.section === 'create' && state.createTab === 'artworks') {
    const items = state.artworks.filter(
      (a) => !q || (a.title || '').toLowerCase().includes(q) || a.file.toLowerCase().includes(q)
    );
    box.innerHTML = items
      .map(
        (a) => `
        <button type="button" class="tree-item ${a.file === state.activeArtworkFile ? 'on' : ''}" data-action="select-artwork" data-file="${escapeHtml(a.file)}">
          <img class="tree-thumb" src="${escapeHtml(a.previewUrl || makeFallbackThumbUri('artwork', a.title, a.publishedAt))}" alt="" />
          <div class="tree-col">
            <div class="tree-item-top"><span class="tree-title">${escapeHtml(a.title)}</span></div>
            <div class="tree-sub"><span class="mono">${escapeHtml(a.publishedAt)}</span><span>·</span><span>${a.hidden ? '隐藏' : '公开'}</span></div>
          </div>
        </button>`
      )
      .join('');
    return;
  }

  if (state.section === 'pages' && state.pagesTab === 'friends') {
    const items = state.friends.filter((f) => !q || (f.title || '').toLowerCase().includes(q));
    box.innerHTML = items
      .map((f) => {
        const av = resolveDisplayImageUrl(f.imgurl, 'friend', f.title) || makeFallbackThumbUri('friend', f.title, '');
        const isOn = state.activeFriendClientId
          ? f._clientId === state.activeFriendClientId
          : f.id === state.activeFriendId;
        return `
          <button type="button" class="tree-item ${isOn ? 'on' : ''}" data-action="select-friend" data-id="${f.id}" data-cid="${escapeHtml(f._clientId || '')}">
            <img class="tree-thumb round" src="${escapeHtml(av)}" alt="" />
            <div class="tree-col">
              <div class="tree-item-top"><span class="tree-title">${escapeHtml(f.title)}</span></div>
              <div class="tree-sub"><span class="mono">${escapeHtml(String(f.siteurl || '').replace(/^https?:\/\//, ''))}</span></div>
            </div>
          </button>`;
      })
      .join('');
    return;
  }

  if (state.section === 'diary') {
    box.innerHTML = state.diaries
      .map(
        (d) => `
        <div class="tree-item">
          <div class="tree-col">
            <div class="tree-title">${escapeHtml(String(d.content || '').split('\n')[0] || '动态')}</div>
            <div class="tree-sub"><span class="mono">${escapeHtml(String(d.date || '').slice(0, 16).replace('T', ' '))}</span></div>
          </div>
        </div>`
      )
      .join('');
    return;
  }

  box.innerHTML = '';
}

function renderPostCoverSlot() {
  const slot = document.getElementById('postCoverSlot');
  const post = state.currentPost;
  if (!slot || !post) return;
  const isSource = state.activeLocale === 'zh';
  const imgUrl = post.frontmatter.image || '';
  if (imgUrl) {
    const src = resolveDisplayImageUrl(imgUrl, 'post', post.frontmatter.title || post.slug);
    slot.innerHTML = `
      <div class="hero-cover-wrap">
        <img class="hero-cover-img" id="postHeroImg" src="${escapeHtml(src)}" alt="封面预览" />
        ${
          isSource
            ? `<div class="hero-cover-actions">
                <button type="button" class="cover-overlay-btn" data-action="upload-post-cover">上传新封面</button>
                <button type="button" class="cover-overlay-btn" data-action="toggle-cover-url">修改地址</button>
                <button type="button" class="cover-overlay-btn" data-action="remove-post-cover">移除</button>
              </div>`
            : ''
        }
      </div>
      ${
        isSource && state.showCoverUrlBar
          ? `<div class="cover-url-bar">
              <input type="text" id="postCoverUrlInp" class="quiet-input mono" value="${escapeHtml(imgUrl)}" placeholder="输入图片 URL..." />
              <button type="button" class="btn-mini" data-action="toggle-cover-url">收起</button>
            </div>`
          : ''
      }`;
    const heroImg = document.getElementById('postHeroImg');
    if (heroImg) {
      heroImg.onerror = () => {
        heroImg.onerror = null;
        heroImg.src = makeFallbackThumbUri('post', post.frontmatter.title || post.slug, imgUrl);
      };
    }
  } else if (isSource) {
    slot.innerHTML = `
      <div class="add-cover-strip">
        <button type="button" class="quiet-link-btn" data-action="upload-post-cover">＋ 添加封面图</button>
        <button type="button" class="quiet-link-btn" data-action="add-cover-by-url">粘贴封面链接</button>
      </div>
      ${
        state.showCoverUrlBar
          ? `<div class="cover-url-bar" style="margin-bottom:10px;">
              <input type="text" id="postCoverUrlInp" class="quiet-input mono" value="" placeholder="粘贴封面图片 URL..." />
              <button type="button" class="btn-mini" data-action="toggle-cover-url">收起</button>
            </div>`
          : ''
      }`;
  } else {
    slot.innerHTML = '';
  }
}

function getPostEditorLocaleTabSpecs(post) {
  const specs = getConfiguredPostLocaleSpecs();
  const seen = new Set(specs.map((s) => s.key));
  const extraKeys = [
    ...Object.keys(post?.variants || {}).filter((k) => post.variants[k]?.exists),
    ...(state.activeLocale && state.activeLocale !== 'zh' ? [state.activeLocale] : []),
  ];
  for (const raw of extraKeys) {
    const k = normalizeUiPostLocale(raw);
    if (!k || k === 'zh' || seen.has(k)) continue;
    seen.add(k);
    specs.push({
      key: k,
      statusKey: k === 'zh-tw' ? 'zh_TW' : k,
      badge: k === 'zh-tw' ? 'TW' : k.toUpperCase(),
    });
  }
  return specs;
}

function renderPostLocaleIndicators() {
  const post = state.currentPost;
  if (!post) return;
  const tabsBox = document.getElementById('localeTabs');
  if (tabsBox) {
    const tabSpecs = getPostEditorLocaleTabSpecs(post);
    const labelFor = (k, badge) => (k === 'zh-tw' ? '繁中' : badge);
    const variantBtns = tabSpecs
      .map((sp) => {
        const ok = post.variants?.[sp.key]?.status === 'synced';
        const isOn = state.activeLocale === sp.key;
        return `<button type="button" class="${isOn ? 'on' : ''}" data-action="set-locale" data-loc="${escapeHtml(sp.key)}">${escapeHtml(labelFor(sp.key, sp.badge))} <span>${ok ? '✓' : '●'}</span></button>`;
      })
      .join('');
    tabsBox.innerHTML = `<button type="button" class="${state.activeLocale === 'zh' ? 'on' : ''}" data-action="set-locale" data-loc="zh">中文</button>${variantBtns}`;
  }
  document.getElementById('retranslateOneBtn')?.classList.toggle('hidden', state.activeLocale === 'zh');
}

function renderPostEditor(rebuildBody = true) {
  const post = state.currentPost;
  const emptyHint = document.getElementById('postEmptyHint');
  const editorWrap = document.getElementById('postEditorWrap');
  if (!post) {
    emptyHint?.classList.remove('hidden');
    editorWrap?.classList.add('hidden');
    return;
  }
  emptyHint?.classList.add('hidden');
  editorWrap?.classList.remove('hidden');

  const doc = activeDocFields();
  const fm = post.frontmatter;
  const isSource = state.activeLocale === 'zh';

  if (state.section === 'posts') {
    document.getElementById('crumbLeaf').textContent = isSource
      ? `${post.slug}.md`
      : `${post.slug}.${state.activeLocale}.md`;
  }

  renderPostCoverSlot();

  const badge = document.getElementById('draftToggleBtn');
  badge.className = `status-badge ${fm.draft || fm.publishExclude ? 'is-draft' : 'is-live'}`;
  badge.disabled = !isSource;
  badge.style.opacity = isSource ? '1' : '0.65';
  document.getElementById('draftDot').className = `sd ${fm.draft || fm.publishExclude ? 'wait' : 'ok'}`;
  document.getElementById('draftLabel').textContent = fm.publishExclude
    ? '锁定不发'
    : fm.draft
      ? '草稿'
      : '已发布';

  document.querySelectorAll('#localeTabs button').forEach((b) => {
    b.classList.toggle('on', b.dataset.loc === state.activeLocale);
  });
  renderPostLocaleIndicators();

  document.getElementById('sourceOnlyProps')?.classList.toggle('hidden', !isSource);
  document.getElementById('metaModeBtn').classList.toggle('on', state.yamlMode);
  document.getElementById('metaFormWrap').classList.toggle('hidden', state.yamlMode);
  document.getElementById('metaYamlWrap').classList.toggle('hidden', !state.yamlMode);

  if (state.yamlMode) {
    const yEl = document.getElementById('yamlTextarea');
    yEl.value = [
      '---',
      `title: '${doc.title || ''}'`,
      `published: ${fm.published}`,
      fm.updated ? `updated: ${fm.updated}` : null,
      `description: '${doc.description || ''}'`,
      isSource && fm.permalink ? `permalink: '${fm.permalink}'` : null,
      `image: '${fm.image || ''}'`,
      `category: '${fm.category || ''}'`,
      `tags: [${(fm.tags || []).map((t) => `'${t}'`).join(', ')}]`,
      `draft: ${Boolean(fm.draft || fm.publishExclude)}`,
      fm.publishExclude ? 'publishExclude: true' : null,
      !isSource ? `lang: '${state.activeLocale}'` : null,
      '---',
    ]
      .filter(Boolean)
      .join('\n');
    autoGrow(yEl, 150);
  } else {
    const titleEl = document.getElementById('titleInput');
    if (document.activeElement !== titleEl) titleEl.value = doc.title || '';
    autoGrow(titleEl, 32);

    const descEl = document.getElementById('descInput');
    if (document.activeElement !== descEl) descEl.value = doc.description || '';
    autoGrow(descEl, 38);
    document.getElementById('descCountText').textContent = `${(doc.description || '').length} 字`;

    const catKey = resolveCategoryKey(fm.category);
    document.getElementById('catDisplayText').textContent =
      state.categories[catKey]?.zh || fm.category || '选择分类';

    const slugEl = document.getElementById('slugInput');
    if (document.activeElement !== slugEl) {
      slugEl.value = post.isNewUnsaved ? post.slug : fm.permalink || post.slug;
    }

    document.getElementById('postDateText').textContent = fm.published || todayIsoDate();
    document.getElementById('pinnedCheck').checked = Boolean(fm.pinned);
    document.getElementById('encryptedCheck').checked = Boolean(fm.encrypted);
    const pubExEl = document.getElementById('publishExcludeCheck');
    if (pubExEl) pubExEl.checked = Boolean(fm.publishExclude);
    const pwEl = document.getElementById('passwordInput');
    if (document.activeElement !== pwEl) pwEl.value = fm.password || '';
    pwEl.classList.toggle('hidden', !fm.encrypted);

    const tagsBox = document.getElementById('tagsContainer');
    const pills = (fm.tags || [])
      .map((rawT) => {
        const k = resolveTagKey(rawT);
        const label = state.tags[k]?.zh || rawT;
        return `<span class="tag-pill">${escapeHtml(label)} <button type="button" data-action="remove-tag" data-tag="${escapeHtml(rawT)}">×</button></span>`;
      })
      .join('');
    tagsBox.innerHTML = `${pills}<input type="text" id="tagInlineAdd" class="tag-add-input" autocomplete="off" placeholder="输入前缀选择 · 退格删除" />`;
    wireTagAutocompleteInput(document.getElementById('tagInlineAdd'), 'post');
  }

  document.getElementById('rawToggleBtn').classList.toggle('on', state.rawMdMode);
  const wys = document.getElementById('wysSurface');
  const rawTa = document.getElementById('rawMdTextarea');
  document.getElementById('wysToolbar').classList.toggle('hidden', state.rawMdMode);

  if (state.rawMdMode) {
    wys.classList.add('hidden');
    rawTa.classList.remove('hidden');
    if (document.activeElement !== rawTa) rawTa.value = doc.body || '';
    autoGrow(rawTa, 380);
    closeNodePopover();
  } else {
    rawTa.classList.add('hidden');
    wys.classList.remove('hidden');
    if (rebuildBody) {
      wys.innerHTML = buildWysDomFromMarkdown(doc.body || '');
      state.wysMutated = false;
    }
  }
  renderWordCount();
}

function renderCreateView() {
  const projPane = document.getElementById('projectEditorPane');
  const artPane = document.getElementById('artworkEditorPane');
  if (!projPane || !artPane) return;

  if (state.createTab === 'projects') {
    projPane.classList.remove('hidden');
    artPane.classList.add('hidden');
    const p =
      (state.activeProjectClientId &&
        state.projects.find((x) => x._clientId === state.activeProjectClientId)) ||
      (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId)) ||
      state.projects[0];
    if (!p) {
      projPane.innerHTML = '<p style="color:var(--muted);">暂无项目，点击左侧「＋ 新建」添加</p>';
      return;
    }
    state.activeProjectClientId = p._clientId;
    state.activeProjectId = p.id;
    document.getElementById('crumbLeaf').textContent = p.draftId ?? p.id;

    const heroSrc = resolveDisplayImageUrl(p.image, 'project', p.title);
    const stackPills = (p.techStack || [])
      .map(
        (t) =>
          `<span class="tag-pill">${escapeHtml(t)} <button type="button" data-action="remove-proj-tech" data-tech="${escapeHtml(t)}">×</button></span>`
      )
      .join('');

    projPane.innerHTML = `
      <div class="form-section">
        <div class="hero-cover-wrap">
          ${
            heroSrc
              ? `<img class="hero-cover-img" id="projHeroImg" src="${escapeHtml(heroSrc)}" alt="${escapeHtml(p.title)}" />`
              : `<div style="height:100%;display:flex;align-items:center;justify-content:center;color:var(--muted);">尚未设置项目封面图</div>`
          }
          <div class="hero-cover-actions always-on">
            <button type="button" class="cover-overlay-btn" data-action="upload-proj-cover">上传封面图</button>
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h2 style="margin:0;font-size:19px;font-weight:650;">${escapeHtml(p.title || '未命名项目')}</h2>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn-mini" data-action="translate-project">同步 EN / JA 简介</button>
            <button type="button" class="btn-mini danger" data-action="delete-project">删除</button>
          </div>
        </div>

        <div class="form-grid-2">
          <div class="fgroup">
            <label class="flabel">项目名称</label>
            <input type="text" class="finput" data-pfield="title" value="${escapeHtml(p.title || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">项目标识</label>
            <input type="text" class="finput mono" data-pfield="id" value="${escapeHtml(p.draftId ?? p.id ?? '')}" />
          </div>
          <div class="fgroup span-2">
            <label class="flabel">封面图 URL（修改后上方实时刷新预览）</label>
            <input type="text" class="finput mono" data-pfield="image" value="${escapeHtml(p.image || '')}" placeholder="https://..." />
          </div>
          <div class="fgroup">
            <label class="flabel">类型</label>
            <select class="fselect" data-pfield="category">
              <option value="web" ${p.category === 'web' ? 'selected' : ''}>Web</option>
              <option value="desktop" ${p.category === 'desktop' ? 'selected' : ''}>Desktop</option>
              <option value="mobile" ${p.category === 'mobile' ? 'selected' : ''}>Mobile</option>
              <option value="other" ${p.category === 'other' ? 'selected' : ''}>Other</option>
            </select>
          </div>
          <div class="fgroup">
            <label class="flabel">状态</label>
            <select class="fselect" data-pfield="status">
              <option value="in-progress" ${p.status === 'in-progress' ? 'selected' : ''}>进行中</option>
              <option value="completed" ${p.status === 'completed' ? 'selected' : ''}>已完成</option>
              <option value="planned" ${p.status === 'planned' ? 'selected' : ''}>计划中</option>
            </select>
          </div>
          <div class="fgroup">
            <label class="flabel">访问地址</label>
            <input type="text" class="finput mono" data-pfield="liveDemo" value="${escapeHtml(p.liveDemo || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">仓库地址</label>
            <input type="text" class="finput mono" data-pfield="sourceCode" value="${escapeHtml(p.sourceCode || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">起始日期</label>
            <button type="button" class="ymd-trigger full-w" data-action="open-ymd-picker" data-ymd-target="project">
              <span>${escapeHtml(p.startDate || todayIsoDate())}</span>
              <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M5 1.8v2.2M11 1.8v2.2M2 6.5h12"/></svg>
            </button>
          </div>
          <div class="fgroup" style="justify-content:flex-end;">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;height:34px;">
              <input type="checkbox" data-pfield="featured" ${p.featured ? 'checked' : ''} /> 精选展示
            </label>
          </div>
          <div class="fgroup span-2">
            <label class="flabel">技术栈</label>
            <div class="prop-val" style="padding:6px 8px;border-radius:7px;border:1px solid var(--line2);background:var(--panel);">
              ${stackPills}
              <input type="text" id="projTechAddInput" class="tag-add-input" autocomplete="off" placeholder="输入前缀选择 · 退格删除" />
            </div>
          </div>
          <div class="fgroup span-2">
            <label class="flabel">中文简介</label>
            <textarea class="ftextarea" data-pfield="description">${escapeHtml(p.description || '')}</textarea>
          </div>
          <div class="fgroup span-2">
            <label class="flabel">English 简介</label>
            <textarea class="ftextarea" data-pfield="enDesc">${escapeHtml(p.enDesc || '')}</textarea>
          </div>
          <div class="fgroup span-2">
            <label class="flabel">日本語 简介</label>
            <textarea class="ftextarea" data-pfield="jaDesc">${escapeHtml(p.jaDesc || '')}</textarea>
          </div>
        </div>
      </div>`;

    const heroImg = document.getElementById('projHeroImg');
    if (heroImg) {
      heroImg.onerror = () => {
        heroImg.onerror = null;
        heroImg.src = makeFallbackThumbUri('project', p.title || p.id, p.image);
      };
    }
    projPane.querySelectorAll('.ftextarea').forEach((ta) => autoGrow(ta, 60));
    wireTagAutocompleteInput(document.getElementById('projTechAddInput'), 'project');
    return;
  }

  projPane.classList.add('hidden');
  artPane.classList.remove('hidden');
  const art = state.artworks.find((a) => a.file === state.activeArtworkFile) || state.artworks[0];
  if (!art) {
    artPane.innerHTML = '<p style="color:var(--muted);">暂无画廊作品，点击左侧「＋ 新建」上传图片</p>';
    return;
  }
  state.activeArtworkFile = art.file;
  document.getElementById('crumbLeaf').textContent = art.file;

  artPane.innerHTML = `
    <div class="form-section">
      <div class="hero-cover-wrap tall">
        <img class="hero-cover-img" src="${escapeHtml(art.previewUrl)}" alt="${escapeHtml(art.title)}" />
        <div class="hero-cover-actions always-on">
          <button type="button" class="cover-overlay-btn" data-action="upload-artwork-img">替换作品图</button>
        </div>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h2 style="margin:0;font-size:19px;font-weight:650;">${escapeHtml(art.title)}</h2>
        <button type="button" class="btn-mini danger" data-action="delete-artwork">移除作品</button>
      </div>
      <div class="form-grid-2">
        <div class="fgroup">
          <label class="flabel">作品标题</label>
          <input type="text" class="finput" data-afield="title" value="${escapeHtml(art.title || '')}" />
        </div>
        <div class="fgroup">
          <label class="flabel">日期</label>
          <button type="button" class="ymd-trigger full-w" data-action="open-ymd-picker" data-ymd-target="artwork">
            <span>${escapeHtml(art.publishedAt || todayIsoDate())}</span>
            <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M5 1.8v2.2M11 1.8v2.2M2 6.5h12"/></svg>
          </button>
        </div>
        <div class="fgroup">
          <label class="flabel">文件名</label>
          <input type="text" class="finput mono" data-afield="file" value="${escapeHtml(art.draftFile ?? art.file)}" />
        </div>
        <div class="fgroup">
          <label class="flabel">替代文本</label>
          <input type="text" class="finput" data-afield="alt" value="${escapeHtml(art.alt || '')}" />
        </div>
        <div class="fgroup span-2">
          <label class="flabel">作品描述</label>
          <textarea class="ftextarea" data-afield="description">${escapeHtml(art.description || '')}</textarea>
        </div>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input type="checkbox" data-afield="hidden" ${art.hidden ? 'checked' : ''} /> 在画廊页隐藏
        </label>
      </div>
    </div>`;
  artPane.querySelectorAll('.ftextarea').forEach((ta) => autoGrow(ta, 60));
}

function renderNewDiaryThumbs() {
  const thumbsEl = document.getElementById('newDiaryThumbs');
  if (!thumbsEl) return;
  thumbsEl.innerHTML = state.newDiaryImages
    .map(
      (u, idx) => `
      <span class="tag-pill">
        <img src="${escapeHtml(resolveDisplayImageUrl(u, 'diary', '配图'))}" style="width:18px;height:18px;border-radius:3px;object-fit:cover;" alt="" />
        <span class="mono">${escapeHtml(u.split('/').pop().slice(-14))}</span>
        <button type="button" data-action="remove-new-diary-img" data-idx="${idx}">×</button>
      </span>`
    )
    .join('');
}

function buildDiaryCardHtml(d) {
  if (!d._clientId) d._clientId = makeClientId();
  return `
    <div style="padding:12px 14px;border-radius:10px;background:var(--panel);border:1px solid var(--line);" data-diary-card-cid="${escapeHtml(d._clientId)}">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <span class="mono" style="color:var(--faint);">#${d.id} · ${escapeHtml(String(d.date || '').slice(0, 19).replace('T', ' '))}</span>
        <button type="button" class="quiet-link-btn" data-action="delete-diary" data-diary-cid="${escapeHtml(d._clientId)}" data-diary-date="${escapeHtml(d.date || '')}" style="color:var(--bad);">删除</button>
      </div>
      ${
        Array.isArray(d.images) && d.images.length
          ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
              ${d.images.map((img) => `<img src="${escapeHtml(resolveDisplayImageUrl(img, 'diary', ''))}" style="height:64px;border-radius:6px;object-fit:cover;border:1px solid var(--line2);" alt="" />`).join('')}
            </div>`
          : ''
      }
      <textarea class="ftextarea" data-diary-cid="${escapeHtml(d._clientId)}" data-diary-date="${escapeHtml(d.date || '')}" data-dfield="content" style="margin-bottom:6px;">${escapeHtml(d.content || '')}</textarea>
      <div class="form-grid-2">
        <input type="text" class="finput" data-diary-cid="${escapeHtml(d._clientId)}" data-diary-date="${escapeHtml(d.date || '')}" data-dfield="en" value="${escapeHtml(d.en || '')}" placeholder="English" />
        <input type="text" class="finput" data-diary-cid="${escapeHtml(d._clientId)}" data-diary-date="${escapeHtml(d.date || '')}" data-dfield="ja" value="${escapeHtml(d.ja || '')}" placeholder="日本語" />
      </div>
    </div>`;
}

function renderDiaryView() {
  document.getElementById('crumbLeaf').textContent = 'diary.ts';
  renderNewDiaryThumbs();

  const box = document.getElementById('diaryEditorList');
  if (!box) return;
  const activeEl = document.activeElement;
  const activeCid = activeEl?.dataset?.diaryCid || '';
  const activeField = activeEl?.dataset?.dfield || '';
  const selStart = typeof activeEl?.selectionStart === 'number' ? activeEl.selectionStart : null;
  const selEnd = typeof activeEl?.selectionEnd === 'number' ? activeEl.selectionEnd : null;

  box.innerHTML = state.diaries.map((d) => buildDiaryCardHtml(d)).join('');
  box.querySelectorAll('.ftextarea').forEach((ta) => autoGrow(ta, 46));

  if (activeCid && activeField) {
    const restored = box.querySelector(
      `[data-diary-cid="${CSS.escape(activeCid)}"][data-dfield="${CSS.escape(activeField)}"]`
    );
    if (restored) {
      restored.focus();
      if (selStart !== null && selEnd !== null && typeof restored.setSelectionRange === 'function') {
        restored.setSelectionRange(selStart, selEnd);
      }
    }
  }
}

function renderPagesView() {
  const fPane = document.getElementById('friendsEditorPane');
  const aPane = document.getElementById('aboutEditorPane');
  if (!fPane || !aPane) return;

  if (state.pagesTab === 'friends') {
    fPane.classList.remove('hidden');
    aPane.classList.add('hidden');
    const f =
      (state.activeFriendClientId &&
        state.friends.find((x) => x._clientId === state.activeFriendClientId)) ||
      state.friends.find((x) => x.id === state.activeFriendId) ||
      state.friends[0];
    if (!f) {
      fPane.innerHTML = '<p style="color:var(--muted);">暂无友链，点击左侧「＋ 新建」添加</p>';
      return;
    }
    state.activeFriendClientId = f._clientId;
    state.activeFriendId = f.id;
    document.getElementById('crumbLeaf').textContent = f.title || 'friends.ts';
    const avSrc = resolveDisplayImageUrl(f.imgurl, 'friend', f.title) || makeFallbackThumbUri('friend', f.title, '');

    fPane.innerHTML = `
      <div class="form-section">
        <div class="friend-hero">
          <img class="friend-avatar-lg" id="friendHeroImg" src="${escapeHtml(avSrc)}" alt="" />
          <div style="flex:1;min-width:0;">
            <div style="font-size:16px;font-weight:650;color:var(--fg);">${escapeHtml(f.title || '新友链')}</div>
            <div style="font-size:12.5px;color:var(--muted);">${escapeHtml(f.desc || '')}</div>
          </div>
          <button type="button" class="btn-mini" data-action="upload-friend-avatar">更换头像</button>
          <button type="button" class="btn-mini danger" data-action="delete-friend">删除</button>
        </div>
        <div class="form-grid-2">
          <div class="fgroup">
            <label class="flabel">名称</label>
            <input type="text" class="finput" data-ffield="title" value="${escapeHtml(f.title || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">站点链接</label>
            <input type="text" class="finput mono" data-ffield="siteurl" value="${escapeHtml(f.siteurl || '')}" />
          </div>
          <div class="fgroup span-2">
            <label class="flabel">头像 URL（修改即刷新上方头像预览）</label>
            <input type="text" class="finput mono" data-ffield="imgurl" value="${escapeHtml(f.imgurl || '')}" />
          </div>
          <div class="fgroup span-2">
            <label class="flabel">简介</label>
            <textarea class="ftextarea" data-ffield="desc">${escapeHtml(f.desc || '')}</textarea>
          </div>
        </div>
      </div>`;

    const avImg = document.getElementById('friendHeroImg');
    if (avImg) {
      avImg.onerror = () => {
        avImg.onerror = null;
        avImg.src = makeFallbackThumbUri('friend', f.title, '');
      };
    }
    fPane.querySelectorAll('.ftextarea').forEach((ta) => autoGrow(ta, 52));
    return;
  }

  fPane.classList.add('hidden');
  aPane.classList.remove('hidden');
  document.getElementById('crumbLeaf').textContent =
    state.aboutLocale === 'zh' ? 'about.md' : `about.${state.aboutLocale}.md`;

  const bodyVal =
    state.aboutLocale === 'zh'
      ? state.about.zh
      : state.about.variants[state.aboutLocale]?.body || '';

  aPane.innerHTML = `
    <div class="form-section">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h2 style="margin:0;font-size:18px;font-weight:650;">关于</h2>
        <div style="display:flex;align-items:center;gap:10px;">
          <button type="button" class="btn-mini" data-action="translate-about">同步 EN / JA 译文</button>
          <div class="lang-pills">
            <button type="button" class="${state.aboutLocale === 'zh' ? 'on' : ''}" data-action="set-about-loc" data-loc="zh">中文</button>
            <button type="button" class="${state.aboutLocale === 'en' ? 'on' : ''}" data-action="set-about-loc" data-loc="en">EN</button>
            <button type="button" class="${state.aboutLocale === 'ja' ? 'on' : ''}" data-action="set-about-loc" data-loc="ja">JA</button>
          </div>
        </div>
      </div>
      <textarea id="aboutMdTextarea" class="ftextarea" style="min-height:260px;font-size:14.5px;line-height:1.8;">${escapeHtml(bodyVal)}</textarea>
    </div>`;
  autoGrow(document.getElementById('aboutMdTextarea'), 260);
}

function renderSettingsModal() {
  const modal = document.getElementById('settingsModal');
  if (!modal) return;
  modal.classList.toggle('hidden', !state.settingsOpen);
  if (!state.settingsOpen) return;

  document.querySelectorAll('#settingsSubNav button').forEach((b) => {
    b.classList.toggle('on', b.dataset.stab === state.settingsTab);
  });
  const titles = { site: '主站与发布', llm: '翻译与模型', s3: '图片存储', taxonomy: '分类与标签' };
  document.getElementById('settingsPaneTitle').textContent = titles[state.settingsTab] || '设置';

  const pane = document.getElementById('settingsContentPane');
  const s = state.settings;

  if (state.settingsTab === 'site') {
    pane.innerHTML = `
      <div class="form-section">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:13px;">Mizuki 主站来源</strong>
          <div class="seg">
            <button type="button" class="${s.mizukiSourceMode === 'dir' ? 'on' : ''}" data-action="set-mizuki-src" data-src="dir">本地目录</button>
            <button type="button" class="${s.mizukiSourceMode === 'git' ? 'on' : ''}" data-action="set-mizuki-src" data-src="git">Git 仓库 URL</button>
          </div>
        </div>

        ${
          s.mizukiSourceMode === 'dir'
            ? `<div class="fgroup">
                <label class="flabel">本地目录路径</label>
                <input type="text" class="finput mono" data-sfield="mizukiDir" value="${escapeHtml(s.mizukiDir || '../Mizuki')}" />
              </div>`
            : `<div class="form-grid-2">
                <div class="fgroup span-2">
                  <label class="flabel">Mizuki Git 仓库地址</label>
                  <div style="display:flex;gap:8px;">
                    <input type="text" class="finput mono" data-sfield="mizukiRepoUrl" value="${escapeHtml(s.mizukiRepoUrl || '')}" placeholder="git@github.com:Hebi8/Mizuki.git" />
                    <button type="button" class="btn-mini" data-action="sync-mizuki-repo">拉取 / 同步</button>
                  </div>
                </div>
                <div class="fgroup">
                  <label class="flabel">跟踪分支</label>
                  <input type="text" class="finput mono" data-sfield="mizukiRepoBranch" value="${escapeHtml(s.mizukiRepoBranch || 'master')}" />
                </div>
                <div class="fgroup">
                  <label class="flabel">本地检出路径</label>
                  <input type="text" class="finput mono" data-sfield="mizukiDir" value="${escapeHtml(s.mizukiDir || '../Mizuki')}" />
                </div>
              </div>`
        }

        <div class="header-divider"></div>

        <div class="form-grid-2">
          <div class="fgroup">
            <label class="flabel">本地预览端口</label>
            <input type="number" class="finput mono" data-sfield="previewPort" value="${Number(s.previewPort) || 4321}" />
          </div>
          <div class="fgroup">
            <label class="flabel">预览闲置自动休眠 (分钟)</label>
            <input type="number" class="finput mono" data-sfield="previewIdleMinutes" value="${Number(s.previewIdleMinutes) ?? 15}" />
          </div>
          <div class="fgroup">
            <label class="flabel">Cloudflare Pages 项目</label>
            <input type="text" class="finput mono" data-sfield="pagesProject" value="${escapeHtml(s.pagesProject || 'mizuki')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">部署分支</label>
            <input type="text" class="finput mono" data-sfield="pagesBranch" value="${escapeHtml(s.pagesBranch || 'master')}" />
          </div>
          <div class="fgroup span-2">
            <label class="flabel">外部访问口令</label>
            <input type="password" class="finput mono" data-sfield="studioToken" value="${escapeHtml(s.studioToken || '')}" placeholder="留空仅限本机免密访问" />
          </div>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" data-sfield="gitPushOnPublish" ${s.gitPushOnPublish ? 'checked' : ''} /> 发布后自动推送 Git 归档
          </label>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" data-sfield="runIndexNowOnPublish" ${s.runIndexNowOnPublish ? 'checked' : ''} /> 发布后通知 IndexNow
          </label>
        </div>
      </div>`;
    return;
  }

  if (state.settingsTab === 'llm') {
    const isHttp = s.llmBackend !== 'codex-cli';
    const models = s.detectedModels.length
      ? s.detectedModels
      : DEFAULT_PROVIDER_MODELS[s.llmBackend] || DEFAULT_PROVIDER_MODELS['codex-cli'];
    const defaultModelOpt = `<option value="" ${!s.llmModel ? 'selected' : ''}>默认 (${escapeHtml(models[0] || 'auto')})</option>`;
    const modelOpts =
      defaultModelOpt +
      models
        .map((m) => `<option value="${escapeHtml(m)}" ${s.llmModel === m ? 'selected' : ''}>${escapeHtml(m)}</option>`)
        .join('');
    const langSet = new Set(Array.isArray(s.transLangs) ? s.transLangs : ['en', 'ja']);

    pane.innerHTML = `
      <div class="form-section">
        <div class="form-grid-2">
          <div class="fgroup">
            <label class="flabel">服务提供方</label>
            <select class="fselect" data-sfield="llmBackend">
              <option value="codex-cli" ${s.llmBackend === 'codex-cli' ? 'selected' : ''}>本机 Codex CLI</option>
              <option value="openai-api" ${s.llmBackend === 'openai-api' ? 'selected' : ''}>OpenAI 兼容接口</option>
              <option value="anthropic-api" ${s.llmBackend === 'anthropic-api' ? 'selected' : ''}>Anthropic 接口</option>
              <option value="gemini-api" ${s.llmBackend === 'gemini-api' ? 'selected' : ''}>Gemini 接口</option>
            </select>
          </div>

          <div class="fgroup">
            <label class="flabel">模型选择</label>
            <div style="display:flex;gap:6px;">
              <select class="fselect mono" data-sfield="llmModel" style="flex:1;">${modelOpts}</select>
              <button type="button" class="btn-mini" data-action="probe-models">↻ 探测模型</button>
            </div>
          </div>

          ${
            isHttp
              ? `<div class="fgroup">
                  <label class="flabel">API Base URL</label>
                  <input type="text" class="finput mono" data-sfield="llmApiBase" value="${escapeHtml(s.llmApiBase || '')}" />
                </div>
                <div class="fgroup">
                  <label class="flabel">API Key</label>
                  <div style="display:flex;gap:6px;">
                    <input type="password" class="finput mono" data-sfield="llmApiKey" value="${escapeHtml(s.llmApiKey || '')}" placeholder="sk-..." style="flex:1;" />
                    ${s.llmApiKey || s.providerHasKeys?.[s.llmBackend] ? `<button type="button" class="btn-mini" data-action="clear-provider-key">清空</button>` : ''}
                  </div>
                </div>`
              : ''
          }
        </div>
        ${s.lastProbeStatus ? `<div style="font-size:11.5px;color:var(--ok);">${escapeHtml(s.lastProbeStatus)}</div>` : ''}

        <div class="header-divider"></div>

        <strong style="font-size:13px;">多语言与摘要生成</strong>
        <div style="display:flex;gap:16px;flex-wrap:wrap;">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
            <input type="checkbox" data-trans-lang="en" ${langSet.has('en') ? 'checked' : ''} /> English (en)
          </label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
            <input type="checkbox" data-trans-lang="ja" ${langSet.has('ja') ? 'checked' : ''} /> 日本語 (ja)
          </label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
            <input type="checkbox" data-trans-lang="zh-tw" ${langSet.has('zh-tw') ? 'checked' : ''} /> 繁體中文 (zh-TW)
          </label>
        </div>
        <div class="form-grid-2">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" data-sfield="seoAutoGenerate" ${s.seoAutoGenerate ? 'checked' : ''} /> 空摘要自动提炼生成
          </label>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" data-sfield="preserveExistingDescriptions" ${s.preserveExistingDescriptions ? 'checked' : ''} /> 重译保留已手改译文摘要
          </label>
          <div class="fgroup span-2">
            <label class="flabel">摘要生成提示词</label>
            <textarea class="ftextarea" data-sfield="seoPrompt">${escapeHtml(s.seoPrompt || '')}</textarea>
          </div>
        </div>
      </div>`;
    pane.querySelectorAll('.ftextarea').forEach((ta) => autoGrow(ta, 56));
    return;
  }

  if (state.settingsTab === 's3') {
    pane.innerHTML = `
      <div class="form-section">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <label style="display:flex;align-items:center;gap:8px;font-weight:600;cursor:pointer;">
            <input type="checkbox" data-sfield="r2Enabled" ${s.r2Enabled ? 'checked' : ''} /> 启用 S3 / R2 去重上传
          </label>
          <button type="button" class="btn-mini" data-action="test-s3-conn">测试连接</button>
        </div>
        <div class="form-grid-2">
          <div class="fgroup span-2">
            <label class="flabel">Endpoint</label>
            <input type="text" class="finput mono" data-sfield="r2Endpoint" value="${escapeHtml(s.r2Endpoint || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">Bucket</label>
            <input type="text" class="finput mono" data-sfield="r2Bucket" value="${escapeHtml(s.r2Bucket || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">路径前缀</label>
            <input type="text" class="finput mono" data-sfield="r2Prefix" value="${escapeHtml(s.r2Prefix || '')}" />
          </div>
          <div class="fgroup span-2">
            <label class="flabel">公开访问域名</label>
            <input type="text" class="finput mono" data-sfield="r2PublicBaseUrl" value="${escapeHtml(s.r2PublicBaseUrl || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">Access Key ID</label>
            <input type="text" class="finput mono" data-sfield="r2AccessKeyId" value="${escapeHtml(s.r2AccessKeyId || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">Secret Access Key</label>
            <div style="display:flex;gap:6px;">
              <input type="${state.showSecretKey ? 'text' : 'password'}" class="finput mono" data-sfield="r2SecretAccessKey" value="${escapeHtml(s.r2SecretAccessKey || '')}" />
              <button type="button" class="btn-mini" data-action="toggle-secret-vis">${state.showSecretKey ? '隐藏' : '显示'}</button>
            </div>
          </div>
        </div>
      </div>`;
    return;
  }

  const catRows = Object.entries(state.categories)
    .map(
      ([k, v]) => `
      <tr>
        <td class="mono" style="color:var(--accent);">${escapeHtml(k)}</td>
        <td><input class="tax-cell-inp" data-tax-kind="categories" data-tax-key="${escapeHtml(k)}" data-tax-col="zh" value="${escapeHtml(v.zh)}" /></td>
        <td><input class="tax-cell-inp" data-tax-kind="categories" data-tax-key="${escapeHtml(k)}" data-tax-col="en" value="${escapeHtml(v.en)}" /></td>
        <td><input class="tax-cell-inp" data-tax-kind="categories" data-tax-key="${escapeHtml(k)}" data-tax-col="ja" value="${escapeHtml(v.ja)}" /></td>
        <td><button type="button" class="quiet-link-btn" data-action="del-tax" data-kind="categories" data-key="${escapeHtml(k)}" style="color:var(--bad);">删除</button></td>
      </tr>`
    )
    .join('');

  const tagRows = Object.entries(state.tags)
    .map(
      ([k, v]) => `
      <tr>
        <td class="mono" style="color:var(--accent);">${escapeHtml(k)}</td>
        <td><input class="tax-cell-inp" data-tax-kind="tags" data-tax-key="${escapeHtml(k)}" data-tax-col="zh" value="${escapeHtml(v.zh)}" /></td>
        <td><input class="tax-cell-inp" data-tax-kind="tags" data-tax-key="${escapeHtml(k)}" data-tax-col="en" value="${escapeHtml(v.en)}" /></td>
        <td><input class="tax-cell-inp" data-tax-kind="tags" data-tax-key="${escapeHtml(k)}" data-tax-col="ja" value="${escapeHtml(v.ja)}" /></td>
        <td><button type="button" class="quiet-link-btn" data-action="del-tax" data-kind="tags" data-key="${escapeHtml(k)}" style="color:var(--bad);">删除</button></td>
      </tr>`
    )
    .join('');

  pane.innerHTML = `
    <div class="form-section">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong style="font-size:13px;">分类</strong>
        <div style="display:flex;gap:6px;">
          <input type="text" id="addCatRowInp" class="quiet-input mono" placeholder="key:中文:EN:JA" style="width:190px;" />
          <button type="button" class="btn-mini" data-action="add-tax-row" data-kind="categories">＋ 新增</button>
        </div>
      </div>
      <table class="tax-table">
        <thead><tr><th>标识</th><th>中文</th><th>EN</th><th>JA</th><th></th></tr></thead>
        <tbody>${catRows}</tbody>
      </table>

      <div class="header-divider"></div>

      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong style="font-size:13px;">标签</strong>
        <div style="display:flex;gap:6px;">
          <input type="text" id="addTagRowInp" class="quiet-input mono" placeholder="key:中文:EN:JA" style="width:190px;" />
          <button type="button" class="btn-mini" data-action="add-tax-row" data-kind="tags">＋ 新增</button>
        </div>
      </div>
      <table class="tax-table">
        <thead><tr><th>标识</th><th>中文</th><th>EN</th><th>JA</th><th></th></tr></thead>
        <tbody>${tagRows}</tbody>
      </table>
    </div>`;
}

/* ===================================================================
   Pre-Publish Changes Directory & Inspection Modal
   =================================================================== */
function isUnlockedDraftChange(c) {
  return Boolean(c && c.kind === 'post' && c.status !== 'deleted' && c.isDraft && !c.publishExclude && c.slug);
}

function resolveDraftPublishDecision(c) {
  if (!isUnlockedDraftChange(c)) return false;
  if (Object.prototype.hasOwnProperty.call(state.publishReview.draftPublishMap, c.slug)) {
    return Boolean(state.publishReview.draftPublishMap[c.slug]);
  }
  // Safe default: only brand-new drafts (status === 'added') default to publishing;
  // existing committed drafts (wasDraftInHead) or posts switched to draft stay as drafts unless explicitly toggled on!
  return c.status === 'added' && !c.wasDraftInHead;
}

function renderPublishReviewModal() {
  const modal = document.getElementById('publishReviewModal');
  if (!modal) return;
  modal.classList.toggle('hidden', !state.publishReview.open);
  if (!state.publishReview.open) return;

  const changes = state.publishReview.changes || [];
  const counts = {
    all: changes.length,
    added: changes.filter((c) => c.status === 'added').length,
    modified: changes.filter((c) => c.status === 'modified').length,
    deleted: changes.filter((c) => c.status === 'deleted').length,
  };

  document.getElementById('pubSummarySub').textContent = state.publishReview.loading
    ? '正在核对本地变更...'
    : state.publishReview.error
      ? `变更核对失败：${state.publishReview.error}`
      : changes.length
        ? `相对于上次提交共 ${changes.length} 处变动（点击条目展开查看差异与渲染内容）`
        : '当前工作区与上次提交一致，无待发布变更';

  const curFilt = state.publishReview.filter;
  document.getElementById('pubFilterBar').innerHTML = [
    { k: 'all', label: `全部 ${counts.all}` },
    { k: 'added', label: `新增 +${counts.added}` },
    { k: 'modified', label: `变更 ~${counts.modified}` },
    { k: 'deleted', label: `删除 -${counts.deleted}` },
  ]
    .map(
      (f) =>
        `<button type="button" class="pfilt-btn ${curFilt === f.k ? 'on' : ''}" data-action="set-pub-filter" data-pfilt="${f.k}">${f.label}</button>`
    )
    .join('');

  const visible = curFilt === 'all' ? changes : changes.filter((c) => c.status === curFilt);
  const statusMeta = {
    added: { label: '新增', cls: 'added' },
    modified: { label: '变更', cls: 'modified' },
    deleted: { label: '删除', cls: 'deleted' },
  };

  const listEl = document.getElementById('pubChangesList');
  if (!visible.length) {
    listEl.innerHTML = `<div style="padding:36px 12px;text-align:center;color:var(--muted);">该筛选下暂无变更条目</div>`;
  } else {
    listEl.innerHTML = visible
      .map((c) => {
        const sm = statusMeta[c.status] || statusMeta.modified;
        const expanded = Boolean(state.publishReview.expandedKeys[c.key]);
        const vtab = state.publishReview.viewTabs[c.key] || (c.status === 'added' ? 'preview' : 'diff');
        const thumbSrc =
          resolveDisplayImageUrl(c.thumb, c.status === 'deleted' ? 'deleted' : c.kind || 'post', c.title) ||
          makeFallbackThumbUri(c.status === 'deleted' ? 'deleted' : c.kind || 'post', c.title, c.path);

        let detailHtml = '';
        if (expanded) {
          const diffLines = Array.isArray(c.diffLines) ? c.diffLines : [];
          const diffBody = diffLines
            .map((dl) => `<div class="diff-line ${escapeHtml(dl.type)}">${escapeHtml(dl.text)}</div>`)
            .join('');
          const renderedHtml =
            c.kind === 'artwork' && c.thumb
              ? `<img src="${escapeHtml(thumbSrc)}" style="max-height:190px;border-radius:7px;margin-bottom:8px;display:block;" alt="" /><div>${escapeHtml(c.previewMarkdown || c.title)}</div>`
              : buildWysDomFromMarkdown(c.previewMarkdown || '', { readOnly: true });

          detailHtml = `
            <div class="chg-detail">
              <div class="chg-detail-bar">
                <div class="seg">
                  <button type="button" class="${vtab === 'diff' ? 'on' : ''}" data-action="set-chg-vtab" data-ckey="${escapeHtml(c.key)}" data-vtab="diff">差异对比</button>
                  <button type="button" class="${vtab === 'preview' ? 'on' : ''}" data-action="set-chg-vtab" data-ckey="${escapeHtml(c.key)}" data-vtab="preview">渲染内容</button>
                </div>
                ${c.jump ? `<button type="button" class="btn-mini" data-action="jump-to-change" data-ckey="${escapeHtml(c.key)}" style="height:24px;">打开编辑 ↗</button>` : ''}
              </div>
              ${
                vtab === 'diff'
                  ? `<div class="diff-box">${diffBody || '<div class="diff-line ctx">（元数据或图片文件变更）</div>'}</div>`
                  : `<div class="chg-rendered-preview">${renderedHtml}</div>`
              }
            </div>`;
        }

        let draftActionHtml = '';
        if (c.kind === 'post' && c.status !== 'deleted' && (c.isDraft || c.publishExclude)) {
          if (c.publishExclude) {
            draftActionHtml = `<span class="chg-draft-pill is-locked" title="已在文章属性开启锁定不发，本次构建绝不公开">锁定不发 · 保持草稿</span>`;
          } else {
            const willPub = resolveDraftPublishDecision(c);
            draftActionHtml = willPub
              ? `<button type="button" class="chg-draft-pill will-pub" data-action="toggle-chg-draft-pub" data-slug="${escapeHtml(c.slug)}" title="点击切换为保持草稿（不公开）">✓ 转为正式发布</button>`
              : `<button type="button" class="chg-draft-pill keep-draft" data-action="toggle-chg-draft-pub" data-slug="${escapeHtml(c.slug)}" title="点击切换为本次转为正式发布">保持草稿（不发）</button>`;
          }
        }

        return `
          <div class="chg-card ${expanded ? 'is-expanded' : ''}">
            <div class="chg-row">
              <button type="button" class="chg-row-hit" data-action="toggle-chg-item" data-ckey="${escapeHtml(c.key)}">
                <img class="chg-thumb" src="${escapeHtml(thumbSrc)}" alt="" />
                <div class="chg-main">
                  <div class="chg-title-row">
                    <span class="chg-tag ${sm.cls}">${sm.label}</span>
                    <span class="chg-title ${c.status === 'deleted' ? 'is-del' : ''}">${escapeHtml(c.title)}</span>
                  </div>
                  <div class="chg-meta-row">
                    <span>${escapeHtml(c.kindLabel || '')}</span>
                    <span>·</span>
                    <span class="mono">${escapeHtml(c.path || '')}</span>
                    <span>·</span>
                    <span>${escapeHtml(c.summary || '')}</span>
                  </div>
                </div>
              </button>
              ${draftActionHtml}
              <button type="button" class="chg-chevron-btn" data-action="toggle-chg-item" data-ckey="${escapeHtml(c.key)}" aria-label="展开详情">
                <span class="chg-chevron">▾</span>
              </button>
            </div>
            ${detailHtml}
          </div>`;
      })
      .join('');
  }

  const unlockedDrafts = changes.filter(isUnlockedDraftChange);
  const lockedDrafts = changes.filter(
    (c) => c.kind === 'post' && c.status !== 'deleted' && c.publishExclude
  );
  const selectedDraftCount = unlockedDrafts.filter((c) => resolveDraftPublishDecision(c)).length;

  const masterChk = document.getElementById('pubFlipDraftsChk');
  const masterLbl = document.getElementById('pubFlipDraftsLabel');
  if (masterChk) {
    masterChk.disabled = unlockedDrafts.length === 0;
    masterChk.checked = unlockedDrafts.length > 0 && selectedDraftCount === unlockedDrafts.length;
    masterChk.indeterminate = selectedDraftCount > 0 && selectedDraftCount < unlockedDrafts.length;
  }
  if (masterLbl) {
    if (unlockedDrafts.length === 0 && lockedDrafts.length === 0) {
      masterLbl.textContent = '当前变更中无待转正草稿';
    } else if (unlockedDrafts.length === 0) {
      masterLbl.textContent = `${lockedDrafts.length} 篇草稿已锁定不发（保持草稿）`;
    } else {
      masterLbl.textContent = `草稿转为正式发布（已选 ${selectedDraftCount}/${unlockedDrafts.length} 篇${lockedDrafts.length ? ` · ${lockedDrafts.length} 篇锁定不发` : ''}）`;
    }
  }

  const confirmBtn = document.getElementById('confirmPublishBtn');
  if (confirmBtn) {
    confirmBtn.disabled = Boolean(
      state.publishReview.loading || state.publishReview.error || state.publishReview.submitting
    );
    confirmBtn.textContent = state.publishReview.loading
      ? '正在核对变更...'
      : state.publishReview.submitting
        ? '正在提交发布...'
        : changes.length
          ? `确认构建并发布 (${changes.length} 项)`
          : '重新构建并发布整站';
  }
}

function renderWordCount() {
  const el = document.getElementById('wordCountReadout');
  if (!el) return;
  const body = state.currentPost ? activeDocFields().body || '' : '';
  const len = String(body).replace(/\s+/g, '').length;
  el.textContent = `${len} 字`;
}

function renderLogs() {
  const el = document.getElementById('pipelineLogs');
  if (!el) return;
  el.innerHTML = state.logs.length
    ? state.logs.map((l) => `<div>${escapeHtml(l)}</div>`).join('')
    : '<div style="color:var(--faint);">暂无任务日志</div>';
}

function renderAll(rebuildBody = true) {
  renderThemeAndShell();
  renderSectionNav();
  renderLeftList();
  if (state.section === 'posts') renderPostEditor(rebuildBody);
  else if (state.section === 'create') renderCreateView();
  else if (state.section === 'diary') renderDiaryView();
  else if (state.section === 'pages') renderPagesView();
  renderSettingsModal();
  renderPublishReviewModal();
  renderLogs();
}

/* ===================================================================
   Event Wiring (WYSIWYG Surface, Bound Uploads, Actions, Inputs)
   =================================================================== */
function insertUploadedImageNodeForOrigin(originClientId, originLocale, url, altText) {
  if (!state.currentPost || state.currentPost._clientId !== originClientId) {
    addLog(`已上传图片 ${url}（文章已切换，未插入到新文章）`);
    return;
  }
  if (state.activeLocale !== originLocale) {
    const doc = activeDocFields(state.currentPost, originLocale);
    doc.body = `${String(doc.body || '').trimEnd()}\n\n![${altText}](${url})\n`;
    schedulePostSave();
    return;
  }
  const surface = document.getElementById('wysSurface');
  if (state.rawMdMode) {
    const ta = document.getElementById('rawMdTextarea');
    const pos = ta.selectionStart || ta.value.length;
    const mdImg = `\n![${altText}](${url})\n`;
    ta.value = ta.value.slice(0, pos) + mdImg + ta.value.slice(pos);
    activeDocFields().body = ta.value;
    autoGrow(ta, 380);
    schedulePostSave();
    return;
  }
  const fig = document.createElement('figure');
  fig.className = 'wys-figure';
  fig.contentEditable = 'false';
  fig.dataset.wysNode = 'image';
  fig.dataset.wysEdited = '1';
  fig.dataset.src = url;
  fig.dataset.alt = altText;
  const disp = resolveDisplayImageUrl(url, 'post', altText);
  fig.innerHTML = `<img src="${escapeHtml(disp)}" alt="${escapeHtml(altText)}" /><figcaption>${escapeHtml(altText)} · <span class="mono">${escapeHtml(url)}</span></figcaption>`;
  surface.appendChild(fig);
  const nextP = document.createElement('p');
  nextP.contentEditable = 'true';
  nextP.dataset.wysEdited = '1';
  nextP.dataset.placeholder = '继续输入...';
  surface.appendChild(nextP);
  state.wysMutated = true;
  syncWysToState();
}

document.getElementById('hiddenImagePicker')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  const cb = state.pickerCallback;
  state.pickerCallback = null;
  if (!file || !cb) return;
  try {
    await cb(file);
  } catch (err) {
    showToast(err.message);
  }
});

const wysSurface = document.getElementById('wysSurface');

wysSurface?.addEventListener('input', (e) => {
  markTopWysBlockEdited(e.target);
  checkWysTypingShortcuts();
  syncWysToState();
});

wysSurface?.addEventListener('keydown', (e) => {
  if (state.caretMenu.open || e.isComposing) return;
  if (e.key === 'Enter' && !e.shiftKey) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    const block =
      range.startContainer.nodeType === Node.ELEMENT_NODE
        ? range.startContainer.closest('#wysSurface > p, #wysSurface > h1, #wysSurface > h2, #wysSurface > h3, #wysSurface > h4, #wysSurface > h5, #wysSurface > h6')
        : range.startContainer.parentElement?.closest('#wysSurface > p, #wysSurface > h1, #wysSurface > h2, #wysSurface > h3, #wysSurface > h4, #wysSurface > h5, #wysSurface > h6');
    if (block) {
      e.preventDefault();
      block.dataset.wysEdited = '1';
      const tailRange = range.cloneRange();
      tailRange.selectNodeContents(block);
      tailRange.setStart(range.endContainer, range.endOffset);
      const frag = tailRange.extractContents();

      const nextP = document.createElement('p');
      nextP.contentEditable = 'true';
      nextP.dataset.wysEdited = '1';
      nextP.dataset.placeholder = '继续输入...';
      nextP.appendChild(frag);
      if (block.nextSibling) wysSurface.insertBefore(nextP, block.nextSibling);
      else wysSurface.appendChild(nextP);

      const nr = document.createRange();
      nr.setStart(nextP, 0);
      nr.collapse(true);
      sel.removeAllRanges();
      sel.addRange(nr);
      state.wysMutated = true;
      syncWysToState();
    }
  }
});

wysSurface?.addEventListener('paste', async (e) => {
  const files = Array.from(e.clipboardData?.files || []).filter(
    (f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name || '')
  );
  if (files.length > 0 && state.currentPost) {
    e.preventDefault();
    const originId = state.currentPost._clientId;
    const originLoc = state.activeLocale;
    for (const file of files) {
      try {
        const { url, fileName } = await uploadMediaFile(file, 'posts');
        insertUploadedImageNodeForOrigin(originId, originLoc, url, fileName.replace(/\.[^.]+$/, ''));
        showToast('粘贴图片已上传插入');
      } catch (err) {
        showToast(err.message);
      }
    }
    return;
  }

  const pasted = (e.clipboardData?.getData('text') || '').trim();
  if (/^https?:\/\/[^\s]+$/i.test(pasted)) {
    e.preventDefault();
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    markTopWysBlockEdited(range.startContainer);
    range.deleteContents();
    const a = document.createElement('a');
    a.className = 'wys-link';
    a.href = pasted;
    a.dataset.wysNode = 'link';
    a.dataset.href = pasted;
    a.textContent = pasted;
    range.insertNode(a);
    range.setStartAfter(a);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    syncWysToState();
    openNodePopover(a);
  }
});

for (const dropZoneId of ['wysSurface', 'rawMdTextarea']) {
  const dz = document.getElementById(dropZoneId);
  dz?.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  dz?.addEventListener('drop', async (e) => {
    const files = Array.from(e.dataTransfer?.files || []).filter(
      (f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name || '')
    );
    if (!files.length || !state.currentPost) return;
    e.preventDefault();
    const originId = state.currentPost._clientId;
    const originLoc = state.activeLocale;
    for (const file of files) {
      try {
        const { url, fileName } = await uploadMediaFile(file, 'posts');
        insertUploadedImageNodeForOrigin(originId, originLoc, url, fileName.replace(/\.[^.]+$/, ''));
        showToast('拖入图片已上传插入');
      } catch (err) {
        showToast(err.message);
      }
    }
  });
}

document.addEventListener('compositionstart', () => {
  isComposing = true;
});
document.addEventListener('compositionend', (e) => {
  isComposing = false;
  if (document.activeElement?.closest('#wysSurface')) {
    markTopWysBlockEdited(e.target);
    checkWysTypingShortcuts();
    syncWysToState();
  }
});

document.addEventListener('click', async (e) => {
  if (!e.target.closest('#catPopover, #catPickerBtn')) {
    document.getElementById('catPopover')?.classList.add('hidden');
  }
  if (state.tagSuggest.open && !e.target.closest('#tagSuggestMenu, #tagInlineAdd, #projTechAddInput')) {
    closeTagSuggest();
  }
  if (state.ymdPicker.open && !e.target.closest('#datePickerPopover, [data-action="open-ymd-picker"]')) {
    closeYmdPicker();
  }
  if (state.caretMenu.open && !e.target.closest('#caretMenu')) {
    closeCaretMenu();
  }
  if (e.target.id === 'settingsModal') {
    state.settingsOpen = false;
    renderSettingsModal();
    return;
  }
  if (e.target.id === 'publishReviewModal') {
    state.publishReview.open = false;
    renderPublishReviewModal();
    return;
  }

  const richNode = e.target.closest('[data-wys-node="rich-block"]');
  const wysNode = richNode || e.target.closest('[data-wys-node]');
  if (wysNode && wysSurface?.contains(wysNode)) {
    e.preventDefault();
    openNodePopover(wysNode);
    return;
  }
  if (state.activeNodeEl && !e.target.closest('#nodePopover, [data-wys-node]')) {
    closeNodePopover();
  }

  const btn = e.target.closest('button, [data-action]');
  if (!btn?.dataset?.action) return;
  const action = btn.dataset.action;

  try {
    if (action === 'submit-auth-token') {
      const tok = document.getElementById('authTokenInput')?.value.trim() || '';
      state.authToken = tok;
      localStorage.setItem('mizuki_studio_token', tok);
      const chk = await apiFetch('/api/auth/check');
      if (chk.authenticated) {
        document.getElementById('authModal')?.classList.add('hidden');
        await loadWorkspaceData(false);
      } else {
        showToast('访问口令无效');
      }
    } else if (action === 'toggle-left') {
      state.leftCollapsed = !state.leftCollapsed;
      renderThemeAndShell();
    } else if (action === 'toggle-right') {
      state.rightOpen = !state.rightOpen;
      renderThemeAndShell();
    } else if (action === 'set-palette') {
      state.palette = btn.dataset.pal;
      localStorage.setItem('mizuki_studio_palette', state.palette);
      renderThemeAndShell();
    } else if (action === 'toggle-theme') {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      localStorage.setItem('mizuki_studio_theme', state.theme);
      renderThemeAndShell();
    } else if (action === 'open-publish-review') {
      await flushAllPendingSaves();
      await requestWorkspaceChanges({ interactive: true });
    } else if (action === 'close-publish-review') {
      state.publishReview.open = false;
      renderPublishReviewModal();
    } else if (action === 'set-pub-filter') {
      state.publishReview.filter = btn.dataset.pfilt;
      renderPublishReviewModal();
    } else if (action === 'toggle-chg-draft-pub') {
      const slug = btn.dataset.slug;
      const item = (state.publishReview.changes || []).find((c) => c.kind === 'post' && c.slug === slug);
      if (item && !item.publishExclude) {
        state.publishReview.draftPublishMap[slug] = !resolveDraftPublishDecision(item);
        renderPublishReviewModal();
      }
    } else if (action === 'toggle-chg-item') {
      const k = btn.dataset.ckey;
      state.publishReview.expandedKeys[k] = !state.publishReview.expandedKeys[k];
      renderPublishReviewModal();
    } else if (action === 'set-chg-vtab') {
      state.publishReview.viewTabs[btn.dataset.ckey] = btn.dataset.vtab;
      renderPublishReviewModal();
    } else if (action === 'jump-to-change') {
      const target = state.publishReview.changes.find((c) => c.key === btn.dataset.ckey);
      if (target?.jump) {
        state.publishReview.open = false;
        state.section = target.jump.section;
        if (target.jump.section === 'posts') {
          await selectPost(target.jump.id, target.jump.locale || 'zh', { forceReload: true });
        } else if (target.jump.section === 'create') {
          state.createTab = target.jump.sub || 'projects';
          if (state.createTab === 'projects') {
            state.activeProjectId = target.jump.id;
            state.activeProjectClientId =
              state.projects.find((x) => x.id === target.jump.id)?._clientId || '';
          } else {
            state.activeArtworkFile = target.jump.id;
          }
        } else if (target.jump.section === 'pages') {
          state.pagesTab = target.jump.sub || 'friends';
          if (target.jump.id) {
            state.activeFriendId = Number(target.jump.id);
            state.activeFriendClientId =
              state.friends.find((x) => x.id === state.activeFriendId)?._clientId || '';
          }
        }
        renderAll(true);
      }
    } else if (action === 'confirm-publish') {
      if (state.publishReview.loading || state.publishReview.error || state.publishReview.submitting) {
        return;
      }
      state.publishReview.submitting = true;
      renderPublishReviewModal();
      try {
        await flushAllPendingSaves();
        const selectedDraftSlugs = (state.publishReview.changes || [])
          .filter((c) => isUnlockedDraftChange(c) && resolveDraftPublishDecision(c))
          .map((c) => c.slug);
        const res = await apiFetch('/api/pipeline/publish', {
          json: {
            slugs: selectedDraftSlugs,
            flipDrafts: selectedDraftSlugs.length > 0,
          },
        });
        state.publishReview.open = false;
        renderPublishReviewModal();
        watchBackgroundJob(res.job);
      } finally {
        state.publishReview.submitting = false;
        if (state.publishReview.open) renderPublishReviewModal();
      }
    } else if (action === 'open-settings') {
      state.settingsOpen = true;
      renderSettingsModal();
    } else if (action === 'close-settings') {
      if (saveTimers.settings) await flushSettingsSave();
      state.settingsOpen = false;
      renderSettingsModal();
      if (state.section === 'posts') renderPostEditor(false);
    } else if (action === 'set-settings-tab') {
      state.settingsTab = btn.dataset.stab;
      renderSettingsModal();
    } else if (action === 'set-mizuki-src') {
      state.settings.mizukiSourceMode = btn.dataset.src;
      scheduleSettingsSave();
      renderSettingsModal();
    } else if (action === 'sync-mizuki-repo') {
      await flushSettingsSave();
      const res = await apiFetch('/api/settings/sync-repo', {
        json: {
          repoUrl: state.settings.mizukiRepoUrl,
          branch: state.settings.mizukiRepoBranch,
          targetDir: state.settings.mizukiDir,
        },
      });
      watchBackgroundJob(res.job);
      showToast('已启动主站仓库同步任务');
    } else if (action === 'clear-provider-key') {
      const prov = state.settings.llmBackend;
      if (prov && prov !== 'codex-cli') {
        state.providerKeyDrafts[prov] = '';
        state.clearProviderKeys[prov] = true;
        state.settings.llmApiKey = '';
        if (state.settings.providerHasKeys) state.settings.providerHasKeys[prov] = false;
        scheduleSettingsSave();
        renderSettingsModal();
      }
    } else if (action === 'probe-models') {
      btn.disabled = true;
      btn.textContent = '探测中...';
      try {
        const probe = await apiFetch('/api/settings/probe-models', {
          json: {
            llmBackend: state.settings.llmBackend,
            llmApiBase: state.settings.llmApiBase,
            llmApiKey: state.settings.llmApiKey,
          },
        });
        if (Array.isArray(probe.models) && probe.models.length) {
          state.settings.detectedModels = state.settings.llmModel
            ? [...new Set([state.settings.llmModel, ...probe.models])]
            : [...probe.models];
        }
        state.settings.lastProbeStatus = probe.message || `已探测 ${state.settings.detectedModels.length} 个模型`;
        showToast(state.settings.lastProbeStatus);
      } finally {
        btn.disabled = false;
        renderSettingsModal();
      }
    } else if (action === 'test-s3-conn') {
      btn.disabled = true;
      btn.textContent = '测试中...';
      try {
        const out = await apiFetch('/api/settings/test-s3', { json: state.settings });
        addLog(`存储桶连接正常: ${out.bucket}`);
        showToast(`连接成功 (${out.bucket})`);
      } finally {
        btn.disabled = false;
        btn.textContent = '测试连接';
      }
    } else if (action === 'toggle-secret-vis') {
      state.showSecretKey = !state.showSecretKey;
      renderSettingsModal();
    } else if (action === 'add-tax-row') {
      const kind = btn.dataset.kind;
      const inp = document.getElementById(kind === 'categories' ? 'addCatRowInp' : 'addTagRowInp');
      const parts = (inp?.value || '').trim().split(/[:：]/);
      const key = (parts[0] || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
      if (!key) {
        showToast('请按 key:中文:EN:JA 格式输入');
        return;
      }
      const zh = (parts[1] || parts[0]).trim();
      const en = (parts[2] || key).trim();
      const ja = (parts[3] || zh).trim();
      const res = await apiFetch('/api/taxonomy/upsert', {
        json: { kind, key, zh_CN: zh, en, ja },
      });
      applyServerTaxonomy(res.taxonomy);
      inp.value = '';
      renderSettingsModal();
      refreshPublishBadgeSilently();
      showToast('已添加');
    } else if (action === 'del-tax') {
      const mapKey = `${btn.dataset.kind}:${btn.dataset.key}`;
      await cancelPendingTaxonomyKey(mapKey);
      const res = await apiFetch('/api/taxonomy/delete', {
        json: { kind: btn.dataset.kind, key: btn.dataset.key },
      });
      applyServerTaxonomy(res.taxonomy);
      renderSettingsModal();
      refreshPublishBadgeSilently();
      showToast('已删除');
    } else if (action === 'switch-section') {
      await flushAllPendingSaves();
      state.section = btn.dataset.sec;
      state.search = '';
      const searchEl = document.getElementById('listSearch');
      if (searchEl) searchEl.value = '';
      closeNodePopover();
      renderAll(true);
    } else if (action === 'set-create-tab') {
      await flushAllPendingSaves();
      state.createTab = btn.dataset.ctab;
      renderAll(false);
    } else if (action === 'set-pages-tab') {
      await flushAllPendingSaves();
      state.pagesTab = btn.dataset.ptab;
      renderAll(false);
    } else if (action === 'set-filter') {
      state.filter = btn.dataset.filter;
      document.querySelectorAll('#postFilterStrip .filter-btn').forEach((b) =>
        b.classList.toggle('on', b.dataset.filter === state.filter)
      );
      renderLeftList();
    } else if (action === 'select-post') {
      await selectPost(btn.dataset.slug);
    } else if (action === 'select-project') {
      const targetCid = btn.dataset.cid || '';
      const targetId = btn.dataset.id || '';
      await flushProjectsSave();
      const matched =
        (targetCid && state.projects.find((x) => x._clientId === targetCid)) ||
        state.projects.find((x) => x.id === targetId) ||
        state.projects[0];
      state.activeProjectClientId = matched?._clientId || '';
      state.activeProjectId = matched?.id || '';
      renderLeftList();
      renderCreateView();
    } else if (action === 'select-artwork') {
      const targetFile = btn.dataset.file;
      await flushArtworkSave();
      state.activeArtworkFile = targetFile;
      renderLeftList();
      renderCreateView();
    } else if (action === 'select-friend') {
      const targetCid = btn.dataset.cid || '';
      const fallbackId = Number(btn.dataset.id);
      await flushFriendsSave();
      const matched =
        (targetCid && state.friends.find((x) => x._clientId === targetCid)) ||
        state.friends.find((x) => x.id === fallbackId) ||
        state.friends[0];
      state.activeFriendClientId = matched?._clientId || '';
      state.activeFriendId = matched?.id || 0;
      renderLeftList();
      renderPagesView();
    } else if (action === 'create-item') {
      await flushAllPendingSaves();
      const today = todayIsoDate();
      if (state.section === 'posts') {
        let idx = state.postsList.length + 1;
        let slug = `draft-${today}-${idx}`;
        while (state.postsList.some((p) => p.slug === slug)) {
          idx += 1;
          slug = `draft-${today}-${idx}`;
        }
        const defaultCat = Object.keys(state.categories)[0] || 'notes';
        state.currentPost = {
          _clientId: makeClientId(),
          slug,
          relativePath: `${slug}.md`,
          isNewUnsaved: true,
          revision: '',
          frontmatter: {
            title: '',
            published: today,
            updated: today,
            description: '',
            permalink: slug,
            image: '',
            tags: [],
            category: defaultCat,
            draft: true,
            publishExclude: false,
            pinned: false,
            encrypted: false,
            password: '',
          },
          body: '',
          variants: {},
        };
        state.activeSlug = slug;
        state.activeLocale = 'zh';
        state.postDirty = true;
        state.wysMutated = false;
        updateSummaryFromCurrentPost(state.currentPost);
        renderAll(true);
        document.getElementById('titleInput')?.focus();
      } else if (state.section === 'create' && state.createTab === 'projects') {
        const id = `project-${Date.now().toString(36).slice(-4)}`;
        const cid = makeClientId();
        state.projects.unshift({
          _clientId: cid,
          id,
          title: '新项目',
          category: 'web',
          status: 'in-progress',
          startDate: today,
          featured: false,
          liveDemo: '',
          sourceCode: '',
          image: '',
          techStack: ['TypeScript'],
          description: '项目简介...',
          enDesc: '',
          jaDesc: '',
        });
        state.activeProjectClientId = cid;
        state.activeProjectId = id;
        scheduleProjectsSave();
        renderAll(false);
      } else if (state.section === 'create' && state.createTab === 'artworks') {
        promptLocalFile(async (file) => {
          setSaveIndicator('saving', '上传作品中...');
          const out = await trackUpload(
            apiFetch('/api/artworks/upload', {
              method: 'POST',
              headers: {
                'Content-Type': file.type || 'application/octet-stream',
                'X-Filename': encodeURIComponent(file.name),
                'X-Published-At': today,
              },
              body: file,
            })
          );
          const dirtyOthers = new Map(
            state.artworks.filter((x) => x._dirty).map((x) => [x.file, x])
          );
          state.artworks = (out.artworks || []).map((srv) => dirtyOthers.get(srv.file) || srv);
          state.artworkDirty = state.artworks.some((x) => x._dirty);
          if (out.artwork) {
            state.activeArtworkFile = out.artwork.file;
          }
          if (state.artworkDirty) {
            setSaveIndicator('dirty', '待保存');
          } else {
            setSaveIndicator('ok');
          }
          renderAll(false);
          refreshPublishBadgeSilently();
          showToast('作品已入库并生成预览');
        });
      } else if (state.section === 'pages' && state.pagesTab === 'friends') {
        const tempId = Math.max(0, ...state.friends.map((f) => Number(f.id) || 0)) + 1;
        const cid = makeClientId();
        state.friends.unshift({
          _clientId: cid,
          id: tempId,
          title: '新友链',
          siteurl: 'https://example.com',
          imgurl: '',
          desc: '',
          tags: [],
        });
        state.activeFriendClientId = cid;
        state.activeFriendId = tempId;
        scheduleFriendsSave();
        renderAll(false);
      }
    } else if (action === 'delete-current-post') {
      const post = state.currentPost;
      if (!post) return;
      if (!window.confirm(`确定删除文章「${post.frontmatter.title || post.slug}」及其多语言变体？`)) return;
      cancelPostSaveTimer(post);
      dirtyPostsSet.delete(post);
      if (post._dirtyByLoc) post._dirtyByLoc = {};
      state.currentPost = null;
      state.activeSlug = '';
      state.postDirty = false;
      state.wysMutated = false;
      if (!post.isNewUnsaved) {
        await apiFetch(`/api/post?slug=${encodeURIComponent(post.slug)}`, { method: 'DELETE' });
      }
      state.postsList = state.postsList.filter(
        (p) => p._clientId !== post._clientId && p.slug !== post.slug
      );
      if (state.postsList[0]) {
        await selectPost(state.postsList[0].slug);
      }
      renderAll(true);
      refreshPublishBadgeSilently();
      showToast('文章已删除');
    } else if (action === 'upload-post-cover') {
      if (!state.currentPost || state.activeLocale !== 'zh') return;
      const originId = state.currentPost._clientId;
      promptLocalFile(async (file) => {
        const { url } = await uploadMediaFile(file, 'covers');
        if (state.currentPost?._clientId !== originId) return;
        state.currentPost.frontmatter.image = url;
        schedulePostSave();
        renderPostCoverSlot();
        showToast('封面已更新');
      });
    } else if (action === 'add-cover-by-url') {
      if (state.activeLocale !== 'zh') return;
      state.showCoverUrlBar = true;
      renderPostCoverSlot();
      document.getElementById('postCoverUrlInp')?.focus();
    } else if (action === 'toggle-cover-url') {
      if (state.activeLocale !== 'zh') return;
      state.showCoverUrlBar = !state.showCoverUrlBar;
      renderPostCoverSlot();
      if (state.showCoverUrlBar) document.getElementById('postCoverUrlInp')?.focus();
    } else if (action === 'remove-post-cover') {
      if (!state.currentPost || state.activeLocale !== 'zh') return;
      state.currentPost.frontmatter.image = '';
      state.showCoverUrlBar = false;
      schedulePostSave();
      renderPostCoverSlot();
    } else if (action === 'upload-proj-cover') {
      const originCid = state.activeProjectClientId;
      promptLocalFile(async (file) => {
        const { url } = await uploadMediaFile(file, 'projects');
        const p = state.projects.find((x) => x._clientId === originCid);
        if (!p) return;
        p.image = url;
        scheduleProjectsSave();
        if (state.activeProjectClientId === originCid) renderCreateView();
      });
    } else if (action === 'upload-artwork-img') {
      await flushArtworkSave();
      const targetArt = state.artworks.find((a) => a.file === state.activeArtworkFile);
      const targetArtFile = targetArt?.file || '';
      if (!targetArt || !targetArtFile) return;
      const genAtStart = targetArt._editGen || 0;
      promptLocalFile(async (file) => {
        setSaveIndicator('saving', '替换作品图中...');
        const out = await trackUpload(
          apiFetch('/api/artworks/replace', {
            method: 'POST',
            headers: {
              'Content-Type': file.type || 'application/octet-stream',
              'X-Target-File': encodeURIComponent(targetArtFile),
              'X-Filename': encodeURIComponent(file.name),
            },
            body: file,
          })
        );
        const newFile = out.artwork?.file || targetArtFile;
        const dirtyOthers = new Map(
          state.artworks.filter((x) => x._dirty && x.file !== targetArtFile).map((x) => [x.file, x])
        );
        if ((targetArt._editGen || 0) !== genAtStart) {
          // Concurrent metadata edit happened on targetArt while replace was uploading: keep newer fields & flush!
          targetArt.file = newFile;
          if (out.artwork) targetArt.previewUrl = out.artwork.previewUrl;
          dirtyOthers.set(newFile, targetArt);
          state.artworks = (out.artworks || []).map((srv) => dirtyOthers.get(srv.file) || srv);
          if (state.activeArtworkFile === targetArtFile) state.activeArtworkFile = newFile;
          scheduleArtworkSave(targetArt);
        } else {
          state.artworks = (out.artworks || []).map((srv) => dirtyOthers.get(srv.file) || srv);
          if (state.activeArtworkFile === targetArtFile) state.activeArtworkFile = newFile;
          setSaveIndicator('ok');
        }
        renderAll(false);
        refreshPublishBadgeSilently();
        showToast('作品图已无损替换');
      });
    } else if (action === 'upload-friend-avatar') {
      await flushFriendsSave();
      const originFriend =
        (state.activeFriendClientId &&
          state.friends.find((x) => x._clientId === state.activeFriendClientId)) ||
        state.friends.find((x) => x.id === state.activeFriendId);
      if (!originFriend) return;
      const originCid = originFriend._clientId;
      promptLocalFile(async (file) => {
        const { url } = await uploadMediaFile(file, 'friends');
        const target = state.friends.find((x) => x._clientId === originCid);
        if (!target) return;
        target.imgurl = url;
        scheduleFriendsSave();
        if (state.section === 'pages' && state.pagesTab === 'friends') renderPagesView();
      });
    } else if (action === 'toggle-raw-md') {
      if (!state.rawMdMode && state.wysMutated) syncWysToState();
      state.rawMdMode = !state.rawMdMode;
      renderPostEditor(true);
    } else if (action === 'toggle-draft') {
      if (!state.currentPost || state.activeLocale !== 'zh') return;
      if (state.currentPost.frontmatter.publishExclude) {
        showToast('已开启「锁定不发」，请先在属性区取消锁定再切换发布态');
        return;
      }
      state.currentPost.frontmatter.draft = !state.currentPost.frontmatter.draft;
      schedulePostSave();
      renderPostEditor(false);
    } else if (action === 'set-locale') {
      const nextLoc = normalizeUiPostLocale(btn.dataset.loc);
      if (nextLoc === state.activeLocale) return;
      await drainCurrentPostEdits();
      state.activeLocale = nextLoc;
      closeNodePopover();
      renderPostEditor(true);
    } else if (action === 'retranslate-current-locale') {
      if (!state.currentPost || state.activeLocale === 'zh') return;
      await flushAllPendingSaves();
      const res = await apiFetch('/api/pipeline/prepare', {
        json: {
          slug: state.currentPost.slug,
          languages: [state.activeLocale],
          forceTranslate: true,
        },
      });
      watchBackgroundJob(res.job);
    } else if (action === 'toggle-yaml-mode') {
      state.yamlMode = !state.yamlMode;
      renderPostEditor(false);
    } else if (action === 'generate-seo-desc') {
      if (!state.currentPost) return;
      if (!state.rawMdMode && state.wysMutated) syncWysToState();
      const originPost = state.currentPost;
      const originId = originPost._clientId;
      const originLoc = state.activeLocale;
      const snapDoc = activeDocFields(originPost, originLoc);
      const reqTitle = snapDoc.title;
      const reqBody = snapDoc.body;
      const prevDesc = snapDoc.description;
      btn.disabled = true;
      btn.textContent = '提炼中...';
      try {
        const res = await apiFetch('/api/post/generate-seo', {
          json: { title: reqTitle, body: reqBody },
        });
        if (res.description) {
          const targetObj = state.currentPost?._clientId === originId ? state.currentPost : originPost;
          const liveDoc = activeDocFields(targetObj, originLoc);
          if (liveDoc.description !== prevDesc) {
            showToast('检测到摘要已被手动修改，未覆盖手写内容');
          } else {
            liveDoc.description = res.description;
            schedulePostSave('', originLoc, targetObj);
            if (state.currentPost?._clientId === originId && state.activeLocale === originLoc) {
              renderPostEditor(false);
            }
            showToast('已提炼文章摘要');
          }
        }
      } finally {
        btn.disabled = false;
        btn.textContent = '自动提炼';
      }
    } else if (action === 'remove-tag') {
      if (!state.currentPost) return;
      state.currentPost.frontmatter.tags = state.currentPost.frontmatter.tags.filter(
        (t) => t !== btn.dataset.tag
      );
      schedulePostSave();
      renderPostEditor(false);
    } else if (action === 'open-cat-popover') {
      const rect = btn.getBoundingClientRect();
      const pop = document.getElementById('catPopover');
      state.catSuggest = { query: '', selectedIdx: 0, matches: [] };
      pop.style.top = `${rect.bottom + 5}px`;
      pop.style.left = `${rect.left}px`;
      pop.classList.remove('hidden');
      const fInp = document.getElementById('catFilterInput');
      fInp.value = '';
      renderCategoryPopoverList();
      fInp.focus();
    } else if (action === 'pick-cat') {
      if (!state.currentPost) return;
      const originId = state.currentPost._clientId;
      let chosen = btn.dataset.cat;
      if (chosen === '__new__') {
        chosen = await ensureTaxonomyTermRegistered('categories', btn.dataset.raw || '');
      }
      if (chosen && state.currentPost?._clientId === originId) {
        state.currentPost.frontmatter.category = chosen;
        document.getElementById('catPopover')?.classList.add('hidden');
        schedulePostSave();
        renderPostEditor(false);
      }
    } else if (action === 'pick-tag-sug') {
      await commitPickedTagSuggestion(Number(btn.dataset.sidx));
    } else if (action === 'open-ymd-picker') {
      openYmdPicker(btn, btn.dataset.ymdTarget);
    } else if (action === 'ymd-step') {
      let nm = state.ymdPicker.viewMonth + Number(btn.dataset.dm);
      let ny = state.ymdPicker.viewYear + Number(btn.dataset.dy);
      if (nm < 1) { nm = 12; ny -= 1; }
      if (nm > 12) { nm = 1; ny += 1; }
      state.ymdPicker.viewYear = ny;
      state.ymdPicker.viewMonth = nm;
      renderYmdPopover();
    } else if (action === 'pick-ymd-day') {
      const ymd = btn.dataset.ymd;
      state.ymdPicker.value = ymd;
      applyYmdTargetValue(state.ymdPicker.targetKind, ymd);
      closeYmdPicker();
    } else if (action === 'pick-ymd-today') {
      const today = todayIsoDate();
      state.ymdPicker.value = today;
      applyYmdTargetValue(state.ymdPicker.targetKind, today);
      closeYmdPicker();
    } else if (action === 'pick-directive') {
      insertRenderedDirectiveFromMenu(Number(btn.dataset.didx));
    } else if (action === 'insert-card-node') {
      const card = document.createElement('div');
      card.className = 'mz-card';
      card.contentEditable = 'false';
      card.dataset.wysNode = 'card';
      card.dataset.wysEdited = '1';
      card.dataset.rawDirective = 'tg';
      card.dataset.kind = 'tg';
      card.dataset.attr = 'url';
      card.dataset.val = 'https://t.me/channel/1';
      card.innerHTML = buildCardInnerHtml('tg', card.dataset.val);
      wysSurface.appendChild(card);
      state.wysMutated = true;
      syncWysToState();
      openNodePopover(card);
    } else if (action === 'insert-math-node') {
      const mb = document.createElement('div');
      mb.className = 'wys-math-block';
      mb.contentEditable = 'false';
      mb.dataset.wysNode = 'math-block';
      mb.dataset.wysEdited = '1';
      mb.dataset.latex = '';
      mb.innerHTML = renderLatexToHtml('', true);
      wysSurface.appendChild(mb);
      state.wysMutated = true;
      syncWysToState();
      openNodePopover(mb);
    } else if (action === 'pick-inline-image') {
      if (!state.currentPost) return;
      const originId = state.currentPost._clientId;
      const originLoc = state.activeLocale;
      promptLocalFile(async (file) => {
        const { url, fileName } = await uploadMediaFile(file, 'posts');
        insertUploadedImageNodeForOrigin(originId, originLoc, url, fileName.replace(/\.[^.]+$/, ''));
        showToast('图片已上传并插入正文');
      });
    } else if (action === 'np-ins-tex') {
      const inp = document.getElementById('npMathInput');
      if (inp && state.activeNodeEl) {
        const pos = inp.selectionStart ?? inp.value.length;
        const ins = btn.dataset.tex;
        inp.value = inp.value.slice(0, pos) + ins + inp.value.slice(pos);
        inp.focus();
        state.activeNodeEl.dataset.latex = inp.value;
        state.activeNodeEl.innerHTML = renderLatexToHtml(
          inp.value,
          state.activeNodeEl.dataset.wysNode === 'math-block'
        );
        markTopWysBlockEdited(state.activeNodeEl);
        syncWysToState();
      }
    } else if (action === 'toggle-math-display') {
      const el = state.activeNodeEl;
      if (!el) return;
      const tex = el.dataset.latex || '';
      state.wysMutated = true;
      if (el.dataset.wysNode === 'math-block') {
        const p = document.createElement('p');
        p.contentEditable = 'true';
        p.dataset.wysEdited = '1';
        const sp = document.createElement('span');
        sp.className = 'wys-math-inline';
        sp.contentEditable = 'false';
        sp.dataset.wysNode = 'math-inline';
        sp.dataset.latex = tex;
        sp.innerHTML = renderLatexToHtml(tex, false);
        p.appendChild(sp);
        el.replaceWith(p);
        syncWysToState();
        openNodePopover(sp);
      } else {
        const blk = document.createElement('div');
        blk.className = 'wys-math-block';
        blk.contentEditable = 'false';
        blk.dataset.wysNode = 'math-block';
        blk.dataset.wysEdited = '1';
        blk.dataset.latex = tex;
        blk.innerHTML = renderLatexToHtml(tex, true);
        const topBlock = el.closest('#wysSurface > *');
        const parentLi = el.closest('li');
        if (topBlock?.tagName === 'P' && topBlock.textContent.trim() === el.textContent.trim()) {
          topBlock.replaceWith(blk);
        } else {
          if (topBlock) topBlock.dataset.wysEdited = '1';
          if (parentLi && parentLi.textContent.trim() === el.textContent.trim()) {
            const listEl = parentLi.parentElement;
            parentLi.remove();
            if (listEl && listEl.children.length === 0) {
              listEl.replaceWith(blk);
              syncWysToState();
              openNodePopover(blk);
              return;
            }
          } else {
            el.remove();
          }
          if (topBlock?.nextSibling) wysSurface.insertBefore(blk, topBlock.nextSibling);
          else wysSurface.appendChild(blk);
        }
        syncWysToState();
        openNodePopover(blk);
      }
    } else if (action === 'set-card-kind') {
      const el = state.activeNodeEl;
      if (!el) return;
      const ck = btn.dataset.ck;
      el.dataset.kind = ck;
      el.dataset.rawDirective = ck;
      el.dataset.attr = ck === 'github' ? 'repo' : 'url';
      el.dataset.wysEdited = '1';
      el.innerHTML = buildCardInnerHtml(ck, el.dataset.val || '');
      state.wysMutated = true;
      syncWysToState();
      openNodePopover(el);
    } else if (action === 'convert-link-to-card') {
      const el = state.activeNodeEl;
      if (!el) return;
      const u = el.dataset.href || '';
      let kind = 'site';
      let val = u;
      if (/(?:x|twitter)\.com\/[^/]+\/status\/\d+/i.test(u)) {
        kind = 'x';
        val = u.replace('twitter.com', 'x.com').split('?')[0];
      } else if (/t\.me\/(?:s\/)?([a-zA-Z0-9_]+)\/(\d+)/i.test(u)) {
        const m = u.match(/t\.me\/(?:s\/)?([a-zA-Z0-9_]+)\/(\d+)/i);
        kind = 'tg';
        val = `https://t.me/${m[1]}/${m[2]}`;
      } else if (/github\.com\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)/i.test(u)) {
        kind = 'github';
        val = u.match(/github\.com\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)/i)[1].replace(/\.git$/, '');
      }
      const card = document.createElement('div');
      card.className = 'mz-card';
      card.contentEditable = 'false';
      card.dataset.wysNode = 'card';
      card.dataset.wysEdited = '1';
      card.dataset.rawDirective = kind;
      card.dataset.kind = kind;
      card.dataset.attr = kind === 'github' ? 'repo' : 'url';
      card.dataset.val = val;
      card.innerHTML = buildCardInnerHtml(kind, val);
      const topBlock = el.closest('#wysSurface > *');
      const parentLi = el.closest('li');
      if (topBlock?.tagName === 'P' && topBlock.textContent.trim() === el.textContent.trim()) {
        topBlock.replaceWith(card);
      } else {
        if (topBlock) topBlock.dataset.wysEdited = '1';
        if (parentLi && parentLi.textContent.trim() === el.textContent.trim()) {
          const listEl = parentLi.parentElement;
          parentLi.remove();
          if (listEl && listEl.children.length === 0) {
            listEl.replaceWith(card);
            state.wysMutated = true;
            syncWysToState();
            openNodePopover(card);
            return;
          }
        } else {
          el.remove();
        }
        if (topBlock && topBlock.nextSibling) wysSurface.insertBefore(card, topBlock.nextSibling);
        else wysSurface.appendChild(card);
      }
      state.wysMutated = true;
      syncWysToState();
      openNodePopover(card);
    } else if (action === 'replace-node-img') {
      const el = state.activeNodeEl;
      if (!el || !state.currentPost) return;
      const originId = state.currentPost._clientId;
      promptLocalFile(async (file) => {
        const { url, fileName } = await uploadMediaFile(file, 'posts');
        if (state.currentPost?._clientId !== originId || !wysSurface.contains(el)) return;
        const alt = fileName.replace(/\.[^.]+$/, '');
        el.dataset.src = url;
        el.dataset.alt = alt;
        el.dataset.wysEdited = '1';
        const disp = resolveDisplayImageUrl(url, 'post', alt);
        el.innerHTML = `<img src="${escapeHtml(disp)}" alt="${escapeHtml(alt)}" /><figcaption>${escapeHtml(alt)} · <span class="mono">${escapeHtml(url)}</span></figcaption>`;
        state.wysMutated = true;
        syncWysToState();
        closeNodePopover();
      });
    } else if (action === 'remove-active-node') {
      if (state.activeNodeEl) {
        markTopWysBlockEdited(state.activeNodeEl.parentElement);
        state.activeNodeEl.remove();
        state.wysMutated = true;
        closeNodePopover();
        syncWysToState();
      }
    } else if (action === 'close-node-pop') {
      closeNodePopover();
    } else if (action === 'remove-proj-tech') {
      const p =
        state.projects.find((x) => x._clientId === state.activeProjectClientId) ||
        (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
      if (p) {
        p.techStack = p.techStack.filter((t) => t !== btn.dataset.tech);
        scheduleProjectsSave();
        renderCreateView();
      }
    } else if (action === 'translate-project') {
      await flushProjectsSave();
      const res = await apiFetch('/api/pipeline/translate-data', {
        json: { targets: ['projects'] },
      });
      watchBackgroundJob(res.job);
    } else if (action === 'delete-project') {
      const p =
        state.projects.find((x) => x._clientId === state.activeProjectClientId) ||
        (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
      if (!p || !window.confirm(`确定移除项目「${p.title}」？`)) return;
      state.projects = state.projects.filter((x) => x._clientId !== p._clientId);
      state.activeProjectClientId = state.projects[0]?._clientId || '';
      state.activeProjectId = state.projects[0]?.id || '';
      state.projectsEditGen += 1;
      state.projectsDirty = true;
      await flushProjectsSave();
      renderAll(false);
    } else if (action === 'delete-artwork') {
      const art = state.artworks.find((a) => a.file === state.activeArtworkFile);
      if (!art || !window.confirm(`确定从画廊删除作品「${art.title}」(${art.file})？`)) return;
      art._dirty = false;
      art._metaDirty = false;
      art._fileDirty = false;
      delete art.draftFile;
      const dirtyOthers = new Map(
        state.artworks.filter((x) => x._dirty && x.file !== art.file).map((x) => [x.file, x])
      );
      if (!dirtyOthers.size) {
        clearTimeout(saveTimers.artwork);
        saveTimers.artwork = null;
      }
      const out = await apiFetch('/api/artworks/delete', { json: { file: art.file } });
      state.artworks = (out.artworks || []).map((srv) => dirtyOthers.get(srv.file) || srv);
      state.artworkDirty = state.artworks.some((x) => x._dirty);
      state.activeArtworkFile = state.artworks[0]?.file || '';
      renderAll(false);
      refreshPublishBadgeSilently();
      showToast('作品已移除');
    } else if (action === 'pick-diary-image') {
      promptLocalFile(async (file) => {
        const { url } = await uploadMediaFile(file, 'diary');
        state.newDiaryImages.push(url);
        renderDiaryView();
      });
    } else if (action === 'remove-new-diary-img') {
      state.newDiaryImages.splice(Number(btn.dataset.idx), 1);
      renderDiaryView();
    } else if (action === 'add-diary') {
      await waitForPendingUploads();
      await runSerializedDiaryMutation(async () => {
        while (state.diariesDirty) {
          await flushDiariesSaveUnlocked();
        }
        const inp = document.getElementById('newDiaryText');
        const txt = inp?.value.trim() || '';
        if (!txt) return;
        const submittedImages = [...state.newDiaryImages];
        state.newDiaryImages = [];
        if (inp) inp.value = '';
        renderNewDiaryThumbs();
        setSaveIndicator('saving', '写入动态...');
        const genBeforeQuick = state.diariesEditGen;
        try {
          const res = await apiFetch('/api/diary/quick', {
            json: {
              content: txt,
              images: submittedImages,
              autoTranslate: true,
            },
          });
          const serverItems = normalizeDiariesFromServer(res.items || []);
          if (state.diariesEditGen === genBeforeQuick && !state.diariesDirty) {
            state.diaries = serverItems;
            renderDiaryView();
          } else {
            // Preserve concurrent edits & active focus on existing diary items while prepending the newly added entry
            const existingDates = new Set(state.diaries.map((d) => d.date));
            const addedItems = serverItems.filter((d) => !existingDates.has(d.date));
            if (addedItems.length) {
              state.diaries.unshift(...addedItems);
              renderDiaryView();
              state.diariesDirty = true;
              await flushDiariesSaveUnlocked();
            }
          }
          if (!state.diariesDirty) setSaveIndicator('ok');
          renderLeftList();
          refreshPublishBadgeSilently();
          if (res.job) watchBackgroundJob(res.job);
          else showToast('动态已写入');
        } catch (err) {
          const curInp = document.getElementById('newDiaryText');
          if (curInp) {
            curInp.value = curInp.value ? `${txt}\n${curInp.value}` : txt;
          }
          state.newDiaryImages = [...submittedImages, ...state.newDiaryImages];
          renderNewDiaryThumbs();
          throw err;
        }
      });
    } else if (action === 'translate-all-diaries') {
      await flushDiariesSave();
      const res = await apiFetch('/api/pipeline/translate-data', {
        json: { targets: ['diary'] },
      });
      watchBackgroundJob(res.job);
    } else if (action === 'delete-diary') {
      await flushDiariesSave();
      const targetCid = btn.dataset.diaryCid || '';
      const targetDate = btn.dataset.diaryDate || '';
      const target =
        (targetCid && state.diaries.find((x) => x._clientId === targetCid)) ||
        (targetDate && state.diaries.find((x) => x.date === targetDate));
      if (!target || !window.confirm('确定删除这条动态？')) return;
      const genBeforeDel = state.diariesEditGen;
      const res = await apiFetch('/api/diary/delete', {
        json: { date: target.date, content: target.content },
      });
      if (state.diariesEditGen === genBeforeDel && !state.diariesDirty) {
        state.diaries = normalizeDiariesFromServer(res.items || []);
      } else {
        state.diaries = state.diaries.filter(
          (d) => d._clientId !== target._clientId && !(d.date === target.date && d.content === target.content)
        );
        scheduleDiariesSave();
      }
      renderDiaryView();
      renderLeftList();
      refreshPublishBadgeSilently();
    } else if (action === 'delete-friend') {
      const f =
        (state.activeFriendClientId &&
          state.friends.find((x) => x._clientId === state.activeFriendClientId)) ||
        state.friends.find((x) => x.id === state.activeFriendId);
      if (!f || !window.confirm(`确定移除友链「${f.title}」？`)) return;
      state.friends = state.friends.filter((x) => x._clientId !== f._clientId);
      state.activeFriendClientId = state.friends[0]?._clientId || '';
      state.activeFriendId = state.friends[0]?.id || 0;
      state.friendsEditGen += 1;
      state.friendsDirty = true;
      await flushFriendsSave();
      renderAll(false);
    } else if (action === 'set-about-loc') {
      await flushAboutSave();
      state.aboutLocale = btn.dataset.loc;
      renderPagesView();
    } else if (action === 'translate-about') {
      await flushAboutSave();
      const res = await apiFetch('/api/pipeline/translate-data', {
        json: { targets: ['about'] },
      });
      watchBackgroundJob(res.job);
    } else if (action === 'stop-preview') {
      const res = await apiFetch('/api/preview/stop', { json: {} });
      state.previewStatus = res.preview;
      renderThemeAndShell();
      addLog('已停用本地预览进程');
      showToast('本地预览已休眠');
    } else if (action === 'run-step') {
      const step = btn.dataset.step;
      await flushAllPendingSaves();

      if (step === 'save') {
        showToast('已保存');
      } else if (step === 'prep') {
        if (state.section === 'posts' && state.currentPost) {
          const res = await apiFetch('/api/pipeline/prepare', {
            json: { slug: state.currentPost.slug },
          });
          watchBackgroundJob(res.job);
        } else if (state.section === 'create' && state.createTab === 'projects') {
          const res = await apiFetch('/api/pipeline/translate-data', {
            json: { targets: ['projects'] },
          });
          watchBackgroundJob(res.job);
        } else if (state.section === 'diary') {
          const res = await apiFetch('/api/pipeline/translate-data', {
            json: { targets: ['diary'] },
          });
          watchBackgroundJob(res.job);
        } else if (state.section === 'pages' && state.pagesTab === 'about') {
          const res = await apiFetch('/api/pipeline/translate-data', {
            json: { targets: ['about'] },
          });
          watchBackgroundJob(res.job);
        }
      } else if (step === 'preview') {
        showToast('正在唤醒本地预览...');
        const res = await apiFetch('/api/preview/start', { json: {} });
        state.previewStatus = res.preview;
        renderThemeAndShell();
        const port = res.preview?.port || state.settings.previewPort || 4321;
        const origin = `${window.location.protocol}//${window.location.hostname}:${port}`;
        let subPath = '/';
        if (state.section === 'posts' && state.currentPost) {
          const locKey =
            state.activeLocale === 'zh'
              ? 'cn'
              : state.activeLocale === 'ja'
                ? 'jp'
                : state.activeLocale;
          subPath =
            state.currentPost.previewPaths?.[locKey] ||
            (locKey === 'cn' && state.currentPost.frontmatter.permalink
              ? `/${state.currentPost.frontmatter.permalink.replace(/^\/+|\/+$/g, '')}/`
              : `${locKey === 'cn' ? '' : `/${locKey}`}/posts/${state.currentPost.slug}/`);
        } else if (state.section === 'create') {
          subPath = state.createTab === 'artworks' ? '/gallery/' : '/projects/';
        } else if (state.section === 'diary') {
          subPath = '/diary/';
        } else if (state.section === 'pages') {
          subPath = state.pagesTab === 'about' ? '/about/' : '/friends/';
        }
        const targetUrl = `${origin}${subPath}`;
        addLog(`本地预览就绪: ${targetUrl}`);
        window.open(targetUrl, '_blank', 'noopener');
      }
    } else if (action === 'clear-logs') {
      state.logs = [];
      renderLogs();
    }
  } catch (err) {
    if (err?.message) showToast(err.message);
  }
});

document.addEventListener('input', (e) => {
  const el = e.target;
  if (!el) return;

  if (el.id === 'listSearch') {
    state.search = el.value;
    renderLeftList();
  } else if (el.id === 'titleInput' && state.currentPost) {
    autoGrow(el, 32);
    activeDocFields().title = el.value;
    if (state.activeLocale === 'zh') markAllPostVariantsStaleOnSourceEdit(state.currentPost);
    schedulePostSave();
  } else if (el.id === 'descInput' && state.currentPost) {
    autoGrow(el, 38);
    activeDocFields().description = el.value;
    if (state.activeLocale === 'zh') markAllPostVariantsStaleOnSourceEdit(state.currentPost);
    document.getElementById('descCountText').textContent = `${el.value.length} 字`;
    schedulePostSave();
  } else if (el.id === 'postCoverUrlInp' && state.currentPost && state.activeLocale === 'zh') {
    const val = el.value.trim();
    state.currentPost.frontmatter.image = val;
    const heroImg = document.getElementById('postHeroImg');
    if (heroImg && val) {
      heroImg.src = resolveDisplayImageUrl(val, 'post', state.currentPost.frontmatter.title);
    }
    schedulePostSave();
  } else if (el.id === 'slugInput' && state.currentPost) {
    const prevSlug = state.currentPost.slug;
    const clean = el.value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9/_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (state.currentPost.isNewUnsaved) {
      if (clean) {
        state.currentPost.slug = clean;
        state.activeSlug = clean;
        state.currentPost.frontmatter.permalink = clean.split('/').pop();
        document.getElementById('crumbLeaf').textContent = `${clean}.md`;
      }
    } else {
      state.currentPost.frontmatter.permalink = clean;
    }
    schedulePostSave(prevSlug);
  } else if (el.id === 'pubFlipDraftsChk') {
    const unlocked = (state.publishReview.changes || []).filter(isUnlockedDraftChange);
    for (const c of unlocked) {
      state.publishReview.draftPublishMap[c.slug] = el.checked;
    }
    renderPublishReviewModal();
  } else if (el.id === 'publishExcludeCheck' && state.currentPost) {
    state.currentPost.frontmatter.publishExclude = el.checked;
    if (el.checked) {
      state.currentPost.frontmatter.draft = true;
    }
    schedulePostSave();
    renderPostEditor(false);
  } else if (el.id === 'pinnedCheck' && state.currentPost) {
    state.currentPost.frontmatter.pinned = el.checked;
    schedulePostSave();
  } else if (el.id === 'encryptedCheck' && state.currentPost) {
    state.currentPost.frontmatter.encrypted = el.checked;
    if (!el.checked) {
      state.currentPost.frontmatter.password = '';
      const pwInp = document.getElementById('passwordInput');
      if (pwInp) pwInp.value = '';
    }
    document.getElementById('passwordInput')?.classList.toggle('hidden', !el.checked);
    if (el.checked && !String(state.currentPost.frontmatter.password || '').trim()) {
      state.postEditGen += 1;
      state.postDirty = true;
      markPostLocaleDirty(state.currentPost, 'zh');
      setSaveIndicator('dirty', '需填写加密密码');
      updateSummaryFromCurrentPost(state.currentPost);
      renderLeftList();
      document.getElementById('passwordInput')?.focus();
    } else {
      schedulePostSave();
    }
  } else if (el.id === 'passwordInput' && state.currentPost) {
    state.currentPost.frontmatter.password = el.value;
    schedulePostSave();
  } else if (el.id === 'rawMdTextarea' && state.currentPost) {
    autoGrow(el, 380);
    activeDocFields().body = el.value;
    if (state.activeLocale === 'zh') {
      markAllPostVariantsStaleOnSourceEdit(state.currentPost);
    }
    schedulePostSave();
    renderWordCount();
  } else if (el.id === 'npMathInput' && state.activeNodeEl) {
    if (el.tagName === 'TEXTAREA') autoGrow(el, 76);
    state.activeNodeEl.dataset.latex = el.value;
    state.activeNodeEl.innerHTML = renderLatexToHtml(
      el.value,
      state.activeNodeEl.dataset.wysNode === 'math-block'
    );
    markTopWysBlockEdited(state.activeNodeEl);
    syncWysToState();
  } else if (el.id === 'npRichMdInput' && state.activeNodeEl) {
    autoGrow(el, 100);
    state.activeNodeEl.dataset.rawMd = el.value;
    state.activeNodeEl.innerHTML = buildRichBlockPreviewHtml(
      el.value,
      state.activeNodeEl.dataset.label || '结构块'
    );
    markTopWysBlockEdited(state.activeNodeEl);
    syncWysToState();
  } else if (el.id === 'catFilterInput') {
    state.catSuggest.query = el.value;
    state.catSuggest.selectedIdx = 0;
    renderCategoryPopoverList();
  } else if (el.id === 'ymdDirectInput') {
    const v = el.value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      const [yy, mm] = v.split('-').map(Number);
      if (mm >= 1 && mm <= 12) {
        state.ymdPicker.value = v;
        state.ymdPicker.viewYear = yy;
        state.ymdPicker.viewMonth = mm;
        applyYmdTargetValue(state.ymdPicker.targetKind, v);
      }
    }
  } else if (el.id === 'npCardInput' && state.activeNodeEl) {
    state.activeNodeEl.dataset.val = el.value;
    state.activeNodeEl.innerHTML = buildCardInnerHtml(state.activeNodeEl.dataset.kind, el.value);
    markTopWysBlockEdited(state.activeNodeEl);
    syncWysToState();
  } else if ((el.id === 'npLinkText' || el.id === 'npLinkHref') && state.activeNodeEl) {
    const txt = document.getElementById('npLinkText').value;
    const href = document.getElementById('npLinkHref').value;
    state.activeNodeEl.textContent = txt || href;
    state.activeNodeEl.dataset.href = href;
    state.activeNodeEl.setAttribute('href', href);
    markTopWysBlockEdited(state.activeNodeEl);
    syncWysToState();
  } else if ((el.id === 'npImgAlt' || el.id === 'npImgSrc') && state.activeNodeEl) {
    const alt = document.getElementById('npImgAlt').value;
    const src = document.getElementById('npImgSrc').value;
    state.activeNodeEl.dataset.alt = alt;
    state.activeNodeEl.dataset.src = src;
    const img = state.activeNodeEl.querySelector('img');
    const cap = state.activeNodeEl.querySelector('figcaption');
    if (img) img.src = resolveDisplayImageUrl(src, 'post', alt);
    if (cap) cap.innerHTML = `${escapeHtml(alt || '图片')} · <span class="mono">${escapeHtml(src)}</span>`;
    markTopWysBlockEdited(state.activeNodeEl);
    syncWysToState();
  } else if (el.id === 'aboutMdTextarea') {
    autoGrow(el, 260);
    if (state.aboutLocale === 'zh') {
      state.about.zh = el.value;
    } else {
      if (!state.about.variants[state.aboutLocale]) {
        state.about.variants[state.aboutLocale] = { body: '', revision: '' };
      }
      state.about.variants[state.aboutLocale].body = el.value;
    }
    scheduleAboutSave();
  } else if (el.dataset.pfield) {
    const p =
      state.projects.find((x) => x._clientId === state.activeProjectClientId) ||
      (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
    if (!p) return;
    const f = el.dataset.pfield;
    if (f === 'id') {
      if (!p._prevId) p._prevId = p.id;
      p.draftId = el.value.trim();
      document.getElementById('crumbLeaf').textContent = p.draftId || p.id;
    } else {
      p[f] = el.type === 'checkbox' ? el.checked : el.value;
      if (f === 'enDesc' || f === 'jaDesc') p._editedTranslations = true;
    }
    if (f === 'image') {
      const hero = document.getElementById('projHeroImg');
      if (hero && p.image) hero.src = resolveDisplayImageUrl(p.image, 'project', p.title);
    }
    if (el.tagName === 'TEXTAREA') autoGrow(el, 60);
    scheduleProjectsSave();
  } else if (el.dataset.afield) {
    const a = state.artworks.find((x) => x.file === state.activeArtworkFile);
    if (!a) return;
    const f = el.dataset.afield;
    if (f === 'file') {
      a.draftFile = el.value.trim();
      a._fileDirty = true;
    } else {
      a[f] = el.type === 'checkbox' ? el.checked : el.value;
      a._metaDirty = true;
    }
    if (el.tagName === 'TEXTAREA') autoGrow(el, 60);
    scheduleArtworkSave(a);
  } else if (el.dataset.diaryCid || el.dataset.diaryDate) {
    const d =
      (el.dataset.diaryCid && state.diaries.find((x) => x._clientId === el.dataset.diaryCid)) ||
      (el.dataset.diaryDate && state.diaries.find((x) => x.date === el.dataset.diaryDate));
    if (!d) return;
    d[el.dataset.dfield] = el.value;
    if (el.dataset.dfield === 'en' || el.dataset.dfield === 'ja') d._editedTranslations = true;
    if (el.tagName === 'TEXTAREA') autoGrow(el, 46);
    scheduleDiariesSave();
  } else if (el.dataset.ffield) {
    const f =
      (state.activeFriendClientId &&
        state.friends.find((x) => x._clientId === state.activeFriendClientId)) ||
      state.friends.find((x) => x.id === state.activeFriendId);
    if (!f) return;
    const k = el.dataset.ffield;
    f[k] = el.value;
    if (k === 'imgurl') {
      const av = document.getElementById('friendHeroImg');
      if (av) av.src = resolveDisplayImageUrl(f.imgurl, 'friend', f.title) || makeFallbackThumbUri('friend', f.title, '');
    }
    if (el.tagName === 'TEXTAREA') autoGrow(el, 52);
    scheduleFriendsSave();
  } else if (el.dataset.sfield) {
    const sf = el.dataset.sfield;
    if (el.type === 'checkbox') state.settings[sf] = el.checked;
    else if (el.type === 'number') state.settings[sf] = Number(el.value) || 0;
    else state.settings[sf] = el.value;

    if (sf === 'llmApiKey') {
      const curProv = state.settings.llmBackend;
      if (curProv && curProv !== 'codex-cli') {
        state.providerKeyDrafts[curProv] = el.value;
        if (el.value === '') {
          state.clearProviderKeys[curProv] = true;
        } else {
          delete state.clearProviderKeys[curProv];
        }
      }
    } else if (sf === 'llmBackend') {
      const nextBackend = el.value;
      const allDefaults = Object.values(PROVIDER_DEFAULT_API_BASES);
      if (!state.settings.llmApiBase || allDefaults.includes(state.settings.llmApiBase)) {
        state.settings.llmApiBase =
          PROVIDER_DEFAULT_API_BASES[nextBackend] || PROVIDER_DEFAULT_API_BASES['openai-api'];
      }
      state.settings.llmApiKey =
        nextBackend === 'codex-cli'
          ? ''
          : state.providerKeyDrafts[nextBackend] ??
            (state.settings.providerHasKeys?.[nextBackend] ? '••••••••' : '');
      const fallback = DEFAULT_PROVIDER_MODELS[nextBackend] || DEFAULT_PROVIDER_MODELS['openai-api'];
      state.settings.detectedModels = [...fallback];
      if (state.settings.llmModel && !fallback.includes(state.settings.llmModel)) {
        state.settings.llmModel = '';
      }
      state.settings.lastProbeStatus = '正在自动探测模型...';
      const probeSeq = ++state.modelProbeSeq;
      renderSettingsModal();
      apiFetch('/api/settings/probe-models', {
        json: {
          llmBackend: state.settings.llmBackend,
          llmApiBase: state.settings.llmApiBase,
          llmApiKey: state.settings.llmApiKey,
        },
      })
        .then((probe) => {
          if (probeSeq !== state.modelProbeSeq || state.settings.llmBackend !== nextBackend) return;
          if (Array.isArray(probe.models) && probe.models.length) {
            state.settings.detectedModels = state.settings.llmModel
              ? [...new Set([state.settings.llmModel, ...probe.models])]
              : [...probe.models];
          }
          state.settings.lastProbeStatus = probe.message || '';
          if (state.settingsOpen && state.settingsTab === 'llm') renderSettingsModal();
        })
        .catch(() => {});
    }
    renderThemeAndShell();
    scheduleSettingsSave();
  } else if (el.dataset.transLang) {
    const langSet = new Set(Array.isArray(state.settings.transLangs) ? state.settings.transLangs : []);
    if (el.checked) langSet.add(el.dataset.transLang);
    else langSet.delete(el.dataset.transLang);
    state.settings.transLangs = [...langSet];
    scheduleSettingsSave();
  } else if (el.dataset.taxKind) {
    const kind = el.dataset.taxKind;
    const key = el.dataset.taxKey;
    const entry = state[kind]?.[key];
    if (entry) {
      entry[el.dataset.taxCol] = el.value;
      const mapKey = `${kind}:${key}`;
      const prev = pendingTaxonomyTimers.get(mapKey);
      if (prev) clearTimeout(prev.timer);
      const payload = {
        kind,
        key,
        zh_CN: entry.zh,
        en: entry.en,
        ja: entry.ja,
        aliases: entry.aliases,
      };
      const timer = setTimeout(() => {
        flushSingleTaxonomyKey(mapKey).catch((err) => showToast(err.message));
      }, 600);
      pendingTaxonomyTimers.set(mapKey, { timer, payload });
    }
  }
});

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    flushAllPendingSaves()
      .then(() => showToast('已保存'))
      .catch((err) => showToast(err.message));
    return;
  }

  if (state.caretMenu.open && !isComposing) {
    const items = state.caretMenu.items;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      state.caretMenu.selectedIdx = (state.caretMenu.selectedIdx + 1) % items.length;
      renderCaretMenuList();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      state.caretMenu.selectedIdx = (state.caretMenu.selectedIdx - 1 + items.length) % items.length;
      renderCaretMenuList();
      return;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      insertRenderedDirectiveFromMenu(state.caretMenu.selectedIdx);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeCaretMenu();
      return;
    }
  }

  if (e.key === 'Escape') {
    if (state.activeNodeEl) {
      e.preventDefault();
      closeNodePopover();
    } else if (state.publishReview.open) {
      e.preventDefault();
      state.publishReview.open = false;
      renderPublishReviewModal();
    } else if (state.settingsOpen) {
      e.preventDefault();
      state.settingsOpen = false;
      renderSettingsModal();
    }
  }

  if (e.target?.id === 'catFilterInput' && !isComposing) {
    const list = state.catSuggest.matches || [];
    if (e.key === 'ArrowDown' && list.length) {
      e.preventDefault();
      state.catSuggest.selectedIdx = (state.catSuggest.selectedIdx + 1) % list.length;
      renderCategoryPopoverList();
      return;
    }
    if (e.key === 'ArrowUp' && list.length) {
      e.preventDefault();
      state.catSuggest.selectedIdx = (state.catSuggest.selectedIdx - 1 + list.length) % list.length;
      renderCategoryPopoverList();
      return;
    }
    if (e.key === 'Enter' && list.length) {
      e.preventDefault();
      const picked = list[state.catSuggest.selectedIdx];
      const btnEl = document.querySelector(`#catOptionsList [data-cat="${picked.key}"]`);
      btnEl?.click();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      document.getElementById('catPopover')?.classList.add('hidden');
      return;
    }
  }

  if (e.target?.id === 'ymdDirectInput' && e.key === 'Enter') {
    e.preventDefault();
    const v = e.target.value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      applyYmdTargetValue(state.ymdPicker.targetKind, v);
      closeYmdPicker();
    }
    return;
  }

  if (e.target?.id === 'npMathInput' || e.target?.id === 'npRichMdInput') {
    const isTextarea = e.target.tagName === 'TEXTAREA';
    if ((!isTextarea && e.key === 'Enter') || (isTextarea && e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      closeNodePopover();
      return;
    }
  }

  if (e.key === 'Enter' && (e.target?.id === 'npCardInput' || e.target?.id === 'npLinkHref' || e.target?.id === 'authTokenInput')) {
    e.preventDefault();
    if (e.target.id === 'authTokenInput') {
      document.querySelector('[data-action="submit-auth-token"]')?.click();
    } else {
      closeNodePopover();
    }
  }
});

window.addEventListener('beforeunload', (e) => {
  if (
    state.postDirty ||
    state.projectsDirty ||
    state.artworkDirty ||
    state.diariesDirty ||
    state.friendsDirty ||
    state.aboutDirty ||
    state.pendingUploads.size > 0
  ) {
    e.preventDefault();
    e.returnValue = '';
  }
});

/* ===================================================================
   Boot
   =================================================================== */
renderThemeAndShell();
apiFetch('/api/auth/check')
  .then((chk) => {
    if (chk.authRequired && !chk.authenticated) {
      document.getElementById('authModal')?.classList.remove('hidden');
      document.getElementById('authTokenInput')?.focus();
      return;
    }
    return loadWorkspaceData(false);
  })
  .catch((err) => {
    addLog(`初始化连接提示: ${err.message}`);
  });

window.addEventListener('katex-ready', () => {
  document.querySelectorAll('[data-wys-node="math-block"], [data-wys-node="math-inline"]').forEach((el) => {
    el.innerHTML = renderLatexToHtml(el.dataset.latex || '', el.dataset.wysNode === 'math-block');
  });
});
