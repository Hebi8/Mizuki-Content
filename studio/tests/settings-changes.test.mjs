import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';

import { buildLineDiff } from '../lib/changes.mjs';
import { CONTENT_ROOT, loadStudioConfig, parseDotEnv, resolveProviderApiBase } from '../lib/config.mjs';
import { getPostGroup, savePostSource } from '../lib/posts.mjs';
import { formatEnvValue, probeAvailableModels, syncMizukiGitRepo } from '../lib/settings.mjs';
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
import { generatePostSeoDescription, translateStructuredCollection } from '../lib/translator.mjs';
import { createStudioServer } from '../server.mjs';
import { createSandboxFixture, gitInitCommit } from './test-helpers.mjs';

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

test('handles renamed+edited projects, metadata-only project saves, explicit translation clearing, shared diary translations, and zh_TW preservation', async () => {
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

    // Metadata-only save preserves newly generated translations
    const metadataEdited = staleBrowserPayload.map((p) =>
      p.id === 'hebi8-market-v2' ? { ...p, image: 'https://r2.dreaife.tokyo/new-cover.webp' } : p
    );
    const afterMetaSave = await writeStructuredData(fx.config, 'projects', metadataEdited);
    const renamedAfterMeta = afterMetaSave.find((p) => p.id === 'hebi8-market-v2');
    assert.match(renamedAfterMeta.translations.en.description, /^\[TR\] /);
    assert.match(renamedAfterMeta.translations.ja.description, /^\[TR\] /);

    // Explicit translation clearing (translations: { en: null }) deletes EN without restoring from disk
    const withEnIdx = afterMetaSave.findIndex((p) => p.translations?.en);
    assert.ok(withEnIdx >= 0);
    const clearedList = afterMetaSave.map((p, idx) =>
      idx === withEnIdx ? { ...p, translations: { ...p.translations, en: null } } : p
    );
    const afterClear = await writeStructuredData(fx.config, 'projects', clearedList);
    assert.equal(afterClear[withEnIdx].translations?.en, undefined);
    assert.ok(afterClear[withEnIdx].translations?.ja);

    // Distinct diary entries sharing identical English translation both retain EN
    const twoMorningEntries = [
      {
        id: 1,
        content: '早安！',
        lang: 'zh_CN',
        date: '2026-12-18T08:00:00.000Z',
        translations: { en: { content: 'Good morning!' }, ja: { content: 'おはよう！' } },
      },
      {
        id: 2,
        content: '早上好！',
        lang: 'zh_CN',
        date: '2026-12-18T08:05:00.000Z',
        translations: { en: { content: 'Good morning!' }, ja: { content: 'おはようございます！' } },
      },
    ];
    const savedMornings = await writeStructuredData(fx.config, 'diary', twoMorningEntries);
    const reSavedMornings = await writeStructuredData(fx.config, 'diary', savedMornings);
    assert.equal(reSavedMornings[0].translations.en.content, 'Good morning!');
    assert.equal(reSavedMornings[1].translations.en.content, 'Good morning!');

    // Translating diary with languages: ['en'] preserves existing 'ja' translations
    const enOnlyDiary = await translateStructuredCollection(fx.config, 'diary', {
      languages: ['en'],
      runner: fakeStructuredCodex,
    });
    assert.ok(
      enOnlyDiary.items.every(
        (item) => Boolean(item.translations?.en?.content) && Boolean(item.translations?.ja?.content)
      )
    );

    // Omitted zh_TW survives { en, ja } writes and manual inline edits win over cache
    const projsInitial = await readStructuredData(fx.config, 'projects');
    projsInitial[0] = {
      ...projsInitial[0],
      translations: {
        ...(projsInitial[0].translations || {}),
        en: { title: 'Initial EN Title', description: 'Initial EN Desc' },
        ja: { title: 'Initial JA Title', description: 'Initial JA Desc' },
        zh_TW: { title: '初始繁中標題', description: '初始繁中簡介' },
      },
    };
    await writeStructuredData(fx.config, 'projects', projsInitial);
    await translateStructuredCollection(fx.config, 'projects', {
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
    const uiEditedProjs = (await readStructuredData(fx.config, 'projects')).map((p, idx) =>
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
    const afterUiProjSave = await writeStructuredData(fx.config, 'projects', uiEditedProjs);
    assert.equal(afterUiProjSave[0].translations.en.description, 'MANUALLY-EDITED-EN-DESC');
    assert.equal(afterUiProjSave[0].translations.zh_TW?.description, '初始繁中簡介');

    const syncedProjs = await translateStructuredCollection(fx.config, 'projects', {
      languages: ['en', 'ja', 'zh-tw'],
      runner: async () => {
        throw new Error('Should not call LLM when all locales remain populated');
      },
    });
    assert.equal(syncedProjs.items[0].translations.en.description, 'MANUALLY-EDITED-EN-DESC');
    assert.equal(syncedProjs.items[0].translations.zh_TW?.description, '初始繁中簡介');

    const diariesInitial = await readStructuredData(fx.config, 'diary');
    diariesInitial[0] = {
      ...diariesInitial[0],
      translations: {
        ...(diariesInitial[0].translations || {}),
        en: { content: 'Old Diary EN' },
        ja: { content: 'Old Diary JA' },
        zh_TW: { content: '保留繁中動態' },
      },
    };
    await writeStructuredData(fx.config, 'diary', diariesInitial);
    const uiEditedDiaries = (await readStructuredData(fx.config, 'diary')).map((d, idx) =>
      idx === 0
        ? {
            ...d,
            translations: { en: { content: 'MANUAL-NEW-DIARY-EN' }, ja: d.translations.ja },
          }
        : d
    );
    const afterUiDiarySave = await writeStructuredData(fx.config, 'diary', uiEditedDiaries);
    assert.equal(afterUiDiarySave[0].translations.en.content, 'MANUAL-NEW-DIARY-EN');
    assert.equal(afterUiDiarySave[0].translations.zh_TW?.content, '保留繁中動態');
  } finally {
    await fx.cleanup();
  }
});

test('persists .env settings with escapes and secret masking, enforces STUDIO_TOKEN auth on API & media, probes models, and guards taxonomy delete', async () => {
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

  const fx = await createSandboxFixture();
  await fs.mkdir(fx.config.studioRoot, { recursive: true });
  await fs.copyFile(
    path.join(CONTENT_ROOT, 'studio', '.env.example'),
    path.join(fx.config.studioRoot, '.env')
  );
  const runtimeCfg = loadStudioConfig({
    contentRoot: fx.contentDir,
    studioRoot: fx.config.studioRoot,
    envOverrides: {
      STUDIO_TOKEN: 'env-supplied-token',
      MIZUKI_SITE_DIR: fx.siteDir,
      LLM_BACKEND: 'codex-cli',
      OPENAI_API_KEY: 'sk-stored-openai-key',
    },
  });
  const app = createStudioServer(runtimeCfg);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
    const authHeaders = {
      'Content-Type': 'application/json',
      'X-Studio-Token': 'env-supplied-token',
    };
    assert.equal((await fetch(`${base}/api/status`)).status, 401);
    const authChk = await (await fetch(`${base}/api/auth/check`)).json();
    assert.equal(authChk.authRequired, true);
    assert.equal(authChk.authenticated, false);

    // Save unrelated settings with masked secret + empty transLangs -> STUDIO_TOKEN survives
    const saveRes = await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        previewIdleMinutes: 25,
        r2Enabled: true,
        r2Bucket: 'test-bucket',
        r2SecretAccessKey: 'super-secret-r2-key',
        studioToken: '••••••••',
        transLangs: [],
        seoPrompt: trickyPrompt,
      }),
    });
    assert.equal(saveRes.status, 200);
    const saved = (await saveRes.json()).settings;
    assert.equal(saved.r2SecretAccessKey, '••••••••');
    assert.equal(saved.studioToken, '••••••••');
    assert.deepEqual(saved.transLangs, []);
    assert.equal(saved.effectiveTransEnabled, false);
    assert.equal(runtimeCfg.translation.enabled, false);
    assert.equal(saved.seoPrompt, trickyPrompt);
    assert.equal(runtimeCfg.studioToken, 'env-supplied-token');

    // Re-checking transLangs re-enables translation
    const reEn = (
      await (
        await fetch(`${base}/api/settings`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ ...saved, transLangs: ['en'] }),
        })
      ).json()
    ).settings;
    assert.deepEqual(reEn.transLangs, ['en']);
    assert.equal(runtimeCfg.translation.enabled, true);

    // Re-saving masked R2 secret preserves live config
    await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ previewIdleMinutes: 30, r2SecretAccessKey: '••••••••' }),
    });
    assert.equal(runtimeCfg.r2.secretAccessKey, 'super-secret-r2-key');

    // Switching backend from codex-cli to openai-api with empty key retains stored OPENAI_API_KEY
    const swRes = (
      await (
        await fetch(`${base}/api/settings`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ llmBackend: 'openai-api', llmApiKey: '' }),
        })
      ).json()
    ).settings;
    assert.equal(swRes.providerHasKeys['openai-api'], true);
    assert.equal(runtimeCfg.translation.apiKey, 'sk-stored-openai-key');

    // Private artwork media route requires token or cookie from /api/auth/check
    const pngBuf = await sharp({
      create: { width: 12, height: 12, channels: 3, background: { r: 20, g: 80, b: 140 } },
    })
      .png()
      .toBuffer();
    const upArt = await (
      await fetch(`${base}/api/artworks/upload`, {
        method: 'POST',
        headers: {
          'X-Studio-Token': 'env-supplied-token',
          'Content-Type': 'image/png',
          'X-Filename': 'guarded.png',
          'X-Published-At': '2026-10-01',
        },
        body: pngBuf,
      })
    ).json();
    assert.equal((await fetch(`${base}${upArt.artwork.previewUrl}`)).status, 401);
    const chkRes = await fetch(`${base}/api/auth/check`, { headers: authHeaders });
    const cookiePair = (chkRes.headers.get('set-cookie') || '').split(';')[0];
    assert.equal(
      (await fetch(`${base}${upArt.artwork.previewUrl}`, { headers: { Cookie: cookiePair } })).status,
      200
    );

    // Explicit clearProviderKeys clears ONLY the requested provider
    const clrRes = (
      await (
        await fetch(`${base}/api/settings`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            llmBackend: 'openai-api',
            clearProviderKeys: { 'openai-api': true },
          }),
        })
      ).json()
    ).settings;
    assert.equal(clrRes.providerHasKeys['openai-api'], false);
    assert.equal(runtimeCfg.translation.apiKey, '');

    // Model probing & git option-injection rejection
    const probeRes = await fetch(`${base}/api/settings/probe-models`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ llmBackend: 'codex-cli' }),
    });
    assert.equal(probeRes.status, 200);
    assert.ok((await probeRes.json()).models.includes('gpt-5.4'));

    await assert.rejects(
      () => syncMizukiGitRepo(runtimeCfg, { repoUrl: '--upload-pack=evil' }),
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
    const blockedDel = await fetch(`${base}/api/taxonomy/delete`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ kind: 'categories', key: 'troubleshooting' }),
    });
    assert.equal(blockedDel.status, 409);
    const okDel = await fetch(`${base}/api/taxonomy/delete`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ kind: 'tags', key: 'temp-unused-tag' }),
    });
    assert.equal(okDel.status, 200);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});

