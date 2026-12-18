import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const STUDIO_ROOT = path.resolve(__dirname, '..');
export const CONTENT_ROOT = path.resolve(STUDIO_ROOT, '..');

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

function parseLanguageList(value, fallback = ['en', 'ja']) {
  const text = String(value ?? '').trim();
  if (!text) return [...fallback];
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
        value = value.replace(/\\n/g, '\n').replace(/\\"/g, '"');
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
} = {}) {
  const envFilePath = path.join(studioRoot, '.env');
  const fileEnv = fs.existsSync(envFilePath)
    ? parseDotEnv(fs.readFileSync(envFilePath, 'utf8'))
    : {};
  const env = {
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
    mizukiSiteDir,
    astroPreviewHost: pick('ASTRO_PREVIEW_HOST') || '127.0.0.1',
    astroPreviewPort: parseInteger(env.ASTRO_PREVIEW_PORT, 4321),
    astroPreviewStartupTimeoutMs: parseInteger(env.ASTRO_PREVIEW_TIMEOUT_MS, 18_000),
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
      enabled: parseBoolean(
        pick('TRANSLATION_ENABLED', 'NOTION_POST_TRANSLATION_ENABLED'),
        true
      ),
      languages: parseLanguageList(
        pick('TRANSLATION_LANGS', 'NOTION_POST_TRANSLATION_LANGS'),
        ['en', 'ja']
      ),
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
