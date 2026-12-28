import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { CONTENT_ROOT, loadStudioConfig } from '../lib/config.mjs';
import { PreviewServerManager, ensureLocalMizukiSymlinks } from '../lib/mizuki-runner.mjs';
import { getPostGroup, savePostSource } from '../lib/posts.mjs';
import { readStructuredData } from '../lib/structured-data.mjs';
import { createStudioServer } from '../server.mjs';
import { createSandboxFixture, pickFreePort, waitForJob } from './test-helpers.mjs';

test('spawns only one Astro process on simultaneous PreviewServerManager.start() calls and hot-restarts on port change', async () => {
  const fx = await createSandboxFixture();
  try {
    await ensureLocalMizukiSymlinks(fx.config);
    for (const scope of ['diary', 'posts', 'covers']) {
      const linkStat = await fs.lstat(path.join(fx.siteDir, 'public', 'images', scope));
      assert.ok(linkStat.isSymbolicLink());
    }

    const freePort = await pickFreePort();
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
    assert.equal((await fs.readFile(countFile, 'utf8')).trim().split('\n').length, 1);

    // Hot-restart onto a new port when previewPort changes via /api/settings
    await fs.mkdir(fx.config.studioRoot, { recursive: true });
    await fs.copyFile(
      path.join(CONTENT_ROOT, 'studio', '.env.example'),
      path.join(fx.config.studioRoot, '.env')
    );
    const portA = await pickFreePort();
    const portB = await pickFreePort();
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

    const cfg = loadStudioConfig({
      contentRoot: fx.contentDir,
      studioRoot: fx.config.studioRoot,
      envOverrides: { MIZUKI_SITE_DIR: fx.siteDir, ASTRO_PREVIEW_PORT: String(portA) },
    });
    const app = createStudioServer(cfg);
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    try {
      const startARes = await (
        await fetch(`${base}/api/preview/start`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        })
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
    }
  } finally {
    await fx.cleanup();
  }
});

test('serves HTTP Studio API: concurrent diary posts, atomic publish lock against concurrent publish/prepare, shutdown drain, and non-rollback on IndexNow warning', async () => {
  const fx = await createSandboxFixture();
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
    codexRunner: async () => 'Translated text',
    buildRunner: fakeBuildRunner,
    deployRunner: async () => ({ deployed: true }),
    indexNowRunner: async () => {
      throw new Error('IndexNow endpoint timeout');
    },
    archiveRunner: async () => ({ committed: false, pushed: false }),
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  let base = `http://127.0.0.1:${app.server.address().port}`;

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
    const failedPubJob = await waitForJob(base, (await failedPubRes.json()).job.id);
    assert.equal(failedPubJob.status, 'failed');
    assert.equal((await getPostGroup(fx.config, 'local-studio-launch')).frontmatter.draft, true);

    buildBehavior = 'hold';
    const enteredPromise = new Promise((r) => {
      notifyBuildEntered = r;
    });
    const [pubA, pubB] = await Promise.all([
      fetch(`${base}/api/pipeline/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: 'local-studio-launch',
          deployPages: false,
          gitArchive: false,
        }),
      }),
      fetch(`${base}/api/pipeline/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: 'local-studio-launch',
          deployPages: false,
          gitArchive: false,
        }),
      }),
    ]);
    const pubStatuses = [pubA.status, pubB.status].sort();
    assert.deepEqual(pubStatuses, [202, 409]);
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

    const midBuildPrepare = await fetch(`${base}/api/pipeline/prepare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug: 'local-studio-launch', translate: false }),
    });
    assert.equal(midBuildPrepare.status, 409);

    // Shutdown awaits actual build runner cleanup AND restores draft: true before resolving
    await app.close();
    assert.equal(buildCleanedUp, true);
    assert.equal((await getPostGroup(fx.config, 'local-studio-launch')).frontmatter.draft, true);

    // Restart server and verify publish succeeds even if post-deploy IndexNow throws
    buildBehavior = 'ok';
    app = createStudioServer(fx.config, {
      codexRunner: async () => 'Translated text',
      buildRunner: fakeBuildRunner,
      deployRunner: async () => ({ deployed: true }),
      indexNowRunner: async () => {
        throw new Error('IndexNow endpoint timeout');
      },
      archiveRunner: async () => ({ committed: false, pushed: false }),
    });
    await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${app.server.address().port}`;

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
    const okPubJob = await waitForJob(base, (await okPubRes.json()).job.id);
    assert.equal(okPubJob.status, 'succeeded');
    assert.equal((await getPostGroup(fx.config, 'local-studio-launch')).frontmatter.draft, false);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});

test('rolls back multi-slug batch publish on build failure and flips all on success', async () => {
  const fx = await createSandboxFixture();
  let shouldFailBuild = true;
  const app = createStudioServer(fx.config, {
    buildRunner: async () => {
      if (shouldFailBuild) throw new Error('Simulated batch build failure');
      return { distDir: path.join(fx.siteDir, 'dist') };
    },
    deployRunner: async () => ({ deployed: true }),
    archiveRunner: async () => ({ committed: false, pushed: false }),
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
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
    const failJob = await waitForJob(base, (await failPub.json()).job.id);
    assert.equal(failJob.status, 'failed');
    assert.equal((await getPostGroup(fx.config, 'batch-draft-a')).frontmatter.draft, true);
    assert.equal((await getPostGroup(fx.config, 'batch-draft-b')).frontmatter.draft, true);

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
    const okJob = await waitForJob(base, (await okPub.json()).job.id);
    assert.equal(okJob.status, 'succeeded');
    assert.equal((await getPostGroup(fx.config, 'batch-draft-a')).frontmatter.draft, false);
    assert.equal((await getPostGroup(fx.config, 'batch-draft-b')).frontmatter.draft, false);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});
