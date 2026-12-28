import fs from 'node:fs/promises';
import path from 'node:path';

import {
  createTaxonomyResolver,
  normalizePostTaxonomy,
  postTaxonomy,
} from '../../data/post-taxonomy.mjs';
import { analyzeMizukiDirectives, normalizeDirectiveAttributeQuotes } from './directives.mjs';
import {
  MISSING_VARIANT_REVISION,
  computeRawDocumentRevision,
  listPostGroups,
  withPostMutationLock,
} from './posts.mjs';

export async function loadDynamicTaxonomyModule(contentRoot) {
  const taxonomyPath = path.join(contentRoot, 'data', 'post-taxonomy.mjs');
  try {
    const stat = await fs.stat(taxonomyPath);
    const mod = await import(`${taxonomyPath}?t=${Math.floor(stat.mtimeMs)}`);
    return mod;
  } catch {
    return { postTaxonomy, normalizePostTaxonomy, createTaxonomyResolver };
  }
}

export async function getAboutDocument(config) {
  const aboutPath = path.join(config.specDir, 'about.md');
  const body = await fs.readFile(aboutPath, 'utf8').catch((err) => {
    if (err?.code === 'ENOENT') return '';
    throw err;
  });

  const langSet = new Set(config.translation.languages);
  try {
    const specEntries = await fs.readdir(config.specDir, { withFileTypes: true });
    for (const entry of specEntries) {
      if (!entry.isFile()) continue;
      const m = entry.name.match(/^about\.([a-z0-9_-]+)\.md$/i);
      if (m) langSet.add(m[1].toLowerCase());
    }
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }

  const variants = {};
  for (const lang of langSet) {
    const variantPath = path.join(config.specDir, `about.${lang}.md`);
    const content = await fs.readFile(variantPath, 'utf8').catch((err) => {
      if (err?.code === 'ENOENT') return null;
      throw err;
    });
    variants[lang] = {
      lang,
      exists: content !== null,
      revision:
        content !== null ? computeRawDocumentRevision(content) : MISSING_VARIANT_REVISION,
      body: content ?? '',
    };
  }
  return {
    body,
    revision: computeRawDocumentRevision(body),
    variants,
    directiveAnalysis: analyzeMizukiDirectives(body),
  };
}

export function saveAboutDocument(
  config,
  {
    body,
    variants = {},
    expectedSourceRevision = '',
    expectedVariantRevisions = null,
  }
) {
  return withPostMutationLock(async () => {
    await fs.mkdir(config.specDir, { recursive: true });
    const aboutPath = path.join(config.specDir, 'about.md');
    if (expectedSourceRevision) {
      const currentBody = await fs.readFile(aboutPath, 'utf8').catch((err) => {
        if (err?.code === 'ENOENT') return '';
        throw err;
      });
      if (computeRawDocumentRevision(currentBody) !== expectedSourceRevision) {
        const err = new Error('About 源稿在翻译或编辑期间已被修改，已阻止旧快照覆盖。');
        err.statusCode = 409;
        err.code = 'REVISION_CONFLICT';
        throw err;
      }
    }

    if (expectedVariantRevisions && typeof expectedVariantRevisions === 'object') {
      for (const [lang, expectedRev] of Object.entries(expectedVariantRevisions)) {
        if (!expectedRev || !/^[a-z0-9-]+$/i.test(lang)) continue;
        const variantPath = path.join(config.specDir, `about.${lang.toLowerCase()}.md`);
        const currentVariant = await fs.readFile(variantPath, 'utf8').catch((err) => {
          if (err?.code === 'ENOENT') return null;
          throw err;
        });
        const actualRev =
          currentVariant !== null
            ? computeRawDocumentRevision(currentVariant)
            : MISSING_VARIANT_REVISION;
        if (actualRev !== expectedRev) {
          const err = new Error(
            `About 译文 (spec/about.${lang.toLowerCase()}.md) 在翻译期间已被手动修改，已阻止覆盖。`
          );
          err.statusCode = 409;
          err.code = 'VARIANT_REVISION_CONFLICT';
          throw err;
        }
      }
    }

    if (body !== undefined) {
      const normalized = normalizeDirectiveAttributeQuotes(String(body));
      await fs.writeFile(
        aboutPath,
        normalized.endsWith('\n') || !normalized ? normalized : `${normalized}\n`,
        'utf8'
      );
    }
    for (const [lang, content] of Object.entries(variants)) {
      if (typeof content !== 'string') continue;
      if (!/^[a-z0-9-]+$/i.test(lang)) continue;
      const normalized = normalizeDirectiveAttributeQuotes(content);
      await fs.writeFile(
        path.join(config.specDir, `about.${lang.toLowerCase()}.md`),
        normalized.endsWith('\n') || !normalized ? normalized : `${normalized}\n`,
        'utf8'
      );
    }
    return getAboutDocument(config);
  });
}

