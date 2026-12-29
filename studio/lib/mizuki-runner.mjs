import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

const DEFAULT_IMAGE_SCOPES = ['posts', 'covers', 'diary'];
const MANIFEST_FILENAME = '.manifest.json';

function pathEntryExists(targetPath) {
  try {
    fs.lstatSync(targetPath);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
}

function toPosixRel(value) {
  return value.split(path.sep).join('/');
}

function resolveCanonicalOrLexical(targetPath) {
  const resolved = path.resolve(targetPath);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function readBackupManifest(backupDir) {
  const manifestPath = path.join(backupDir, MANIFEST_FILENAME);
  if (!fs.existsSync(manifestPath)) {
    return { contentDir: null, syncedPaths: [], backedUpPaths: [] };
  }
  const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  return {
    contentDir: typeof raw.contentDir === 'string' ? raw.contentDir : null,
    syncedPaths: Array.isArray(raw.syncedPaths) ? raw.syncedPaths : [],
    backedUpPaths: Array.isArray(raw.backedUpPaths) ? raw.backedUpPaths : [],
  };
}

async function writeBackupManifest(backupDir, manifest) {
  await fsp.mkdir(backupDir, { recursive: true });
  const manifestPath = path.join(backupDir, MANIFEST_FILENAME);
  await fsp.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

function buildSubprocessEnv(extraEnv = {}) {
  const basePath = process.env.PATH || '/usr/bin:/bin';
  return {
    ...process.env,
    PATH: `/opt/homebrew/bin:/usr/local/bin:${basePath}`,
    ...extraEnv,
  };
}

export function checkMizukiSiteStatus(config) {
  const siteDir = config.mizukiSiteDir;
  const astroConfigExists = fs.existsSync(path.join(siteDir, 'astro.config.mjs'));
  const nodeModulesExists = fs.existsSync(path.join(siteDir, 'node_modules'));
  const distExists = fs.existsSync(path.join(siteDir, 'dist', 'index.html'));
  return {
    siteDir,
    exists: astroConfigExists,
    dependenciesInstalled: nodeModulesExists,
    distReady: distExists,
  };
}

export async function ensureLocalMizukiSymlinks(
  config,
  { clearAstroCache = false, onLog = () => {} } = {}
) {
  const status = checkMizukiSiteStatus(config);
  if (!status.exists) {
    throw new Error(
      `未找到本地 Mizuki 主站仓库: ${config.mizukiSiteDir}。可先运行 npm --prefix studio run setup 自动拉取并初始化。`
    );
  }

  const rootDir = config.mizukiSiteDir;
  const contentDir = config.contentRoot;
  const backupDir = path.join(rootDir, '.content-sync-backup');
  const priorManifest = fs.existsSync(backupDir)
    ? readBackupManifest(backupDir)
    : { contentDir: null, syncedPaths: [], backedUpPaths: [] };
  const syncedPaths = new Set(priorManifest.syncedPaths.map(toPosixRel));
  const backedUpPaths = new Set(priorManifest.backedUpPaths.map(toPosixRel));
  let symlinksChanged = false;

  for (const scope of DEFAULT_IMAGE_SCOPES) {
    await fsp.mkdir(path.join(config.imagesDir, scope), { recursive: true });
  }

  const publicImagesPath = path.join(rootDir, 'public', 'images');
  if (pathEntryExists(publicImagesPath) && fs.lstatSync(publicImagesPath).isSymbolicLink()) {
    fs.unlinkSync(publicImagesPath);
    symlinksChanged = true;
    syncedPaths.delete('public/images');
    const backupImages = path.join(backupDir, 'public', 'images');
    if (pathEntryExists(backupImages)) {
      await fsp.mkdir(path.dirname(publicImagesPath), { recursive: true });
      await fsp.rename(backupImages, publicImagesPath);
      backedUpPaths.delete('public/images');
    } else {
      await fsp.mkdir(publicImagesPath, { recursive: true });
    }
  }

  const imageEntries = fs.existsSync(config.imagesDir)
    ? fs.readdirSync(config.imagesDir, { withFileTypes: true }).map((entry) => ({
        src: path.join('images', entry.name),
        dest: path.join('public', 'images', entry.name),
      }))
    : [];

  const mappings = [
    { src: 'posts', dest: path.join('src', 'content', 'posts') },
    { src: 'spec', dest: path.join('src', 'content', 'spec') },
    { src: 'data', dest: path.join('src', 'data') },
    ...imageEntries,
  ];

  // Reject backup conflicts up front so no partial backup move happens
  for (const mapping of mappings) {
    const srcPath = path.join(contentDir, mapping.src);
    if (!fs.existsSync(srcPath)) continue;
    const destPath = path.join(rootDir, mapping.dest);
    if (pathEntryExists(destPath) && !fs.lstatSync(destPath).isSymbolicLink()) {
      const backupPath = path.join(backupDir, mapping.dest);
      if (pathEntryExists(backupPath)) {
        throw new Error(
          `Refusing to overwrite existing backup at ${path.relative(rootDir, backupPath)} in .content-sync-backup; run pnpm unsync-content or resolve it before syncing again.`
        );
      }
    }
  }

  for (const mapping of mappings) {
    const srcPath = path.join(contentDir, mapping.src);
    if (!fs.existsSync(srcPath)) continue;

    const destPath = path.join(rootDir, mapping.dest);
    const destPosix = toPosixRel(mapping.dest);
    const desiredTarget = path.relative(path.dirname(destPath), srcPath);

    if (pathEntryExists(destPath)) {
      const stat = fs.lstatSync(destPath);
      if (stat.isSymbolicLink()) {
        const currentTarget = fs.readlinkSync(destPath);
        const currentLexical = path.resolve(path.dirname(destPath), currentTarget);
        const currentCanonical = resolveCanonicalOrLexical(
          path.resolve(resolveCanonicalOrLexical(path.dirname(destPath)), currentTarget)
        );
        const expectedLexical = path.resolve(srcPath);
        const expectedCanonical = resolveCanonicalOrLexical(srcPath);
        if (currentCanonical === expectedCanonical || currentLexical === expectedLexical) {
          syncedPaths.add(destPosix);
          continue;
        }
        fs.unlinkSync(destPath);
      } else {
        const backupPath = path.join(backupDir, mapping.dest);
        await fsp.mkdir(path.dirname(backupPath), { recursive: true });
        await fsp.rename(destPath, backupPath);
        backedUpPaths.add(destPosix);
      }
    }

    await fsp.mkdir(path.dirname(destPath), { recursive: true });
    fs.symlinkSync(desiredTarget, destPath, 'junction');
    syncedPaths.add(destPosix);
    symlinksChanged = true;
    onLog(`已挂载内容链接: ${mapping.dest} -> ${srcPath}`);
  }

  await writeBackupManifest(backupDir, {
    contentDir: path.resolve(contentDir),
    syncedPaths: Array.from(syncedPaths).sort(),
    backedUpPaths: Array.from(backedUpPaths).sort(),
  });

  if (clearAstroCache || symlinksChanged) {
    const astroCacheDir = path.join(rootDir, 'node_modules', '.astro');
    if (fs.existsSync(astroCacheDir)) {
      await fsp.rm(astroCacheDir, { recursive: true, force: true });
      onLog('已清理 Astro 内容缓存 (node_modules/.astro)');
    }
    const devDataStore = path.join(rootDir, '.astro', 'data-store.json');
    if (fs.existsSync(devDataStore)) {
      await fsp.rm(devDataStore, { force: true });
      onLog('已清理 Astro 开发数据存储 (.astro/data-store.json)');
    }
  }
}

export function isPortOpen(port, host = '127.0.0.1', timeoutMs = 600) {
  const probeHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (open) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, probeHost);
  });
}

