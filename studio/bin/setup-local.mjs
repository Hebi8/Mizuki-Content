#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { loadStudioConfig } from '../lib/config.mjs';
import { ensureLocalMizukiSymlinks } from '../lib/mizuki-runner.mjs';

const MIZUKI_REPO_URL = process.env.MIZUKI_REPO_URL || 'https://github.com/Hebi8/Mizuki.git';

function run(cmd, args, cwd) {
  const basePath = process.env.PATH || '/usr/bin:/bin';
  execFileSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    env: {
      ...process.env,
      PATH: `/opt/homebrew/bin:/usr/local/bin:${basePath}`,
    },
  });
}

function hasCommand(name) {
  const basePath = `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ''}`;
  for (const dir of basePath.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    if (fs.existsSync(candidate)) return true;
  }
  return false;
}

async function main() {
  const config = loadStudioConfig();
  const envFile = path.join(config.studioRoot, '.env');
  const envExample = path.join(config.studioRoot, '.env.example');

  if (!fs.existsSync(envFile) && fs.existsSync(envExample)) {
    fs.copyFileSync(envExample, envFile);
    console.log(`[setup] 已生成默认配置文件: ${envFile}`);
  }

  if (!fs.existsSync(path.join(config.studioRoot, 'node_modules'))) {
    console.log('[setup] 正在安装 studio 依赖...');
    run('npm', ['install'], config.studioRoot);
  }

  if (!fs.existsSync(path.join(config.mizukiSiteDir, 'astro.config.mjs'))) {
    console.log(`[setup] 本地未找到 Mizuki 主站，正在克隆 ${MIZUKI_REPO_URL} -> ${config.mizukiSiteDir} ...`);
    fs.mkdirSync(path.dirname(config.mizukiSiteDir), { recursive: true });
    run('git', ['clone', MIZUKI_REPO_URL, config.mizukiSiteDir], config.contentRoot);
  }

  if (!fs.existsSync(path.join(config.mizukiSiteDir, 'node_modules'))) {
    console.log('[setup] 正在为 Mizuki 主站安装 pnpm 依赖...');
    if (hasCommand('pnpm')) {
      run('pnpm', ['install', '--frozen-lockfile'], config.mizukiSiteDir);
    } else {
      run('npx', ['--yes', 'pnpm@11.5.3', 'install', '--frozen-lockfile'], config.mizukiSiteDir);
    }
  }

  await ensureLocalMizukiSymlinks(config, {
    clearAstroCache: true,
    onLog: (msg) => console.log(`[setup] ${msg}`),
  });

  console.log('\n[setup] 初始化完成。');
  console.log(`1. 按需补充 R2 配置: ${envFile}`);
  console.log(`2. 启动写作台: npm --prefix "${config.studioRoot}" start`);
}

main().catch((error) => {
  console.error(`[setup] 失败: ${error.message}`);
  process.exit(1);
});
