import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  deleteArtwork,
  listArtworks,
  replaceArtworkFile,
  resolveArtworkFilePath,
  updateArtworkMetadata,
  uploadArtworkFile,
} from './lib/artworks.mjs';
import { collectPublishChanges } from './lib/changes.mjs';
import { loadStudioConfig } from './lib/config.mjs';
import {
  MIZUKI_DIRECTIVE_CATALOG,
  analyzeMizukiDirectives,
  applyDirectiveSuggestions,
} from './lib/directives.mjs';
import { BackgroundJobManager } from './lib/jobs.mjs';
import {
  rewriteMarkdownImageTargets,
  syncDocumentMedia,
  uploadMediaBuffer,
} from './lib/media.mjs';
import {
  PreviewServerManager,
  archiveContentToGit,
  buildLocalMizukiDist,
  checkMizukiSiteStatus,
  deployMizukiDistToCloudflare,
  ensureLocalMizukiSymlinks,
  submitMizukiIndexNow,
} from './lib/mizuki-runner.mjs';
import {
  addTaxonomyTerm,
  deletePostGroup,
  deleteTaxonomyTerm,
  getAboutDocument,
  getPostGroup,
  getTaxonomyRegistry,
  listPostGroups,
  saveAboutDocument,
  savePostSource,
  savePostVariant,
  upsertTaxonomyTerm,
} from './lib/posts.mjs';
import {
  getPublicSettings,
  probeAvailableModels,
  saveStudioSettings,
  syncMizukiGitRepo,
  testS3Connectivity,
} from './lib/settings.mjs';
import {
  mutateStructuredData,
  readStructuredData,
  writeStructuredData,
} from './lib/structured-data.mjs';
import {
  generatePostSeoDescription,
  translateAboutSpec,
  translatePostGroup,
  translateStructuredCollection,
} from './lib/translator.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
};

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function parseCookieToken(cookieHeader) {
  const raw = String(cookieHeader || '');
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    if (k === 'studio_token') {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return '';
}

function buildAuthCookieHeader(token) {
  if (!token) {
    return 'studio_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict';
  }
  return `studio_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict`;
}

function verifyStudioToken(expectedToken, req) {
  if (!expectedToken) return true;
  const authHeader = String(req.headers.authorization || '').trim();
  let candidate = '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    candidate = authHeader.slice(7).trim();
  } else if (req.headers['x-studio-token']) {
    candidate = String(req.headers['x-studio-token']).trim();
  } else if (req.headers.cookie) {
    candidate = parseCookieToken(req.headers.cookie);
  }
  if (!candidate) return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function readRawBody(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error(`Request body exceeds ${maxBytes} bytes limit.`);
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const buf = await readRawBody(req, MAX_JSON_BYTES);
  if (buf.length === 0) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch (error) {
    const err = new Error(`Invalid JSON payload: ${error.message}`);
    err.statusCode = 400;
    throw err;
  }
}

async function serveSafeStaticFile(res, rootDir, relativeUrlPath) {
  let decoded = '';
  try {
    decoded = decodeURIComponent(relativeUrlPath).replace(/^\/+/, '');
  } catch {
    sendJson(res, 400, { error: 'Malformed URI path' });
    return;
  }
  const resolved = path.resolve(rootDir, decoded || 'index.html');
  const normalizedRoot = path.resolve(rootDir);
  if (resolved !== normalizedRoot && !resolved.startsWith(`${normalizedRoot}${path.sep}`)) {
    sendJson(res, 403, { error: 'Forbidden path' });
    return;
  }
  try {
    const stat = await fs.stat(resolved);
    const targetFile = stat.isDirectory() ? path.join(resolved, 'index.html') : resolved;
    const data = await fs.readFile(targetFile);
    const ext = path.extname(targetFile).toLowerCase();
    res.writeHead(200, {
      'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    throw error;
  }
}

async function applyMediaReplacementsSafely(config, slug, snapshot, mediaSync, signal = null) {
  if (!mediaSync.replacements || mediaSync.replacements.size === 0) {
    return snapshot;
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (signal?.aborted) {
      throw signal.reason instanceof Error ? signal.reason : new Error('媒体同步写回已取消');
    }
    let target;
    if (attempt === 0) {
      target = snapshot;
    } else {
      try {
        target = await getPostGroup(config, slug);
      } catch (err) {
        if (err?.code === 'ENOENT') {
          const deletedErr = new Error(`文章 "${slug}" 在媒体同步期间已被删除，已放弃写回。`);
          deletedErr.statusCode = 409;
          throw deletedErr;
        }
        throw err;
      }
    }

    const nextCover =
      mediaSync.replacements.get(target.frontmatter.image) || target.frontmatter.image;
    const nextBody = rewriteMarkdownImageTargets(target.body, mediaSync.replacements);
    if (nextCover === target.frontmatter.image && nextBody === target.body) {
      return target;
    }
    try {
      return await savePostSource(config, {
        slug: target.slug,
        expectedRevision: target.revision,
        frontmatter: {
          ...target.frontmatter,
          image: nextCover,
        },
        body: nextBody,
      });
    } catch (error) {
      if (error?.code === 'REVISION_CONFLICT' && attempt < 2) {
        continue;
      }
      throw error;
    }
  }
  return getPostGroup(config, slug);
}

function ensureUniqueIsoTimestamp(preferredDate, existingItems) {
  const used = new Set((existingItems || []).map((item) => String(item.date || '')));
  let baseMs = preferredDate ? Date.parse(preferredDate) : Date.now();
  if (Number.isNaN(baseMs)) baseMs = Date.now();
  let candidate =
    preferredDate && !used.has(preferredDate)
      ? String(preferredDate)
      : new Date(baseMs).toISOString();
  while (used.has(candidate)) {
    baseMs += 1;
    candidate = new Date(baseMs).toISOString();
  }
  return candidate;
}

export function createStudioServer(config = loadStudioConfig(), hooks = {}) {
  const jobs = new BackgroundJobManager();
  const previewManager = new PreviewServerManager(config);
  const codexRunner = hooks.codexRunner || undefined;
  const buildRunner = hooks.buildRunner || buildLocalMizukiDist;
  const deployRunner = hooks.deployRunner || deployMizukiDistToCloudflare;
  const indexNowRunner = hooks.indexNowRunner || submitMizukiIndexNow;
  const archiveRunner = hooks.archiveRunner || archiveContentToGit;

  let activePublishLockLabel = '';
  let inFlightMutations = 0;
  const drainWaiters = new Set();
  const inFlightForeground = new Set();

  const assertNotPublishing = () => {
    if (activePublishLockLabel) {
      const err = new Error(
        `当前正在执行「${activePublishLockLabel}」，为保证构建与部署快照一致性，请等待发布完成后再保存新修改。`
      );
      err.statusCode = 409;
      err.code = 'PUBLISH_IN_PROGRESS';
      throw err;
    }
  };

  const withMutationSlot = async (fn) => {
    assertNotPublishing();
    inFlightMutations += 1;
    try {
      const result = await fn();
      return result;
    } finally {
      inFlightMutations -= 1;
      if (inFlightMutations === 0 && drainWaiters.size > 0) {
        for (const resolve of [...drainWaiters]) {
          drainWaiters.delete(resolve);
          resolve();
        }
      }
    }
  };

  const waitForAdmittedMutationsToDrain = () => {
    if (inFlightMutations === 0) return Promise.resolve();
    return new Promise((resolve) => {
      drainWaiters.add(resolve);
    });
  };

  const handler = async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      const pathname = url.pathname;
      const method = (req.method || 'GET').toUpperCase();

      const isPrivateMediaRoute =
        pathname.startsWith('/images/') || pathname.startsWith('/artworks-media/');

      if (!pathname.startsWith('/api/') && !isPrivateMediaRoute) {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return;
        }
        await serveSafeStaticFile(res, PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
        return;
      }

      if (method === 'GET' && pathname === '/api/auth/check') {
        const authenticated = verifyStudioToken(config.studioToken, req);
        const cookieHeaders =
          config.studioToken && authenticated
            ? { 'Set-Cookie': buildAuthCookieHeader(config.studioToken) }
            : {};
        sendJson(
          res,
          200,
          {
            authRequired: Boolean(config.studioToken),
            authenticated,
          },
          cookieHeaders
        );
        return;
      }

      if (config.studioToken && !verifyStudioToken(config.studioToken, req)) {
        sendJson(res, 401, {
          error: '需要提供有效的访问口令',
          authRequired: true,
        });
        return;
      }

      if (method === 'GET' && pathname.startsWith('/images/')) {
        await serveSafeStaticFile(res, config.imagesDir, pathname.slice('/images/'.length));
        return;
      }

      if (method === 'GET' && pathname.startsWith('/artworks-media/')) {
        let decodedRel = '';
        try {
          decodedRel = pathname
            .slice('/artworks-media/'.length)
            .split('/')
            .map((seg) => decodeURIComponent(seg))
            .join('/');
        } catch {
          sendJson(res, 400, { error: 'Malformed artwork path' });
          return;
        }
        const { abs } = resolveArtworkFilePath(config, decodedRel);
        try {
          const data = await fs.readFile(abs);
          const ext = path.extname(abs).toLowerCase();
          res.writeHead(200, {
            'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
            'Cache-Control': 'no-cache',
          });
          res.end(data);
        } catch (err) {
          if (err?.code === 'ENOENT') {
            sendJson(res, 404, { error: 'Artwork file not found' });
            return;
          }
          throw err;
        }
        return;
      }

      if (method === 'GET' && pathname === '/api/status') {
        const [taxonomy, preview] = await Promise.all([
          getTaxonomyRegistry(config),
          previewManager.getStatus(),
        ]);
        sendJson(res, 200, {
          studio: {
            host: config.host,
            port: config.port,
            contentRoot: config.contentRoot,
            publishing: Boolean(activePublishLockLabel),
            authEnabled: Boolean(config.studioToken),
          },
          r2: {
            enabled: config.r2.enabled,
            configured: config.r2.configured,
            publicBaseUrl: config.r2.publicBaseUrl,
            bucket: config.r2.bucket,
          },
          translation: {
            enabled: config.translation.enabled,
            backend: config.translation.backend,
            languages: config.translation.languages,
            sourceLanguage: config.translation.sourceLanguage,
            codexBin: config.translation.codexBin,
            codexModel: config.translation.codexModel || '(default)',
            preserveExistingDescriptions: config.translation.preserveExistingDescriptions,
            seoAutoGenerate: config.translation.seoAutoGenerate,
            seoMaxChars: config.translation.seoMaxChars,
          },
          deploy: {
            pagesProject: config.deploy.pagesProject,
            pagesBranch: config.deploy.pagesBranch,
            refreshAnimeOnBuild: config.deploy.refreshAnimeOnBuild,
            runIndexNowOnPublish: config.deploy.runIndexNowOnPublish,
            gitPushOnPublish: config.deploy.gitPushOnPublish,
          },
          mizukiSite: checkMizukiSiteStatus(config),
          mizukiSource: config.mizukiSource,
          preview,
          directives: MIZUKI_DIRECTIVE_CATALOG.map(({ build, ...rest }) => rest),
          taxonomy,
          jobs: jobs.listJobs(15),
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/changes') {
        const diffReport = await collectPublishChanges(config);
        sendJson(res, 200, diffReport);
        return;
      }

      if (method === 'GET' && pathname === '/api/settings') {
        sendJson(res, 200, { settings: getPublicSettings(config) });
        return;
      }

      if (method === 'POST' && pathname === '/api/settings') {
        await withMutationSlot(async () => {
          const body = await readJsonBody(req);
          assertNotPublishing();
          const settings = await saveStudioSettings(config, body);
          if (previewManager.hasLaunchConfigChanged()) {
            await previewManager.start().catch(() => previewManager.stop());
          } else {
            previewManager.touchActivity();
          }
          const preview = await previewManager.getStatus();
          sendJson(
            res,
            200,
            { settings, preview },
            { 'Set-Cookie': buildAuthCookieHeader(config.studioToken) }
          );
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/settings/probe-models') {
        const body = await readJsonBody(req);
        const probe = await probeAvailableModels(config, body);
        sendJson(res, 200, probe);
        return;
      }

      if (method === 'POST' && pathname === '/api/settings/test-s3') {
        const body = await readJsonBody(req);
        const result = await testS3Connectivity(config, body);
        sendJson(res, 200, result);
        return;
      }

      if (method === 'POST' && pathname === '/api/settings/sync-repo') {
        const body = await readJsonBody(req);
        const job = jobs.enqueue({
          type: 'sync-mizuki-repo',
          title: `同步主站仓库 (${body.repoUrl || config.mizukiSource.repoUrl})`,
          task: async ({ onLog, signal }) =>
            syncMizukiGitRepo(config, {
              repoUrl: body.repoUrl,
              branch: body.branch,
              targetDir: body.targetDir,
              onLog,
              signal,
            }),
        });
        sendJson(res, 202, { job });
        return;
      }

      if (method === 'GET' && pathname === '/api/posts') {
        const posts = await listPostGroups(config);
        sendJson(res, 200, { posts });
        return;
      }

      if (method === 'GET' && pathname === '/api/post') {
        const slug = url.searchParams.get('slug') || '';
        const post = await getPostGroup(config, slug);
        sendJson(res, 200, { post });
        return;
      }

      if (method === 'POST' && pathname === '/api/post') {
        await withMutationSlot(async () => {
          const body = await readJsonBody(req);
          assertNotPublishing();
          const post = await savePostSource(config, body);
          sendJson(res, 200, { post });
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/post/variant') {
        await withMutationSlot(async () => {
          const body = await readJsonBody(req);
          assertNotPublishing();
          const post = await savePostVariant(config, body);
          sendJson(res, 200, { post });
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/post/generate-seo') {
        const body = await readJsonBody(req);
        const ac = new AbortController();
        const onPrematureClose = () => {
          if (!res.writableEnded) {
            ac.abort(new Error('Client closed SEO request'));
          }
        };
        req.once('aborted', onPrematureClose);
        res.once('close', onPrematureClose);
        const entry = { ac, promise: null };
        entry.promise = (async () => {
          try {
            return await generatePostSeoDescription(config, {
              title: body.title || '',
              body: body.body || '',
              maxChars: body.maxChars,
              customPrompt: body.customPrompt,
              signal: ac.signal,
              ...(codexRunner ? { runner: codexRunner } : {}),
            });
          } finally {
            req.removeListener('aborted', onPrematureClose);
            res.removeListener('close', onPrematureClose);
            inFlightForeground.delete(entry);
          }
        })();
        inFlightForeground.add(entry);
        const description = await entry.promise;
        sendJson(res, 200, { description });
        return;
      }

      if (method === 'DELETE' && pathname === '/api/post') {
        await withMutationSlot(async () => {
          const slug = url.searchParams.get('slug') || '';
          const result = await deletePostGroup(config, slug);
          sendJson(res, 200, result);
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/directives/analyze') {
        const body = await readJsonBody(req);
        const analysis = analyzeMizukiDirectives(body.markdown || '');
        sendJson(res, 200, analysis);
        return;
      }

      if (method === 'POST' && pathname === '/api/directives/apply') {
        const body = await readJsonBody(req);
        const markdown = applyDirectiveSuggestions(body.markdown || '', body.suggestionIds || []);
        const analysis = analyzeMizukiDirectives(markdown);
        sendJson(res, 200, { markdown, analysis });
        return;
      }

      if (method === 'POST' && pathname === '/api/taxonomy') {
        await withMutationSlot(async () => {
          const body = await readJsonBody(req);
          assertNotPublishing();
          const taxonomy = await addTaxonomyTerm(config, body);
          sendJson(res, 200, { taxonomy });
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/taxonomy/upsert') {
        await withMutationSlot(async () => {
          const body = await readJsonBody(req);
          assertNotPublishing();
          const taxonomy = await upsertTaxonomyTerm(config, body);
          sendJson(res, 200, { taxonomy });
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/taxonomy/delete') {
        await withMutationSlot(async () => {
          const body = await readJsonBody(req);
          assertNotPublishing();
          const taxonomy = await deleteTaxonomyTerm(config, body);
          sendJson(res, 200, { taxonomy });
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/artworks') {
        const artworks = await listArtworks(config);
        sendJson(res, 200, { artworks });
        return;
      }

      if (method === 'POST' && pathname === '/api/artworks/upload') {
        await withMutationSlot(async () => {
          let rawFilename = 'artwork.png';
          try {
            rawFilename = decodeURIComponent(String(req.headers['x-filename'] || 'artwork.png'));
          } catch {
            rawFilename = 'artwork.png';
          }
          let title = '';
          let publishedAt = '';
          try {
            title = req.headers['x-artwork-title']
              ? decodeURIComponent(String(req.headers['x-artwork-title']))
              : '';
            publishedAt = req.headers['x-published-at']
              ? String(req.headers['x-published-at']).trim()
              : '';
          } catch {}
          const mimeType = String(req.headers['content-type'] || '')
            .split(';')[0]
            .trim();
          const buffer = await readRawBody(req, MAX_UPLOAD_BYTES);
          assertNotPublishing();
          const out = await uploadArtworkFile(config, {
            buffer,
            filename: rawFilename,
            mimeType,
            title,
            publishedAt,
          });
          sendJson(res, 200, out);
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/artworks/replace') {
        await withMutationSlot(async () => {
          let targetFile = '';
          let rawFilename = 'artwork.png';
          try {
            targetFile = decodeURIComponent(String(req.headers['x-target-file'] || ''));
            rawFilename = decodeURIComponent(String(req.headers['x-filename'] || 'artwork.png'));
          } catch {}
          const mimeType = String(req.headers['content-type'] || '')
            .split(';')[0]
            .trim();
          const buffer = await readRawBody(req, MAX_UPLOAD_BYTES);
          assertNotPublishing();
          const out = await replaceArtworkFile(config, {
            targetFile,
            buffer,
            filename: rawFilename,
            mimeType,
          });
          sendJson(res, 200, out);
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/artworks/update') {
        await withMutationSlot(async () => {
          const body = await readJsonBody(req);
          assertNotPublishing();
          const out = await updateArtworkMetadata(config, body);
          sendJson(res, 200, out);
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/artworks/delete') {
        await withMutationSlot(async () => {
          const body = await readJsonBody(req);
          assertNotPublishing();
          const out = await deleteArtwork(config, body);
          sendJson(res, 200, out);
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/media/upload') {
        await withMutationSlot(async () => {
          let rawFilename = 'pasted-image.png';
          try {
            rawFilename = decodeURIComponent(
              String(req.headers['x-filename'] || 'pasted-image.png')
            );
          } catch {
            rawFilename = 'pasted-image.png';
          }
          const scope = String(req.headers['x-scope'] || 'posts');
          const mimeType = String(req.headers['content-type'] || '')
            .split(';')[0]
            .trim();
          const buffer = await readRawBody(req, MAX_UPLOAD_BYTES);
          assertNotPublishing();
          const uploaded = await uploadMediaBuffer(config, {
            buffer,
            filename: rawFilename,
            mimeType,
            scope,
          });
          sendJson(res, 200, { asset: uploaded });
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/about') {
        const about = await getAboutDocument(config);
        sendJson(res, 200, { about });
        return;
      }

      if (method === 'POST' && pathname === '/api/about') {
        await withMutationSlot(async () => {
          const body = await readJsonBody(req);
          assertNotPublishing();
          const about = await saveAboutDocument(config, body);
          sendJson(res, 200, { about });
        });
        return;
      }

      const dataMatch = pathname.match(/^\/api\/data\/(diary|projects|friends)$/);
      if (dataMatch) {
        const kind = dataMatch[1];
        if (method === 'GET') {
          const items = await readStructuredData(config, kind);
          sendJson(res, 200, { kind, items });
          return;
        }
        if (method === 'POST') {
          await withMutationSlot(async () => {
            const body = await readJsonBody(req);
            assertNotPublishing();
            const items = await writeStructuredData(config, kind, body.items || []);
            sendJson(res, 200, { kind, items });
          });
          return;
        }
      }

      if (method === 'POST' && pathname === '/api/diary/quick') {
        await withMutationSlot(async () => {
          const body = await readJsonBody(req);
          assertNotPublishing();
          const content = String(body.content || '').trim();
          if (!content) {
            sendJson(res, 400, { error: 'Diary 内容不能为空' });
            return;
          }

          const items = await mutateStructuredData(config, 'diary', (existing) => {
            const uniqueDate = ensureUniqueIsoTimestamp(body.date, existing);
            const newEntry = {
              id: 1,
              content,
              lang: 'zh_CN',
              date: uniqueDate,
              ...(Array.isArray(body.images) && body.images.length > 0
                ? { images: body.images.filter(Boolean) }
                : {}),
              ...(body.location ? { location: String(body.location).trim() } : {}),
              ...(body.mood ? { mood: String(body.mood).trim() } : {}),
              ...(Array.isArray(body.tags) && body.tags.length > 0
                ? { tags: body.tags.filter(Boolean) }
                : {}),
            };
            return [newEntry, ...existing];
          });

          let job = null;
          if (body.autoTranslate !== false && config.translation.enabled) {
            job = jobs.enqueue({
              type: 'translate-diary',
              title: '翻译新增 Diary 动态',
              task: async ({ onLog, signal }) =>
                translateStructuredCollection(config, 'diary', {
                  onLog,
                  signal,
                  ...(codexRunner ? { runner: codexRunner } : {}),
                }),
            });
          }
          sendJson(res, 200, { items, job });
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/diary/delete') {
        await withMutationSlot(async () => {
          const body = await readJsonBody(req);
          assertNotPublishing();
          const targetDate = String(body.date || '').trim();
          const targetContent = String(body.content || '').trim();
          if (!targetDate && !targetContent) {
            sendJson(res, 400, { error: '缺少待删除 Diary 条目标识' });
            return;
          }

          const items = await mutateStructuredData(config, 'diary', (existing) => {
            let removed = false;
            return existing.filter((item) => {
              if (removed) return true;
              const dateMatch = targetDate ? String(item.date || '') === targetDate : true;
              const contentMatch = targetContent
                ? String(item.content || '').trim() === targetContent
                : true;
              if (dateMatch && contentMatch) {
                removed = true;
                return false;
              }
              return true;
            });
          });

          sendJson(res, 200, { items });
        });
        return;
      }

      if (method === 'POST' && pathname === '/api/preview/start') {
        const preview = await previewManager.start();
        previewManager.touchActivity();
        sendJson(res, 200, { preview });
        return;
      }

      if (method === 'POST' && pathname === '/api/preview/stop') {
        const preview = await previewManager.stop();
        sendJson(res, 200, { preview });
        return;
      }

      if (method === 'POST' && pathname === '/api/preview/link') {
        previewManager.touchActivity();
        const logs = [];
        await ensureLocalMizukiSymlinks(config, { onLog: (msg) => logs.push(msg) });
        sendJson(res, 200, { linked: true, logs });
        return;
      }

      if (method === 'POST' && pathname === '/api/pipeline/prepare') {
        assertNotPublishing();
        const body = await readJsonBody(req);
        assertNotPublishing();
        const slug = String(body.slug || '').trim();
        if (!slug) {
          sendJson(res, 400, { error: '缺少文章 slug' });
          return;
        }
        const requestedLanguages =
          Array.isArray(body.languages) && body.languages.length > 0
            ? body.languages.map((l) => String(l).trim().toLowerCase()).filter(Boolean)
            : config.translation.languages;

        const job = jobs.enqueue({
          type: 'prepare-post',
          title: `同步图片与译文: ${slug}`,
          task: async ({ onLog, signal }) => {
            let current = await getPostGroup(config, slug);
            const sourceDir = path.dirname(path.join(config.postsDir, current.relativePath));
            const mediaSync = await syncDocumentMedia(config, {
              coverImage: current.frontmatter.image,
              markdown: current.body,
              scope: 'posts',
              sourceDir,
              onLog,
              signal,
            });
            if (mediaSync.replacements.size > 0) {
              current = await applyMediaReplacementsSafely(
                config,
                current.slug,
                current,
                mediaSync,
                signal
              );
              onLog(
                `已替换本地图片为 R2 链接 (新增上传 ${mediaSync.uploadedCount}, 复用 ${mediaSync.reusedCount})`
              );
            }

            if (
              config.translation.seoAutoGenerate &&
              !String(current.frontmatter.description || '').trim() &&
              String(current.body || '').trim()
            ) {
              try {
                onLog('摘要为空，自动提炼文章摘要...');
                const generatedDesc = await generatePostSeoDescription(config, {
                  title: current.frontmatter.title,
                  body: current.body,
                  signal,
                  ...(codexRunner ? { runner: codexRunner } : {}),
                });
                if (generatedDesc) {
                  current = await savePostSource(config, {
                    slug: current.slug,
                    expectedRevision: current.revision,
                    frontmatter: {
                      ...current.frontmatter,
                      description: generatedDesc,
                    },
                    body: current.body,
                  });
                  onLog(`已自动写入文章摘要 (${generatedDesc.length} 字)`);
                }
              } catch (seoErr) {
                onLog(`自动提炼摘要跳过: ${seoErr.message}`);
              }
            }

            let translationResults = [];
            if (body.translate !== false && config.translation.enabled) {
              const translated = await translatePostGroup(config, current.slug, {
                force: Boolean(body.forceTranslate),
                overwriteDescriptions: Boolean(body.overwriteDescriptions),
                languages: requestedLanguages,
                onLog,
                signal,
                ...(codexRunner ? { runner: codexRunner } : {}),
              });
              translationResults = translated.results;
            } else {
              onLog('翻译开关已跳过');
            }

            return {
              slug: current.slug,
              mediaUploaded: mediaSync.uploadedCount,
              mediaReused: mediaSync.reusedCount,
              translations: translationResults,
            };
          },
        });
        sendJson(res, 202, { job });
        return;
      }

      if (method === 'POST' && pathname === '/api/pipeline/translate-data') {
        assertNotPublishing();
        const body = await readJsonBody(req);
        assertNotPublishing();
        const targets = Array.isArray(body.targets)
          ? body.targets
          : ['diary', 'projects', 'about'];
        const job = jobs.enqueue({
          type: 'translate-data',
          title: `同步页面译文 (${targets.join(', ')})`,
          task: async ({ onLog, signal }) => {
            const summary = {};
            for (const target of targets) {
              if (target === 'about') {
                await translateAboutSpec(config, {
                  onLog,
                  signal,
                  ...(codexRunner ? { runner: codexRunner } : {}),
                });
                summary.about = 'updated';
              } else if (target === 'diary' || target === 'projects') {
                const res = await translateStructuredCollection(config, target, {
                  force: Boolean(body.force),
                  onLog,
                  signal,
                  ...(codexRunner ? { runner: codexRunner } : {}),
                });
                summary[target] = res.translatedCount;
              }
            }
            return summary;
          },
        });
        sendJson(res, 202, { job });
        return;
      }

      if (method === 'POST' && pathname === '/api/pipeline/build') {
        const body = await readJsonBody(req);
        const job = jobs.enqueue({
          type: 'build-site',
          title: '本地静态构建验证',
          task: async ({ onLog, signal }) =>
            buildRunner(config, {
              refreshAnime: Boolean(body.refreshAnime),
              onLog,
              signal,
            }),
        });
        sendJson(res, 202, { job });
        return;
      }

      if (method === 'POST' && pathname === '/api/pipeline/publish') {
        const body = await readJsonBody(req);
        const singleSlug = String(body.slug || '').trim();
        const targetSlugs = Array.isArray(body.slugs)
          ? [...new Set(body.slugs.map((s) => String(s || '').trim()).filter(Boolean))]
          : singleSlug
            ? [singleSlug]
            : [];
        const flipDrafts = body.flipDrafts !== false;
        const deployPages = body.deployPages !== false;
        const gitArchive = body.gitArchive !== false;
        const gitPush =
          body.gitPush !== undefined ? Boolean(body.gitPush) : config.deploy.gitPushOnPublish;
        const refreshAnime = Boolean(body.refreshAnime);
        const runIndexNow =
          body.runIndexNow !== undefined
            ? Boolean(body.runIndexNow)
            : config.deploy.runIndexNowOnPublish;

        const jobTitle =
          targetSlugs.length === 1
            ? `发布: ${targetSlugs[0]}`
            : targetSlugs.length > 1
              ? `批量发布 (${targetSlugs.length} 篇文章)`
              : '构建并发布整站';

        const job = jobs.enqueue({
          type: 'publish',
          title: jobTitle,
          task: async ({ onLog, signal }) => {
            activePublishLockLabel = jobTitle;
            await waitForAdmittedMutationsToDrain();

            const flippedRecords = [];
            const skippedExcludedSlugs = [];

            try {
              let buildResult;
              try {
                if (flipDrafts && targetSlugs.length > 0) {
                  for (const itemSlug of targetSlugs) {
                    const current = await getPostGroup(config, itemSlug);
                    if (current.frontmatter.publishExclude) {
                      skippedExcludedSlugs.push(current.slug);
                      onLog(
                        `跳过已锁定不发布的文章 ${current.slug}（保持 draft: true，排除在线上构建产物之外）`
                      );
                      continue;
                    }
                    if (
                      current.frontmatter.encrypted &&
                      !String(current.frontmatter.password || '').trim()
                    ) {
                      throw new Error(
                        `文章 ${current.slug} 启用了密码保护但未填写密码，已阻止公开构建。`
                      );
                    }
                    if (current.frontmatter.draft) {
                      const prevUpdated = current.frontmatter.updated;
                      onLog(`将文章 ${current.slug} 切换为正式发布态 (draft: false)...`);
                      const publishedGroup = await savePostSource(config, {
                        slug: current.slug,
                        expectedRevision: current.revision,
                        frontmatter: {
                          ...current.frontmatter,
                          draft: false,
                          updated: new Date().toISOString().slice(0, 10),
                        },
                        body: current.body,
                      });
                      flippedRecords.push({
                        slug: current.slug,
                        previousUpdatedDate: prevUpdated,
                        publishedSnapshotRevision: publishedGroup.revision,
                      });
                    }
                  }
                }

                buildResult = await buildRunner(config, {
                  refreshAnime,
                  onLog,
                  signal,
                });

                if (deployPages) {
                  await deployRunner(config, {
                    onLog,
                    signal,
                  });
                } else {
                  onLog('已跳过 Cloudflare Pages 上传（仅本地构建）');
                }
              } catch (error) {
                for (const rec of flippedRecords.reverse()) {
                  try {
                    const latest = await getPostGroup(config, rec.slug);
                    if (!latest.frontmatter.draft) {
                      await savePostSource(config, {
                        slug: latest.slug,
                        expectedRevision: rec.publishedSnapshotRevision || latest.revision,
                        frontmatter: {
                          ...latest.frontmatter,
                          draft: true,
                          updated: rec.previousUpdatedDate,
                        },
                        body: latest.body,
                      });
                      onLog(`构建或部署失败，已自动恢复 ${rec.slug} 的草稿状态 (draft: true)`);
                    }
                  } catch (rollbackErr) {
                    onLog(`恢复草稿状态失败 (${rec.slug}): ${rollbackErr.message}`);
                  }
                }
                throw error;
              }

              if (deployPages && runIndexNow) {
                try {
                  await indexNowRunner(config, { onLog, signal });
                } catch (indexNowErr) {
                  onLog(`IndexNow 提交警告 (不影响已发布站点): ${indexNowErr.message}`);
                }
              }

              let archiveResult = { committed: false, pushed: false };
              if (gitArchive) {
                const commitMessage =
                  String(body.commitMessage || '').trim() ||
                  (targetSlugs.length === 1
                    ? `post: publish ${targetSlugs[0]}`
                    : 'chore(content): publish content update');
                archiveResult = await archiveRunner(config, {
                  commitMessage,
                  push: gitPush,
                  onLog,
                  signal,
                });
              }

              return {
                slug: targetSlugs.length === 1 ? targetSlugs[0] : null,
                slugs: targetSlugs,
                skippedExcludedSlugs,
                distDir: buildResult.distDir,
                deployed: deployPages,
                git: archiveResult,
              };
            } finally {
              activePublishLockLabel = '';
            }
          },
        });
        sendJson(res, 202, { job });
        return;
      }

      if (method === 'GET' && pathname === '/api/jobs') {
        sendJson(res, 200, { jobs: jobs.listJobs(20) });
        return;
      }

      const jobMatch = pathname.match(/^\/api\/jobs\/([A-Za-z0-9_-]+)$/);
      if (method === 'GET' && jobMatch) {
        const job = jobs.getJob(jobMatch[1]);
        if (!job) {
          sendJson(res, 404, { error: 'Job not found' });
          return;
        }
        sendJson(res, 200, { job });
        return;
      }

      sendJson(res, 404, { error: `Unknown API route: ${method} ${pathname}` });
    } catch (error) {
      const statusCode = Number(error?.statusCode) || 500;
      sendJson(res, statusCode, {
        error: error?.message || 'Internal server error',
      });
    }
  };

  const server = http.createServer(handler);
  return {
    server,
    config,
    jobs,
    previewManager,
    async close() {
      for (const fg of [...inFlightForeground]) {
        fg.ac.abort(new Error('Studio server shutting down'));
      }
      await Promise.allSettled([...inFlightForeground].map((fg) => fg.promise));
      await jobs.shutdown();
      await waitForAdmittedMutationsToDrain();
      await previewManager.stop();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const config = loadStudioConfig();
  const app = createStudioServer(config);
  app.server.listen(config.port, config.host, () => {
    console.log(
      `Mizuki Content Studio running at http://${config.host}:${config.port} (content: ${config.contentRoot})`
    );
  });

  const shutdown = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
