import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  getAboutDocument,
  getPostGroup,
  getTaxonomyRegistry,
  listPostGroups,
  saveAboutDocument,
  savePostSource,
  savePostVariant,
} from './lib/posts.mjs';
import {
  mutateStructuredData,
  readStructuredData,
  writeStructuredData,
} from './lib/structured-data.mjs';
import {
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

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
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

  // Track admitted mutations and freeze new mutations until active publish completes
  let activePublishLockLabel = '';
  let inFlightMutations = 0;
  const drainWaiters = new Set();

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

      if (method === 'GET' && pathname.startsWith('/images/')) {
        await serveSafeStaticFile(res, config.imagesDir, pathname.slice('/images/'.length));
        return;
      }

      if (!pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return;
        }
        await serveSafeStaticFile(res, PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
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
          },
          r2: {
            enabled: config.r2.enabled,
            configured: config.r2.configured,
            publicBaseUrl: config.r2.publicBaseUrl,
            bucket: config.r2.bucket,
          },
          translation: {
            enabled: config.translation.enabled,
            languages: config.translation.languages,
            sourceLanguage: config.translation.sourceLanguage,
            codexBin: config.translation.codexBin,
            codexModel: config.translation.codexModel || '(default)',
            preserveExistingDescriptions: config.translation.preserveExistingDescriptions,
          },
          deploy: {
            pagesProject: config.deploy.pagesProject,
            pagesBranch: config.deploy.pagesBranch,
            refreshAnimeOnBuild: config.deploy.refreshAnimeOnBuild,
            runIndexNowOnPublish: config.deploy.runIndexNowOnPublish,
            gitPushOnPublish: config.deploy.gitPushOnPublish,
          },
          mizukiSite: checkMizukiSiteStatus(config),
          preview,
          directives: MIZUKI_DIRECTIVE_CATALOG.map(({ build, ...rest }) => rest),
          taxonomy,
          jobs: jobs.listJobs(15),
        });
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
              title: '翻译新增 Diary 动态 (en / ja)',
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
        sendJson(res, 200, { preview });
        return;
      }

      if (method === 'POST' && pathname === '/api/preview/stop') {
        const preview = await previewManager.stop();
        sendJson(res, 200, { preview });
        return;
      }

      if (method === 'POST' && pathname === '/api/preview/link') {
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
          title: `媒体同步 & 多语言翻译: ${slug}`,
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
                `已替换正文/封面本地图片为 R2 链接 (新增上传 ${mediaSync.uploadedCount}, 复用 ${mediaSync.reusedCount})`
              );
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
          title: `翻译结构化页面 (${targets.join(', ')})`,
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
          title: '本地静态构建验证 (astro build + pagefind)',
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
        const slug = String(body.slug || '').trim();
        const deployPages = body.deployPages !== false;
        const gitArchive = body.gitArchive !== false;
        const gitPush =
          body.gitPush !== undefined ? Boolean(body.gitPush) : config.deploy.gitPushOnPublish;
        const refreshAnime = Boolean(body.refreshAnime);
        const runIndexNow =
          body.runIndexNow !== undefined
            ? Boolean(body.runIndexNow)
            : config.deploy.runIndexNowOnPublish;

        const jobTitle = slug ? `正式发布: ${slug}` : '正式构建并发布整站';
        const job = jobs.enqueue({
          type: 'publish',
          title: jobTitle,
          task: async ({ onLog, signal }) => {
            activePublishLockLabel = jobTitle;
            await waitForAdmittedMutationsToDrain();

            let flippedFromDraft = false;
            let previousUpdatedDate = '';
            let publishedSnapshotRevision = '';
            let resolvedSlug = slug;

            try {
              let buildResult;
              try {
                if (slug) {
                  const current = await getPostGroup(config, slug);
                  resolvedSlug = current.slug;
                  if (
                    current.frontmatter.encrypted &&
                    !String(current.frontmatter.password || '').trim()
                  ) {
                    throw new Error(`文章 ${slug} 启用了密码保护但未填写密码，已阻止公开构建。`);
                  }
                  if (current.frontmatter.draft) {
                    previousUpdatedDate = current.frontmatter.updated;
                    onLog(`将文章 ${current.slug} 及其多语言变体切换为正式发布态 (draft: false)...`);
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
                    flippedFromDraft = true;
                    publishedSnapshotRevision = publishedGroup.revision;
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
                if (flippedFromDraft && resolvedSlug) {
                  try {
                    const latest = await getPostGroup(config, resolvedSlug);
                    if (!latest.frontmatter.draft) {
                      await savePostSource(config, {
                        slug: latest.slug,
                        expectedRevision: publishedSnapshotRevision || latest.revision,
                        frontmatter: {
                          ...latest.frontmatter,
                          draft: true,
                          updated: previousUpdatedDate,
                        },
                        body: latest.body,
                      });
                      onLog(`构建或部署失败，已自动恢复 ${resolvedSlug} 的草稿状态 (draft: true)`);
                    }
                  } catch (rollbackErr) {
                    onLog(`恢复草稿状态失败: ${rollbackErr.message}`);
                  }
                }
                throw error;
              }

              // Post-deploy IndexNow runs outside draft-rollback block because Cloudflare Pages already received dist
              if (deployPages && runIndexNow) {
                try {
                  await indexNowRunner(config, { onLog, signal });
                } catch (indexNowErr) {
                  onLog(`IndexNow 提交警告 (不影响已发布的 Pages 站点): ${indexNowErr.message}`);
                }
              }

              let archiveResult = { committed: false, pushed: false };
              if (gitArchive) {
                const commitMessage =
                  String(body.commitMessage || '').trim() ||
                  (resolvedSlug
                    ? `post: publish ${resolvedSlug}`
                    : 'chore(content): publish content update');
                archiveResult = await archiveRunner(config, {
                  commitMessage,
                  push: gitPush,
                  onLog,
                  signal,
                });
              }

              return {
                slug: resolvedSlug || null,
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
