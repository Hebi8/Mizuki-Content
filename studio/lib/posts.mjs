import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';

import {
  createTaxonomyResolver,
  normalizePostTaxonomy,
  postTaxonomy,
} from '../../data/post-taxonomy.mjs';
import { analyzeMizukiDirectives, normalizeDirectiveAttributeQuotes } from './directives.mjs';

export const MISSING_VARIANT_REVISION = '__MISSING__';

const KNOWN_LANG_SUFFIXES = new Map([
  ['en', 'en'],
  ['en-us', 'en'],
  ['en_us', 'en'],
  ['en-gb', 'en'],
  ['en_gb', 'en'],
  ['en-au', 'en'],
  ['en_au', 'en'],
  ['zh', 'zh_CN'],
  ['zh-cn', 'zh_CN'],
  ['zh_cn', 'zh_CN'],
  ['cn', 'zh_CN'],
  ['ja', 'ja'],
  ['ja-jp', 'ja'],
  ['ja_jp', 'ja'],
  ['jp', 'ja'],
  ['zh-tw', 'zh_TW'],
  ['zh_tw', 'zh_TW'],
  ['tw', 'zh_TW'],
]);

const SHARED_FRONTMATTER_KEYS = [
  'published',
  'updated',
  'image',
  'tags',
  'category',
  'draft',
  'publishExclude',
  'pinned',
  'priority',
  'comment',
  'encrypted',
  'password',
  'passwordHint',
  'hideHomeContent',
  'alias',
  'author',
  'sourceLink',
  'licenseName',
  'licenseUrl',
];

let postWriteLock = Promise.resolve();
export function withPostMutationLock(fn) {
  const next = postWriteLock.then(fn, fn);
  postWriteLock = next.catch(() => {});
  return next;
}

function todayDateString() {
  return new Date().toISOString().slice(0, 10);
}

function normalizeDateString(value) {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const text = String(value).trim();
  if (!text) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return text;
}

function yamlQuote(value) {
  const text = String(value ?? '');
  return `'${text.replace(/'/g, "''")}'`;
}

