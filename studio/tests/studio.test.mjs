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
