import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { CONTENT_ROOT, loadStudioConfig } from '../lib/config.mjs';

const execFileAsync = promisify(execFile);

export async function createSandboxFixture() {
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

export async function gitInitCommit(dir, message = 'baseline') {
  await execFileAsync('git', ['init'], { cwd: dir });
  await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  await execFileAsync('git', ['config', 'user.name', 'Studio Test'], { cwd: dir });
  await execFileAsync('git', ['add', '-A'], { cwd: dir });
  await execFileAsync('git', ['commit', '-m', message], { cwd: dir });
}

export async function waitForJob(baseUrl, jobId, maxAttempts = 40, intervalMs = 35) {
  for (let i = 0; i < maxAttempts; i += 1) {
    const jr = await (await fetch(`${baseUrl}/api/jobs/${jobId}`)).json();
    if (jr.job.status === 'succeeded' || jr.job.status === 'failed') {
      return jr.job;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Job ${jobId} timed out`);
}

export async function pickFreePort() {
  const s = net.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const port = s.address().port;
  await new Promise((r) => s.close(r));
  return port;
}
