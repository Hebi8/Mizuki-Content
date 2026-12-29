import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';

import { CONTENT_ROOT, loadStudioConfig } from '../lib/config.mjs';
import {
  analyzeMizukiDirectives,
  applyDirectiveSuggestions,
  normalizeDirectiveAttributeQuotes,
} from '../lib/directives.mjs';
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
} from '../lib/posts.mjs';
import { translateAboutSpec, translatePostGroup } from '../lib/translator.mjs';
import { createStudioServer } from '../server.mjs';
import { createSandboxFixture, gitInitCommit, waitForJob } from './test-helpers.mjs';

test('resolves MIZUKI_SITE_DIR relative to contentRoot and autodetects sibling Mizuki directory', async () => {
  const fx = await createSandboxFixture();
  try {
    const relativeCfg = loadStudioConfig({
      contentRoot: fx.contentDir,
      studioRoot: path.join(fx.contentDir, 'studio'),
      envOverrides: { MIZUKI_SITE_DIR: '../Mizuki' },
    });
    assert.equal(relativeCfg.mizukiSiteDir, fx.siteDir);

    const autoCfg = loadStudioConfig({
      contentRoot: fx.contentDir,
      studioRoot: path.join(fx.contentDir, 'studio'),
      envOverrides: { MIZUKI_SITE_DIR: '' },
    });
    assert.equal(autoCfg.mizukiSiteDir, fx.siteDir);
  } finally {
    await fx.cleanup();
  }
});

test('analyzes Mizuki directives, upgrades bare links & image grids, and ignores code fences', () => {
  const md = [
    '先看这条推文：',
    '',
    'https://twitter.com/alice/status/19000012345?s=20',
    '',
    '还有频道消息：',
    'https://t.me/s/hebi8_channel/42',
    '',
    '仓库地址：',
    'https://github.com/Hebi8/Mizuki',
    '',
    '![图1](https://r2.dreaife.tokyo/a.jpg)',
    '![图2](https://r2.dreaife.tokyo/b.jpg)',
    '',
    '```markdown',
    'https://x.com/ignored/status/999',
    ':::warning',
    '```',
    '',
    ':::warning[未闭合示例]',
    '这里忘了写结尾',
  ].join('\n');

  const analysis = analyzeMizukiDirectives(md);
  assert.equal(analysis.suggestions.length, 4);
  assert.equal(analysis.suggestions[0].replacement, '::x{url="https://x.com/alice/status/19000012345"}');
  assert.equal(analysis.suggestions[1].replacement, '::tg{url="https://t.me/hebi8_channel/42"}');
  assert.equal(analysis.suggestions[2].replacement, '::github{repo="Hebi8/Mizuki"}');
  assert.equal(analysis.suggestions[3].kind, 'grid');
  assert.equal(analysis.warnings.length, 1);
  assert.match(analysis.warnings[0].message, /尚未闭合/);

  const upgraded = applyDirectiveSuggestions(md);
  assert.ok(upgraded.includes('::x{url="https://x.com/alice/status/19000012345"}'));
  assert.ok(upgraded.includes('::tg{url="https://t.me/hebi8_channel/42"}'));
  assert.ok(upgraded.includes('::github{repo="Hebi8/Mizuki"}'));
  assert.ok(upgraded.includes(':::grid{columns="2" aspect="16 / 10" fit="cover"}'));
  assert.ok(upgraded.includes('https://x.com/ignored/status/999'));

  assert.equal(
    normalizeDirectiveAttributeQuotes('::tg{url=“https://t.me/demo/1”}'),
    '::tg{url="https://t.me/demo/1"}'
  );
});

