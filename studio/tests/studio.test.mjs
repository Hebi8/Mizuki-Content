import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';

import { CONTENT_ROOT, loadStudioConfig } from '../lib/config.mjs';
import {
  analyzeMizukiDirectives,
  applyDirectiveSuggestions,
  normalizeDirectiveAttributeQuotes,
} from '../lib/directives.mjs';
import {
  extractMarkdownImageTargets,
  readImagePreviewsManifest,
  rewriteMarkdownImageTargets,
  uploadMediaBuffer,
  upsertImagePreviewManifestEntry,
} from '../lib/media.mjs';
import { PreviewServerManager, ensureLocalMizukiSymlinks } from '../lib/mizuki-runner.mjs';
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
import {
  parseDiaryTs,
  parseFriendsTs,
  parseProjectsTs,
  readStructuredData,
  renderDiaryTs,
  renderFriendsTs,
  renderProjectsTs,
  writeStructuredData,
} from '../lib/structured-data.mjs';
import {
  translateAboutSpec,
  translatePostGroup,
  translateStructuredCollection,
} from '../lib/translator.mjs';
import { createStudioServer } from '../server.mjs';

async function createSandboxFixture() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'mizuki-studio-test-'));
  const contentDir = path.join(tmpRoot, 'Mizuki-Content');
  const siteDir = path.join(tmpRoot, 'Mizuki');

  await fs.mkdir(path.join(contentDir, 'posts'), { recursive: true });
  await fs.mkdir(path.join(contentDir, 'spec'), { recursive: true });
  await fs.mkdir(path.join(contentDir, 'data'), { recursive: true });
  await fs.mkdir(path.join(contentDir, 'images', 'diary'), { recursive: true });
  await fs.mkdir(path.join(contentDir, '.github'), { recursive: true });

  for (const dataFile of ['post-taxonomy.mjs', 'diary.ts', 'projects.ts', 'friends.ts']) {
    await fs.copyFile(
      path.join(CONTENT_ROOT, 'data', dataFile),
      path.join(contentDir, 'data', dataFile)
    );
  }
  await fs.copyFile(
    path.join(CONTENT_ROOT, '.github', 'notion-data-translation-cache.json'),
    path.join(contentDir, '.github', 'notion-data-translation-cache.json')
  );
  await fs.writeFile(path.join(contentDir, 'data', 'image-previews.json'), '{}\n', 'utf8');
  await fs.copyFile(
    path.join(CONTENT_ROOT, 'spec', 'about.md'),
    path.join(contentDir, 'spec', 'about.md')
  );
  for (const samplePost of [
    'alicloud-docker-coder.md',
    'alicloud-docker-coder.en.md',
    'alicloud-docker-coder.ja.md',
  ]) {
    await fs.copyFile(
      path.join(CONTENT_ROOT, 'posts', samplePost),
      path.join(contentDir, 'posts', samplePost)
    );
  }

  await fs.mkdir(path.join(siteDir, 'src', 'content', 'posts'), { recursive: true });
  await fs.mkdir(path.join(siteDir, 'src', 'content', 'spec'), { recursive: true });
  await fs.mkdir(path.join(siteDir, 'src', 'data'), { recursive: true });
  await fs.mkdir(path.join(siteDir, 'public', 'images', 'artworks'), { recursive: true });
  await fs.writeFile(path.join(siteDir, 'astro.config.mjs'), 'export default {};\n', 'utf8');
  await fs.writeFile(
    path.join(siteDir, 'public', 'images', 'artworks', 'keep.txt'),
    'keep',
    'utf8'
  );

  const config = loadStudioConfig({
    contentRoot: contentDir,
    studioRoot: path.join(contentDir, 'studio'),
    envOverrides: {
      MIZUKI_SITE_DIR: siteDir,
      R2_ENABLED: 'false',
      TRANSLATION_ENABLED: 'true',
      TRANSLATION_LANGS: 'en,ja',
    },
  });

  return {
    tmpRoot,
    contentDir,
    siteDir,
    config,
    async cleanup() {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    },
  };
}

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