export function runStreamingCommand(
  command,
  args,
  { cwd, env = {}, onLog = () => {}, signal = null }
) {
  if (signal?.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error(`命令 ${command} 已被取消`)
    );
  }

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: buildSubprocessEnv(env),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let aborted = false;
    let killTimer = null;
    const onAbort = () => {
      aborted = true;
      try {
        child.kill('SIGTERM');
      } catch {}
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {}
      }, 2000);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const forwardLines = (chunk) => {
      const text = chunk.toString('utf8');
      for (const line of text.split(/\r?\n/)) {
        if (line.trim()) onLog(line);
      }
    };

    child.stdout.on('data', forwardLines);
    child.stderr.on('data', forwardLines);
    child.on('error', (err) => {
      clearTimeout(killTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(killTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (aborted) {
        reject(
          signal?.reason instanceof Error
            ? signal.reason
            : new Error(`Command "${command}" aborted`)
        );
        return;
      }
      if (code === 0) resolve();
      else reject(new Error(`Command "${command} ${args.join(' ')}" failed with exit code ${code}`));
    });
  });
}

export class PreviewServerManager {
  constructor(config) {
    this.config = config;
    this.child = null;
    this.logs = [];
    this.starting = false;
    this.startPromise = null;
    this.idleTimer = null;
    this.lastActivityAt = 0;
  }

  clearIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  touchActivity() {
    this.lastActivityAt = Date.now();
    this.clearIdleTimer();
    const idleMin = Number(this.config.astroPreviewIdleMinutes ?? 15);
    if (!this.child || !(idleMin > 0)) return;
    const idleMs = Math.max(1_000, idleMin * 60_000);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.child) {
        this.appendLog(`预览进程已闲置 ${idleMin} 分钟，自动休眠释放内存...`);
        this.stop().catch(() => {});
      }
    }, idleMs);
    this.idleTimer.unref?.();
  }

  appendLog(line) {
    const text = String(line || '').trim();
    if (!text) return;
    this.logs.push(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
    if (this.logs.length > 250) {
      this.logs.splice(0, this.logs.length - 250);
    }
  }

  hasLaunchConfigChanged() {
    if (!this.child || !this.launchedSpec) return false;
    return (
      this.launchedSpec.port !== this.config.astroPreviewPort ||
      this.launchedSpec.host !== this.config.astroPreviewHost ||
      this.launchedSpec.siteDir !== this.config.mizukiSiteDir
    );
  }

  async getStatus() {
    const listening = await isPortOpen(
      this.config.astroPreviewPort,
      this.config.astroPreviewHost
    );
    return {
      running: listening,
      listening,
      managed: Boolean(this.child) && !this.hasLaunchConfigChanged(),
      starting: this.starting,
      host: this.config.astroPreviewHost,
      port: this.config.astroPreviewPort,
      idleMinutes: Number(this.config.astroPreviewIdleMinutes ?? 15),
      logs: this.logs.slice(-60),
    };
  }

  start() {
    // Assign startPromise synchronously before the first await so concurrent callers share a single launch
    if (this.startPromise) {
      return this.startPromise;
    }

    this.starting = true;
    this.startPromise = (async () => {
      try {
        if (this.hasLaunchConfigChanged()) {
          this.appendLog(
            `预览启动参数已变更 (:${this.launchedSpec?.port} -> :${this.config.astroPreviewPort})，正在重启托管预览进程...`
          );
          await this.stop();
        }

        const alreadyOpen = await isPortOpen(
          this.config.astroPreviewPort,
          this.config.astroPreviewHost
        );
        if (alreadyOpen) {
          await ensureLocalMizukiSymlinks(this.config, {
            onLog: (msg) => this.appendLog(msg),
          });
          return this.getStatus();
        }

        if (this.child) {
          return this.getStatus();
        }

        const siteStatus = checkMizukiSiteStatus(this.config);
        if (!siteStatus.exists) {
          throw new Error(
            `本地 Mizuki 目录不存在: ${this.config.mizukiSiteDir}。请先执行 npm --prefix studio run setup。`
          );
        }
        if (!siteStatus.dependenciesInstalled) {
          throw new Error(
            `本地 Mizuki 尚未安装依赖 (${this.config.mizukiSiteDir}/node_modules)。请先执行 npm --prefix studio run setup。`
          );
        }

        await ensureLocalMizukiSymlinks(this.config, {
          clearAstroCache: false,
          onLog: (msg) => this.appendLog(msg),
        });

        const astroBin = path.join(this.config.mizukiSiteDir, 'node_modules', '.bin', 'astro');
        const cmd = fs.existsSync(astroBin) ? astroBin : 'npx';
        const args = fs.existsSync(astroBin)
          ? [
              'dev',
              '--host',
              this.config.astroPreviewHost,
              '--port',
              String(this.config.astroPreviewPort),
            ]
          : [
              'astro',
              'dev',
              '--host',
              this.config.astroPreviewHost,
              '--port',
              String(this.config.astroPreviewPort),
            ];

        this.appendLog(`启动本地博客预览: ${cmd} ${args.join(' ')}`);
        let spawnError = null;
        const child = spawn(cmd, args, {
          cwd: this.config.mizukiSiteDir,
          env: buildSubprocessEnv({
            ENABLE_CONTENT_SYNC: 'false',
          }),
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        this.child = child;
        this.launchedSpec = {
          port: this.config.astroPreviewPort,
          host: this.config.astroPreviewHost,
          siteDir: this.config.mizukiSiteDir,
        };
        child.on('error', (err) => {
          spawnError = err;
          this.appendLog(`预览进程启动失败: ${err.message}`);
          if (this.child === child) {
            this.child = null;
            this.launchedSpec = null;
          }
        });
        child.stdout.on('data', (chunk) => {
          for (const line of chunk.toString('utf8').split(/\r?\n/)) {
            this.appendLog(line);
          }
        });
        child.stderr.on('data', (chunk) => {
          for (const line of chunk.toString('utf8').split(/\r?\n/)) {
            this.appendLog(line);
          }
        });
        child.on('exit', (code, signal) => {
          this.appendLog(`预览进程已退出 (code=${code ?? 'null'}, signal=${signal ?? 'null'})`);
          if (this.child === child) {
            this.child = null;
            this.launchedSpec = null;
          }
        });

        const timeoutMs = this.config.astroPreviewStartupTimeoutMs || 18_000;
        const deadline = Date.now() + timeoutMs;
        let ready = false;
        while (Date.now() < deadline) {
          if (spawnError) break;
          if (!this.child) break;
          if (await isPortOpen(this.config.astroPreviewPort, this.config.astroPreviewHost)) {
            ready = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 250));
        }

        if (!ready) {
          ready = await isPortOpen(this.config.astroPreviewPort, this.config.astroPreviewHost);
        }

        if (!ready) {
          await this.stop();
          const tail = this.logs.slice(-5).join(' | ');
          throw new Error(
            spawnError
              ? `启动本地预览失败: ${spawnError.message}`
              : `本地预览未在端口 ${this.config.astroPreviewPort} 就绪${tail ? ` (${tail})` : ''}`
          );
        }

        this.touchActivity();
        return this.getStatus();
      } finally {
        this.starting = false;
        this.startPromise = null;
      }
    })();

    return this.startPromise;
  }

  async stop() {
    this.clearIdleTimer();
    if (!this.child) {
      return this.getStatus();
    }
    const child = this.child;
    if (child.exitCode !== null || child.signalCode !== null) {
      if (this.child === child) this.child = null;
      return this.getStatus();
    }

    this.appendLog('正在停止本地博客预览进程...');
    await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        clearTimeout(hardBoundTimer);
        resolve();
      };

      let hardBoundTimer = null;
      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {}
        hardBoundTimer = setTimeout(finish, 1500);
      }, 3000);

      child.once('exit', finish);
      try {
        child.kill('SIGTERM');
      } catch {
        finish();
      }
    });
    if (this.child === child) {
      this.child = null;
      this.launchedSpec = null;
    }
    return this.getStatus();
  }
}