test('enforces post slug safety, atomic multi-file variant rollback, deleted-source conflict, and full variant deletion', async () => {
  const fx = await createSandboxFixture();
  try {
    await assert.rejects(
      () =>
        savePostSource(fx.config, {
          slug: 'alicloud-docker-coder',
          createOnly: true,
          frontmatter: { title: 'Should Not Overwrite', category: 'exploration', tags: ['blog'] },
          body: 'bad',
        }),
      (err) => err.statusCode === 409
    );

    await assert.rejects(
      () =>
        savePostSource(fx.config, {
          slug: 'alicloud-docker-coder.en',
          frontmatter: { title: 'Reserved Suffix', category: 'exploration', tags: ['blog'] },
          body: 'bad',
        }),
      /语言后缀/
    );

    await assert.rejects(
      () =>
        savePostSource(fx.config, {
          slug: 'secret-without-pass',
          frontmatter: {
            title: 'Encrypted Missing Password',
            category: 'exploration',
            tags: ['blog'],
            encrypted: true,
            password: '',
          },
          body: 'secret',
        }),
      /密码/
    );

    await addTaxonomyTerm(fx.config, {
      kind: 'tags',
      key: '3d',
      zh_CN: '3D $& 渲染',
      en: '3D $1 Graphics',
      ja: '3D $$ CG',
    });
    const registry = await getTaxonomyRegistry(fx.config);
    assert.equal(registry.tags['3d'].labels.zh_CN, '3D $& 渲染');
    assert.equal(registry.tags['3d'].labels.en, '3D $1 Graphics');
    assert.equal(registry.tags['3d'].labels.ja, '3D $$ CG');

    // Even when TRANSLATION_LANGS is restricted to ['en'], existing .ja.md must sync metadata
    const enOnlyCfg = {
      ...fx.config,
      translation: { ...fx.config.translation, languages: ['en'] },
    };
    await savePostSource(enOnlyCfg, {
      slug: 'alicloud-docker-coder',
      frontmatter: { draft: true },
    });
    const draftGroup = await getPostGroup(fx.config, 'alicloud-docker-coder');
    assert.equal(draftGroup.variants.ja.frontmatter.draft, true);

    // If .ja.md fails to write during draft->false flip, source & .en.md must atomically roll back to draft:true
    const jaFile = path.join(fx.config.postsDir, 'alicloud-docker-coder.ja.md');
    await fs.chmod(jaFile, 0o444);
    try {
      await assert.rejects(() =>
        savePostSource(fx.config, {
          slug: 'alicloud-docker-coder',
          frontmatter: { draft: false },
        })
      );
      const rolledBack = await getPostGroup(fx.config, 'alicloud-docker-coder');
      assert.equal(rolledBack.frontmatter.draft, true);
      assert.equal(rolledBack.variants.en.frontmatter.draft, true);
      assert.equal(rolledBack.variants.ja.frontmatter.draft, true);
    } finally {
      await fs.chmod(jaFile, 0o644);
    }

    // If writeTranslationState fails after post & variant writes, source and all variants must roll back atomically
    await fs.rm(fx.config.translationStatePath, { recursive: true, force: true });
    await fs.mkdir(fx.config.translationStatePath, { recursive: true });
    try {
      await assert.rejects(() =>
        savePostSource(fx.config, {
          slug: 'alicloud-docker-coder',
          frontmatter: { draft: false },
        })
      );
      const rolledBackAfterStateErr = await getPostGroup(fx.config, 'alicloud-docker-coder');
      assert.equal(rolledBackAfterStateErr.frontmatter.draft, true);
      assert.equal(rolledBackAfterStateErr.variants.en.frontmatter.draft, true);
      assert.equal(rolledBackAfterStateErr.variants.ja.frontmatter.draft, true);
      const stateDirEntries = await fs.readdir(path.dirname(fx.config.translationStatePath));
      assert.equal(
        stateDirEntries.some((name) => name.includes('.tmp-')),
        false,
        'failed writeTranslationState must not leave stray temp files'
      );
    } finally {
      await fs.rm(fx.config.translationStatePath, { recursive: true, force: true });
    }

    const oldRevision = draftGroup.revision;
    await deletePostGroup(enOnlyCfg, 'alicloud-docker-coder');
    const remainingFiles = await fs.readdir(fx.config.postsDir);
    assert.deepEqual(remainingFiles, []);

    await assert.rejects(
      () =>
        savePostSource(fx.config, {
          slug: 'alicloud-docker-coder',
          expectedRevision: oldRevision,
          frontmatter: draftGroup.frontmatter,
          body: 'stale snapshot',
        }),
      (err) => err.code === 'REVISION_CONFLICT'
    );
  } finally {
    await fx.cleanup();
  }
});

