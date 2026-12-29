import { isPreviewMode } from './preview.js';

/* Mizuki Studio Frontend — Lossless Rendered WYSIWYG Surface, Live Previews, Settings & Pre-Publish Diff */

export const DIRECTIVES = [
  { key: 'x', syntax: '::x', label: 'X 推文卡片', attr: 'url', defaultVal: 'https://x.com/user/status/1900000000' },
  { key: 'tg', syntax: '::tg', label: 'Telegram 消息卡片', attr: 'url', defaultVal: 'https://t.me/channel/1' },
  { key: 'github', syntax: '::github', label: 'GitHub 仓库卡片', attr: 'repo', defaultVal: 'Hebi8/Mizuki' },
  { key: 'site', syntax: '::site', label: '网页链接卡片', attr: 'url', defaultVal: 'https://dreaife.tokyo/' },
  { key: 'tip', syntax: ':::tip', label: '技巧提示框', isCallout: true, kind: 'tip', title: '提示' },
  { key: 'note', syntax: ':::note', label: '补充说明框', isCallout: true, kind: 'note', title: '说明' },
  { key: 'warning', syntax: ':::warning', label: '注意事项框', isCallout: true, kind: 'warning', title: '注意' },
];

export const DEFAULT_PROVIDER_MODELS = {
  'codex-cli': ['gpt-5.4', 'gpt-5.3-codex', 'gpt-6.3-astra', 'o4-mini'],
  'openai-api': ['gpt-5.4', 'gpt-5.4-mini', 'gpt-4.1', 'o4-mini'],
  'anthropic-api': ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5'],
  'gemini-api': ['gemini-3.1-pro-preview', 'gemini-3-flash-preview', 'gemini-2.5-pro'],
};

export const PROVIDER_DEFAULT_API_BASES = {
  'codex-cli': 'https://api.openai.com/v1',
  'openai-api': 'https://api.openai.com/v1',
  'anthropic-api': 'https://api.anthropic.com/v1',
  'gemini-api': 'https://generativelanguage.googleapis.com/v1beta',
};

export const KNOWN_TECH_STACK = [
  'TypeScript', 'JavaScript', 'Next.js', 'Astro', 'React', 'TailwindCSS',
  'Go', 'SQLite', 'Python', 'Docker', 'Cloudflare', 'Telegram', 'yt-dlp',
  'Node.js', 'Rust', 'Solidity', 'Web3', 'KLineChart', 'local-first',
];

export function makeClientId() {
  return globalThis.crypto?.randomUUID?.() || `cid-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function makeFallbackThumbUri(kind, title, subtitle) {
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

export function getBrowserStorage() {
  if (typeof window === 'undefined') return null;
  try {
    const s = globalThis.localStorage;
    if (
      s &&
      typeof s.getItem === 'function' &&
      typeof s.setItem === 'function' &&
      typeof s.removeItem === 'function'
    ) {
      return s;
    }
  } catch {
    // Ignore restricted or unavailable browser storage access.
  }
  return null;
}

const browserStorage = getBrowserStorage();

export const state = {
  authToken: !isPreviewMode() && browserStorage ? browserStorage.getItem('mizuki_studio_token') || '' : '',
  palette: browserStorage ? browserStorage.getItem('mizuki_studio_palette') || 'cool' : 'cool',
  theme: browserStorage ? browserStorage.getItem('mizuki_studio_theme') || 'dark' : 'dark',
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


export const runtime = {
  isComposing: false,
  toastTimer: null,
  jobPollTimer: null,
  postSaveChain: Promise.resolve(),
  artworkSaveChain: Promise.resolve(),
  diaryMutationChain: Promise.resolve(),
};

export const postSaveTimers = new Map();
export const dirtyPostsSet = new Set();
export const saveTimers = {
  projects: null,
  artwork: null,
  diaries: null,
  friends: null,
  about: null,
  settings: null,
};
export const pendingTaxonomyTimers = new Map();
export const inFlightTaxonomySaves = new Map();

export function getWysSurface() {
  return typeof document !== 'undefined' ? document.getElementById('wysSurface') : null;
}