export async function getTaxonomyRegistry(config) {
  const mod = await loadDynamicTaxonomyModule(config.contentRoot);
  return mod.postTaxonomy;
}

export function addTaxonomyTerm(config, { kind, key, zh_CN, en, ja, aliases = [] }) {
  return withPostMutationLock(async () => {
    if (!['categories', 'tags'].includes(kind)) {
      throw new Error(`Invalid taxonomy kind: ${kind}`);
    }
    const cleanKey = String(key || '')
      .trim()
      .toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanKey)) {
      throw new Error(`Taxonomy key "${key}" must use lowercase kebab-case (a-z, 0-9, -).`);
    }
    const zh = String(zh_CN || '').trim();
    const enLabel = String(en || '').trim();
    const jaLabel = String(ja || '').trim();
    if (!zh || !enLabel || !jaLabel) {
      throw new Error('Taxonomy entry requires zh_CN, en, and ja labels.');
    }

    const taxonomyPath = path.join(config.dataDir, 'post-taxonomy.mjs');
    const currentMod = await loadDynamicTaxonomyModule(config.contentRoot);
    if (Object.hasOwn(currentMod.postTaxonomy[kind], cleanKey)) {
      throw new Error(`${kind}.${cleanKey} already exists in post-taxonomy.mjs.`);
    }

    const candidateRegistry = structuredClone(currentMod.postTaxonomy);
    const cleanAliases = (Array.isArray(aliases) ? aliases : [])
      .map((item) => String(item).trim())
      .filter(Boolean);
    candidateRegistry[kind][cleanKey] = {
      labels: { zh_CN: zh, en: enLabel, ja: jaLabel },
      aliases: cleanAliases,
    };
    currentMod.createTaxonomyResolver(candidateRegistry);

    const source = await fs.readFile(taxonomyPath, 'utf8');
    const formattedKey = /^[a-z][a-z0-9]*$/.test(cleanKey) ? cleanKey : JSON.stringify(cleanKey);
    const aliasArg =
      cleanAliases.length > 0
        ? `, [${cleanAliases.map((a) => JSON.stringify(a)).join(', ')}]`
        : '';
    const newLine = `\t\t${formattedKey}: term(${JSON.stringify(zh)}, ${JSON.stringify(enLabel)}, ${JSON.stringify(jaLabel)}${aliasArg}),`;

    const sectionPattern =
      kind === 'categories'
        ? /(\bcategories:\s*\{[\s\S]*?)(\n\t\},)/
        : /(\btags:\s*\{[\s\S]*?)(\n\t\},)/;
    const match = source.match(sectionPattern);
    if (!match) {
      throw new Error(`Could not locate ${kind} block in data/post-taxonomy.mjs.`);
    }

    const updated = source.replace(
      sectionPattern,
      (_, prefix, closing) => `${prefix}\n${newLine}${closing}`
    );
    await fs.writeFile(taxonomyPath, updated, 'utf8');
    return candidateRegistry;
  });
}

function formatTaxonomyEntryLine(key, entry) {
  const formattedKey = /^[a-z][a-z0-9]*$/.test(key) ? key : JSON.stringify(key);
  const zh = String(entry.labels?.zh_CN || '').trim();
  const en = String(entry.labels?.en || '').trim();
  const ja = String(entry.labels?.ja || '').trim();
  const aliases = Array.isArray(entry.aliases)
    ? entry.aliases.map((a) => String(a).trim()).filter(Boolean)
    : [];
  const aliasArg =
    aliases.length > 0 ? `, [${aliases.map((a) => JSON.stringify(a)).join(', ')}]` : '';
  return `\t\t${formattedKey}: term(${JSON.stringify(zh)}, ${JSON.stringify(en)}, ${JSON.stringify(ja)}${aliasArg}),`;
}

