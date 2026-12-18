import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';

import { loadStudioConfig, resolveProviderApiBase } from './config.mjs';
import { ensureLocalMizukiSymlinks, runStreamingCommand } from './mizuki-runner.mjs';

const execFileAsync = promisify(execFile);

export const MASKED_SECRET = '••••••••';

const DEFAULT_PROVIDER_MODELS = {
  'codex-cli': ['gpt-5.4', 'gpt-5.3-codex', 'gpt-6.3-astra', 'o4-mini'],
  'openai-api': ['gpt-5.4', 'gpt-5.4-mini', 'gpt-4.1', 'o4-mini'],
  'anthropic-api': ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5'],
  'gemini-api': ['gemini-3.1-pro-preview', 'gemini-3-flash-preview', 'gemini-2.5-pro'],
};

let settingsLock = Promise.resolve();
function withSettingsLock(fn) {
  const next = settingsLock.then(fn, fn);
  settingsLock = next.catch(() => {});
  return next;
}

export function formatEnvValue(val) {
  const str = String(val ?? '');
  if (!str) return '';
  if (/[\\\s#"']/.test(str)) {
    const escaped = str.replace(/["\\\n\r\t]/g, (ch) => {
      if (ch === '\\') return '\\\\';
      if (ch === '"') return '\\"';
      if (ch === '\n') return '\\n';
      if (ch === '\r') return '\\r';
      if (ch === '\t') return '\\t';
      return ch;
    });
    return `"${escaped}"`;
  }
  return str;
}

export function getPublicSettings(config) {
  return {
    mizukiSourceMode: config.mizukiSource.mode,
    mizukiDir: config.rawMizukiSiteDir || '../Mizuki',
    resolvedMizukiDir: config.mizukiSiteDir,
    mizukiRepoUrl: config.mizukiSource.repoUrl,
    mizukiRepoBranch: config.mizukiSource.branch,
    contentSourceMode: config.contentSource.mode,
    contentRepoUrl: config.contentSource.repoUrl,
    previewPort: config.astroPreviewPort,
    previewIdleMinutes: config.astroPreviewIdleMinutes,
    pagesProject: config.deploy.pagesProject,
    pagesBranch: config.deploy.pagesBranch,
    gitPushOnPublish: config.deploy.gitPushOnPublish,
    runIndexNowOnPublish: config.deploy.runIndexNowOnPublish,
    hasStudioToken: Boolean(config.studioToken),
    studioToken: config.studioToken ? MASKED_SECRET : '',

    transEnabled: config.translation.configuredEnabled ?? config.translation.enabled,
    effectiveTransEnabled: config.translation.enabled,
    llmBackend: config.translation.backend,
    llmApiBase: config.translation.apiBase,
    hasLlmApiKey: Boolean(config.translation.apiKey),
    llmApiKey: config.translation.apiKey ? MASKED_SECRET : '',
    providerHasKeys: {
      'openai-api': Boolean(config.translation.providerApiKeys?.['openai-api']),
      'anthropic-api': Boolean(config.translation.providerApiKeys?.['anthropic-api']),
      'gemini-api': Boolean(config.translation.providerApiKeys?.['gemini-api']),
    },
    codexBin: config.translation.codexBin,
    llmModel: config.translation.codexModel || '',
    transLangs: config.translation.languages,
    preserveExistingDescriptions: config.translation.preserveExistingDescriptions,
    seoAutoGenerate: config.translation.seoAutoGenerate,
    seoMaxChars: config.translation.seoMaxChars,
    seoPrompt: config.translation.seoPrompt,

    r2Enabled: config.r2.enabled,
    r2Configured: config.r2.configured,
    r2Endpoint: config.r2.endpoint,
    r2Region: config.r2.region,
    r2Bucket: config.r2.bucket,
    r2Prefix: config.r2.prefix,
    r2PublicBaseUrl: config.r2.publicBaseUrl,
    r2AccessKeyId: config.r2.accessKeyId,
    hasR2Secret: Boolean(config.r2.secretAccessKey),
    r2SecretAccessKey: config.r2.secretAccessKey ? MASKED_SECRET : '',
    r2CacheControl: config.r2.cacheControl,
  };
}

function updateDotEnvContent(existingContent, updatesMap) {
  const lines = String(existingContent || '').split(/\r?\n/);
  const touched = new Set();
  const nextLines = lines.map((rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) return rawLine;
    const eqIdx = rawLine.indexOf('=');
    if (eqIdx <= 0) return rawLine;
    const key = rawLine.slice(0, eqIdx).trim();
    if (!updatesMap.has(key)) return rawLine;
    touched.add(key);
    return `${key}=${formatEnvValue(updatesMap.get(key))}`;
  });

  for (const [key, val] of updatesMap.entries()) {
    if (!touched.has(key)) {
      nextLines.push(`${key}=${formatEnvValue(val)}`);
    }
  }
  const joined = nextLines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
  return `${joined}\n`;
}