async function resolveRemoteAnimeScripts(siteDir) {
  const siteConfigPath = path.join(siteDir, 'src', 'config', 'siteConfig.ts');
  let configText = '';
  try {
    configText = await fsp.readFile(siteConfigPath, 'utf8');
  } catch {
    return { needAnime: false, animeScript: '', needEroge: false, erogeScript: '' };
  }

  const animeEnabled = !/featurePages:[\s\S]*?\banime:\s*false\b/.test(configText);
  const erogeEnabled = !/featurePages:[\s\S]*?\beroge:\s*false\b/.test(configText);
  const animeMode =
    configText.match(/\banime:\s*\{[\s\S]*?mode:\s*["']([^"']+)["']/)?.[1] || 'bangumi';
  const erogeMode =
    configText.match(/\beroge:\s*\{[\s\S]*?mode:\s*["']([^"']+)["']/)?.[1] || 'local';

  let animeScript = '';
  let needAnime = false;
  if (animeEnabled && animeMode === 'bangumi') {
    animeScript = 'scripts/update-bangumi.mjs';
    needAnime = !fs.existsSync(path.join(siteDir, 'src', 'data', 'bangumi-data.json'));
  } else if (animeEnabled && animeMode === 'bilibili') {
    animeScript = 'scripts/update-bilibili.mjs';
    needAnime = !fs.existsSync(path.join(siteDir, 'src', 'data', 'bilibili-data.json'));
  }

  let erogeScript = '';
  let needEroge = false;
  if (erogeEnabled && erogeMode === 'bangumi') {
    erogeScript = 'scripts/update-eroge-bangumi.mjs';
    needEroge = !fs.existsSync(path.join(siteDir, 'src', 'data', 'eroge-bangumi-data.json'));
  }

  return { needAnime, animeScript, needEroge, erogeScript };
}

export async function buildLocalMizukiDist(
  config,
  {
    refreshAnime = config.deploy.refreshAnimeOnBuild,
    clearCache = true,
    onLog = () => {},
    signal = null,
  } = {}
) {
  const siteStatus = checkMizukiSiteStatus(config);
  if (!siteStatus.exists || !siteStatus.dependenciesInstalled) {
    throw new Error(
      `本地 Mizuki 目录未就绪 (${config.mizukiSiteDir})，请先执行 npm --prefix studio run setup。`
    );
  }

  await ensureLocalMizukiSymlinks(config, {
    clearAstroCache: clearCache,
    onLog,
  });

  const buildEnv = {
    ENABLE_CONTENT_SYNC: 'false',
    SITE_CARD_FETCH_METADATA: 'true',
    SITE_CARD_FETCH_TIMEOUT_MS: '30000',
    X_CARD_FETCH_METADATA: 'true',
    X_CARD_FETCH_TIMEOUT_MS: '10000',
    TELEGRAM_CARD_FETCH_METADATA: 'true',
    TELEGRAM_CARD_FETCH_TIMEOUT_MS: '10000',
  };

  const siteDir = config.mizukiSiteDir;
  const bootstrap = await resolveRemoteAnimeScripts(siteDir);
  const runAnime = Boolean(bootstrap.animeScript && (refreshAnime || bootstrap.needAnime));
  const runEroge = Boolean(bootstrap.erogeScript && (refreshAnime || bootstrap.needEroge));

  if (runAnime) {
    onLog(
      refreshAnime
        ? `刷新追番数据 (${bootstrap.animeScript})...`
        : `首次构建缺少本地追番缓存 JSON，自动拉取初始化 (${bootstrap.animeScript})...`
    );
    await runStreamingCommand(process.execPath, [bootstrap.animeScript], {
      cwd: siteDir,
      env: buildEnv,
      onLog,
      signal,
    });
  }
  if (runEroge) {
    onLog(
      refreshAnime
        ? `刷新 Eroge 数据 (${bootstrap.erogeScript})...`
        : `首次构建缺少本地 Eroge 缓存 JSON，自动拉取初始化 (${bootstrap.erogeScript})...`
    );
    await runStreamingCommand(process.execPath, [bootstrap.erogeScript], {
      cwd: siteDir,
      env: buildEnv,
      onLog,
      signal,
    });
  }
  if (!runAnime && !runEroge) {
    onLog('复用本地已有追番/Galgame 数据加速静态构建');
  }

  const astroBin = path.join(siteDir, 'node_modules', '.bin', 'astro');
  const pagefindBin = path.join(siteDir, 'node_modules', '.bin', 'pagefind');

  onLog('执行 Astro 静态站点构建...');
  await runStreamingCommand(
    fs.existsSync(astroBin) ? astroBin : 'npx',
    fs.existsSync(astroBin) ? ['build'] : ['astro', 'build'],
    { cwd: siteDir, env: buildEnv, onLog, signal }
  );

  onLog('生成 SEO 重定向与裁剪禁用特性页...');
  await runStreamingCommand(process.execPath, ['scripts/generate-seo-redirects.mjs'], {
    cwd: siteDir,
    env: buildEnv,
    onLog,
    signal,
  });
  await runStreamingCommand(process.execPath, ['scripts/prune-disabled-feature-pages.mjs'], {
    cwd: siteDir,
    env: buildEnv,
    onLog,
    signal,
  });

  onLog('构建 Pagefind 全文搜索索引...');
  await runStreamingCommand(
    fs.existsSync(pagefindBin) ? pagefindBin : 'npx',
    fs.existsSync(pagefindBin) ? ['--site', 'dist'] : ['pagefind', '--site', 'dist'],
    { cwd: siteDir, env: buildEnv, onLog, signal }
  );

  onLog('校验字体与产物完整性...');
  await runStreamingCommand(process.execPath, ['scripts/check-font-loading.mjs'], {
    cwd: siteDir,
    env: buildEnv,
    onLog,
    signal,
  });

  return { distDir: path.join(siteDir, 'dist') };
}

export async function deployMizukiDistToCloudflare(
  config,
  { onLog = () => {}, signal = null } = {}
) {
  const distDir = path.join(config.mizukiSiteDir, 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error(`未找到构建产物 ${distDir}/index.html，请先执行静态构建。`);
  }

  const deployEnv = {};
  if (config.deploy.cloudflareApiToken) {
    deployEnv.CLOUDFLARE_API_TOKEN = config.deploy.cloudflareApiToken;
  }
  if (config.deploy.cloudflareAccountId) {
    deployEnv.CLOUDFLARE_ACCOUNT_ID = config.deploy.cloudflareAccountId;
  }

  onLog(
    `上传 dist 到 Cloudflare Pages (project=${config.deploy.pagesProject}, branch=${config.deploy.pagesBranch})...`
  );
  await runStreamingCommand(
    'npx',
    [
      '--yes',
      'wrangler@4',
      'pages',
      'deploy',
      'dist',
      `--project-name=${config.deploy.pagesProject}`,
      `--branch=${config.deploy.pagesBranch}`,
    ],
    {
      cwd: config.mizukiSiteDir,
      env: deployEnv,
      onLog,
      signal,
    }
  );
}

export async function submitMizukiIndexNow(config, { onLog = () => {}, signal = null } = {}) {
  onLog('提交 IndexNow 索引通知...');
  await runStreamingCommand(process.execPath, ['scripts/indexnow-submit.js'], {
    cwd: config.mizukiSiteDir,
    onLog,
    signal,
  });
}

async function hasUnpushedCommits(cwd, signal = null) {
  const lines = [];
  try {
    await runStreamingCommand('git', ['rev-list', '--count', '@{upstream}..HEAD'], {
      cwd,
      onLog: (line) => lines.push(line),
      signal,
    });
    const ahead = Number.parseInt(lines[0] || '0', 10);
    return Number.isFinite(ahead) && ahead > 0;
  } catch {
    return false;
  }
}

export async function archiveContentToGit(
  config,
  {
    commitMessage = 'chore(content): update via studio',
    push = config.deploy.gitPushOnPublish,
    onLog = () => {},
    signal = null,
  } = {}
) {
  const includePaths = [
    'posts',
    'spec',
    'data',
    'images',
    '.github/notion-data-translation-cache.json',
    '.github/content-translation-state.json',
  ].filter((rel) => fs.existsSync(path.join(config.contentRoot, rel)));

  if (includePaths.length === 0) {
    return { committed: false, pushed: false };
  }

  const excludedGeneratedFiles = [
    ':(exclude)data/bangumi-data.json',
    ':(exclude)data/eroge-bangumi-data.json',
    ':(exclude)data/bilibili-data.json',
  ];
  const pathspecs = [...includePaths, ...excludedGeneratedFiles];

  const statusChunks = [];
  await runStreamingCommand('git', ['status', '--porcelain', '--', ...pathspecs], {
    cwd: config.contentRoot,
    onLog: (line) => statusChunks.push(line),
    signal,
  });

  let committed = false;
  if (statusChunks.length > 0) {
    onLog(`提交内容归档 (${statusChunks.length} 项变更)...`);
    await runStreamingCommand('git', ['add', '-A', '--', ...pathspecs], {
      cwd: config.contentRoot,
      onLog,
      signal,
    });
    await runStreamingCommand('git', ['commit', '-m', commitMessage, '--', ...pathspecs], {
      cwd: config.contentRoot,
      onLog,
      signal,
    });
    committed = true;
  } else {
    onLog('Mizuki-Content 无未提交内容变更，跳过 Git commit');
  }

  let pushed = false;
  if (push && (committed || (await hasUnpushedCommits(config.contentRoot, signal)))) {
    onLog('推送 Mizuki-Content 至远端仓库归档...');
    await runStreamingCommand('git', ['push'], {
      cwd: config.contentRoot,
      onLog,
      signal,
    });
    pushed = true;
  }

  return { committed, pushed };
}