async function writeFullTaxonomyRegistryFile(taxonomyPath, registry) {
  const source = await fs.readFile(taxonomyPath, 'utf8');
  const catLines = Object.entries(registry.categories)
    .map(([k, v]) => formatTaxonomyEntryLine(k, v))
    .join('\n');
  const tagLines = Object.entries(registry.tags)
    .map(([k, v]) => formatTaxonomyEntryLine(k, v))
    .join('\n');

  const blockPattern = /export const postTaxonomy = \{[\s\S]*?\n\};/;
  if (!blockPattern.test(source)) {
    throw new Error('Could not locate postTaxonomy object in data/post-taxonomy.mjs.');
  }
  const replacement = [
    'export const postTaxonomy = {',
    '\tcategories: {',
    catLines,
    '\t},',
    '\ttags: {',
    tagLines,
    '\t},',
    '};',
  ].join('\n');

  const updated = source.replace(blockPattern, () => replacement);
  const tmpPath = `${taxonomyPath}.${process.pid}.tmp`;
  await fs.writeFile(tmpPath, updated, 'utf8');
  await fs.rename(tmpPath, taxonomyPath);
}

export function upsertTaxonomyTerm(config, { kind, key, zh_CN, en, ja, aliases = [] }) {
  return withPostMutationLock(async () => {
    if (!['categories', 'tags'].includes(kind)) {
      const err = new Error(`Invalid taxonomy kind: ${kind}`);
      err.statusCode = 400;
      throw err;
    }
    const cleanKey = String(key || '').trim().toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanKey)) {
      const err = new Error(`Taxonomy key "${key}" must use lowercase kebab-case (a-z, 0-9, -).`);
      err.statusCode = 400;
      throw err;
    }
    const zh = String(zh_CN || '').trim();
    const enLabel = String(en || zh).trim();
    const jaLabel = String(ja || zh).trim();
    if (!zh || !enLabel || !jaLabel) {
      const err = new Error('分类或标签的中文、EN、JA 名称不能为空。');
      err.statusCode = 400;
      throw err;
    }
    const cleanAliases = (
      Array.isArray(aliases)
        ? aliases
        : String(aliases || '').split(/[,，、]+/)
    )
      .map((item) => String(item).trim())
      .filter(Boolean);

    const taxonomyPath = path.join(config.dataDir, 'post-taxonomy.mjs');
    const currentMod = await loadDynamicTaxonomyModule(config.contentRoot);
    const candidateRegistry = structuredClone(currentMod.postTaxonomy);
    candidateRegistry[kind][cleanKey] = {
      labels: { zh_CN: zh, en: enLabel, ja: jaLabel },
      aliases: cleanAliases,
    };
    currentMod.createTaxonomyResolver(candidateRegistry);
    await writeFullTaxonomyRegistryFile(taxonomyPath, candidateRegistry);
    return candidateRegistry;
  });
}

export function deleteTaxonomyTerm(config, { kind, key }) {
  return withPostMutationLock(async () => {
    if (!['categories', 'tags'].includes(kind)) {
      const err = new Error(`Invalid taxonomy kind: ${kind}`);
      err.statusCode = 400;
      throw err;
    }
    const cleanKey = String(key || '').trim().toLowerCase();
    const taxonomyPath = path.join(config.dataDir, 'post-taxonomy.mjs');
    const currentMod = await loadDynamicTaxonomyModule(config.contentRoot);
    if (!Object.hasOwn(currentMod.postTaxonomy[kind], cleanKey)) {
      return currentMod.postTaxonomy;
    }

    const posts = await listPostGroups(config);
    for (const post of posts) {
      const normalized = currentMod.normalizePostTaxonomy(
        { category: post.category || '', tags: Array.isArray(post.tags) ? post.tags : [] },
        { strict: false }
      );
      const used =
        kind === 'categories'
          ? normalized.category === cleanKey || post.category === cleanKey
          : normalized.tags.includes(cleanKey) || (post.tags || []).includes(cleanKey);
      if (used) {
        const err = new Error(
          `无法删除 ${cleanKey}：文章「${post.title || post.slug}」正在使用该${kind === 'categories' ? '分类' : '标签'}。`
        );
        err.statusCode = 409;
        throw err;
      }
    }

    const candidateRegistry = structuredClone(currentMod.postTaxonomy);
    delete candidateRegistry[kind][cleanKey];
    currentMod.createTaxonomyResolver(candidateRegistry);
    await writeFullTaxonomyRegistryFile(taxonomyPath, candidateRegistry);
    return candidateRegistry;
  });
}