export function saveStudioSettings(config, payload = {}) {
  return withSettingsLock(async () => {
    const envPath = path.join(config.studioRoot, '.env');
    const examplePath = path.join(config.studioRoot, '.env.example');
    let rawExisting = '';
    try {
      rawExisting = await fsp.readFile(envPath, 'utf8');
    } catch (err) {
      if (err?.code === 'ENOENT' && fs.existsSync(examplePath)) {
        rawExisting = await fsp.readFile(examplePath, 'utf8');
      } else if (err?.code !== 'ENOENT') {
        throw err;
      }
    }

    const updates = new Map();
    const preservedSecretOverrides = {};

    const setIfProvided = (envKey, val) => {
      if (val !== undefined) updates.set(envKey, val);
    };
    const handleSecretField = (envKey, incomingVal, currentActiveSecret) => {
      if (incomingVal === undefined || incomingVal === MASKED_SECRET) {
        if (currentActiveSecret) {
          preservedSecretOverrides[envKey] = currentActiveSecret;
        }
        return;
      }
      const nextVal = String(incomingVal);
      updates.set(envKey, nextVal);
      preservedSecretOverrides[envKey] = nextVal;
    };

    if (payload.mizukiSourceMode !== undefined) {
      setIfProvided('MIZUKI_SOURCE_MODE', payload.mizukiSourceMode === 'git' ? 'git' : 'dir');
    }
    if (payload.mizukiDir !== undefined) {
      const dirVal = String(payload.mizukiDir).trim();
      setIfProvided('MIZUKI_SITE_DIR', dirVal === '../Mizuki' ? '' : dirVal);
    } else if (config.mizukiSiteDir) {
      preservedSecretOverrides.MIZUKI_SITE_DIR = config.rawMizukiSiteDir || config.mizukiSiteDir;
    }
    setIfProvided('MIZUKI_REPO_URL', payload.mizukiRepoUrl);
    setIfProvided('MIZUKI_REPO_BRANCH', payload.mizukiRepoBranch);
    if (payload.contentSourceMode !== undefined) {
      setIfProvided('CONTENT_SOURCE_MODE', payload.contentSourceMode === 'git' ? 'git' : 'dir');
    }
    setIfProvided('CONTENT_REPO_URL', payload.contentRepoUrl);
    if (payload.previewPort !== undefined) {
      setIfProvided('ASTRO_PREVIEW_PORT', Number(payload.previewPort) || 4321);
    } else if (config.astroPreviewPort) {
      preservedSecretOverrides.ASTRO_PREVIEW_PORT = String(config.astroPreviewPort);
    }
    if (payload.previewIdleMinutes !== undefined) {
      setIfProvided(
        'ASTRO_PREVIEW_IDLE_MINUTES',
        Math.max(0, Number.parseInt(String(payload.previewIdleMinutes), 10) || 0)
      );
    }
    setIfProvided('CLOUDFLARE_PAGES_PROJECT', payload.pagesProject);
    setIfProvided('CLOUDFLARE_PAGES_BRANCH', payload.pagesBranch);
    if (payload.gitPushOnPublish !== undefined) {
      setIfProvided('GIT_PUSH_ON_PUBLISH', Boolean(payload.gitPushOnPublish));
    }
    if (payload.runIndexNowOnPublish !== undefined) {
      setIfProvided('RUN_INDEXNOW_ON_PUBLISH', Boolean(payload.runIndexNowOnPublish));
    }
    handleSecretField('STUDIO_TOKEN', payload.studioToken, config.studioToken);

    if (payload.transEnabled !== undefined) {
      setIfProvided('TRANSLATION_ENABLED', Boolean(payload.transEnabled));
    }
    const targetBackend =
      payload.llmBackend !== undefined
        ? String(payload.llmBackend).trim()
        : config.translation.backend;
    if (payload.llmBackend !== undefined) {
      setIfProvided('LLM_BACKEND', targetBackend);
    }
    if (payload.llmApiBase !== undefined || payload.llmBackend !== undefined) {
      setIfProvided(
        'LLM_API_BASE',
        resolveProviderApiBase(targetBackend, payload.llmApiBase ?? config.translation.apiBase)
      );
    }
    const providerEnvKeyMap = {
      'openai-api': 'OPENAI_API_KEY',
      'anthropic-api': 'ANTHROPIC_API_KEY',
      'gemini-api': 'GEMINI_API_KEY',
    };
    const nextProviderKeys = {};
    const draftMap =
      payload.providerKeyDrafts && typeof payload.providerKeyDrafts === 'object'
        ? payload.providerKeyDrafts
        : null;
    const clearMap =
      payload.clearProviderKeys && typeof payload.clearProviderKeys === 'object'
        ? payload.clearProviderKeys
        : {};

    for (const [prov, envK] of Object.entries(providerEnvKeyMap)) {
      const existingProvKey =
        (prov === config.translation.backend
          ? config.translation.apiKey || config.translation.providerApiKeys?.[prov]
          : config.translation.providerApiKeys?.[prov]) || '';
      const hasDraftEntry = draftMap && Object.prototype.hasOwnProperty.call(draftMap, prov);
      const rawIncoming = hasDraftEntry
        ? draftMap[prov]
        : prov === targetBackend
          ? payload.llmApiKey
          : undefined;

      if (clearMap[prov]) {
        updates.set(envK, '');
        preservedSecretOverrides[envK] = '';
        nextProviderKeys[prov] = '';
      } else if (rawIncoming === undefined || rawIncoming === MASKED_SECRET) {
        nextProviderKeys[prov] = existingProvKey;
        if (existingProvKey) preservedSecretOverrides[envK] = existingProvKey;
      } else if (String(rawIncoming) === '') {
        // When switching backends (e.g. codex-cli -> openai-api) without an explicit clear request, never wipe an existing stored provider key!
        if (prov !== config.translation.backend && existingProvKey && !hasDraftEntry) {
          nextProviderKeys[prov] = existingProvKey;
          preservedSecretOverrides[envK] = existingProvKey;
        } else {
          updates.set(envK, '');
          preservedSecretOverrides[envK] = '';
          nextProviderKeys[prov] = '';
        }
      } else {
        const cleanKey = String(rawIncoming);
        updates.set(envK, cleanKey);
        preservedSecretOverrides[envK] = cleanKey;
        nextProviderKeys[prov] = cleanKey;
      }
    }

    const activeTargetKey =
      targetBackend === 'codex-cli' ? '' : nextProviderKeys[targetBackend] || '';
    updates.set('LLM_API_KEY', activeTargetKey);
    updates.set('LLM_API_KEY_PROVIDER', targetBackend);
    preservedSecretOverrides.LLM_API_KEY = activeTargetKey;
    preservedSecretOverrides.LLM_API_KEY_PROVIDER = targetBackend;
    setIfProvided('CODEX_BIN', payload.codexBin);
    setIfProvided('CODEX_MODEL', payload.llmModel);
    if (Array.isArray(payload.transLangs)) {
      const cleanedLangs = payload.transLangs.map((l) => String(l).trim()).filter(Boolean);
      setIfProvided('TRANSLATION_LANGS', cleanedLangs.length > 0 ? cleanedLangs.join(',') : 'none');
    } else if (Array.isArray(config.translation?.languages)) {
      preservedSecretOverrides.TRANSLATION_LANGS =
        config.translation.languages.length > 0 ? config.translation.languages.join(',') : 'none';
    }
    if (payload.preserveExistingDescriptions !== undefined) {
      setIfProvided('PRESERVE_EXISTING_DESCRIPTIONS', Boolean(payload.preserveExistingDescriptions));
    }
    if (payload.seoAutoGenerate !== undefined) {
      setIfProvided('SEO_AUTO_GENERATE', Boolean(payload.seoAutoGenerate));
    }
    if (payload.seoMaxChars !== undefined) {
      setIfProvided('SEO_MAX_CHARS', Math.max(40, Number(payload.seoMaxChars) || 140));
    }
    setIfProvided('SEO_PROMPT', payload.seoPrompt);

    if (payload.r2Enabled !== undefined) {
      setIfProvided('R2_ENABLED', Boolean(payload.r2Enabled));
    }
    setIfProvided('R2_ENDPOINT', payload.r2Endpoint);
    setIfProvided('R2_REGION', payload.r2Region);
    setIfProvided('R2_BUCKET', payload.r2Bucket);
    setIfProvided('R2_PREFIX', payload.r2Prefix);
    setIfProvided('R2_PUBLIC_BASE_URL', payload.r2PublicBaseUrl);
    setIfProvided('R2_ACCESS_KEY_ID', payload.r2AccessKeyId);
    handleSecretField('R2_SECRET_ACCESS_KEY', payload.r2SecretAccessKey, config.r2.secretAccessKey);
    setIfProvided('R2_CACHE_CONTROL', payload.r2CacheControl);

    await fsp.mkdir(config.studioRoot, { recursive: true });
    const nextContent = updateDotEnvContent(rawExisting, updates);
    const tmpPath = `${envPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmpPath, nextContent, 'utf8');
    await fsp.rename(tmpPath, envPath);

    const reloaded = loadStudioConfig({
      contentRoot: config.contentRoot,
      studioRoot: config.studioRoot,
      preferEnvFile: true,
      envOverrides: preservedSecretOverrides,
    });
    Object.assign(config, reloaded);
    return getPublicSettings(config);
  });
}

export async function probeAvailableModels(config, overrides = {}) {
  const backend = String(overrides.llmBackend || config.translation.backend || 'codex-cli');
  const apiBase = resolveProviderApiBase(
    backend,
    overrides.llmApiBase || config.translation.apiBase
  );
  const apiKey =
    overrides.llmApiKey && overrides.llmApiKey !== MASKED_SECRET
      ? String(overrides.llmApiKey)
      : config.translation.providerApiKeys?.[backend] ||
        (backend === config.translation.backend ? config.translation.apiKey : '');

  if (backend === 'codex-cli') {
    const discovered = [];
    const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    try {
      const toml = await fsp.readFile(path.join(codexHome, 'config.toml'), 'utf8');
      for (const m of toml.matchAll(/^\s*model\s*=\s*["']([^"']+)["']/gm)) {
        if (m[1]) discovered.push(m[1].trim());
      }
    } catch {}
    if (config.translation.codexModel) discovered.push(config.translation.codexModel);
    let cliAvailable = false;
    try {
      await execFileAsync(config.translation.codexBin || 'codex', ['--version'], {
        timeout: 3500,
        env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ''}` },
      });
      cliAvailable = true;
    } catch {}
    const models = [...new Set([...discovered, ...DEFAULT_PROVIDER_MODELS['codex-cli']])];
    return {
      backend,
      liveProbed: cliAvailable,
      models,
      message: cliAvailable
        ? `本机 Codex CLI 就绪，已探测 ${models.length} 个候选模型`
        : `未检测到全局 Codex CLI，已加载预设模型列表`,
    };
  }

  if (apiKey) {
    try {
      let probeUrl = `${apiBase}/models`;
      const headers = { Accept: 'application/json' };
      if (backend === 'anthropic-api') {
        probeUrl = apiBase.endsWith('/v1') ? `${apiBase}/models` : `${apiBase}/v1/models`;
        headers['x-api-key'] = apiKey;
        headers['anthropic-version'] = '2023-06-01';
      } else if (backend === 'gemini-api') {
        const base = resolveProviderApiBase('gemini-api', apiBase);
        probeUrl = `${base}/models?key=${encodeURIComponent(apiKey)}`;
      } else {
        headers.Authorization = `Bearer ${apiKey}`;
      }

      const res = await fetch(probeUrl, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(5500),
      });
      if (res.ok) {
        const json = await res.json();
        const rawList = Array.isArray(json?.data)
          ? json.data.map((m) => m.id)
          : Array.isArray(json?.models)
            ? json.models.map((m) => String(m.name || '').replace(/^models\//, ''))
            : [];
        const cleaned = [...new Set(rawList.filter(Boolean))].slice(0, 40);
        if (cleaned.length > 0) {
          return {
            backend,
            liveProbed: true,
            models: cleaned,
            message: `已从远端接口实时探测到 ${cleaned.length} 个模型`,
          };
        }
      }
    } catch (err) {
      return {
        backend,
        liveProbed: false,
        models: DEFAULT_PROVIDER_MODELS[backend] || DEFAULT_PROVIDER_MODELS['openai-api'],
        message: `远端探测未连通 (${err.message})，已回退常用模型列表`,
      };
    }
  }

  return {
    backend,
    liveProbed: false,
    models: DEFAULT_PROVIDER_MODELS[backend] || DEFAULT_PROVIDER_MODELS['openai-api'],
    message: apiKey ? '接口未返回模型清单，已展示常用模型' : '填写 API Key 后可实时拉取远端模型列表',
  };
}