test('tracks post/About translation freshness, preserves outer fences, and protects concurrent manual variant edits', async () => {
  const fx = await createSandboxFixture();
  try {
    const before = await getPostGroup(fx.config, 'alicloud-docker-coder');
    const fencedBody = '```bash\ndocker compose up -d\n```\n\n中间说明段落。\n\n```yaml\nservices: {}\n```';
    const afterBodyEdit = await savePostSource(fx.config, {
      slug: 'alicloud-docker-coder',
      frontmatter: { ...before.frontmatter, draft: true, tags: ['docker', 'linux'] },
      body: fencedBody,
    });
    assert.equal(afterBodyEdit.variants.en.status, 'stale');

    const fakeRunner = async (_cfg, prompt) => {
      if (prompt.includes('Field: title')) return 'Translated Docker Title';
      return '```bash\ndocker compose up -d\n```\n\nTranslated middle paragraph.\n\n```yaml\nservices: {}\n```';
    };

    const existingEnDesc = afterBodyEdit.variants.en.frontmatter.description;
    const translated = await translatePostGroup(fx.config, 'alicloud-docker-coder', {
      runner: fakeRunner,
    });
    assert.equal(translated.post.variants.en.status, 'synced');
    assert.equal(translated.post.variants.en.frontmatter.description, existingEnDesc);
    assert.ok(translated.post.variants.en.body.startsWith('```bash\n'));

    let injectedPostManualEdit = false;
    await assert.rejects(
      () =>
        translatePostGroup(fx.config, 'alicloud-docker-coder', {
          languages: ['en'],
          force: true,
          runner: async () => {
            if (!injectedPostManualEdit) {
              injectedPostManualEdit = true;
              await savePostVariant(fx.config, {
                slug: 'alicloud-docker-coder',
                lang: 'en',
                body: 'Manual human translation edit',
              });
            }
            return 'Machine overwrite';
          },
        }),
      (err) => err.code === 'VARIANT_REVISION_CONFLICT'
    );
    assert.equal(
      (await getPostGroup(fx.config, 'alicloud-docker-coder')).variants.en.body.trim(),
      'Manual human translation edit'
    );

    await assert.rejects(
      () =>
        translateAboutSpec(fx.config, {
          languages: ['en'],
          runner: async () => {
            await saveAboutDocument(fx.config, {
              variants: { en: 'Manual About EN edit' },
            });
            return 'Machine About overwrite';
          },
        }),
      (err) => err.code === 'VARIANT_REVISION_CONFLICT'
    );
    assert.equal((await getAboutDocument(fx.config)).variants.en.body.trim(), 'Manual About EN edit');
  } finally {
    await fx.cleanup();
  }
});

test('rejects truncated HTTP LLM responses before writing post variants', async () => {
  const fx = await createSandboxFixture();
  const mockLlmServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        stop_reason: 'max_tokens',
        content: [{ type: 'text', text: '{"title":"cut","description":"cut","body":"cut"}' }],
      })
    );
  });
  await new Promise((r) => mockLlmServer.listen(0, '127.0.0.1', r));
  const llmBase = `http://127.0.0.1:${mockLlmServer.address().port}/v1`;
  try {
    const truncCfg = {
      ...fx.config,
      translation: {
        ...fx.config.translation,
        enabled: true,
        backend: 'anthropic-api',
        apiBase: llmBase,
        apiKey: 'test-key',
        codexModel: 'claude-sonnet-4-6',
        languages: ['en'],
      },
    };
    await assert.rejects(
      () => translatePostGroup(truncCfg, 'alicloud-docker-coder', { languages: ['en'], force: true }),
      /truncated|max_tokens/i
    );
  } finally {
    await new Promise((r) => mockLlmServer.close(r));
    await fx.cleanup();
  }
});

test('normalizes zh-tw/zh_TW post variants across save, list, get, and /api/changes jump locale', async () => {
  const fx = await createSandboxFixture();
  await gitInitCommit(fx.contentDir, 'tw-baseline');
  await gitInitCommit(fx.siteDir, 'tw-baseline');
  const cfg = loadStudioConfig({
    contentRoot: fx.contentDir,
    studioRoot: fx.config.studioRoot,
    envOverrides: {
      MIZUKI_SITE_DIR: fx.siteDir,
      TRANSLATION_LANGS: 'en,ja,zh-tw',
    },
  });
  const app = createStudioServer(cfg);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    await savePostVariant(cfg, {
      slug: 'alicloud-docker-coder',
      lang: 'zh_TW',
      title: '阿里雲 Docker Coder 實踐',
      description: '繁體中文摘要',
      body: '繁體中文正文內容',
      markSynced: true,
    });
    const docAfterTw = await getPostGroup(cfg, 'alicloud-docker-coder');
    assert.equal(docAfterTw.variants['zh-tw']?.status, 'synced');
    const listedAfterTw = (await listPostGroups(cfg)).find((p) => p.slug === 'alicloud-docker-coder');
    assert.equal(listedAfterTw.translationStatus['zh-tw'], 'synced');

    const chgTw = (await (await fetch(`${base}/api/changes`)).json()).changes.find(
      (c) => c.slug === 'alicloud-docker-coder'
    );
    assert.equal(chgTw.jump?.locale, 'zh-tw');
  } finally {
    await app.close();
    await fx.cleanup();
  }
});