test('parses and round-trips real repository diary.ts, projects.ts, and friends.ts', async () => {
  const diaryRaw = await fs.readFile(path.join(CONTENT_ROOT, 'data', 'diary.ts'), 'utf8');
  const diaryItems = parseDiaryTs(diaryRaw);
  assert.ok(diaryItems.length >= 3);
  assert.equal(typeof diaryItems[0].content, 'string');
  const diaryRendered = renderDiaryTs(diaryRaw, diaryItems);
  assert.ok(diaryRendered.includes('export default diaryData;'));
  assert.deepEqual(parseDiaryTs(diaryRendered), diaryItems);

  const projectsRaw = await fs.readFile(path.join(CONTENT_ROOT, 'data', 'projects.ts'), 'utf8');
  const projects = parseProjectsTs(projectsRaw);
  assert.ok(projects.some((p) => p.id === 'hebi8-market'));
  const projectsRendered = renderProjectsTs(projectsRaw, projects);
  assert.ok(projectsRendered.includes('export const getProjectStats'));
  assert.deepEqual(parseProjectsTs(projectsRendered), projects);

  const friendsRaw = await fs.readFile(path.join(CONTENT_ROOT, 'data', 'friends.ts'), 'utf8');
  const friends = parseFriendsTs(friendsRaw);
  assert.ok(friends.length >= 3);
  const friendsRendered = renderFriendsTs(friendsRaw, friends);
  assert.ok(friendsRendered.includes('export function getShuffledFriendsList'));
  assert.deepEqual(parseFriendsTs(friendsRendered), friends);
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
          body: 'R2 stale snapshot',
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

test('handles # and apostrophes in filenames, nested bracket alt, inline code, escaped images, and data-src vs src', async () => {
  const fx = await createSandboxFixture();
  try {
    const manifestPath = path.join(fx.contentDir, 'data', 'image-previews.json');
    await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        upsertImagePreviewManifestEntry(manifestPath, `https://r2.dreaife.tokyo/img-${idx}.webp`, {
          src: `https://r2.dreaife.tokyo/previews/${idx}.jpg`,
          width: 800,
          height: 600,
        })
      )
    );
    const manifest = await readImagePreviewsManifest(manifestPath);
    assert.equal(Object.keys(manifest).length, 8);

    const pngBuf = await sharp({
      create: { width: 12, height: 12, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();
    const hashFileAsset = await uploadMediaBuffer(fx.config, {
      buffer: pngBuf,
      filename: "Tim's screenshot.1#abc.png",
      mimeType: 'image/png',
    });
    assert.match(hashFileAsset.url, /\.png$/);

    const md = [
      'Real local target: ![shot[1]](/images/posts/test.png "title")',
      'Escaped alt brackets: ![shot\\[2\\]](/images/posts/image(1).png)',
      'Inline code ignored: `![code](/images/posts/test.png)`',
      'Escaped bang ignored: \\![escaped](/images/posts/test.png)',
      'Unrelated remote URL: ![remote](https://other.example/images/posts/test.png)',
      '```markdown',
      '![fenced](/images/posts/test.png)',
      '```',
      `<img data-src="/images/posts/test.png" src="${hashFileAsset.url}" alt="html" />`,
    ].join('\n');

    const extracted = extractMarkdownImageTargets(md);
    assert.deepEqual(extracted, [
      '/images/posts/test.png',
      '/images/posts/image(1).png',
      'https://other.example/images/posts/test.png',
      hashFileAsset.url,
    ]);

    const replacements = new Map([
      ['/images/posts/test.png', 'https://r2.dreaife.tokyo/promoted-test.webp'],
      ['/images/posts/image(1).png', 'https://r2.dreaife.tokyo/promoted-paren.webp'],
      [hashFileAsset.url, 'https://r2.dreaife.tokyo/promoted-html.webp'],
    ]);
    const rewritten = rewriteMarkdownImageTargets(md, replacements);
    assert.ok(rewritten.includes('![shot[1]](https://r2.dreaife.tokyo/promoted-test.webp "title")'));
    assert.ok(rewritten.includes('![shot\\[2\\]](https://r2.dreaife.tokyo/promoted-paren.webp)'));
    assert.ok(rewritten.includes('`![code](/images/posts/test.png)`'));
    assert.ok(rewritten.includes('\\![escaped](/images/posts/test.png)'));
    assert.ok(rewritten.includes('![remote](https://other.example/images/posts/test.png)'));
    assert.ok(
      rewritten.includes(
        '<img data-src="/images/posts/test.png" src="https://r2.dreaife.tokyo/promoted-html.webp" alt="html" />'
      )
    );
  } finally {
    await fx.cleanup();
  }
});

test('handles renamed+edited projects, metadata-only project saves, shared diary translations, and partial locales', async () => {
  const fx = await createSandboxFixture();
  try {
    const projects = await readStructuredData(fx.config, 'projects');
    const targetIdx = projects.findIndex((p) => p.id === 'hebi8-market');
    assert.ok(targetIdx >= 0);

    const editedProjects = [
      {
        id: 'incomplete-draft',
        title: 'Incomplete Project',
        description: '',
        techStack: [],
        status: 'planned',
      },
      ...projects.map((p, idx) =>
        idx === targetIdx
          ? {
              ...p,
              id: 'hebi8-market-v2',
              description: `${p.description}（重命名并升级架构描述）`,
            }
          : p
      ),
    ];
    const staleBrowserPayload = await writeStructuredData(fx.config, 'projects', editedProjects);
    const renamedSaved = staleBrowserPayload.find((p) => p.id === 'hebi8-market-v2');
    assert.equal(renamedSaved.translations, undefined);

    const fakeStructuredCodex = async (_cfg, prompt) => {
      const reqMatch = prompt.match(/<translation_request>([\s\S]*?)<\/translation_request>/);
      const lines = (reqMatch?.[1] || '').trim().split('\n');
      const payload = JSON.parse(lines[lines.length - 1]);
      return JSON.stringify({
        items: payload.items.map((it) => ({
          key: it.key,
          kind: it.kind,
          ...(it.title !== undefined ? { title: `[TR] ${it.title}` } : {}),
          ...(it.description !== undefined ? { description: `[TR] ${it.description}` } : {}),
          ...(it.content !== undefined ? { content: `[TR] ${it.content}` } : {}),
        })),
      });
    };

    const projectTransRes = await translateStructuredCollection(fx.config, 'projects', {
      runner: fakeStructuredCodex,
    });
    assert.equal(projectTransRes.translatedCount, 2);

    // Saving a metadata-only edit from stale browser state must preserve newly generated translations
    const metadataEdited = staleBrowserPayload.map((p) =>
      p.id === 'hebi8-market-v2' ? { ...p, image: 'https://r2.dreaife.tokyo/new-cover.webp' } : p
    );
    const afterMetaSave = await writeStructuredData(fx.config, 'projects', metadataEdited);
    const renamedAfterMeta = afterMetaSave.find((p) => p.id === 'hebi8-market-v2');
    assert.match(renamedAfterMeta.translations.en.description, /^\[TR\] /);
    assert.match(renamedAfterMeta.translations.ja.description, /^\[TR\] /);

    // Distinct diary entries sharing identical English translation ("Good morning!") must both retain EN
    const twoMorningEntries = [
      {
        id: 1,
        content: '早安！',
        lang: 'zh_CN',
        date: '2026-12-18T08:00:00.000Z',
        translations: {
          en: { content: 'Good morning!' },
          ja: { content: 'おはよう！' },
        },
      },
      {
        id: 2,
        content: '早上好！',
        lang: 'zh_CN',
        date: '2026-12-18T08:05:00.000Z',
        translations: {
          en: { content: 'Good morning!' },
          ja: { content: 'おはようございます！' },
        },
      },
    ];
    const savedMornings = await writeStructuredData(fx.config, 'diary', twoMorningEntries);
    const reSavedMornings = await writeStructuredData(fx.config, 'diary', savedMornings);
    assert.equal(reSavedMornings[0].translations.en.content, 'Good morning!');
    assert.equal(reSavedMornings[1].translations.en.content, 'Good morning!');

    // Translating diary with languages: ['en'] must preserve existing 'ja' translations
    const enOnlyDiary = await translateStructuredCollection(fx.config, 'diary', {
      languages: ['en'],
      runner: fakeStructuredCodex,
    });
    assert.ok(
      enOnlyDiary.items.every(
        (item) => Boolean(item.translations?.en?.content) && Boolean(item.translations?.ja?.content)
      )
    );
  } finally {
    await fx.cleanup();
  }
});

test('spawns only one Astro process on simultaneous PreviewServerManager.start() calls', async () => {
  const fx = await createSandboxFixture();
  try {
    await ensureLocalMizukiSymlinks(fx.config);
    for (const scope of ['diary', 'posts', 'covers']) {
      const linkStat = await fs.lstat(path.join(fx.siteDir, 'public', 'images', scope));
      assert.ok(linkStat.isSymbolicLink());
    }

    const probe = net.createServer();
    await new Promise((r) => probe.listen(0, '127.0.0.1', r));
    const freePort = probe.address().port;
    await new Promise((r) => probe.close(r));

    await fs.mkdir(path.join(fx.siteDir, 'node_modules', '.bin'), { recursive: true });
    const astroBin = path.join(fx.siteDir, 'node_modules', '.bin', 'astro');
    const countFile = path.join(fx.siteDir, 'launch-count.txt');
    await fs.writeFile(
      astroBin,
      [
        `#!${process.execPath}`,
        `const fs = require('node:fs');`,
        `fs.appendFileSync(${JSON.stringify(countFile)}, 'launched\\n');`,
        `setTimeout(() => process.exit(1), 80);`,
      ].join('\n'),
      { mode: 0o755 }
    );

    const manager = new PreviewServerManager({
      ...fx.config,
      astroPreviewPort: freePort,
      astroPreviewStartupTimeoutMs: 5000,
    });

    const [r1, r2] = await Promise.allSettled([manager.start(), manager.start()]);
    assert.equal(r1.status, 'rejected');
    assert.equal(r2.status, 'rejected');
    assert.equal(manager.child, null);

    const launches = (await fs.readFile(countFile, 'utf8')).trim().split('\n');
    assert.equal(launches.length, 1);
  } finally {
    await fx.cleanup();
  }
});

test('serves HTTP Studio API: concurrent diary posts, publish freeze, shutdown child drain, and non-rollback on IndexNow warning', async () => {
  const fx = await createSandboxFixture();
  const fakeCodex = async (_cfg, prompt) => {
    if (prompt.includes('structured diary JSON')) {
      const reqMatch = prompt.match(/<translation_request>([\s\S]*?)<\/translation_request>/);
      const lines = (reqMatch?.[1] || '').trim().split('\n');
      const payload = JSON.parse(lines[lines.length - 1]);
      return JSON.stringify({
        items: payload.items.map((it) => ({
          key: it.key,
          kind: it.kind,
          content: `[translated] ${it.content}`,
        })),
      });
    }
    return 'Translated text';
  };

  let buildBehavior = 'fail'; // 'fail' | 'hold' | 'ok'
  let notifyBuildEntered = null;
  let buildCleanedUp = false;

  const fakeBuildRunner = async (_cfg, { signal } = {}) => {
    if (buildBehavior === 'fail') {
      throw new Error('Simulated Astro build error');
    }
    if (buildBehavior === 'hold') {
      if (notifyBuildEntered) notifyBuildEntered();
      await new Promise((_, reject) => {
        signal?.addEventListener(
          'abort',
          () => {
            setTimeout(() => {
              buildCleanedUp = true;
              reject(signal.reason || new Error('Aborted'));
            }, 30);
          },
          { once: true }
        );
      });
    }
    return { distDir: path.join(fx.siteDir, 'dist') };
  };

  let app = createStudioServer(fx.config, {
    codexRunner: fakeCodex,
    buildRunner: fakeBuildRunner,
    deployRunner: async () => ({ deployed: true }),
    indexNowRunner: async () => {
      throw new Error('IndexNow endpoint timeout');
    },
    archiveRunner: async () => ({ committed: false, pushed: false }),
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  let { port } = app.server.address();
  let base = `http://127.0.0.1:${port}`;

  const waitForJob = async (jobId) => {
    for (let i = 0; i < 40; i += 1) {
      const jr = await (await fetch(`${base}/api/jobs/${jobId}`)).json();
      if (jr.job.status === 'succeeded' || jr.job.status === 'failed') {
        return jr.job;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error(`Job ${jobId} timed out`);
  };

  try {
    const diaryCountBefore = (await readStructuredData(fx.config, 'diary')).length;
    const [d1, d2] = await Promise.all([
      fetch(`${base}/api/diary/quick`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: '并发动态 A', autoTranslate: false }),
      }),
      fetch(`${base}/api/diary/quick`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: '并发动态 B', autoTranslate: false }),
      }),
    ]);
    assert.equal(d1.status, 200);
    assert.equal(d2.status, 200);
    assert.equal((await readStructuredData(fx.config, 'diary')).length, diaryCountBefore + 2);

    const delRes = await fetch(`${base}/api/diary/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '并发动态 A' }),
    });
    assert.equal(delRes.status, 200);
    assert.equal((await readStructuredData(fx.config, 'diary')).length, diaryCountBefore + 1);

    const createRes = await fetch(`${base}/api/post`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: 'local-studio-launch',
        createOnly: true,
        frontmatter: {
          title: '告别 Notion 同步',
          published: '2026-12-18',
          updated: '2026-12-18',
          description: '换成自建本地 Web 面板写作与直传发布。',
          category: 'exploration',
          tags: ['blog'],
          draft: true,
        },
        body: '::tg{url="https://t.me/hebi8/1"}\n',
      }),
    });
    assert.equal(createRes.status, 200);

    const failedPubRes = await fetch(`${base}/api/pipeline/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: 'local-studio-launch',
        deployPages: false,
        gitArchive: false,
      }),
    });
    const failedPubJob = await waitForJob((await failedPubRes.json()).job.id);
    assert.equal(failedPubJob.status, 'failed');
    assert.equal((await getPostGroup(fx.config, 'local-studio-launch')).frontmatter.draft, true);

    buildBehavior = 'hold';
    const enteredPromise = new Promise((r) => {
      notifyBuildEntered = r;
    });
    await fetch(`${base}/api/pipeline/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: 'local-studio-launch',
        deployPages: false,
        gitArchive: false,
      }),
    });
    await enteredPromise;

    const midBuildSave = await fetch(`${base}/api/post`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: 'local-studio-launch',
        frontmatter: { draft: true },
        body: 'sneaky concurrent edit',
      }),
    });
    assert.equal(midBuildSave.status, 409);

    // Shutdown awaits actual build runner cleanup AND restores draft: true before resolving
    await app.close();
    assert.equal(buildCleanedUp, true);
    assert.equal((await getPostGroup(fx.config, 'local-studio-launch')).frontmatter.draft, true);

    // Restart server and verify publish succeeds even if post-deploy IndexNow throws
    buildBehavior = 'ok';
    app = createStudioServer(fx.config, {
      codexRunner: fakeCodex,
      buildRunner: fakeBuildRunner,
      deployRunner: async () => ({ deployed: true }),
      indexNowRunner: async () => {
        throw new Error('IndexNow endpoint timeout');
      },
      archiveRunner: async () => ({ committed: false, pushed: false }),
    });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    port = app.server.address().port;
    base = `http://127.0.0.1:${port}`;

    const okPubRes = await fetch(`${base}/api/pipeline/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slug: 'local-studio-launch',
        deployPages: true,
        runIndexNow: true,
        gitArchive: true,
      }),
    });
    const okPubJob = await waitForJob((await okPubRes.json()).job.id);
    assert.equal(okPubJob.status, 'succeeded');
    assert.equal((await getPostGroup(fx.config, 'local-studio-launch')).frontmatter.draft, false);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});

test('manages Mizuki gallery artworks CRUD, gallery.json manifest sync, and blocks path traversal & symlinks', async () => {
  const fx = await createSandboxFixture();
  const app = createStudioServer(fx.config);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
    const samplePng = await sharp({
      create: { width: 24, height: 16, channels: 3, background: { r: 60, g: 110, b: 180 } },
    })
      .png()
      .toBuffer();

    const upRes = await fetch(`${base}/api/artworks/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Filename': encodeURIComponent('corona study.png'),
        'X-Artwork-Title': encodeURIComponent('Corona Study'),
        'X-Published-At': '2026-09-08',
      },
      body: samplePng,
    });
    assert.equal(upRes.status, 200);
    const upJson = await upRes.json();
    assert.equal(upJson.artwork.file, '2026-09-08-corona-study.png');
    assert.equal(upJson.artwork.title, 'Corona Study');
    assert.equal(upJson.artwork.publishedAt, '2026-09-08');

    // Preview media endpoint serves uploaded artwork
    const mediaRes = await fetch(`${base}${upJson.artwork.previewUrl}`);
    assert.equal(mediaRes.status, 200);
    assert.equal(mediaRes.headers.get('content-type'), 'image/png');

    // Path traversal blocked
    const travRes = await fetch(`${base}/artworks-media/..%2F..%2Fastro.config.mjs`);
    assert.ok(travRes.status === 400 || travRes.status === 403);

    // Symlink in artworks dir is rejected by media endpoint and ignored by listArtworks
    const symTarget = path.join(fx.siteDir, 'astro.config.mjs');
    const symPath = path.join(fx.siteDir, 'public', 'images', 'artworks', '2026-09-09-evil.png');
    await fs.symlink(symTarget, symPath);
    const listAfterSym = await (await fetch(`${base}/api/artworks`)).json();
    assert.equal(
      listAfterSym.artworks.some((a) => a.file.includes('evil')),
      false
    );
    const symMediaRes = await fetch(`${base}/artworks-media/2026-09-09-evil.png`);
    assert.equal(symMediaRes.status, 400);
    await fs.unlink(symPath);

    // Rename + update metadata syncs gallery.json without leaving dangling old file entry
    const updRes = await fetch(`${base}/api/artworks/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file: '2026-09-08-corona-study.png',
        nextFile: '2026-09-10-corona-final.png',
        title: 'Corona Final',
        publishedAt: '2026-09-10',
        description: '光影定稿',
        hidden: true,
      }),
    });
    assert.equal(updRes.status, 200);
    const updJson = await updRes.json();
    assert.equal(updJson.artwork.file, '2026-09-10-corona-final.png');
    assert.equal(updJson.artwork.hidden, true);

    const manifestRaw = JSON.parse(
      await fs.readFile(
        path.join(fx.siteDir, 'public', 'images', 'artworks', 'gallery.json'),
        'utf8'
      )
    );
    assert.deepEqual(
      manifestRaw.artworks.map((a) => a.file),
      ['2026-09-10-corona-final.png']
    );

    // Delete removes both image file and gallery.json entry
    const delRes = await fetch(`${base}/api/artworks/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: '2026-09-10-corona-final.png' }),
    });
    assert.equal(delRes.status, 200);
    const afterDel = await delRes.json();
    assert.equal(afterDel.artworks.length, 0);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});

