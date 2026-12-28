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
import {
  MAX_UPLOAD_BYTES,
  STATIC_MIME,
  buildAuthCookieHeader,
  decodeHeaderValue,
  ensureUniqueIsoTimestamp,
  readJsonBody,
  readRawBody,
  sendJson,
  serveSafeStaticFile,
  verifyStudioToken,
} from './lib/http-helpers.mjs';
import { BackgroundJobManager } from './lib/jobs.mjs';
import { uploadMediaBuffer } from './lib/media.mjs';
import {
  PreviewServerManager,
  archiveContentToGit,
  buildLocalMizukiDist,
  checkMizukiSiteStatus,
  deployMizukiDistToCloudflare,
  ensureLocalMizukiSymlinks,
  submitMizukiIndexNow,
} from './lib/mizuki-runner.mjs';
import { handlePipelineRoute } from './lib/pipeline-routes.mjs';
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
  translateStructuredCollection,
} from './lib/translator.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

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

  const tryClaimPublish = (label) => {
    assertNotPublishing();
    activePublishLockLabel = label;
  };

  const releasePublish = () => {
    activePublishLockLabel = '';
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

  const publishGuard = {
    assertNotPublishing,
    tryClaimPublish,
    releasePublish,
    waitForAdmittedMutationsToDrain,
    isPublishing: () => Boolean(activePublishLockLabel),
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
            publishing: publishGuard.isPublishing(),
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
          const rawFilename = decodeHeaderValue(
            req.headers['x-filename'],
            'x-filename',
            'artwork.png'
          );
          const title = decodeHeaderValue(req.headers['x-artwork-title'], 'x-artwork-title', '');
          const publishedAt = req.headers['x-published-at']
            ? String(req.headers['x-published-at']).trim()
            : '';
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
          const targetFile = decodeHeaderValue(req.headers['x-target-file'], 'x-target-file', '');
          const rawFilename = decodeHeaderValue(
            req.headers['x-filename'],
            'x-filename',
            'artwork.png'
          );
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
          const rawFilename = decodeHeaderValue(
            req.headers['x-filename'],
            'x-filename',
            'pasted-image.png'
          );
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

      const handledPipeline = await handlePipelineRoute({
        req,
        res,
        method,
        pathname,
        config,
        jobs,
        publishGuard,
        codexRunner,
        buildRunner,
        deployRunner,
        indexNowRunner,
        archiveRunner,
      });
      if (handledPipeline) return;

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
