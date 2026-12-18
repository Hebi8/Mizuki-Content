import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const STUDIO_ROOT = path.resolve(__dirname, '..');
export const CONTENT_ROOT = path.resolve(STUDIO_ROOT, '..');

const PROVIDER_DEFAULT_API_BASES = {
  'codex-cli': 'https://api.openai.com/v1',
  'openai-api': 'https://api.openai.com/v1',
  'anthropic-api': 'https://api.anthropic.com/v1',
  'gemini-api': 'https://generativelanguage.googleapis.com/v1beta',
};

const ALL_DEFAULT_API_BASES = new Set(Object.values(PROVIDER_DEFAULT_API_BASES));

export function resolveProviderApiBase(backend, rawBase) {
  const clean = String(rawBase || '').trim().replace(/\/+$/, '');
  const fallback = PROVIDER_DEFAULT_API_BASES[backend] || PROVIDER_DEFAULT_API_BASES['openai-api'];
  if (!clean) return fallback;
  if (ALL_DEFAULT_API_BASES.has(clean) && clean !== fallback) {
    return fallback;
  }
  return clean;
}

function parseBoolean(value, fallback = false) {
  if (value == null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function parseInteger(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseNonNegInteger(value, fallback) {
  if (value == null || String(value).trim() === '') return fallback;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function parseLanguageList(value, fallback = ['en', 'ja']) {
  if (value == null) return [...fallback];
  const text = String(value).trim();
  if (!text) return [...fallback];
  if (text.toLowerCase() === 'none') return [];
  return [
    ...new Set(
      text
        .split(',')
        .map((item) => item.trim().toLowerCase().replace(/_/g, '-'))
        .filter(Boolean)
    ),
  ];
}

export function parseDotEnv(content) {
  const result = {};
  for (const rawLine of String(content || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      const quote = value[0];
      value = value.slice(1, -1);
      if (quote === '"') {
        value = value.replace(/\\(["\\ntr])/g, (_, ch) => {
          if (ch === 'n') return '\n';
          if (ch === 't') return '\t';
          if (ch === 'r') return '\r';
          return ch;
        });
      }
    }
    result[key] = value;
  }
  return result;
}

function detectSiblingMizukiDir(contentRoot, preferredRelative = '') {
  if (preferredRelative) {
    const explicitResolved = path.resolve(contentRoot, preferredRelative);
    if (fs.existsSync(path.join(explicitResolved, 'astro.config.mjs'))) {
      return explicitResolved;
    }
    if (preferredRelative === '../Mizuki' || preferredRelative === '../mizuki') {
      const alt = path.resolve(
        contentRoot,
        preferredRelative === '../Mizuki' ? '../mizuki' : '../Mizuki'
      );
      if (fs.existsSync(path.join(alt, 'astro.config.mjs'))) {
        return alt;
      }
    }
    return explicitResolved;
  }

  const candidates = [
    path.resolve(contentRoot, '../Mizuki'),
    path.resolve(contentRoot, '../mizuki'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'astro.config.mjs'))) {
      return candidate;
    }
  }
  return candidates[0];
}

export function loadStudioConfig({
  contentRoot = CONTENT_ROOT,
  studioRoot = STUDIO_ROOT,
  envOverrides = {},
  preferEnvFile = false,
} = {}) {
  const envFilePath = path.join(studioRoot, '.env');
  const fileEnv = fs.existsSync(envFilePath)
    ? parseDotEnv(fs.readFileSync(envFilePath, 'utf8'))
    : {};
  const env = preferEnvFile
    ? {
        ...process.env,
        ...fileEnv,
        ...envOverrides,
      }
    : {
        ...fileEnv,
        ...process.env,
        ...envOverrides,
      };

  const pick = (...keys) => {
    for (const key of keys) {
      if (env[key] != null && String(env[key]).trim() !== '') {
        return String(env[key]).trim();
      }
    }
    return '';
  };

  const rawMizukiDir = pick('MIZUKI_SITE_DIR');
  const mizukiSiteDir = detectSiblingMizukiDir(contentRoot, rawMizukiDir);

  const r2Endpoint = pick('R2_ENDPOINT', 'NOTION_COVER_R2_ENDPOINT');
  const r2Bucket = pick('R2_BUCKET', 'NOTION_COVER_R2_BUCKET');
  const r2PublicBaseUrl = pick('R2_PUBLIC_BASE_URL', 'NOTION_COVER_R2_PUBLIC_BASE_URL').replace(
    /\/+$/,
    ''
  );
  const r2AccessKeyId = pick('R2_ACCESS_KEY_ID', 'NOTION_COVER_R2_ACCESS_KEY_ID');
  const r2SecretAccessKey = pick('R2_SECRET_ACCESS_KEY', 'NOTION_COVER_R2_SECRET_ACCESS_KEY');
  const hasFullR2Credentials = Boolean(
    r2Endpoint && r2Bucket && r2PublicBaseUrl && r2AccessKeyId && r2SecretAccessKey
  );
  const explicitR2Flag = pick('R2_ENABLED', 'NOTION_COVER_R2_ENABLED');
  const r2Enabled = explicitR2Flag
    ? parseBoolean(explicitR2Flag, false)
    : hasFullR2Credentials;

  const rawMizukiSourceMode = pick('MIZUKI_SOURCE_MODE').toLowerCase();
  const mizukiSourceMode = rawMizukiSourceMode === 'git' ? 'git' : 'dir';
  const rawContentSourceMode = pick('CONTENT_SOURCE_MODE').toLowerCase();
  const contentSourceMode = rawContentSourceMode === 'git' ? 'git' : 'dir';

  const rawLlmBackend = pick('LLM_BACKEND').toLowerCase();
  const llmBackend = ['codex-cli', 'openai-api', 'anthropic-api', 'gemini-api'].includes(
    rawLlmBackend
  )
    ? rawLlmBackend
    : 'codex-cli';

  const rawLangs = pick('TRANSLATION_LANGS', 'NOTION_POST_TRANSLATION_LANGS');
  const parsedLanguages = parseLanguageList(rawLangs || null, ['en', 'ja']);
  const configuredTransEnabled = parseBoolean(
    pick('TRANSLATION_ENABLED', 'NOTION_POST_TRANSLATION_ENABLED'),
    true
  );

  const providerApiKeys = {
    'openai-api': pick('OPENAI_API_KEY'),
    'anthropic-api': pick('ANTHROPIC_API_KEY'),
    'gemini-api': pick('GEMINI_API_KEY'),
  };
  const keyOwner = pick('LLM_API_KEY_PROVIDER').toLowerCase();
  const rawGenericKey = pick('LLM_API_KEY');
  if (rawGenericKey) {
    const owner = ['openai-api', 'anthropic-api', 'gemini-api'].includes(keyOwner)
      ? keyOwner
      : llmBackend !== 'codex-cli'
        ? llmBackend
        : 'openai-api';
    if (!providerApiKeys[owner]) providerApiKeys[owner] = rawGenericKey;
  }
  const activeLlmApiKey =
    llmBackend === 'codex-cli'
      ? ''
      : providerApiKeys[llmBackend] || (!keyOwner && rawGenericKey ? rawGenericKey : '');

  return {
    studioRoot,
    contentRoot,
    postsDir: path.join(contentRoot, 'posts'),
    specDir: path.join(contentRoot, 'spec'),
    dataDir: path.join(contentRoot, 'data'),
    imagesDir: path.join(contentRoot, 'images'),
    stateDir: path.join(studioRoot, '.state'),
    translationStatePath: path.join(contentRoot, '.github', 'content-translation-state.json'),
    dataTranslationCachePath: path.join(
      contentRoot,
      '.github',
      'notion-data-translation-cache.json'
    ),
    imagePreviewsPath: path.join(contentRoot, 'data', 'image-previews.json'),
    host: pick('STUDIO_HOST') || '127.0.0.1',
    port: parseInteger(env.STUDIO_PORT, 4322),
    studioToken: pick('STUDIO_TOKEN'),
    mizukiSiteDir,
    rawMizukiSiteDir: rawMizukiDir,
    mizukiSource: {
      mode: mizukiSourceMode,
      repoUrl: pick('MIZUKI_REPO_URL') || 'https://github.com/Hebi8/Mizuki.git',
      branch: pick('MIZUKI_REPO_BRANCH') || 'master',
    },
    contentSource: {
      mode: contentSourceMode,
      repoUrl: pick('CONTENT_REPO_URL') || 'https://github.com/Hebi8/Mizuki-Content.git',
    },
    astroPreviewHost: pick('ASTRO_PREVIEW_HOST') || '127.0.0.1',
    astroPreviewPort: parseInteger(env.ASTRO_PREVIEW_PORT, 4321),
    astroPreviewStartupTimeoutMs: parseInteger(env.ASTRO_PREVIEW_TIMEOUT_MS, 18_000),
    astroPreviewIdleMinutes: parseNonNegInteger(env.ASTRO_PREVIEW_IDLE_MINUTES, 15),
    r2: {
      enabled: r2Enabled,
      configured: hasFullR2Credentials,
      endpoint: r2Endpoint,
      region: pick('R2_REGION', 'NOTION_COVER_R2_REGION') || 'auto',
      bucket: r2Bucket,
      publicBaseUrl: r2PublicBaseUrl,
      prefix: (pick('R2_PREFIX', 'NOTION_COVER_R2_PREFIX') || 'studio/assets').replace(
        /^\/+|\/+$/g,
        ''
      ),
      cacheControl:
        pick('R2_CACHE_CONTROL', 'NOTION_COVER_R2_CACHE_CONTROL') ||
        'public, max-age=31536000, immutable',
      accessKeyId: r2AccessKeyId,
      secretAccessKey: r2SecretAccessKey,
    },
    translation: {
      configuredEnabled: configuredTransEnabled,
      enabled: configuredTransEnabled && parsedLanguages.length > 0,
      backend: llmBackend,
      apiBase: resolveProviderApiBase(llmBackend, pick('LLM_API_BASE', 'OPENAI_BASE_URL')),
      apiKey: activeLlmApiKey,
      providerApiKeys,
      languages: parsedLanguages,
      sourceLanguage:
        pick('TRANSLATION_SOURCE_LANG', 'NOTION_POST_TRANSLATION_SOURCE_LANG') || 'zh-cn',
      codexBin: pick('CODEX_BIN', 'NOTION_POST_TRANSLATION_CODEX_BIN') || 'codex',
      codexModel: pick('CODEX_MODEL', 'NOTION_POST_TRANSLATION_CODEX_MODEL'),
      codexProfile: pick('CODEX_PROFILE', 'NOTION_POST_TRANSLATION_CODEX_PROFILE'),
      timeoutMs: parseInteger(
        pick('TRANSLATION_TIMEOUT_MS', 'NOTION_POST_TRANSLATION_TIMEOUT_MS'),
        600_000
      ),
      preserveExistingDescriptions: parseBoolean(
        pick('PRESERVE_EXISTING_DESCRIPTIONS', 'NOTION_PRESERVE_EXISTING_POST_DESCRIPTIONS'),
        true
      ),
      seoAutoGenerate: parseBoolean(env.SEO_AUTO_GENERATE, true),
      seoMaxChars: parseInteger(env.SEO_MAX_CHARS, 140),
      seoPrompt:
        pick('SEO_PROMPT') ||
        '用克制准确的技术语言概括文章解决的问题、核心方法与结论，不堆砌感叹词。',
    },
    deploy: {
      pagesProject: pick('CLOUDFLARE_PAGES_PROJECT') || 'mizuki',
      pagesBranch: pick('CLOUDFLARE_PAGES_BRANCH') || 'master',
      cloudflareApiToken: pick('CLOUDFLARE_API_TOKEN'),
      cloudflareAccountId: pick('CLOUDFLARE_ACCOUNT_ID'),
      refreshAnimeOnBuild: parseBoolean(env.REFRESH_ANIME_ON_BUILD, false),
      runIndexNowOnPublish: parseBoolean(env.RUN_INDEXNOW_ON_PUBLISH, false),
      gitPushOnPublish: parseBoolean(env.GIT_PUSH_ON_PUBLISH, true),
    },
  };
}
