import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { getArtworksDir, listArtworks } from './artworks.mjs';
import {
  normalizePostVariantKey,
  parsePostMarkdown,
  splitVariantFromRelativeMdPath,
} from './posts.mjs';
import { parseDiaryTs, parseFriendsTs, parseProjectsTs } from './structured-data.mjs';

const execFileAsync = promisify(execFile);

async function gitExec(cwd, args) {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    maxBuffer: 12 * 1024 * 1024,
    env: {
      ...process.env,
      PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ''}`,
      GIT_OPTIONAL_LOCKS: '0',
    },
  });
  return stdout;
}

async function readGitHeadFile(cwd, relPath) {
  try {
    return await gitExec(cwd, ['show', `HEAD:${relPath.replace(/\\/g, '/')}`]);
  } catch {
    return null;
  }
}

async function getGitPorcelainEntries(cwd, pathspecs = []) {
  if (!fs.existsSync(path.join(cwd, '.git'))) return null;
  try {
    const args = ['status', '--porcelain=v1', '-z', '--untracked-files=all'];
    if (pathspecs.length > 0) args.push('--', ...pathspecs);
    const out = await gitExec(cwd, args);
    const tokens = out.split('\0').filter(Boolean);
    const entries = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      const xy = tok.slice(0, 2);
      const filePath = tok.slice(3);
      if (xy.includes('R') || xy.includes('C')) {
        const origPath = tokens[i + 1] || '';
        i += 1;
        entries.push({ xy, path: filePath, origPath });
      } else {
        entries.push({ xy, path: filePath });
      }
    }
    return entries;
  } catch {
    return null;
  }
}

export function buildLineDiff(oldText, newText, maxLines = 48) {
  const oldStr = String(oldText || '').replace(/\r\n/g, '\n');
  const newStr = String(newText || '').replace(/\r\n/g, '\n');
  if (oldStr === newStr) return [];

  const oldLines = oldStr.split('\n');
  const newLines = newStr.split('\n');
  if (oldStr === '' && newStr !== '') {
    return newLines.slice(0, maxLines).map((l) => ({ type: 'add', text: `+ ${l}` }));
  }
  if (newStr === '' && oldStr !== '') {
    return oldLines.slice(0, maxLines).map((l) => ({ type: 'del', text: `- ${l}` }));
  }

  let pre = 0;
  while (pre < oldLines.length && pre < newLines.length && oldLines[pre] === newLines[pre]) {
    pre += 1;
  }
  let oldEnd = oldLines.length - 1;
  let newEnd = newLines.length - 1;
  while (oldEnd >= pre && newEnd >= pre && oldLines[oldEnd] === newLines[newEnd]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  const rawOps = [];
  const ctxBeforeStart = Math.max(0, pre - 2);
  if (ctxBeforeStart > 0) {
    rawOps.push({ type: 'ctx', text: `  ... (前略 ${ctxBeforeStart} 行)` });
  }
  for (let i = ctxBeforeStart; i < pre; i += 1) {
    rawOps.push({ type: 'ctx', text: `  ${oldLines[i]}` });
  }

  const midOld = oldLines.slice(pre, oldEnd + 1);
  const midNew = newLines.slice(pre, newEnd + 1);
  const oldSet = new Set(midOld);
  const newSet = new Set(midNew);

  let oi = 0;
  let ni = 0;
  let consecutiveCtx = 0;
  while (oi < midOld.length || ni < midNew.length) {
    const ol = oi < midOld.length ? midOld[oi] : null;
    const nl = ni < midNew.length ? midNew[ni] : null;
    if (ol !== null && nl !== null && ol === nl) {
      consecutiveCtx += 1;
      if (consecutiveCtx <= 2) {
        rawOps.push({ type: 'ctx', text: `  ${ol}` });
      } else if (consecutiveCtx === 3) {
        rawOps.push({ type: 'ctx', text: '  ...' });
      }
      oi += 1;
      ni += 1;
    } else {
      consecutiveCtx = 0;
      if (ol !== null && !newSet.has(ol)) {
        rawOps.push({ type: 'del', text: `- ${ol}` });
        oi += 1;
      } else if (nl !== null && !oldSet.has(nl)) {
        rawOps.push({ type: 'add', text: `+ ${nl}` });
        ni += 1;
      } else {
        if (ol !== null) {
          rawOps.push({ type: 'del', text: `- ${ol}` });
          oi += 1;
        }
        if (nl !== null) {
          rawOps.push({ type: 'add', text: `+ ${nl}` });
          ni += 1;
        }
      }
    }
  }

  const ctxAfterEnd = Math.min(oldLines.length, oldEnd + 3);
  for (let i = oldEnd + 1; i < ctxAfterEnd; i += 1) {
    rawOps.push({ type: 'ctx', text: `  ${oldLines[i]}` });
  }
  if (ctxAfterEnd < oldLines.length) {
    rawOps.push({ type: 'ctx', text: `  ... (后略 ${oldLines.length - ctxAfterEnd} 行)` });
  }

  return rawOps.slice(0, maxLines);
}

function classifyGitStatus(xy, existsInHead, existsNow) {
  if (!existsNow && existsInHead) return 'deleted';
  if (existsNow && !existsInHead) return 'added';
  if (xy.includes('D')) return 'deleted';
  if (xy === '??' || xy.includes('A')) return 'added';
  return 'modified';
}

function formatPostSummaryText(parsed) {
  if (!parsed) return '';
  const fm = parsed.frontmatter || {};
  return [
    `标题: ${fm.title || ''}`,
    `摘要: ${fm.description || ''}`,
    `分类: ${fm.category || ''} | 标签: ${(fm.tags || []).join(', ')} | 草稿: ${Boolean(fm.draft)}${fm.publishExclude ? ' | 锁定不发布' : ''}${fm.pinned ? ' | 置顶' : ''}${fm.encrypted ? ' | 已加密' : ''}`,
    `封面: ${fm.image || '(无)'} | 日期: ${fm.published || ''}${fm.updated ? ` (更新 ${fm.updated})` : ''}${fm.permalink ? ` | 路径: ${fm.permalink}` : ''}`,
    '',
    parsed.body || '',
  ].join('\n');
}

function formatProjectSummaryText(p) {
  if (!p) return '';
  return [
    `名称: ${p.title || ''} (${p.category || ''} · ${p.status || ''}${p.featured ? ' · 精选' : ''})`,
    `日期: ${p.startDate || ''}${p.endDate ? ` ~ ${p.endDate}` : ''} | 封面: ${p.image || '(无)'}`,
    p.liveDemo || p.sourceCode ? `链接: ${[p.liveDemo, p.sourceCode].filter(Boolean).join(' | ')}` : '',
    `技术栈: ${(p.techStack || []).join(', ')}`,
    p.description || '',
    p.translations?.en?.title || p.translations?.en?.description
      ? `EN: ${p.translations.en.title ? `[${p.translations.en.title}] ` : ''}${p.translations.en.description || ''}`
      : '',
    p.translations?.ja?.title || p.translations?.ja?.description
      ? `JA: ${p.translations.ja.title ? `[${p.translations.ja.title}] ` : ''}${p.translations.ja.description || ''}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function formatDiarySummaryText(d) {
  if (!d) return '';
  return [
    d.content || '',
    Array.isArray(d.images) && d.images.length ? `配图: ${d.images.join(', ')}` : '',
    d.translations?.en?.content ? `EN: ${d.translations.en.content}` : '',
    d.translations?.ja?.content ? `JA: ${d.translations.ja.content}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function formatFriendSummaryText(f) {
  if (!f) return '';
  return [
    `${f.title || ''} (${f.siteurl || ''})`,
    f.desc || '',
    `头像: ${f.imgurl || ''}`,
    Array.isArray(f.tags) && f.tags.length ? `标签: ${f.tags.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function stripPositionalId(item) {
  if (!item || typeof item !== 'object') return item;
  const { id: _ignored, ...rest } = item;
  return rest;
}

export async function collectPublishChanges(config) {
  const changes = [];

  const porcelain = await getGitPorcelainEntries(config.contentRoot, [
    'posts',
    'spec',
    'data/diary.ts',
    'data/projects.ts',
    'data/friends.ts',
    'data/post-taxonomy.mjs',
  ]);

  if (porcelain) {
    const postGroups = new Map();
    const aboutEntries = [];
    const otherEntries = [];

    for (const entry of porcelain) {
      if (entry.path.startsWith('posts/') && entry.path.endsWith('.md')) {
        const relInPosts = entry.path.slice('posts/'.length);
        const { slug, variantLang, fileSuffix } = splitVariantFromRelativeMdPath(relInPosts);
        if (!postGroups.has(slug)) {
          postGroups.set(slug, { slug, sourceEntry: null, variants: [] });
        }
        const g = postGroups.get(slug);
        if (variantLang) {
          g.variants.push({
            lang: variantLang,
            variantKey: normalizePostVariantKey(fileSuffix || variantLang),
            fileSuffix,
            entry,
          });
        } else {
          g.sourceEntry = entry;
        }
      } else if (entry.path.startsWith('spec/about') && entry.path.endsWith('.md')) {
        aboutEntries.push(entry);
      } else {
        otherEntries.push(entry);
      }
    }

    for (const [slug, group] of postGroups.entries()) {
      const sourceRel = `posts/${slug}.md`;
      const absSource = path.join(config.contentRoot, sourceRel);
      const existsNow = fs.existsSync(absSource);
      const headRaw = await readGitHeadFile(config.contentRoot, sourceRel);
      const existsInHead = headRaw !== null;
      const nowRaw = existsNow ? await fsp.readFile(absSource, 'utf8') : '';

      const status = classifyGitStatus(
        group.sourceEntry?.xy || ' M',
        existsInHead,
        existsNow
      );
      const headParsed = existsInHead ? parsePostMarkdown(headRaw) : null;
      const nowParsed = existsNow ? parsePostMarkdown(nowRaw) : null;
      const activeMeta = nowParsed?.frontmatter || headParsed?.frontmatter || {};
      const variantNote =
        group.variants.length > 0
          ? `（含 ${group.variants.map((v) => v.lang.toUpperCase()).join('/')} 译文）`
          : '';

      let summary = '';
      if (status === 'added') {
        summary = `${activeMeta.publishExclude ? '锁定草稿（不发布）' : activeMeta.draft ? '新草稿' : '新增文章'}${variantNote}`;
      } else if (status === 'deleted') {
        summary = `移除文章${variantNote}`;
      } else {
        const parts = [];
        if (headParsed && nowParsed) {
          if (headParsed.frontmatter.title !== nowParsed.frontmatter.title) parts.push('标题');
          if (headParsed.frontmatter.description !== nowParsed.frontmatter.description) parts.push('摘要');
          if (
            headParsed.frontmatter.category !== nowParsed.frontmatter.category ||
            headParsed.frontmatter.tags.join(',') !== nowParsed.frontmatter.tags.join(',')
          ) {
            parts.push('分类/标签');
          }
          if (headParsed.frontmatter.image !== nowParsed.frontmatter.image) parts.push('封面');
          if (headParsed.frontmatter.draft !== nowParsed.frontmatter.draft) parts.push('发布状态');
          if (Boolean(headParsed.frontmatter.publishExclude) !== Boolean(nowParsed.frontmatter.publishExclude)) {
            parts.push('锁定不发');
          }
          if (
            headParsed.frontmatter.permalink !== nowParsed.frontmatter.permalink ||
            headParsed.frontmatter.published !== nowParsed.frontmatter.published ||
            headParsed.frontmatter.pinned !== nowParsed.frontmatter.pinned ||
            headParsed.frontmatter.encrypted !== nowParsed.frontmatter.encrypted
          ) {
            parts.push('属性');
          }
          if (headParsed.body !== nowParsed.body) parts.push('正文');
        }
        if (group.variants.length > 0) parts.push('多语种译文');
        summary = `更新了 ${parts.length ? parts.join('、') : '元数据'}`;
      }

      const fileDiffUnits = [];
      if (group.sourceEntry) {
        fileDiffUnits.push({
          header: group.variants.length > 0 ? '  ── [中文源稿] ──' : '',
          oldText: headParsed ? formatPostSummaryText(headParsed) : '',
          newText: nowParsed ? formatPostSummaryText(nowParsed) : '',
        });
      }
      let firstVariantBody = '';
      let firstVariantLocale = '';
      if (group.variants.length > 0) {
        for (const v of group.variants) {
          const vHead = await readGitHeadFile(config.contentRoot, v.entry.path);
          const vNow = await fsp
            .readFile(path.join(config.contentRoot, v.entry.path), 'utf8')
            .catch(() => '');
          const vpOld = vHead ? parsePostMarkdown(vHead) : null;
          const vpNew = vNow ? parsePostMarkdown(vNow) : null;
          if (!firstVariantLocale) {
            firstVariantLocale = v.variantKey || normalizePostVariantKey(v.lang);
            firstVariantBody = vpNew?.body || vpOld?.body || '';
          }
          fileDiffUnits.push({
            header: `  ── [${v.lang.toUpperCase()} 译文] ──`,
            oldText: vpOld ? formatPostSummaryText(vpOld) : '',
            newText: vpNew ? formatPostSummaryText(vpNew) : '',
          });
        }
      }

      const perUnitBudget = Math.max(16, Math.floor(48 / Math.max(1, fileDiffUnits.length)));
      const combinedDiffLines = [];
      for (const unit of fileDiffUnits) {
        const unitDiff = buildLineDiff(unit.oldText, unit.newText, perUnitBudget);
        if (unitDiff.length > 0) {
          if (unit.header) combinedDiffLines.push({ type: 'ctx', text: unit.header });
          combinedDiffLines.push(...unitDiff);
        }
      }

      const isVariantOnly = !group.sourceEntry && group.variants.length > 0;
      const previewMd = isVariantOnly
        ? firstVariantBody || nowParsed?.body || ''
        : nowParsed
          ? nowParsed.body
          : headParsed?.body || '';

      changes.push({
        key: `post:${slug}`,
        status,
        kind: 'post',
        kindLabel: '文章',
        slug,
        isDraft: Boolean(nowParsed?.frontmatter?.draft),
        wasDraftInHead: Boolean(headParsed?.frontmatter?.draft),
        publishExclude: Boolean(nowParsed?.frontmatter?.publishExclude),
        path: group.sourceEntry ? sourceRel : group.variants[0]?.entry.path || sourceRel,
        title: activeMeta.title || slug,
        thumb: activeMeta.image || '',
        summary,
        diffLines: combinedDiffLines,
        previewMarkdown: previewMd,
        jump:
          status !== 'deleted'
            ? {
                section: 'posts',
                id: slug,
                ...(isVariantOnly && firstVariantLocale ? { locale: firstVariantLocale } : {}),
              }
            : null,
      });
    }

    if (aboutEntries.length > 0) {
      const oldParts = [];
      const newParts = [];
      for (const ae of aboutEntries) {
        const h = await readGitHeadFile(config.contentRoot, ae.path);
        const n = await fsp
          .readFile(path.join(config.contentRoot, ae.path), 'utf8')
          .catch(() => '');
        if (h !== null) oldParts.push(`[${ae.path}]\n${h}`);
        if (n !== '') newParts.push(`[${ae.path}]\n${n}`);
      }
      const nowMain = await fsp
        .readFile(path.join(config.contentRoot, 'spec/about.md'), 'utf8')
        .catch(() => '');
      changes.push({
        key: 'spec:about',
        status: oldParts.length ? 'modified' : 'added',
        kind: 'about',
        kindLabel: '关于页',
        path: aboutEntries.map((e) => e.path).join(', '),
        title: '关于页',
        thumb: '',
        summary: `更新了 ${aboutEntries.map((e) => path.basename(e.path)).join('、')}`,
        diffLines: buildLineDiff(oldParts.join('\n\n'), newParts.join('\n\n')),
        previewMarkdown: nowMain,
        jump: { section: 'pages', sub: 'about' },
      });
    }

    for (const entry of otherEntries) {
      if (entry.path === 'data/projects.ts') {
        const headRaw = await readGitHeadFile(config.contentRoot, 'data/projects.ts');
        const nowRaw = await fsp
          .readFile(path.join(config.contentRoot, 'data/projects.ts'), 'utf8')
          .catch(() => '');
        const oldList = headRaw ? parseProjectsTs(headRaw) : [];
        const newList = nowRaw ? parseProjectsTs(nowRaw) : [];
        const oldMap = new Map(oldList.map((p) => [p.id, p]));
        const newMap = new Map(newList.map((p) => [p.id, p]));

        for (const p of newList) {
          const bp = oldMap.get(p.id);
          const newTxt = formatProjectSummaryText(p);
          if (!bp) {
            changes.push({
              key: `project:${p.id}`,
              status: 'added',
              kind: 'project',
              kindLabel: '项目',
              path: `data/projects.ts#${p.id}`,
              title: p.title || p.id,
              thumb: p.image || '',
              summary: `新增项目 (${p.category})`,
              diffLines: buildLineDiff('', newTxt),
              previewMarkdown: `**${p.title}**\n\n${p.description}`,
              jump: { section: 'create', sub: 'projects', id: p.id },
            });
          } else if (JSON.stringify(bp) !== JSON.stringify(p)) {
            const oldTxt = formatProjectSummaryText(bp);
            changes.push({
              key: `project:${p.id}`,
              status: 'modified',
              kind: 'project',
              kindLabel: '项目',
              path: `data/projects.ts#${p.id}`,
              title: p.title || p.id,
              thumb: p.image || '',
              summary: '更新了项目信息或译文简介',
              diffLines: buildLineDiff(oldTxt, newTxt),
              previewMarkdown: `**${p.title}**\n\n${p.description}`,
              jump: { section: 'create', sub: 'projects', id: p.id },
            });
          }
        }
        for (const bp of oldList) {
          if (!newMap.has(bp.id)) {
            const oldTxt = formatProjectSummaryText(bp);
            changes.push({
              key: `project:${bp.id}`,
              status: 'deleted',
              kind: 'project',
              kindLabel: '项目',
              path: `data/projects.ts#${bp.id}`,
              title: bp.title || bp.id,
              thumb: bp.image || '',
              summary: '移除项目',
              diffLines: buildLineDiff(oldTxt, ''),
              previewMarkdown: bp.description || '',
              jump: null,
            });
          }
        }
      } else if (entry.path === 'data/diary.ts') {
        const headRaw = await readGitHeadFile(config.contentRoot, 'data/diary.ts');
        const nowRaw = await fsp
          .readFile(path.join(config.contentRoot, 'data/diary.ts'), 'utf8')
          .catch(() => '');
        const oldList = headRaw ? parseDiaryTs(headRaw) : [];
        const newList = nowRaw ? parseDiaryTs(nowRaw) : [];
        const oldByDate = new Map(oldList.map((d) => [String(d.date || d.id), d]));
        const newByDate = new Map(newList.map((d) => [String(d.date || d.id), d]));

        for (const d of newList) {
          const k = String(d.date || d.id);
          const bd = oldByDate.get(k);
          const firstLine = String(d.content || '').split('\n')[0].slice(0, 36) || '动态';
          const newTxt = formatDiarySummaryText(d);
          if (!bd) {
            changes.push({
              key: `diary:${k}`,
              status: 'added',
              kind: 'diary',
              kindLabel: '动态',
              path: 'data/diary.ts',
              title: firstLine,
              thumb: d.images?.[0] || '',
              summary: `新增动态 · ${String(d.date || '').slice(0, 10)}`,
              diffLines: buildLineDiff('', newTxt),
              previewMarkdown: d.content,
              jump: { section: 'diary' },
            });
          } else if (JSON.stringify(stripPositionalId(bd)) !== JSON.stringify(stripPositionalId(d))) {
            const oldTxt = formatDiarySummaryText(bd);
            changes.push({
              key: `diary:${k}`,
              status: 'modified',
              kind: 'diary',
              kindLabel: '动态',
              path: 'data/diary.ts',
              title: firstLine,
              thumb: d.images?.[0] || '',
              summary: '更新了动态内容或译文',
              diffLines: buildLineDiff(oldTxt, newTxt),
              previewMarkdown: d.content,
              jump: { section: 'diary' },
            });
          }
        }
        for (const bd of oldList) {
          const k = String(bd.date || bd.id);
          if (!newByDate.has(k)) {
            changes.push({
              key: `diary:${k}`,
              status: 'deleted',
              kind: 'diary',
              kindLabel: '动态',
              path: 'data/diary.ts',
              title: String(bd.content || '').split('\n')[0].slice(0, 36) || '动态',
              thumb: bd.images?.[0] || '',
              summary: '删除动态',
              diffLines: buildLineDiff(formatDiarySummaryText(bd), ''),
              previewMarkdown: bd.content,
              jump: null,
            });
          }
        }
      } else if (entry.path === 'data/friends.ts') {
        const headRaw = await readGitHeadFile(config.contentRoot, 'data/friends.ts');
        const nowRaw = await fsp
          .readFile(path.join(config.contentRoot, 'data/friends.ts'), 'utf8')
          .catch(() => '');
        const oldList = headRaw ? parseFriendsTs(headRaw) : [];
        const newList = nowRaw ? parseFriendsTs(nowRaw) : [];
        const oldMap = new Map(oldList.map((f) => [f.siteurl || f.title, f]));
        const newMap = new Map(newList.map((f) => [f.siteurl || f.title, f]));

        for (const f of newList) {
          const fk = f.siteurl || f.title;
          const bf = oldMap.get(fk);
          const newTxt = formatFriendSummaryText(f);
          if (!bf) {
            changes.push({
              key: `friend:${fk}`,
              status: 'added',
              kind: 'friend',
              kindLabel: '友链',
              path: 'data/friends.ts',
              title: f.title,
              thumb: f.imgurl || '',
              summary: `新增友链 · ${f.siteurl}`,
              diffLines: buildLineDiff('', newTxt),
              previewMarkdown: `**${f.title}** — ${f.desc}`,
              jump: { section: 'pages', sub: 'friends', id: f.id },
            });
          } else if (JSON.stringify(stripPositionalId(bf)) !== JSON.stringify(stripPositionalId(f))) {
            const oldTxt = formatFriendSummaryText(bf);
            changes.push({
              key: `friend:${fk}`,
              status: 'modified',
              kind: 'friend',
              kindLabel: '友链',
              path: 'data/friends.ts',
              title: f.title,
              thumb: f.imgurl || '',
              summary: '更新了友链信息',
              diffLines: buildLineDiff(oldTxt, newTxt),
              previewMarkdown: `**${f.title}** — ${f.desc}`,
              jump: { section: 'pages', sub: 'friends', id: f.id },
            });
          }
        }
        for (const bf of oldList) {
          const fk = bf.siteurl || bf.title;
          if (!newMap.has(fk)) {
            changes.push({
              key: `friend:${fk}`,
              status: 'deleted',
              kind: 'friend',
              kindLabel: '友链',
              path: 'data/friends.ts',
              title: bf.title,
              thumb: bf.imgurl || '',
              summary: '移除友链',
              diffLines: buildLineDiff(formatFriendSummaryText(bf), ''),
              previewMarkdown: bf.desc || '',
              jump: null,
            });
          }
        }
      } else if (entry.path === 'data/post-taxonomy.mjs') {
        const headRaw = (await readGitHeadFile(config.contentRoot, 'data/post-taxonomy.mjs')) || '';
        const nowRaw = await fsp
          .readFile(path.join(config.contentRoot, 'data/post-taxonomy.mjs'), 'utf8')
          .catch(() => '');
        changes.push({
          key: 'data:taxonomy',
          status: 'modified',
          kind: 'taxonomy',
          kindLabel: '分类标签',
          path: 'data/post-taxonomy.mjs',
          title: '分类与标签注册表',
          thumb: '',
          summary: '更新了分类或标签多语种映射',
          diffLines: buildLineDiff(headRaw, nowRaw),
          previewMarkdown: '分类与标签注册表变更',
          jump: null,
        });
      }
    }
  }

  if (fs.existsSync(path.join(config.mizukiSiteDir, '.git'))) {
    const artPorcelain = await getGitPorcelainEntries(config.mizukiSiteDir, [
      'public/images/artworks',
    ]);
    if (artPorcelain && artPorcelain.length > 0) {
      const currentArtworks = await listArtworks(config).catch(() => []);
      const artMap = new Map(currentArtworks.map((a) => [a.file, a]));
      const prefix = 'public/images/artworks/';
      const handledArtFiles = new Set();
      let manifestChanged = false;

      for (const entry of artPorcelain) {
        if (!entry.path.startsWith(prefix)) continue;
        const relFile = entry.path.slice(prefix.length);
        if (relFile === 'gallery.json') {
          manifestChanged = true;
          continue;
        }
        handledArtFiles.add(relFile);
        const absFile = path.join(getArtworksDir(config), relFile);
        const existsNow = fs.existsSync(absFile);
        const status = !existsNow
          ? 'deleted'
          : entry.xy === '??' || entry.xy.includes('A')
            ? 'added'
            : 'modified';
        const artObj = artMap.get(relFile);
        changes.push({
          key: `artwork:${relFile}`,
          status,
          kind: 'artwork',
          kindLabel: '画廊',
          path: `artworks/${relFile}`,
          title: artObj?.title || relFile,
          thumb: existsNow ? artObj?.previewUrl || '' : '',
          summary:
            status === 'added'
              ? `新增画廊作品 · ${artObj?.publishedAt || ''}`
              : status === 'deleted'
                ? '移除画廊作品'
                : '更新画廊作品',
          diffLines: [
            {
              type: status === 'deleted' ? 'del' : 'add',
              text: `${status === 'deleted' ? '-' : '+'} public/images/artworks/${relFile}`,
            },
          ],
          previewMarkdown: artObj?.description || relFile,
          jump: existsNow ? { section: 'create', sub: 'artworks', id: relFile } : null,
        });
      }

      if (manifestChanged) {
        const parseManifestMap = (raw) => {
          try {
            const parsed = JSON.parse(raw || '{}');
            const arr = Array.isArray(parsed) ? parsed : parsed?.artworks || [];
            return new Map(arr.filter((x) => x?.file).map((x) => [x.file, x]));
          } catch {
            return new Map();
          }
        };
        const headRaw =
          (await readGitHeadFile(config.mizukiSiteDir, 'public/images/artworks/gallery.json')) || '';
        const nowRaw = await fsp
          .readFile(path.join(getArtworksDir(config), 'gallery.json'), 'utf8')
          .catch(() => '');
        const oldMetaMap = parseManifestMap(headRaw);
        const newMetaMap = parseManifestMap(nowRaw);
        const allManifestFiles = new Set([...oldMetaMap.keys(), ...newMetaMap.keys()]);
        const formatArtMeta = (m) =>
          m
            ? [
                `标题: ${m.title || ''}`,
                `日期: ${m.publishedAt || ''} | 隐藏: ${Boolean(m.hidden)}`,
                m.alt ? `Alt: ${m.alt}` : '',
                m.description ? `描述: ${m.description}` : '',
                m.thumbnail ? `缩略图: ${m.thumbnail}` : '',
              ]
                .filter(Boolean)
                .join('\n')
            : '';

        for (const file of allManifestFiles) {
          if (handledArtFiles.has(file)) continue;
          const om = oldMetaMap.get(file);
          const nm = newMetaMap.get(file);
          if (JSON.stringify(om || null) === JSON.stringify(nm || null)) continue;
          const artObj = artMap.get(file);
          const existsNow = fs.existsSync(path.join(getArtworksDir(config), file));
          if (!existsNow && !nm) continue;
          changes.push({
            key: `artwork:${file}`,
            status: 'modified',
            kind: 'artwork',
            kindLabel: '画廊',
            path: `artworks/${file}`,
            title: artObj?.title || nm?.title || om?.title || file,
            thumb: artObj?.previewUrl || '',
            summary: '更新了作品标题、日期或隐藏状态',
            diffLines: buildLineDiff(formatArtMeta(om), formatArtMeta(nm)),
            previewMarkdown: artObj?.description || nm?.description || file,
            jump: existsNow ? { section: 'create', sub: 'artworks', id: file } : null,
          });
        }
      }
    }
  }

  const counts = {
    all: changes.length,
    added: changes.filter((c) => c.status === 'added').length,
    modified: changes.filter((c) => c.status === 'modified').length,
    deleted: changes.filter((c) => c.status === 'deleted').length,
  };
  return { changes, counts };
}