test('computes item-level Git pre-publish diffs (/api/changes), EOF hunks, nested untracked posts, artwork diffs, provider key scoping, Gemini proxy, and SEO disconnect abort', async () => {
  const longLines = Array.from({ length: 80 }, (_, idx) => `line-${idx + 1}`);
  const modifiedLines = [...longLines.slice(0, 78), 'line-79-UPDATED-AT-EOF', 'line-80'];
  const eofDiff = buildLineDiff(longLines.join('\n'), modifiedLines.join('\n'), 48);
  assert.ok(eofDiff.some((d) => d.type === 'add' && d.text.includes('line-79-UPDATED-AT-EOF')));

  const fx = await createSandboxFixture();
  await fs.copyFile(
    path.join(CONTENT_ROOT, 'posts', 'blockchain-begins.md'),
    path.join(fx.contentDir, 'posts', 'blockchain-begins.md')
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

  await gitInitCommit(fx.contentDir, 'changes-baseline');
  await gitInitCommit(fx.siteDir, 'changes-baseline');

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
  let seoMode = 'ok';

  const app = createStudioServer(cfg, {
    codexRunner: (_c, _p, opts) => {
      if (seoMode === 'ok') {
        return Promise.resolve('从有限域与椭圆曲线群论推导 ECDSA 签名验证与公钥恢复流程。');
      }
      return new Promise((_res, rej) => {
        seoAbortSignal = opts.signal;
        opts.signal?.addEventListener('abort', () => rej(opts.signal.reason || new Error('aborted')));
        seoStartedResolve();
      });
    },
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
    // Clean tree with committed draft reports 0 changes
    assert.equal((await (await fetch(`${base}/api/changes`)).json()).changes.length, 0);

    // SEO generation works
    const seoRes = await fetch(`${base}/api/post/generate-seo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'EOA 签名验证', body: '推导 secp256k1 曲线上的点加运算。' }),
    });
    assert.equal(seoRes.status, 200);
    assert.match((await seoRes.json()).description, /ECDSA/);

    // Prepending 1 diary item produces ONLY 1 added change
    await fetch(`${base}/api/diary/quick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '仅新增一条动态', autoTranslate: false }),
    });
    const afterDiary = await (await fetch(`${base}/api/changes`)).json();
    assert.equal(afterDiary.changes.length, 1);
    assert.equal(afterDiary.changes[0].kind, 'diary');
    assert.equal(afterDiary.changes[0].status, 'added');

    // Nested untracked draft appears in /api/changes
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

    // Simultaneous source + EN variant EOF edits show BOTH hunks, and variant-only sets jump.locale
    await fs.appendFile(path.join(fx.contentDir, 'posts', 'alicloud-docker-coder.en.md'), '\n\nEN-EOF-MARKER\n');
    const chgVarOnly = (await (await fetch(`${base}/api/changes`)).json()).changes.find(
      (c) => c.slug === 'alicloud-docker-coder'
    );
    assert.equal(chgVarOnly.jump?.locale, 'en');
    assert.ok(chgVarOnly.previewMarkdown.includes('EN-EOF-MARKER'));

    await fs.appendFile(path.join(fx.contentDir, 'posts', 'alicloud-docker-coder.md'), '\n\nZH-EOF-MARKER\n');
    const chgBoth = (await (await fetch(`${base}/api/changes`)).json()).changes.find(
      (c) => c.slug === 'alicloud-docker-coder'
    );
    assert.ok(chgBoth.diffLines.some((d) => d.text.includes('ZH-EOF-MARKER')));
    assert.ok(chgBoth.diffLines.some((d) => d.text.includes('EN-EOF-MARKER')));

    // Removing a project shows deleted project change
    const projs = await readStructuredData(cfg, 'projects');
    const removedProjId = projs[0].id;
    await writeStructuredData(cfg, 'projects', projs.slice(1));

    // Hiding existing artwork and uploading new artwork reports both artwork changes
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

    const fullChanges = (await (await fetch(`${base}/api/changes`)).json()).changes;
    assert.ok(fullChanges.some((c) => c.key === 'post:guides/nested-draft' && c.status === 'added'));
    assert.ok(fullChanges.some((c) => c.key === `project:${removedProjId}` && c.status === 'deleted'));
    const artChanges = fullChanges.filter((c) => c.kind === 'artwork');
    assert.equal(artChanges.length, 2);
    assert.ok(artChanges.some((c) => c.key === 'artwork:2026-02-01-base.png' && c.status === 'modified'));
    assert.ok(artChanges.some((c) => c.key === 'artwork:2026-02-02-second.png' && c.status === 'added'));

    // Provider-scoped credentials & custom Gemini proxy base URL
    const seenUrls = [];
    const origFetch = global.fetch;
    global.fetch = async (url, opts = {}) => {
      if (String(url).startsWith(base)) return origFetch(url, opts);
      seenUrls.push({ url: String(url), headers: opts.headers || {} });
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: '自定义代理摘要' }] } }] })
      );
    };
    try {
      await probeAvailableModels(cfg, { llmBackend: 'anthropic-api', llmApiKey: '••••••••' });
      assert.equal(seenUrls.some((u) => u.url.includes('anthropic.com')), false);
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

    // Premature client disconnect aborts foreground SEO runner
    seoMode = 'hold';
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

    const existingPost = await getPostGroup(cfg, 'alicloud-docker-coder');
    assert.equal(existingPost.slug, 'alicloud-docker-coder');
  } finally {
    await app.close();
    await fx.cleanup();
  }
});