test('persists .env settings with secret masking, enforces STUDIO_TOKEN auth, probes models, and guards taxonomy delete', async () => {
  const fx = await createSandboxFixture();
  const { syncMizukiGitRepo } = await import('../lib/settings.mjs');
  const app = createStudioServer(fx.config);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
    // Save settings including secrets and STUDIO_TOKEN
    const saveRes = await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        previewIdleMinutes: 20,
        llmBackend: 'codex-cli',
        llmModel: 'gpt-5.4',
        r2Enabled: true,
        r2Bucket: 'test-bucket',
        r2SecretAccessKey: 'super-secret-r2-key',
        studioToken: 'mini-secret-token',
      }),
    });
    assert.equal(saveRes.status, 200);
    const savedSettings = (await saveRes.json()).settings;
    assert.equal(savedSettings.r2SecretAccessKey, '••••••••');
    assert.equal(savedSettings.studioToken, '••••••••');
    assert.equal(savedSettings.previewIdleMinutes, 20);

    // Unauthenticated API calls are now blocked with 401
    const unauthStatus = await fetch(`${base}/api/status`);
    assert.equal(unauthStatus.status, 401);
    const authChk = await (await fetch(`${base}/api/auth/check`)).json();
    assert.equal(authChk.authRequired, true);
    assert.equal(authChk.authenticated, false);

    const authHeaders = {
      'Content-Type': 'application/json',
      'X-Studio-Token': 'mini-secret-token',
    };
    const authedChk = await (
      await fetch(`${base}/api/auth/check`, { headers: authHeaders })
    ).json();
    assert.equal(authedChk.authenticated, true);

    // Re-saving with masked secret preserves underlying secret in .env & live config
    const resaveRes = await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        previewIdleMinutes: 25,
        r2SecretAccessKey: '••••••••',
        studioToken: '••••••••',
      }),
    });
    assert.equal(resaveRes.status, 200);
    assert.equal(fx.config.r2.secretAccessKey, 'super-secret-r2-key');
    assert.equal(fx.config.studioToken, 'mini-secret-token');
    assert.equal(fx.config.astroPreviewIdleMinutes, 25);

    // Model probing returns candidate models
    const probeRes = await fetch(`${base}/api/settings/probe-models`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ llmBackend: 'codex-cli' }),
    });
    assert.equal(probeRes.status, 200);
    const probeJson = await probeRes.json();
    assert.ok(Array.isArray(probeJson.models) && probeJson.models.includes('gpt-5.4'));

    // Rejects git option-injection in syncMizukiGitRepo
    await assert.rejects(
      () => syncMizukiGitRepo(fx.config, { repoUrl: '--upload-pack=evil' }),
      /非法的 Git 仓库 URL/
    );

    // Taxonomy upsert & in-use delete protection
    const upTax = await fetch(`${base}/api/taxonomy/upsert`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        kind: 'tags',
        key: 'temp-unused-tag',
        zh_CN: '临时标签',
        en: 'Temp Tag',
        ja: '一時タグ',
      }),
    });
    assert.equal(upTax.status, 200);
    assert.equal(
      (await upTax.json()).taxonomy.tags['temp-unused-tag'].labels.zh_CN,
      '临时标签'
    );

    // Cannot delete 'troubleshooting' category because alicloud-docker-coder.md uses it
    const blockedDel = await fetch(`${base}/api/taxonomy/delete`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ kind: 'categories', key: 'troubleshooting' }),
    });
    assert.equal(blockedDel.status, 409);

    // Unused tag deletes cleanly
    const okDel = await fetch(`${base}/api/taxonomy/delete`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ kind: 'tags', key: 'temp-unused-tag' }),
    });
    assert.equal(okDel.status, 200);
    assert.equal((await okDel.json()).taxonomy.tags['temp-unused-tag'], undefined);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});