export async function testS3Connectivity(config, overrides = {}) {
  const endpoint = String(overrides.r2Endpoint ?? config.r2.endpoint).trim();
  const bucket = String(overrides.r2Bucket ?? config.r2.bucket).trim();
  const region = String(overrides.r2Region ?? config.r2.region ?? 'auto').trim() || 'auto';
  const accessKeyId = String(overrides.r2AccessKeyId ?? config.r2.accessKeyId).trim();
  const secretAccessKey =
    overrides.r2SecretAccessKey && overrides.r2SecretAccessKey !== MASKED_SECRET
      ? String(overrides.r2SecretAccessKey).trim()
      : config.r2.secretAccessKey;

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    const err = new Error('请先填写完整的 Endpoint、Bucket、Access Key ID 与 Secret Access Key');
    err.statusCode = 400;
    throw err;
  }

  const client = new S3Client({
    region,
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  await client.send(
    new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: config.r2.prefix ? `${config.r2.prefix}/` : undefined,
      MaxKeys: 1,
    }),
    { abortSignal: AbortSignal.timeout(6000) }
  );
  return { ok: true, bucket, endpoint };
}

export async function syncMizukiGitRepo(
  config,
  { repoUrl = '', branch = '', targetDir = '', onLog = () => {}, signal = null } = {}
) {
  const url = String(repoUrl || config.mizukiSource.repoUrl).trim();
  const br = String(branch || config.mizukiSource.branch || 'master').trim();
  if (!url || url.startsWith('-')) {
    const err = new Error(`非法的 Git 仓库 URL: ${url}`);
    err.statusCode = 400;
    throw err;
  }
  if (!/^[a-zA-Z0-9._/-]+$/.test(br) || br.startsWith('-')) {
    const err = new Error(`非法的 Git 分支名: ${br}`);
    err.statusCode = 400;
    throw err;
  }

  const resolvedTarget = targetDir
    ? path.resolve(config.contentRoot, targetDir)
    : config.mizukiSiteDir;
  const normalizedContent = path.resolve(config.contentRoot);
  if (
    resolvedTarget === path.parse(resolvedTarget).root ||
    resolvedTarget === normalizedContent ||
    normalizedContent.startsWith(`${resolvedTarget}${path.sep}`)
  ) {
    const err = new Error(`不安全的主站检出路径: ${resolvedTarget}`);
    err.statusCode = 400;
    throw err;
  }

  if (fs.existsSync(path.join(resolvedTarget, '.git'))) {
    onLog(`更新已有主站仓库: ${resolvedTarget} (${br})...`);
    await runStreamingCommand('git', ['-c', 'credential.helper=', 'fetch', 'origin', br], {
      cwd: resolvedTarget,
      env: { GIT_TERMINAL_PROMPT: '0' },
      onLog,
      signal,
    });
    await runStreamingCommand('git', ['merge', '--ff-only', 'FETCH_HEAD'], {
      cwd: resolvedTarget,
      onLog,
      signal,
    });
  } else {
    await fsp.mkdir(path.dirname(resolvedTarget), { recursive: true });
    onLog(`克隆主站仓库 ${url} (${br}) -> ${resolvedTarget}...`);
    await runStreamingCommand(
      'git',
      ['-c', 'credential.helper=', 'clone', '--branch', br, '--', url, resolvedTarget],
      {
        cwd: config.contentRoot,
        env: { GIT_TERMINAL_PROMPT: '0' },
        onLog,
        signal,
      }
    );
  }

  config.mizukiSiteDir = resolvedTarget;
  await ensureLocalMizukiSymlinks(config, { onLog });
  return { siteDir: resolvedTarget, branch: br, repoUrl: url };
}
