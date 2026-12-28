import path from 'node:path';

import { readJsonBody, sendJson } from './http-helpers.mjs';
import { rewriteMarkdownImageTargets, syncDocumentMedia } from './media.mjs';
import { getPostGroup, savePostSource } from './posts.mjs';
import {
  generatePostSeoDescription,
  translateAboutSpec,
  translatePostGroup,
  translateStructuredCollection,
} from './translator.mjs';

export async function applyMediaReplacementsSafely(
  config,
  slug,
  snapshot,
  mediaSync,
  signal = null
) {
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

export async function handlePipelineRoute({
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
}) {
  if (method === 'POST' && pathname === '/api/pipeline/prepare') {
    publishGuard.assertNotPublishing();
    const body = await readJsonBody(req);
    publishGuard.assertNotPublishing();
    const slug = String(body.slug || '').trim();
    if (!slug) {
      sendJson(res, 400, { error: '缺少文章 slug' });
      return true;
    }
    const requestedLanguages =
      Array.isArray(body.languages) && body.languages.length > 0
        ? body.languages.map((l) => String(l).trim().toLowerCase()).filter(Boolean)
        : config.translation.languages;

    const job = jobs.enqueue({
      type: 'prepare-post',
      title: `同步图片与译文: ${slug}`,
      task: async ({ onLog, signal }) => {
        // Re-check inside the async job callback so a queued prepare never mutates files during publish
        publishGuard.assertNotPublishing();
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
          publishGuard.assertNotPublishing();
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
            publishGuard.assertNotPublishing();
            onLog('摘要为空，自动提炼文章摘要...');
            const generatedDesc = await generatePostSeoDescription(config, {
              title: current.frontmatter.title,
              body: current.body,
              signal,
              ...(codexRunner ? { runner: codexRunner } : {}),
            });
            if (generatedDesc) {
              publishGuard.assertNotPublishing();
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
          publishGuard.assertNotPublishing();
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
    return true;
  }

  if (method === 'POST' && pathname === '/api/pipeline/translate-data') {
    publishGuard.assertNotPublishing();
    const body = await readJsonBody(req);
    publishGuard.assertNotPublishing();
    const targets = Array.isArray(body.targets) ? body.targets : ['diary', 'projects', 'about'];
    const job = jobs.enqueue({
      type: 'translate-data',
      title: `同步页面译文 (${targets.join(', ')})`,
      task: async ({ onLog, signal }) => {
        publishGuard.assertNotPublishing();
        const summary = {};
        for (const target of targets) {
          publishGuard.assertNotPublishing();
          if (target === 'about') {
            await translateAboutSpec(config, {
              onLog,
              signal,
              ...(codexRunner ? { runner: codexRunner } : {}),
            });
            summary.about = 'updated';
          } else if (target === 'diary' || target === 'projects') {
            const resData = await translateStructuredCollection(config, target, {
              force: Boolean(body.force),
              onLog,
              signal,
              ...(codexRunner ? { runner: codexRunner } : {}),
            });
            summary[target] = resData.translatedCount;
          }
        }
        return summary;
      },
    });
    sendJson(res, 202, { job });
    return true;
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
    return true;
  }

  if (method === 'POST' && pathname === '/api/pipeline/publish') {
    publishGuard.assertNotPublishing();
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

    // Atomically claim the publish lock before enqueueing so concurrent publish requests cannot both enter
    publishGuard.tryClaimPublish(jobTitle);
    let job;
    try {
      job = jobs.enqueue({
        type: 'publish',
        title: jobTitle,
        task: async ({ onLog, signal }) => {
          const flippedRecords = [];
          const skippedExcludedSlugs = [];

          try {
            await publishGuard.waitForAdmittedMutationsToDrain();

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
            publishGuard.releasePublish();
          }
        },
      });
    } catch (enqueueErr) {
      publishGuard.releasePublish();
      throw enqueueErr;
    }

    sendJson(res, 202, { job });
    return true;
  }

  return false;
}