test('computes item-level Git pre-publish diffs (/api/changes), generates SEO summary, and rolls back multi-slug batch publish', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);

  const fx = await createSandboxFixture();
  const gitInitCommit = async (dir) => {
    await execFileAsync('git', ['init'], { cwd: dir });
    await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    await execFileAsync('git', ['config', 'user.name', 'Studio Test'], { cwd: dir });
    await execFileAsync('git', ['add', '-A'], { cwd: dir });
    await execFileAsync('git', ['commit', '-m', 'baseline'], { cwd: dir });
  };
  await gitInitCommit(fx.contentDir);
  await gitInitCommit(fx.siteDir);

  let shouldFailBuild = true;
  const app = createStudioServer(fx.config, {
    codexRunner: async () => '从有限域与椭圆曲线群论推导 ECDSA 签名验证与公钥恢复流程。',
    buildRunner: async () => {
      if (shouldFailBuild) throw new Error('Simulated batch build failure');
      return { distDir: path.join(fx.siteDir, 'dist') };
    },
    deployRunner: async () => ({ deployed: true }),
    archiveRunner: async () => ({ committed: false, pushed: false }),
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  const waitForJob = async (jobId) => {
    for (let i = 0; i < 40; i += 1) {
      const jr = await (await fetch(`${base}/api/jobs/${jobId}`)).json();
      if (jr.job.status === 'succeeded' || jr.job.status === 'failed') return jr.job;
      await new Promise((r) => setTimeout(r, 30));
    }
    throw new Error('Job timeout');
  };

  try {
    // 1. SEO description generation
    const seoRes = await fetch(`${base}/api/post/generate-seo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'EOA 签名验证',
        body: '推导 secp256k1 曲线上的点加运算与公钥恢复。',
      }),
    });
    assert.equal(seoRes.status, 200);
    assert.match((await seoRes.json()).description, /ECDSA/);

    // 2. Create two new draft posts, modify existing post, and remove one project -> check /api/changes
    for (const slug of ['batch-draft-a', 'batch-draft-b']) {
      await savePostSource(fx.config, {
        slug,
        createOnly: true,
        frontmatter: {
          title: `Draft ${slug}`,
          published: '2026-12-18',
          description: 'desc',
          category: 'notes',
          tags: ['blog'],
          draft: true,
        },
        body: `Body for ${slug}`,
      });
    }

    const existing = await getPostGroup(fx.config, 'alicloud-docker-coder');
    await savePostSource(fx.config, {
      slug: existing.slug,
      expectedRevision: existing.revision,
      frontmatter: { ...existing.frontmatter, description: '更新后的阿里云摘要' },
      body: existing.body,
    });

    const projs = await readStructuredData(fx.config, 'projects');
    const removedProjId = projs[0].id;
    await writeStructuredData(fx.config, 'projects', projs.slice(1));

    const chgRes = await fetch(`${base}/api/changes`);
    assert.equal(chgRes.status, 200);
    const chg = await chgRes.json();
    assert.ok(chg.changes.some((c) => c.key === 'post:batch-draft-a' && c.status === 'added'));
    assert.ok(chg.changes.some((c) => c.key === 'post:batch-draft-b' && c.status === 'added'));
    assert.ok(
      chg.changes.some((c) => c.key === 'post:alicloud-docker-coder' && c.status === 'modified')
    );
    assert.ok(
      chg.changes.some((c) => c.key === `project:${removedProjId}` && c.status === 'deleted')
    );

    // 3. Batch publish failure rolls back BOTH drafts to draft: true
    const failPub = await fetch(`${base}/api/pipeline/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slugs: ['batch-draft-a', 'batch-draft-b'],
        flipDrafts: true,
        deployPages: false,
        gitArchive: false,
      }),
    });
    const failJob = await waitForJob((await failPub.json()).job.id);
    assert.equal(failJob.status, 'failed');
    assert.equal((await getPostGroup(fx.config, 'batch-draft-a')).frontmatter.draft, true);
    assert.equal((await getPostGroup(fx.config, 'batch-draft-b')).frontmatter.draft, true);

    // 4. Batch publish success flips BOTH drafts to draft: false
    shouldFailBuild = false;
    const okPub = await fetch(`${base}/api/pipeline/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        slugs: ['batch-draft-a', 'batch-draft-b'],
        flipDrafts: true,
        deployPages: false,
        gitArchive: false,
      }),
    });
    const okJob = await waitForJob((await okPub.json()).job.id);
    assert.equal(okJob.status, 'succeeded');
    assert.equal((await getPostGroup(fx.config, 'batch-draft-a')).frontmatter.draft, false);
    assert.equal((await getPostGroup(fx.config, 'batch-draft-b')).frontmatter.draft, false);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});

test('hardens Round 1 regressions: .env escapes, runtime secret override, media auth cookie, transactional artwork replace, truncated LLM guard, and diff hunk/draft accuracy', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const http = await import('node:http');
  const execFileAsync = promisify(execFile);
  const { parseDotEnv, resolveProviderApiBase } = await import('../lib/config.mjs');
  const { formatEnvValue } = await import('../lib/settings.mjs');
  const { buildLineDiff } = await import('../lib/changes.mjs');

  // 1. Symmetric .env backslash/newline/quote round-trip + bidirectional provider apiBase defaults
  const trickyPrompt = 'Line1\\nliteral + real\nnewline + "quote" + C:\\tools\\codex\tend';
  const encoded = `SEO_PROMPT=${formatEnvValue(trickyPrompt)}\n`;
  assert.equal(parseDotEnv(encoded).SEO_PROMPT, trickyPrompt);
  assert.equal(
    resolveProviderApiBase('anthropic-api', 'https://api.openai.com/v1'),
    'https://api.anthropic.com/v1'
  );
  assert.equal(
    resolveProviderApiBase('gemini-api', 'https://api.anthropic.com/v1'),
    'https://generativelanguage.googleapis.com/v1beta'
  );
  assert.equal(
    resolveProviderApiBase('openai-api', 'https://generativelanguage.googleapis.com/v1beta'),
    'https://api.openai.com/v1'
  );
  assert.equal(
    resolveProviderApiBase('anthropic-api', 'https://my-proxy.example.com/v1'),
    'https://my-proxy.example.com/v1'
  );

  // 2. Change-centered hunk diff never hides EOF edits behind leading context
  const longLines = Array.from({ length: 80 }, (_, idx) => `line-${idx + 1}`);
  const modifiedLines = [...longLines.slice(0, 78), 'line-79-UPDATED-AT-EOF', 'line-80'];
  const eofDiff = buildLineDiff(longLines.join('\n'), modifiedLines.join('\n'), 48);
  assert.ok(eofDiff.some((d) => d.type === 'add' && d.text.includes('line-79-UPDATED-AT-EOF')));

  // 3. Process-supplied STUDIO_TOKEN survives saving unrelated settings even when .env has empty STUDIO_TOKEN,
  //    TRANSLATION_LANGS=none preserves empty language selection, and private media routes enforce auth + cookie
  const fx = await createSandboxFixture();
  await fs.mkdir(fx.config.studioRoot, { recursive: true });
  await fs.copyFile(
    path.join(CONTENT_ROOT, 'studio', '.env.example'),
    path.join(fx.config.studioRoot, '.env')
  );
  await fs.copyFile(
    path.join(CONTENT_ROOT, 'posts', 'blockchain-begins.md'),
    path.join(fx.contentDir, 'posts', 'blockchain-begins.md')
  );

  const gitInitCommit = async (dir) => {
    await execFileAsync('git', ['init'], { cwd: dir });
    await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    await execFileAsync('git', ['config', 'user.name', 'Studio Test'], { cwd: dir });
    await execFileAsync('git', ['add', '-A'], { cwd: dir });
    await execFileAsync('git', ['commit', '-m', 'baseline-with-committed-draft'], { cwd: dir });
  };
  await gitInitCommit(fx.contentDir);
  await gitInitCommit(fx.siteDir);

  const runtimeCfg = loadStudioConfig({
    contentRoot: fx.contentDir,
    studioRoot: fx.config.studioRoot,
    envOverrides: { STUDIO_TOKEN: 'env-supplied-token', MIZUKI_SITE_DIR: fx.siteDir },
  });
  assert.equal(runtimeCfg.studioToken, 'env-supplied-token');

  // Mock Anthropic server returning stop_reason: "max_tokens" to verify truncated LLM rejection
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

  const app = createStudioServer(runtimeCfg);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const authHeaders = {
    'Content-Type': 'application/json',
    'X-Studio-Token': 'env-supplied-token',
  };

  try {
    // Clean tree with committed draft blockchain-begins.md has 0 changes!
    const cleanChanges = await (await fetch(`${base}/api/changes`, { headers: authHeaders })).json();
    assert.equal(cleanChanges.changes.length, 0);

    // Prepending 1 diary item produces ONLY 1 added change (not 9 renumbered modified items)
    await fetch(`${base}/api/diary/quick`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ content: '仅新增一条动态', autoTranslate: false }),
    });
    const afterDiary = await (await fetch(`${base}/api/changes`, { headers: authHeaders })).json();
    assert.equal(afterDiary.changes.length, 1);
    assert.equal(afterDiary.changes[0].status, 'added');
    assert.equal(afterDiary.changes[0].kind, 'diary');

    // Save unrelated settings with masked secret + empty transLangs -> STUDIO_TOKEN stays active & transLangs stays []
    const saveSetRes = await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        previewIdleMinutes: 30,
        studioToken: '••••••••',
        transLangs: [],
        seoPrompt: trickyPrompt,
      }),
    });
    assert.equal(saveSetRes.status, 200);
    const saved = (await saveSetRes.json()).settings;
    assert.deepEqual(saved.transLangs, []);
    assert.equal(saved.transEnabled, true);
    assert.equal(saved.effectiveTransEnabled, false);
    assert.equal(runtimeCfg.translation.enabled, false);
    assert.equal(saved.seoPrompt, trickyPrompt);
    assert.equal(runtimeCfg.studioToken, 'env-supplied-token');

    // Unauthenticated API & private media routes still return 401!
    assert.equal((await fetch(`${base}/api/status`)).status, 401);

    const pngA = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 80, b: 140 } },
    }).png().toBuffer();
    const pngB = await sharp({
      create: { width: 20, height: 20, channels: 3, background: { r: 180, g: 90, b: 50 } },
    }).png().toBuffer();

    const upA = await (
      await fetch(`${base}/api/artworks/upload`, {
        method: 'POST',
        headers: {
          'X-Studio-Token': 'env-supplied-token',
          'Content-Type': 'image/png',
          'X-Filename': 'art-a.png',
          'X-Artwork-Title': 'Art A',
          'X-Published-At': '2026-10-01',
        },
        body: pngA,
      })
    ).json();
    const artFileA = upA.artwork.file;

    // Media blocked without token, allowed with Set-Cookie from /api/auth/check
    assert.equal((await fetch(`${base}${upA.artwork.previewUrl}`)).status, 401);
    const chkRes = await fetch(`${base}/api/auth/check`, { headers: authHeaders });
    const setCookie = chkRes.headers.get('set-cookie') || '';
    assert.match(setCookie, /studio_token=/);
    const cookiePair = setCookie.split(';')[0];
    assert.equal(
      (await fetch(`${base}${upA.artwork.previewUrl}`, { headers: { Cookie: cookiePair } })).status,
      200
    );

    // Reject renaming artwork into excluded thumbs/ directory
    const badRename = await fetch(`${base}/api/artworks/update`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ file: artFileA, nextFile: 'thumbs/2026-10-01-art-a.png' }),
    });
    assert.equal(badRename.status, 400);

    // Set rich metadata (description, alt, hidden: true) + dependent thumbnail reference, then replaceArtworkFile
    await fetch(`${base}/api/artworks/update`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        file: artFileA,
        title: 'Art A Curated',
        alt: 'Custom Alt Text',
        description: 'Preserved description across image replacement',
        hidden: true,
        publishedAt: '2026-10-01',
      }),
    });
    const repRes = await fetch(`${base}/api/artworks/replace`, {
      method: 'POST',
      headers: {
        'X-Studio-Token': 'env-supplied-token',
        'Content-Type': 'image/png',
        'X-Target-File': encodeURIComponent(artFileA),
        'X-Filename': 'art-a-v2.png',
      },
      body: pngB,
    });
    assert.equal(repRes.status, 200);
    const repArt = (await repRes.json()).artwork;
    assert.equal(repArt.hidden, true);
    assert.equal(repArt.alt, 'Custom Alt Text');
    assert.equal(repArt.description, 'Preserved description across image replacement');

    // Truncated HTTP LLM response (stop_reason: max_tokens) is rejected before writing variant
    const truncCfg = {
      ...runtimeCfg,
      translation: {
        ...runtimeCfg.translation,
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
    await app.close();
    await new Promise((r) => mockLlmServer.close(r));
    await fx.cleanup();
  }
});

test('hardens Round 2 regressions: nested untracked posts, per-artwork manifest diffs, SVG rejection, explicit translation clearing, language re-enablement, provider key scoping, Gemini proxy, and SEO disconnect abort', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);
  const { probeAvailableModels } = await import('../lib/settings.mjs');
  const { generatePostSeoDescription } = await import('../lib/translator.mjs');

  const fx = await createSandboxFixture();
  await fs.mkdir(fx.config.studioRoot, { recursive: true });
  await fs.copyFile(
    path.join(CONTENT_ROOT, 'studio', '.env.example'),
    path.join(fx.config.studioRoot, '.env')
  );

  const validPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  const artDir = path.join(fx.siteDir, 'public', 'images', 'artworks');
  await fs.writeFile(path.join(artDir, '2026-02-01-base.png'), validPng);
  await fs.writeFile(
    path.join(artDir, 'gallery.json'),
    JSON.stringify({
      artworks: [{ file: '2026-02-01-base.png', title: 'Base Art', publishedAt: '2026-02-01' }],
    }),
    'utf8'
  );

  const gitInitCommit = async (dir) => {
    await execFileAsync('git', ['init'], { cwd: dir });
    await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    await execFileAsync('git', ['config', 'user.name', 'Studio Test'], { cwd: dir });
    await execFileAsync('git', ['add', '-A'], { cwd: dir });
    await execFileAsync('git', ['commit', '-m', 'r2-baseline'], { cwd: dir });
  };
  await gitInitCommit(fx.contentDir);
  await gitInitCommit(fx.siteDir);

  const cfg = loadStudioConfig({
    contentRoot: fx.contentDir,
    studioRoot: fx.config.studioRoot,
    envOverrides: {
      MIZUKI_SITE_DIR: fx.siteDir,
      LLM_BACKEND: 'openai-api',
      LLM_API_KEY: 'sk-openai-only-secret',
    },
  });

  let seoStartedResolve;
  const seoStarted = new Promise((r) => {
    seoStartedResolve = r;
  });
  let seoAbortSignal = null;

  const app = createStudioServer(cfg, {
    codexRunner: (_c, _p, opts) =>
      new Promise((_res, rej) => {
        seoAbortSignal = opts.signal;
        opts.signal?.addEventListener('abort', () => rej(opts.signal.reason || new Error('aborted')));
        seoStartedResolve();
      }),
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
    // 1. Nested untracked draft slug (guides/new) appears in /api/changes via --untracked-files=all
    await savePostSource(cfg, {
      slug: 'guides/nested-draft',
      createOnly: true,
      frontmatter: {
        title: 'Nested Guide',
        published: '2026-12-18',
        description: 'nested desc',
        category: 'notes',
        tags: ['blog'],
        draft: true,
      },
      body: 'Nested content',
    });
    const chg1 = await (await fetch(`${base}/api/changes`)).json();
    assert.ok(chg1.changes.some((c) => c.key === 'post:guides/nested-draft' && c.status === 'added'));

    // 2. Simultaneous source + EN variant EOF edits show BOTH hunks, and variant-only edit sets jump.locale
    await fs.appendFile(path.join(fx.contentDir, 'posts', 'alicloud-docker-coder.en.md'), '\n\nEN-EOF-MARKER\n');
    let chgVarOnly = (await (await fetch(`${base}/api/changes`)).json()).changes.find(
      (c) => c.slug === 'alicloud-docker-coder'
    );
    assert.equal(chgVarOnly.jump?.locale, 'en');
    assert.ok(chgVarOnly.previewMarkdown.includes('EN-EOF-MARKER'));

    await fs.appendFile(path.join(fx.contentDir, 'posts', 'alicloud-docker-coder.md'), '\n\nZH-EOF-MARKER\n');
    let chgBoth = (await (await fetch(`${base}/api/changes`)).json()).changes.find(
      (c) => c.slug === 'alicloud-docker-coder'
    );
    assert.ok(chgBoth.diffLines.some((d) => d.text.includes('ZH-EOF-MARKER')));
    assert.ok(chgBoth.diffLines.some((d) => d.text.includes('EN-EOF-MARKER')));

    // 3. Hiding existing artwork AND uploading a new artwork reports BOTH artwork changes
    await fetch(`${base}/api/artworks/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: '2026-02-01-base.png', hidden: true }),
    });
    await fetch(`${base}/api/artworks/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Filename': 'second.png',
        'X-Published-At': '2026-02-02',
      },
      body: validPng,
    });
    const artChanges = (await (await fetch(`${base}/api/changes`)).json()).changes.filter(
      (c) => c.kind === 'artwork'
    );
    assert.equal(artChanges.length, 2);
    assert.ok(artChanges.some((c) => c.key === 'artwork:2026-02-01-base.png' && c.status === 'modified'));
    assert.ok(artChanges.some((c) => c.key === 'artwork:2026-02-02-second.png' && c.status === 'added'));

    // 4. SVG upload/replace is rejected with 400 without corrupting existing PNG
    const svgBuf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');
    const svgRep = await fetch(`${base}/api/artworks/replace`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/svg+xml',
        'X-Target-File': '2026-02-01-base.png',
        'X-Filename': 'vector.svg',
      },
      body: svgBuf,
    });
    assert.equal(svgRep.status, 400);
    assert.deepEqual(await fs.readFile(path.join(artDir, '2026-02-01-base.png')), validPng);

    // 5. Explicit translation clearing (translations: { en: null }) deletes EN without restoring from disk
    const projs = await readStructuredData(cfg, 'projects');
    const withEnIdx = projs.findIndex((p) => p.translations?.en);
    assert.ok(withEnIdx >= 0);
    projs[withEnIdx] = {
      ...projs[withEnIdx],
      translations: { ...projs[withEnIdx].translations, en: null },
    };
    const afterClear = await writeStructuredData(cfg, 'projects', projs);
    assert.equal(afterClear[withEnIdx].translations?.en, undefined);
    assert.ok(afterClear[withEnIdx].translations?.ja);

    // 6. Unchecking all transLangs -> saving -> rechecking ['en'] re-enables translation!
    const sNone = (
      await (
        await fetch(`${base}/api/settings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transLangs: [] }),
        })
      ).json()
    ).settings;
    assert.equal(cfg.translation.enabled, false);
    const sReEn = (
      await (
        await fetch(`${base}/api/settings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...sNone, transLangs: ['en'] }),
        })
      ).json()
    ).settings;
    assert.deepEqual(sReEn.transLangs, ['en']);
    assert.equal(cfg.translation.enabled, true);

    // 7. Provider-scoped credentials & custom Gemini proxy URL respected
    const seenUrls = [];
    const origFetch = global.fetch;
    global.fetch = async (url, opts = {}) => {
      if (String(url).startsWith(base)) return origFetch(url, opts);
      seenUrls.push({ url: String(url), headers: opts.headers || {} });
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '自定义代理摘要' }] } }] }));
    };
    try {
      // Probing anthropic-api with masked key must NOT forward openai-api's sk-openai-only-secret!
      await probeAvailableModels(cfg, { llmBackend: 'anthropic-api', llmApiKey: '••••••••' });
      assert.equal(seenUrls.some((u) => u.url.includes('anthropic.com')), false);

      // Custom Gemini proxy base URL is preserved instead of overwritten with googleapis.com
      const gemCfg = {
        ...cfg,
        translation: {
          ...cfg.translation,
          backend: 'gemini-api',
          apiBase: 'https://gemini-proxy.example.invalid/v1beta',
          apiKey: 'gem-key',
          codexModel: 'gemini-3-flash-preview',
        },
      };
      await probeAvailableModels(gemCfg);
      await generatePostSeoDescription(gemCfg, { title: 'T', body: 'B' });
      assert.ok(seenUrls.every((u) => u.url.startsWith('https://gemini-proxy.example.invalid/v1beta/')));
    } finally {
      global.fetch = origFetch;
    }

    // 8. Premature client disconnect during /api/post/generate-seo aborts foreground runner
    const clientAc = new AbortController();
    const seoReq = fetch(`${base}/api/post/generate-seo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Abort Test', body: 'Body' }),
      signal: clientAc.signal,
    }).catch(() => {});
    await seoStarted;
    clientAc.abort();
    await seoReq;
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(seoAbortSignal?.aborted, true);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});
test('hardens Round 3 regressions: AVIF support, truncated PNG decode rejection, zh-tw post/review parity, zh_TW structured preservation, manual translation cache sync, provider switch key retention, and preview port hot-restart', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);

  const fx = await createSandboxFixture();
  await fs.mkdir(fx.config.studioRoot, { recursive: true });
  await fs.copyFile(
    path.join(CONTENT_ROOT, 'studio', '.env.example'),
    path.join(fx.config.studioRoot, '.env')
  );

  // Create mock Astro dev server binary that listens on whatever --port is passed
  await fs.mkdir(path.join(fx.siteDir, 'node_modules', '.bin'), { recursive: true });
  const astroBin = path.join(fx.siteDir, 'node_modules', '.bin', 'astro');
  await fs.writeFile(
    astroBin,
    [
      `#!${process.execPath}`,
      `const http = require('node:http');`,
      `const args = process.argv.slice(2);`,
      `const portIdx = args.indexOf('--port');`,
      `const port = portIdx >= 0 ? Number(args[portIdx + 1]) : 4321;`,
      `const srv = http.createServer((_req, res) => { res.writeHead(200); res.end('port:' + port); });`,
      `srv.listen(port, '127.0.0.1');`,
      `process.on('SIGTERM', () => srv.close(() => process.exit(0)));`,
    ].join('\n'),
    { mode: 0o755 }
  );

  const pickFreePort = async () => {
    const s = net.createServer();
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    const port = s.address().port;
    await new Promise((r) => s.close(r));
    return port;
  };
  const portA = await pickFreePort();
  const portB = await pickFreePort();

  const gitInitCommit = async (dir) => {
    await execFileAsync('git', ['init'], { cwd: dir });
    await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
    await execFileAsync('git', ['config', 'user.name', 'Studio Test'], { cwd: dir });
    await execFileAsync('git', ['add', '-A'], { cwd: dir });
    await execFileAsync('git', ['commit', '-m', 'r3-baseline'], { cwd: dir });
  };
  await gitInitCommit(fx.contentDir);
  await gitInitCommit(fx.siteDir);

  const cfg = loadStudioConfig({
    contentRoot: fx.contentDir,
    studioRoot: fx.config.studioRoot,
    envOverrides: {
      MIZUKI_SITE_DIR: fx.siteDir,
      ASTRO_PREVIEW_PORT: String(portA),
      TRANSLATION_LANGS: 'en,ja,zh-tw',
      LLM_BACKEND: 'codex-cli',
      OPENAI_API_KEY: 'sk-stored-openai-key',
    },
  });

  const app = createStudioServer(cfg);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
    // 1. Valid AVIF upload & replace succeed (.avif), while truncated PNG fails full decode (400) without removing original
    const avifBuf = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 60, g: 120, b: 200 } },
    })
      .avif({ quality: 65 })
      .toBuffer();

    const avifUpRes = await fetch(`${base}/api/artworks/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/avif',
        'X-Filename': 'skyline.avif',
        'X-Published-At': '2026-05-01',
      },
      body: avifBuf,
    });
    assert.equal(avifUpRes.status, 200);
    const avifArt = (await avifUpRes.json()).artwork;
    assert.match(avifArt.file, /\.avif$/);

    const validPng = await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 10, g: 90, b: 40, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const truncatedPng = validPng.subarray(0, Math.max(33, validPng.length - 18));

    const badPngRep = await fetch(`${base}/api/artworks/replace`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Target-File': encodeURIComponent(avifArt.file),
        'X-Filename': 'corrupt.png',
      },
      body: truncatedPng,
    });
    assert.equal(badPngRep.status, 400);
    assert.deepEqual(
      await fs.readFile(path.join(fx.siteDir, 'public', 'images', 'artworks', avifArt.file)),
      avifBuf
    );

    // 2. zh-tw / zh_TW post variant normalization across savePostVariant, listPostGroups, getPostGroup, and /api/changes jump.locale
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

    // 3. Structured data preserves omitted locales (zh_TW) on { en, ja } writes, AND manual inline translation edits win over cache
    const projsInitial = await readStructuredData(cfg, 'projects');
    projsInitial[0] = {
      ...projsInitial[0],
      translations: {
        ...(projsInitial[0].translations || {}),
        en: { title: 'Initial EN Title', description: 'Initial EN Desc' },
        ja: { title: 'Initial JA Title', description: 'Initial JA Desc' },
        zh_TW: { title: '初始繁中標題', description: '初始繁中簡介' },
      },
    };
    await writeStructuredData(cfg, 'projects', projsInitial);

    // Seed cache via translateStructuredCollection (runner translates missing zh_TW on items 1..N, while item 0 hits inline)
    await translateStructuredCollection(cfg, 'projects', {
      languages: ['en', 'ja', 'zh-tw'],
      runner: async (_c, prompt) => {
        const reqMatch = prompt.match(/<translation_request>([\s\S]*?)<\/translation_request>/);
        const lines = (reqMatch?.[1] || '').trim().split('\n');
        const payload = JSON.parse(lines[lines.length - 1]);
        assert.equal(
          payload.items.some((it) => it.key === `project:${projsInitial[0].id}`),
          false
        );
        return JSON.stringify({
          items: payload.items.map((it) => ({
            key: it.key,
            kind: it.kind,
            title: `[TW] ${it.title}`,
            description: `[TW] ${it.description}`,
          })),
        });
      },
    });

    // Now simulate UI project edit submitting only { en, ja } (with manually edited EN description and new cover image, omitting zh_TW)
    const uiEditedProjs = (await readStructuredData(cfg, 'projects')).map((p, idx) =>
      idx === 0
        ? {
            ...p,
            image: 'https://r2.dreaife.tokyo/updated-cover.webp',
            translations: {
              en: { title: p.translations.en.title, description: 'MANUALLY-EDITED-EN-DESC' },
              ja: p.translations.ja,
            },
          }
        : p
    );
    const afterUiProjSave = await writeStructuredData(cfg, 'projects', uiEditedProjs);
    assert.equal(afterUiProjSave[0].translations.en.description, 'MANUALLY-EDITED-EN-DESC');
    assert.equal(afterUiProjSave[0].translations.zh_TW?.description, '初始繁中簡介');

    // Subsequent translateStructuredCollection sync must NOT revert MANUALLY-EDITED-EN-DESC back to cached Initial EN Desc!
    const syncedProjs = await translateStructuredCollection(cfg, 'projects', {
      languages: ['en', 'ja', 'zh-tw'],
      runner: async () => {
        throw new Error('Should not call LLM when all locales remain populated');
      },
    });
    assert.equal(syncedProjs.items[0].translations.en.description, 'MANUALLY-EDITED-EN-DESC');
    assert.equal(syncedProjs.items[0].translations.zh_TW?.description, '初始繁中簡介');

    // Same for diary: omitted zh_TW survives { en, ja } save and manual EN edit persists across sync
    const diariesInitial = await readStructuredData(cfg, 'diary');
    diariesInitial[0] = {
      ...diariesInitial[0],
      translations: {
        ...(diariesInitial[0].translations || {}),
        en: { content: 'Old Diary EN' },
        ja: { content: 'Old Diary JA' },
        zh_TW: { content: '保留繁中動態' },
      },
    };
    await writeStructuredData(cfg, 'diary', diariesInitial);
    const uiEditedDiaries = (await readStructuredData(cfg, 'diary')).map((d, idx) =>
      idx === 0
        ? {
            ...d,
            translations: {
              en: { content: 'MANUAL-NEW-DIARY-EN' },
              ja: d.translations.ja,
            },
          }
        : d
    );
    const afterUiDiarySave = await writeStructuredData(cfg, 'diary', uiEditedDiaries);
    assert.equal(afterUiDiarySave[0].translations.en.content, 'MANUAL-NEW-DIARY-EN');
    assert.equal(afterUiDiarySave[0].translations.zh_TW?.content, '保留繁中動態');

    // 4. Switching backend from codex-cli to configured openai-api with empty llmApiKey does NOT erase OPENAI_API_KEY
    const swRes = await (
      await fetch(`${base}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ llmBackend: 'openai-api', llmApiKey: '' }),
      })
    ).json();
    assert.equal(swRes.settings.providerHasKeys['openai-api'], true);
    assert.equal(cfg.translation.apiKey, 'sk-stored-openai-key');

    // Explicit clearProviderKeys clears ONLY the requested provider
    const clrRes = await (
      await fetch(`${base}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          llmBackend: 'openai-api',
          clearProviderKeys: { 'openai-api': true },
        }),
      })
    ).json();
    assert.equal(clrRes.settings.providerHasKeys['openai-api'], false);
    assert.equal(cfg.translation.apiKey, '');

    // 5. PreviewServerManager hot-restarts onto portB when previewPort changes while running on portA
    const startARes = await (
      await fetch(`${base}/api/preview/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    ).json();
    assert.equal(startARes.preview.running, true);
    assert.equal(startARes.preview.port, portA);
    assert.equal(await (await fetch(`http://127.0.0.1:${portA}/`)).text(), `port:${portA}`);

    const portSwitchRes = await (
      await fetch(`${base}/api/settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previewPort: portB }),
      })
    ).json();
    assert.equal(portSwitchRes.preview.running, true);
    assert.equal(portSwitchRes.preview.port, portB);
    assert.equal(await (await fetch(`http://127.0.0.1:${portB}/`)).text(), `port:${portB}`);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});
test('enforces publishExclude draft lock, omits publishExclude frontmatter on normal posts, reports wasDraftInHead in /api/changes, and skips locked drafts during batch publish', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const execFileAsync = promisify(execFile);

  const fx = await createSandboxFixture();
  await fs.copyFile(
    path.join(CONTENT_ROOT, 'posts', 'personal-dev-env.md'),
    path.join(fx.contentDir, 'posts', 'personal-dev-env.md')
  );

  await execFileAsync('git', ['init'], { cwd: fx.contentDir });
  await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: fx.contentDir });
  await execFileAsync('git', ['config', 'user.name', 'Studio Test'], { cwd: fx.contentDir });
  await execFileAsync('git', ['add', '-A'], { cwd: fx.contentDir });
  await execFileAsync('git', ['commit', '-m', 'baseline-with-historical-draft'], { cwd: fx.contentDir });

  const app = createStudioServer(fx.config, {
    buildRunner: async () => ({ distDir: path.join(fx.siteDir, 'dist') }),
    deployRunner: async () => ({ deployed: true }),
    indexNowRunner: async () => ({ submitted: true }),
    archiveRunner: async () => ({ committed: false, pushed: false }),
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
    // 1. Normal post without publishExclude has zero publishExclude YAML noise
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

    // 2. Post with publishExclude: true forces draft: true even if draft: false is passed!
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

    // 3. Edit historical committed draft personal-dev-env.md -> wasDraftInHead is true!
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

    // 4. Batch publish passing ['ready-to-ship', 'private-scratchpad'] flips ONLY ready-to-ship and skips private-scratchpad!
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

    let job = pubRes.job;
    for (let i = 0; i < 40 && (job.status === 'queued' || job.status === 'running'); i++) {
      await new Promise((r) => setTimeout(r, 40));
      job = (await (await fetch(`${base}/api/jobs/${job.id}`)).json()).job;
    }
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