export function sanitizeSlugPath(rawSlug) {
  let slug = String(rawSlug || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\.(md|mdx|markdown)$/i, '');

  slug = slug
    .replace(/\s+/g, '-')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');

  if (!slug) return '';

  const segments = slug
    .split('/')
    .map((segment) =>
      segment
        .replace(/[^a-zA-Z0-9._-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '')
    )
    .filter(Boolean);

  if (segments.some((seg) => seg === '.' || seg === '..')) {
    throw new Error(`Unsafe slug path: ${rawSlug}`);
  }

  return segments.join('/');
}

export function normalizePostVariantKey(rawLang) {
  const clean = String(rawLang || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-');
  if (!clean || ['zh', 'zh-cn', 'cn', 'zh-hans'].includes(clean)) return '';
  if (clean === 'ja' || clean === 'jp' || clean === 'ja-jp') return 'ja';
  if (clean === 'en' || clean.startsWith('en-')) return 'en';
  if (clean === 'zh-tw' || clean === 'tw' || clean === 'zh-hant') return 'zh-tw';
  return clean;
}

export function splitVariantFromRelativeMdPath(relativePath) {
  const normalized = String(relativePath || '').replace(/\\/g, '/');
  const withoutExt = normalized.replace(/\.md$/i, '');
  const slashIdx = withoutExt.lastIndexOf('/');
  const dir = slashIdx >= 0 ? withoutExt.slice(0, slashIdx + 1) : '';
  const base = slashIdx >= 0 ? withoutExt.slice(slashIdx + 1) : withoutExt;

  const dotIdx = base.lastIndexOf('.');
  if (dotIdx > 0) {
    const suffix = base.slice(dotIdx + 1).toLowerCase();
    const mappedLang = KNOWN_LANG_SUFFIXES.get(suffix);
    if (mappedLang) {
      return {
        slug: `${dir}${base.slice(0, dotIdx)}`,
        variantLang: mappedLang,
        fileSuffix: base.slice(dotIdx + 1),
      };
    }
  }

  return {
    slug: `${dir}${base}`,
    variantLang: '',
    fileSuffix: '',
  };
}

export function resolveSafePostPath(postsDir, slug, lang = '') {
  const cleanSlug = sanitizeSlugPath(slug);
  if (!cleanSlug) {
    throw new Error('文章 Slug 不能为空。');
  }

  const baseCheck = splitVariantFromRelativeMdPath(`${cleanSlug}.md`);
  if (baseCheck.variantLang) {
    const err = new Error(
      `Slug "${cleanSlug}" 结尾包含保留的语言后缀 (.${baseCheck.fileSuffix})，请改用不含语言后缀的基础 Slug。`
    );
    err.statusCode = 400;
    throw err;
  }

  const cleanLang = String(lang || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-');
  if (cleanLang && !/^[a-z0-9-]+$/.test(cleanLang)) {
    throw new Error(`Invalid language suffix: ${lang}`);
  }
  const relativePath = cleanLang ? `${cleanSlug}.${cleanLang}.md` : `${cleanSlug}.md`;
  const fullPath = path.resolve(postsDir, relativePath);
  const root = path.resolve(postsDir);
  if (fullPath !== root && !fullPath.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Post path escapes posts directory: ${relativePath}`);
  }
  return { cleanSlug, relativePath, fullPath };
}

async function discoverExistingVariantFiles(postsDir, cleanSlug) {
  const { fullPath: sourceFullPath } = resolveSafePostPath(postsDir, cleanSlug);
  const dir = path.dirname(sourceFullPath);
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }

  const found = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    const relPath = path.relative(postsDir, fullPath).replace(/\\/g, '/');
    const split = splitVariantFromRelativeMdPath(relPath);
    if (split.slug === cleanSlug && split.variantLang) {
      found.push({
        fullPath,
        relativePath: relPath,
        fileSuffix: split.fileSuffix.toLowerCase().replace(/_/g, '-'),
        variantLang: split.variantLang,
      });
    }
  }
  return found;
}

export function parsePostMarkdown(rawContent) {
  const source = String(rawContent || '');
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return {
      frontmatter: {
        title: '',
        published: todayDateString(),
        updated: '',
        description: '',
        permalink: '',
        image: '',
        tags: [],
        category: '',
        draft: true,
        publishExclude: false,
        lang: '',
      },
      extraFrontmatter: {},
      body: source,
    };
  }

  const parsed = YAML.parse(match[1]) || {};
  const body = source.slice(match[0].length).replace(/^\r?\n/, '');

  const knownKeys = new Set([
    'title',
    'published',
    'updated',
    'description',
    'permalink',
    'image',
    'tags',
    'category',
    'draft',
    'publishExclude',
    'lang',
    'pinned',
    'priority',
    'comment',
    'encrypted',
    'password',
    'passwordHint',
    'hideHomeContent',
    'alias',
    'author',
    'sourceLink',
    'licenseName',
    'licenseUrl',
  ]);

  const extraFrontmatter = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (!knownKeys.has(k)) {
      extraFrontmatter[k] = v;
    }
  }

  const frontmatter = {
    title: String(parsed.title ?? '').trim(),
    published: normalizeDateString(parsed.published) || todayDateString(),
    updated: normalizeDateString(parsed.updated),
    description: String(parsed.description ?? '').trim(),
    permalink: parsed.permalink != null ? String(parsed.permalink).trim() : '',
    image: String(parsed.image ?? '').trim(),
    tags: Array.isArray(parsed.tags)
      ? parsed.tags.map((item) => String(item).trim()).filter(Boolean)
      : [],
    category: parsed.category != null ? String(parsed.category).trim() : '',
    draft: Boolean(parsed.draft) || Boolean(parsed.publishExclude),
    publishExclude: Boolean(parsed.publishExclude),
    lang: parsed.lang != null ? String(parsed.lang).trim() : '',
    pinned: Boolean(parsed.pinned),
    priority:
      typeof parsed.priority === 'number' && Number.isFinite(parsed.priority)
        ? parsed.priority
        : undefined,
    comment: parsed.comment === undefined ? true : Boolean(parsed.comment),
    encrypted: Boolean(parsed.encrypted),
    password: parsed.password != null ? String(parsed.password) : '',
    passwordHint: parsed.passwordHint != null ? String(parsed.passwordHint) : '',
    hideHomeContent:
      parsed.hideHomeContent === undefined ? undefined : Boolean(parsed.hideHomeContent),
    alias: parsed.alias != null ? String(parsed.alias).trim() : '',
    author: parsed.author != null ? String(parsed.author).trim() : '',
    sourceLink: parsed.sourceLink != null ? String(parsed.sourceLink).trim() : '',
    licenseName: parsed.licenseName != null ? String(parsed.licenseName).trim() : '',
    licenseUrl: parsed.licenseUrl != null ? String(parsed.licenseUrl).trim() : '',
  };

  return { frontmatter, extraFrontmatter, body };
}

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

export function serializePostMarkdown(
  frontmatter,
  body,
  {
    omitPermalink = false,
    extraFrontmatter = {},
    taxonomyNormalizer = normalizePostTaxonomy,
    strictTaxonomy = true,
  } = {}
) {
  if (frontmatter.encrypted && !String(frontmatter.password || '').trim()) {
    const err = new Error('启用密码加密 (encrypted: true) 时必须同时填写非空访问密码 (password)。');
    err.statusCode = 400;
    throw err;
  }

  const normalizedTax = taxonomyNormalizer(
    {
      category: frontmatter.category || '',
      tags: Array.isArray(frontmatter.tags) ? frontmatter.tags : [],
    },
    { strict: strictTaxonomy }
  );

  const published = normalizeDateString(frontmatter.published) || todayDateString();
  const updated = normalizeDateString(frontmatter.updated);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(published)) {
    throw new Error(`Invalid published date "${published}" (expected YYYY-MM-DD).`);
  }
  if (updated && !/^\d{4}-\d{2}-\d{2}$/.test(updated)) {
    throw new Error(`Invalid updated date "${updated}" (expected YYYY-MM-DD).`);
  }

  const lines = [
    '---',
    `title: ${yamlQuote(frontmatter.title || '')}`,
    `published: ${published}`,
    ...(updated ? [`updated: ${updated}`] : []),
    `description: ${yamlQuote(frontmatter.description || '')}`,
    ...(!omitPermalink && frontmatter.permalink
      ? [`permalink: ${yamlQuote(frontmatter.permalink)}`]
      : []),
    `image: ${yamlQuote(frontmatter.image || '')}`,
    `tags: [${normalizedTax.tags.map(yamlQuote).join(', ')}]`,
    `category: ${yamlQuote(normalizedTax.category || '')}`,
    `draft: ${frontmatter.draft || frontmatter.publishExclude ? 'true' : 'false'}`,
  ];

  if (frontmatter.publishExclude) {
    lines.push('publishExclude: true');
  }
  if (frontmatter.lang) {
    lines.push(`lang: ${yamlQuote(frontmatter.lang)}`);
  }
  if (frontmatter.pinned) {
    lines.push('pinned: true');
  }
  if (typeof frontmatter.priority === 'number' && Number.isFinite(frontmatter.priority)) {
    lines.push(`priority: ${frontmatter.priority}`);
  }
  if (frontmatter.comment === false) {
    lines.push('comment: false');
  }
  if (frontmatter.encrypted) {
    lines.push('encrypted: true');
  }
  if (frontmatter.password) {
    lines.push(`password: ${yamlQuote(frontmatter.password)}`);
  }
  if (frontmatter.passwordHint) {
    lines.push(`passwordHint: ${yamlQuote(frontmatter.passwordHint)}`);
  }
  if (typeof frontmatter.hideHomeContent === 'boolean') {
    lines.push(`hideHomeContent: ${frontmatter.hideHomeContent ? 'true' : 'false'}`);
  }
  if (frontmatter.alias) {
    lines.push(`alias: ${yamlQuote(frontmatter.alias)}`);
  }
  if (frontmatter.author) {
    lines.push(`author: ${yamlQuote(frontmatter.author)}`);
  }
  if (frontmatter.sourceLink) {
    lines.push(`sourceLink: ${yamlQuote(frontmatter.sourceLink)}`);
  }
  if (frontmatter.licenseName) {
    lines.push(`licenseName: ${yamlQuote(frontmatter.licenseName)}`);
  }
  if (frontmatter.licenseUrl) {
    lines.push(`licenseUrl: ${yamlQuote(frontmatter.licenseUrl)}`);
  }

  for (const [key, value] of Object.entries(extraFrontmatter || {})) {
    const serialized = YAML.stringify({ [key]: value }).trim();
    if (serialized) lines.push(serialized);
  }

  lines.push('---', '');

  const normalizedBody = normalizeDirectiveAttributeQuotes(String(body ?? '')).replace(
    /^\r?\n/,
    ''
  );
  const trailing =
    normalizedBody.endsWith('\n') || !normalizedBody ? normalizedBody : `${normalizedBody}\n`;
  return `${lines.join('\n')}${trailing}`;
}

export function computeTranslatableSourceHash({ title, description, body }) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        title: String(title ?? '').trim(),
        description: String(description ?? '').trim(),
        body: String(body ?? '').replace(/\r\n/g, '\n').trim(),
      })
    )
    .digest('hex');
}

export function computeRawDocumentRevision(rawContent) {
  return crypto.createHash('sha256').update(String(rawContent || '')).digest('hex');
}

export async function readTranslationState(statePath) {
  try {
    const raw = await fs.readFile(statePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.posts && typeof parsed.posts === 'object') {
      return parsed;
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      console.warn(`Failed to parse translation state: ${error.message}`);
    }
  }
  return { version: 1, posts: {}, spec: {} };
}

export async function writeTranslationState(statePath, state) {
  await fs.mkdir(path.dirname(statePath), { recursive: true });
  const tempPath = `${statePath}.tmp-${process.pid}-${crypto.randomUUID()}`;
  await fs.writeFile(tempPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  await fs.rename(tempPath, statePath);
}

export function buildPostPreviewPaths({ slug, permalink }) {
  const cleanPermalink = String(permalink || '')
    .trim()
    .replace(/^\/+|\/+$/g, '');
  const cleanSlug = sanitizeSlugPath(slug);
  return {
    cn: cleanPermalink ? `/${cleanPermalink}/` : `/posts/${cleanSlug}/`,
    en: `/en/posts/${cleanSlug}/`,
    jp: `/jp/posts/${cleanSlug}/`,
    'zh-tw': `/zh_tw/posts/${cleanSlug}/`,
  };
}

async function walkMarkdownFiles(rootDir, currentDir = rootDir) {
  let entries;
  try {
    entries = await fs.readdir(currentDir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const results = [];
  for (const entry of entries) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await walkMarkdownFiles(rootDir, full)));
    } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
      results.push(path.relative(rootDir, full).replace(/\\/g, '/'));
    }
  }
  return results.sort();
}

function resolveVariantStatus({ exists, recordedHash, currentSourceHash }) {
  if (!exists) return 'missing';
  if (!recordedHash) return 'synced';
  return recordedHash === currentSourceHash ? 'synced' : 'stale';
}

export async function listPostGroups(config) {
  const files = await walkMarkdownFiles(config.postsDir);
  const translationState = await readTranslationState(config.translationStatePath);
  const groups = new Map();

  for (const relPath of files) {
    const { slug, variantLang, fileSuffix } = splitVariantFromRelativeMdPath(relPath);
    if (!groups.has(slug)) {
      groups.set(slug, { slug, sourcePath: null, variants: {} });
    }
    const group = groups.get(slug);
    if (!variantLang) {
      group.sourcePath = relPath;
    } else {
      const vKey = normalizePostVariantKey(fileSuffix || variantLang);
      if (vKey) group.variants[vKey] = relPath;
    }
  }

  const targetLangs = config.translation.languages;
  const items = [];

  for (const [slug, group] of groups.entries()) {
    if (!group.sourcePath) continue;
    const fullSourcePath = path.join(config.postsDir, group.sourcePath);
    const raw = await fs.readFile(fullSourcePath, 'utf8');
    const { frontmatter, body } = parsePostMarkdown(raw);
    const sourceHash = computeTranslatableSourceHash({
      title: frontmatter.title,
      description: frontmatter.description,
      body,
    });
    const recordedForSlug = translationState.posts?.[slug] || {};
    const translationStatus = {};
    const allStatusLangs = new Set([
      ...targetLangs.map(normalizePostVariantKey).filter(Boolean),
      ...Object.keys(group.variants),
    ]);
    for (const normalizedLang of allStatusLangs) {
      const exists = Boolean(group.variants[normalizedLang]);
      const recordedHash =
        recordedForSlug[normalizedLang]?.sourceHash ||
        (normalizedLang === 'zh-tw' ? recordedForSlug.zh_TW?.sourceHash : undefined);
      translationStatus[normalizedLang] = resolveVariantStatus({
        exists,
        recordedHash,
        currentSourceHash: sourceHash,
      });
    }

    items.push({
      slug,
      relativePath: group.sourcePath,
      title: frontmatter.title || slug,
      published: frontmatter.published,
      updated: frontmatter.updated || frontmatter.published,
      description: frontmatter.description,
      permalink: frontmatter.permalink,
      image: frontmatter.image,
      tags: frontmatter.tags,
      category: frontmatter.category,
      draft: frontmatter.draft,
      publishExclude: Boolean(frontmatter.publishExclude),
      pinned: frontmatter.pinned,
      encrypted: frontmatter.encrypted,
      translationStatus,
      previewPaths: buildPostPreviewPaths({
        slug,
        permalink: frontmatter.permalink,
      }),
    });
  }

  items.sort((a, b) => {
    if (a.draft !== b.draft) return a.draft ? -1 : 1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return String(b.published).localeCompare(String(a.published)) || a.slug.localeCompare(b.slug);
  });

  return items;
}

export async function getPostGroup(config, slug) {
  const { cleanSlug, relativePath, fullPath } = resolveSafePostPath(config.postsDir, slug);
  const raw = await fs.readFile(fullPath, 'utf8');
  const revision = computeRawDocumentRevision(raw);
  const parsedSource = parsePostMarkdown(raw);
  const sourceHash = computeTranslatableSourceHash({
    title: parsedSource.frontmatter.title,
    description: parsedSource.frontmatter.description,
    body: parsedSource.body,
  });

  const translationState = await readTranslationState(config.translationStatePath);
  const recordedForSlug = translationState.posts?.[cleanSlug] || {};
  const variants = {};

  const discovered = await discoverExistingVariantFiles(config.postsDir, cleanSlug);
  const allLangKeys = new Set(
    config.translation.languages.map(normalizePostVariantKey).filter(Boolean)
  );
  for (const item of discovered) {
    const vKey = normalizePostVariantKey(item.fileSuffix || item.variantLang);
    if (vKey) allLangKeys.add(vKey);
  }

  for (const lang of allLangKeys) {
    const variantPathInfo = resolveSafePostPath(config.postsDir, cleanSlug, lang);
    let variantRaw = '';
    let exists = false;
    try {
      variantRaw = await fs.readFile(variantPathInfo.fullPath, 'utf8');
      exists = true;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }

    const parsedVariant = exists ? parsePostMarkdown(variantRaw) : null;
    const recordedHash =
      recordedForSlug[lang]?.sourceHash ||
      (lang === 'zh-tw' ? recordedForSlug.zh_TW?.sourceHash : undefined);
    variants[lang] = {
      lang,
      exists,
      relativePath: variantPathInfo.relativePath,
      revision: exists ? computeRawDocumentRevision(variantRaw) : MISSING_VARIANT_REVISION,
      status: resolveVariantStatus({
        exists,
        recordedHash,
        currentSourceHash: sourceHash,
      }),
      frontmatter: parsedVariant?.frontmatter || null,
      body: parsedVariant?.body || '',
    };
  }

  const directiveAnalysis = analyzeMizukiDirectives(parsedSource.body);

  return {
    slug: cleanSlug,
    relativePath,
    revision,
    frontmatter: parsedSource.frontmatter,
    extraFrontmatter: parsedSource.extraFrontmatter,
    body: parsedSource.body,
    sourceHash,
    variants,
    directiveAnalysis,
    previewPaths: buildPostPreviewPaths({
      slug: cleanSlug,
      permalink: parsedSource.frontmatter.permalink,
    }),
  };
}

export function savePostSource(config, payload) {
  return withPostMutationLock(async () => {
    const { cleanSlug, fullPath } = resolveSafePostPath(config.postsDir, payload.slug);
    const taxonomyMod = await loadDynamicTaxonomyModule(config.contentRoot);

    let previousRaw = '';
    let existed = false;
    try {
      previousRaw = await fs.readFile(fullPath, 'utf8');
      existed = true;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }

    if (payload.createOnly && existed) {
      const err = new Error(`Slug "${cleanSlug}" 已存在，请更换新的 Slug 以免覆盖已有文章。`);
      err.statusCode = 409;
      throw err;
    }

    if (
      payload.expectedRevision &&
      (!existed || computeRawDocumentRevision(previousRaw) !== payload.expectedRevision)
    ) {
      const err = new Error(
        !existed
          ? `文章 "${cleanSlug}" 已被删除，已中止旧快照写回。`
          : `文章 "${cleanSlug}" 在后台处理期间已被修改，已中止旧快照覆盖。`
      );
      err.statusCode = 409;
      err.code = 'REVISION_CONFLICT';
      throw err;
    }

    const previousParsed = existed ? parsePostMarkdown(previousRaw) : null;
    const previousHash = previousParsed
      ? computeTranslatableSourceHash({
          title: previousParsed.frontmatter.title,
          description: previousParsed.frontmatter.description,
          body: previousParsed.body,
        })
      : '';

    const incomingFm = payload.frontmatter || {};
    const mergedFrontmatter = {
      ...(previousParsed?.frontmatter || {}),
      ...incomingFm,
      title: String(incomingFm.title ?? previousParsed?.frontmatter.title ?? cleanSlug).trim(),
      published:
        normalizeDateString(incomingFm.published || previousParsed?.frontmatter.published) ||
        todayDateString(),
      updated:
        incomingFm.updated !== undefined
          ? normalizeDateString(incomingFm.updated)
          : normalizeDateString(previousParsed?.frontmatter.updated) || todayDateString(),
      permalink:
        incomingFm.permalink !== undefined
          ? String(incomingFm.permalink).trim()
          : previousParsed
            ? previousParsed.frontmatter.permalink
            : cleanSlug.split('/').pop(),
      publishExclude:
        incomingFm.publishExclude !== undefined
          ? Boolean(incomingFm.publishExclude)
          : Boolean(previousParsed?.frontmatter.publishExclude),
      draft:
        (incomingFm.publishExclude !== undefined
          ? Boolean(incomingFm.publishExclude)
          : Boolean(previousParsed?.frontmatter.publishExclude))
          ? true
          : incomingFm.draft !== undefined
            ? Boolean(incomingFm.draft)
            : previousParsed
              ? previousParsed.frontmatter.draft
              : true,
    };

    const nextBody = payload.body !== undefined ? String(payload.body) : previousParsed?.body || '';
    const serializedSource = serializePostMarkdown(mergedFrontmatter, nextBody, {
      omitPermalink: false,
      extraFrontmatter: previousParsed?.extraFrontmatter || {},
      taxonomyNormalizer: taxonomyMod.normalizePostTaxonomy,
      strictTaxonomy: true,
    });

    const parsedSaved = parsePostMarkdown(serializedSource);
    const translationState = await readTranslationState(config.translationStatePath);
    let stateMutated = false;

    // Prepare all variant writes in memory first and keep rollback snapshots so partial failure leaves zero half-published files
    const existingVariants = await discoverExistingVariantFiles(config.postsDir, cleanSlug);
    const plannedVariantWrites = [];
    for (const variantFile of existingVariants) {
      let variantRaw = '';
      try {
        variantRaw = await fs.readFile(variantFile.fullPath, 'utf8');
      } catch (error) {
        if (error?.code === 'ENOENT') continue;
        throw error;
      }

      const langKey = variantFile.fileSuffix;
      if (existed && previousHash && !translationState.posts?.[cleanSlug]?.[langKey]?.sourceHash) {
        translationState.posts[cleanSlug] = translationState.posts[cleanSlug] || {};
        translationState.posts[cleanSlug][langKey] = {
          sourceHash: previousHash,
          updatedAt: new Date().toISOString(),
        };
        stateMutated = true;
      }

      const parsedVariant = parsePostMarkdown(variantRaw);
      const syncedVariantFm = {
        ...parsedVariant.frontmatter,
        lang: parsedVariant.frontmatter.lang || langKey,
      };
      for (const key of SHARED_FRONTMATTER_KEYS) {
        syncedVariantFm[key] = parsedSaved.frontmatter[key];
      }

      const serializedVariant = serializePostMarkdown(syncedVariantFm, parsedVariant.body, {
        omitPermalink: true,
        extraFrontmatter: parsedVariant.extraFrontmatter,
        taxonomyNormalizer: taxonomyMod.normalizePostTaxonomy,
        strictTaxonomy: true,
      });
      if (serializedVariant !== variantRaw) {
        plannedVariantWrites.push({
          fullPath: variantFile.fullPath,
          previousRaw: variantRaw,
          nextRaw: serializedVariant,
        });
      }
    }

    const rollbackActions = [];
    try {
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, serializedSource, 'utf8');
      rollbackActions.push(async () => {
        if (existed) await fs.writeFile(fullPath, previousRaw, 'utf8');
        else await fs.unlink(fullPath).catch(() => {});
      });

      for (const vw of plannedVariantWrites) {
        await fs.writeFile(vw.fullPath, vw.nextRaw, 'utf8');
        rollbackActions.push(async () => {
          await fs.writeFile(vw.fullPath, vw.previousRaw, 'utf8');
        });
      }
    } catch (writeError) {
      for (let i = rollbackActions.length - 1; i >= 0; i -= 1) {
        await rollbackActions[i]().catch(() => {});
      }
      throw writeError;
    }

    if (stateMutated) {
      await writeTranslationState(config.translationStatePath, translationState);
    }

    return getPostGroup(config, cleanSlug);
  });
}

export function savePostVariant(
  config,
  {
    slug,
    lang,
    title,
    description,
    body,
    markSynced = true,
    translatedFromHash = '',
    expectedVariantRevision = '',
  }
) {
  return withPostMutationLock(async () => {
    const normLang = normalizePostVariantKey(lang);
    if (!normLang) {
      const err = new Error(`无效的译文语种后缀: ${lang}`);
      err.statusCode = 400;
      throw err;
    }
    const sourceGroup = await getPostGroup(config, slug);
    if (translatedFromHash && sourceGroup.sourceHash !== translatedFromHash) {
      const err = new Error(
        `源稿 "${sourceGroup.slug}" 在翻译期间发生了新修改，放弃写入过期 ${normLang} 译文以避免状态错位。`
      );
      err.statusCode = 409;
      err.code = 'STALE_TRANSLATION';
      throw err;
    }

    const taxonomyMod = await loadDynamicTaxonomyModule(config.contentRoot);
    const variantInfo = resolveSafePostPath(config.postsDir, sourceGroup.slug, normLang);

    let existingRaw = '';
    let exists = false;
    try {
      existingRaw = await fs.readFile(variantInfo.fullPath, 'utf8');
      exists = true;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }

    const currentVariantRevision = exists
      ? computeRawDocumentRevision(existingRaw)
      : MISSING_VARIANT_REVISION;

    if (expectedVariantRevision && currentVariantRevision !== expectedVariantRevision) {
      const err = new Error(
        `译文 "${sourceGroup.slug}.${normLang}.md" 在翻译或编辑期间已被并发修改，已阻止覆盖。`
      );
      err.statusCode = 409;
      err.code = 'VARIANT_REVISION_CONFLICT';
      throw err;
    }

    const existingParsed = exists ? parsePostMarkdown(existingRaw) : null;

    const variantFm = {
      ...sourceGroup.frontmatter,
      title: String(
        title ?? existingParsed?.frontmatter.title ?? sourceGroup.frontmatter.title
      ).trim(),
      description: String(
        description ??
          existingParsed?.frontmatter.description ??
          sourceGroup.frontmatter.description
      ).trim(),
      lang: normLang,
    };

    const nextBody = body !== undefined ? String(body) : existingParsed?.body || '';
    const serialized = serializePostMarkdown(variantFm, nextBody, {
      omitPermalink: true,
      extraFrontmatter: existingParsed?.extraFrontmatter || {},
      taxonomyNormalizer: taxonomyMod.normalizePostTaxonomy,
      strictTaxonomy: true,
    });

    await fs.mkdir(path.dirname(variantInfo.fullPath), { recursive: true });
    await fs.writeFile(variantInfo.fullPath, serialized, 'utf8');

    if (markSynced) {
      const recordedHash = translatedFromHash || sourceGroup.sourceHash;
      const translationState = await readTranslationState(config.translationStatePath);
      translationState.posts[sourceGroup.slug] = translationState.posts[sourceGroup.slug] || {};
      if (normLang === 'zh-tw' && translationState.posts[sourceGroup.slug].zh_TW) {
        delete translationState.posts[sourceGroup.slug].zh_TW;
      }
      translationState.posts[sourceGroup.slug][normLang] = {
        sourceHash: recordedHash,
        updatedAt: new Date().toISOString(),
      };
      await writeTranslationState(config.translationStatePath, translationState);
    }

    return getPostGroup(config, sourceGroup.slug);
  });
}

export function deletePostGroup(config, slug) {
  return withPostMutationLock(async () => {
    const { cleanSlug, fullPath } = resolveSafePostPath(config.postsDir, slug);
    const existingVariants = await discoverExistingVariantFiles(config.postsDir, cleanSlug);
    const targetPaths = new Set([fullPath]);
    for (const lang of config.translation.languages) {
      targetPaths.add(resolveSafePostPath(config.postsDir, cleanSlug, lang).fullPath);
    }
    for (const item of existingVariants) {
      targetPaths.add(item.fullPath);
    }

    const deleted = [];
    for (const filePath of targetPaths) {
      try {
        await fs.unlink(filePath);
        deleted.push(path.relative(config.contentRoot, filePath));
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }
    const translationState = await readTranslationState(config.translationStatePath);
    if (translationState.posts?.[cleanSlug]) {
      delete translationState.posts[cleanSlug];
      await writeTranslationState(config.translationStatePath, translationState);
    }
    return { slug: cleanSlug, deleted };
  });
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