test('enforces publishExclude draft lock, omits publishExclude frontmatter on normal posts, reports wasDraftInHead in /api/changes, and skips locked drafts during batch publish', async () => {
  const fx = await createSandboxFixture();
  await fs.copyFile(
    path.join(CONTENT_ROOT, 'posts', 'personal-dev-env.md'),
    path.join(fx.contentDir, 'posts', 'personal-dev-env.md')
  );
  await gitInitCommit(fx.contentDir, 'baseline-with-historical-draft');

  const app = createStudioServer(fx.config, {
    buildRunner: async () => ({ distDir: path.join(fx.siteDir, 'dist') }),
    deployRunner: async () => ({ deployed: true }),
    indexNowRunner: async () => ({ submitted: true }),
    archiveRunner: async () => ({ committed: false, pushed: false }),
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
    const normalSaved = await savePostSource(fx.config, {
      slug: 'ready-to-ship',
      createOnly: true,
      frontmatter: {
        title: 'Ready To Ship',
        published: '2026-12-19',
        description: 'Ready post',
        category: 'notes',
        tags: ['blog'],
        draft: true,
      },
      body: 'Ship me',
    });
    assert.equal(normalSaved.frontmatter.publishExclude, false);
    const normalRaw = await fs.readFile(path.join(fx.contentDir, 'posts', 'ready-to-ship.md'), 'utf8');
    assert.equal(normalRaw.includes('publishExclude'), false);

    const lockedSaved = await savePostSource(fx.config, {
      slug: 'private-scratchpad',
      createOnly: true,
      frontmatter: {
        title: 'Private Scratchpad',
        published: '2026-12-19',
        description: 'Never publish',
        category: 'notes',
        tags: ['blog'],
        draft: false,
        publishExclude: true,
      },
      body: 'Private notes',
    });
    assert.equal(lockedSaved.frontmatter.publishExclude, true);
    assert.equal(lockedSaved.frontmatter.draft, true);

    const histDoc = await getPostGroup(fx.config, 'personal-dev-env');
    await savePostSource(fx.config, {
      slug: 'personal-dev-env',
      expectedRevision: histDoc.revision,
      frontmatter: histDoc.frontmatter,
      body: `${histDoc.body}\n\n补充一段未完草稿笔记。`,
    });

    const report = await (await fetch(`${base}/api/changes`)).json();
    const chgNormal = report.changes.find((c) => c.slug === 'ready-to-ship');
    const chgLocked = report.changes.find((c) => c.slug === 'private-scratchpad');
    const chgHist = report.changes.find((c) => c.slug === 'personal-dev-env');

    assert.equal(chgNormal.status, 'added');
    assert.equal(chgNormal.wasDraftInHead, false);
    assert.equal(chgNormal.publishExclude, false);

    assert.equal(chgLocked.isDraft, true);
    assert.equal(chgLocked.publishExclude, true);

    assert.equal(chgHist.status, 'modified');
    assert.equal(chgHist.isDraft, true);
    assert.equal(chgHist.wasDraftInHead, true);

    const pubRes = await (
      await fetch(`${base}/api/pipeline/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slugs: ['ready-to-ship', 'private-scratchpad'],
          flipDrafts: true,
        }),
      })
    ).json();
    const job = await waitForJob(base, pubRes.job.id);
    assert.equal(job.status, 'succeeded');
    assert.deepEqual(job.result.skippedExcludedSlugs, ['private-scratchpad']);

    assert.equal((await getPostGroup(fx.config, 'ready-to-ship')).frontmatter.draft, false);
    assert.equal((await getPostGroup(fx.config, 'private-scratchpad')).frontmatter.draft, true);
    assert.equal((await getPostGroup(fx.config, 'personal-dev-env')).frontmatter.draft, true);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});
