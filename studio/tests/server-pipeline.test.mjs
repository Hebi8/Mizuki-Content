import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { CONTENT_ROOT, loadStudioConfig } from '../lib/config.mjs';
import { PreviewServerManager, ensureLocalMizukiSymlinks } from '../lib/mizuki-runner.mjs';
import { getPostGroup, savePostSource } from '../lib/posts.mjs';
import { readStructuredData } from '../lib/structured-data.mjs';
import { createStudioServer } from '../server.mjs';
import { createSandboxFixture, pickFreePort, waitForJob } from './test-helpers.mjs';

const execFileAsync = promisify(execFile);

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

test('ensureLocalMizukiSymlinks writes manifest, clears build+dev Astro caches, blocks backup clobber, and round-trips with sync-content restore', async () => {
  const fx = await createSandboxFixture();
  try {
    const seedPostPath = path.join(fx.siteDir, 'src', 'content', 'posts', 'seed.md');
    await fs.writeFile(seedPostPath, '# seed\n', 'utf8');

    const buildCacheDir = path.join(fx.siteDir, 'node_modules', '.astro');
    const devDataStore = path.join(fx.siteDir, '.astro', 'data-store.json');
    const devTypes = path.join(fx.siteDir, '.astro', 'types.d.ts');
    await fs.mkdir(buildCacheDir, { recursive: true });
    await fs.mkdir(path.dirname(devDataStore), { recursive: true });
    await fs.writeFile(path.join(buildCacheDir, 'data-store.json'), '{}', 'utf8');
    await fs.writeFile(devDataStore, '{}', 'utf8');
    await fs.writeFile(devTypes, '// keep\n', 'utf8');

    // Symlink creation must clear BOTH node_modules/.astro and .astro/data-store.json even when clearAstroCache is false
    await ensureLocalMizukiSymlinks(fx.config, { clearAstroCache: false });

    assert.equal(fsSync.existsSync(buildCacheDir), false);
    assert.equal(fsSync.existsSync(devDataStore), false);
    assert.equal(fsSync.existsSync(devTypes), true);

    const manifestPath = path.join(fx.siteDir, '.content-sync-backup', '.manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    assert.equal(manifest.contentDir, path.resolve(fx.contentDir));
    assert.ok(manifest.syncedPaths.includes('src/content/posts'));
    assert.ok(manifest.syncedPaths.includes('src/content/spec'));
    assert.ok(manifest.syncedPaths.includes('src/data'));
    assert.ok(manifest.syncedPaths.includes('public/images/posts'));
    assert.deepEqual(manifest.backedUpPaths, [
      'src/content/posts',
      'src/content/spec',
      'src/data',
    ]);

    // Explicit clearAstroCache: true also clears both caches even when symlinks are already up to date
    await fs.mkdir(buildCacheDir, { recursive: true });
    await fs.writeFile(devDataStore, '{}', 'utf8');
    await ensureLocalMizukiSymlinks(fx.config, { clearAstroCache: true });
    assert.equal(fsSync.existsSync(buildCacheDir), false);
    assert.equal(fsSync.existsSync(devDataStore), false);

    // If a real directory appears at a destination while a backup already exists, refuse to overwrite backup
    const destPosts = path.join(fx.siteDir, 'src', 'content', 'posts');
    await fs.unlink(destPosts);
    await fs.mkdir(destPosts, { recursive: true });
    await fs.writeFile(path.join(destPosts, 'conflict.md'), '# conflict\n', 'utf8');

    await assert.rejects(
      () => ensureLocalMizukiSymlinks(fx.config),
      /Refusing to overwrite existing backup/i
    );
    assert.deepEqual(await fs.readdir(destPosts), ['conflict.md']);
    assert.deepEqual(
      await fs.readdir(path.join(fx.siteDir, '.content-sync-backup', 'src', 'content', 'posts')),
      ['seed.md']
    );

    // Restore symlink state; run cross-repo sync-content --restore only when an isolated Mizuki repo is explicitly selected
    await fs.rm(destPosts, { recursive: true, force: true });
    await ensureLocalMizukiSymlinks(fx.config);
    assert.equal(fsSync.lstatSync(destPosts).isSymbolicLink(), true);

    const verifySiteDir = process.env.MIZUKI_VERIFY_SITE_DIR
      ? path.resolve(process.env.MIZUKI_VERIFY_SITE_DIR)
      : '';
    if (verifySiteDir) {
      const verifySyncScript = path.join(verifySiteDir, 'scripts', 'sync-content.js');
      const verifyLoadEnv = path.join(verifySiteDir, 'scripts', 'load-env.js');
      assert.ok(
        fsSync.existsSync(verifySyncScript) && fsSync.existsSync(verifyLoadEnv),
        `MIZUKI_VERIFY_SITE_DIR missing scripts/sync-content.js or scripts/load-env.js: ${verifySiteDir}`
      );
      await fs.mkdir(path.join(fx.siteDir, 'scripts'), { recursive: true });
      await fs.copyFile(verifySyncScript, path.join(fx.siteDir, 'scripts', 'sync-content.js'));
      await fs.copyFile(verifyLoadEnv, path.join(fx.siteDir, 'scripts', 'load-env.js'));
      await fs.writeFile(
        path.join(fx.siteDir, 'package.json'),
        JSON.stringify({ type: 'module' }),
        'utf8'
      );

      const cleanEnv = { ...process.env, ENABLE_CONTENT_SYNC: 'false' };
      delete cleanEnv.CONTENT_DIR;
      const { stdout } = await execFileAsync(
        process.execPath,
        [path.join(fx.siteDir, 'scripts', 'sync-content.js'), '--restore'],
        { cwd: fx.siteDir, env: cleanEnv }
      );
      assert.match(stdout, /3 entries restored/);
      assert.equal(fsSync.lstatSync(destPosts).isSymbolicLink(), false);
      assert.deepEqual(await fs.readdir(destPosts), ['seed.md']);
      assert.equal(fsSync.lstatSync(path.join(fx.siteDir, 'src', 'content', 'spec')).isSymbolicLink(), false);
      assert.equal(fsSync.lstatSync(path.join(fx.siteDir, 'src', 'data')).isSymbolicLink(), false);
      assert.equal(fsSync.existsSync(path.join(fx.siteDir, 'public', 'images', 'posts')), false);
      assert.equal(fsSync.existsSync(path.join(fx.siteDir, 'public', 'images', 'covers')), false);
      assert.equal(fsSync.existsSync(path.join(fx.siteDir, 'public', 'images', 'diary')), false);
      assert.equal(
        fsSync.existsSync(path.join(fx.siteDir, 'public', 'images', 'artworks', 'keep.txt')),
        true
      );
      assert.equal(fsSync.existsSync(path.join(fx.siteDir, '.content-sync-backup')), false);
      assert.ok((await fs.readdir(fx.config.postsDir)).includes('alicloud-docker-coder.md'));
    }
  } finally {
    await fx.cleanup();
  }
});

test('serveSafeStaticFile blocks symlink escapes for files and directory index.html with 403', async () => {
  const fx = await createSandboxFixture();
  const app = createStudioServer(fx.config);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const outsideSecret = path.join(fx.tmpRoot, 'outside-secret.txt');
    await fs.writeFile(outsideSecret, 'top-secret', 'utf8');

    const safeFile = path.join(fx.config.imagesDir, 'diary', 'ok.txt');
    await fs.writeFile(safeFile, 'safe-content', 'utf8');

    const escapingFileLink = path.join(fx.config.imagesDir, 'diary', 'escape.txt');
    await fs.symlink(outsideSecret, escapingFileLink);

    const subDir = path.join(fx.config.imagesDir, 'diary', 'nested');
    await fs.mkdir(subDir, { recursive: true });
    await fs.symlink(outsideSecret, path.join(subDir, 'index.html'));

    const okRes = await fetch(`${base}/images/diary/ok.txt`);
    assert.equal(okRes.status, 200);
    assert.equal(await okRes.text(), 'safe-content');

    const escapeFileRes = await fetch(`${base}/images/diary/escape.txt`);
    assert.equal(escapeFileRes.status, 403);

    const escapeIndexRes = await fetch(`${base}/images/diary/nested`);
    assert.equal(escapeIndexRes.status, 403);

    const missingRes = await fetch(`${base}/images/diary/does-not-exist.txt`);
    assert.equal(missingRes.status, 404);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});
