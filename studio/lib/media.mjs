import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import sharp from 'sharp';

let manifestWriteLock = Promise.resolve();
function withManifestLock(fn) {
  const next = manifestWriteLock.then(fn, fn);
  manifestWriteLock = next.catch(() => {});
  return next;
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new Error('媒体同步已取消');
  }
}

function sanitizeFileName(value, fallback = 'image') {
  const normalized = String(value || '')
    .trim()
    .replace(/[\\/:*?"<>|#%()[\]{}]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || fallback;
}

function rawFileExtensionFromName(value) {
  const base = path.posix.basename(String(value || '').replace(/\\/g, '/').trim());
  const match = base.match(/\.([a-zA-Z0-9]+)$/);
  return match ? match[1].toLowerCase() : '';
}

function guessContentType(fileName, fallback = 'application/octet-stream') {
  const ext = rawFileExtensionFromName(fileName);
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'avif':
      return 'image/avif';
    case 'svg':
      return 'image/svg+xml';
    case 'heic':
      return 'image/heic';
    case 'heif':
      return 'image/heif';
    default:
      return fallback;
  }
}

function isHeicInput(fileName, mimeType = '') {
  const ext = rawFileExtensionFromName(fileName);
  if (ext === 'heic' || ext === 'heif') return true;
  return /^image\/hei[cf]$/i.test(String(mimeType || '').trim());
}

function isS3NotFound(error) {
  const status = Number(error?.$metadata?.httpStatusCode);
  const name = String(error?.name || error?.Code || '').toLowerCase();
  return status === 404 || name === 'notfound' || name === 'nosuchkey';
}

function encodeUrlPathSegments(relativePath) {
  return String(relativePath || '')
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function buildPublicUrlFromBase(baseUrl, objectKey) {
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  return `${cleanBase}/${encodeUrlPathSegments(objectKey)}`;
}

export function createR2Client(config) {
  if (!config?.r2?.enabled) return null;
  if (!config.r2.configured) {
    throw new Error(
      'R2_ENABLED=true 但缺少完整 R2 配置（R2_ENDPOINT / R2_BUCKET / R2_PUBLIC_BASE_URL / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY）。'
    );
  }
  return new S3Client({
    region: config.r2.region || 'auto',
    endpoint: config.r2.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.r2.accessKeyId,
      secretAccessKey: config.r2.secretAccessKey,
    },
  });
}

async function headR2IfExists(s3Client, bucket, key, signal = null) {
  throwIfAborted(signal);
  try {
    const response = await s3Client.send(
      new HeadObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
      signal ? { abortSignal: signal } : undefined
    );
    return {
      exists: true,
      etag: response.ETag || '',
      metadata: response.Metadata || {},
    };
  } catch (error) {
    if (isS3NotFound(error)) {
      return { exists: false, etag: '', metadata: {} };
    }
    throw error;
  }
}

async function prepareUploadBuffers(rawBuffer, originalName, mimeType) {
  const heic = isHeicInput(originalName, mimeType);
  const rawBaseName = path.posix.basename(
    String(originalName || 'image').replace(/\\/g, '/').trim()
  );
  const rawExt = rawFileExtensionFromName(rawBaseName);
  const stem = rawExt ? rawBaseName.slice(0, -(rawExt.length + 1)) : rawBaseName;
  const cleanStem = sanitizeFileName(stem, 'image');

  let deliveryBuffer = rawBuffer;
  let deliveryExt = rawExt;
  let deliveryContentType = mimeType || guessContentType(rawBaseName);
  let sharpInput = null;

  if (heic) {
    const { default: decodeHeic } = await import('heic-decode');
    const decoded = await decodeHeic({ buffer: rawBuffer });
    sharpInput = sharp(Buffer.from(decoded.data), {
      raw: { width: decoded.width, height: decoded.height, channels: 4 },
    });
    deliveryBuffer = await sharpInput.clone().jpeg({ quality: 90, progressive: true }).toBuffer();
    deliveryExt = 'jpg';
    deliveryContentType = 'image/jpeg';
  } else if (!deliveryExt) {
    const extFromMime =
      String(mimeType || '')
        .split('/')[1]
        ?.split('+')[0]
        ?.toLowerCase() || 'png';
    deliveryExt = extFromMime === 'jpeg' ? 'jpg' : sanitizeFileName(extFromMime, 'png');
    deliveryContentType = guessContentType(`${cleanStem}.${deliveryExt}`, deliveryContentType);
  }

  const deliveryName = `${cleanStem}.${deliveryExt}`;
  const isSvg = deliveryExt === 'svg' || deliveryContentType === 'image/svg+xml';

  let preview = null;
  if (!isSvg) {
    try {
      const pipeline = sharpInput
        ? sharpInput.clone()
        : sharp(deliveryBuffer, { page: 0, pages: 1 });
      const { data, info } = await pipeline
        .rotate()
        .resize({ width: 800, height: 800, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 70, progressive: true })
        .toBuffer({ resolveWithObject: true });
      preview = {
        buffer: data,
        width: info.width,
        height: info.height,
      };
    } catch (error) {
      console.warn(`Skipping JPEG preview generation for ${deliveryName}: ${error.message}`);
    }
  }

  return {
    deliveryBuffer,
    deliveryName,
    deliveryContentType,
    preview,
  };
}

export async function readImagePreviewsManifest(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    if (error?.code === 'ENOENT') return {};
    throw error;
  }
}

export function upsertImagePreviewManifestEntry(filePath, sourceUrl, previewEntry) {
  return withManifestLock(async () => {
    const manifest = await readImagePreviewsManifest(filePath);
    const existing = manifest[sourceUrl];
    if (
      existing &&
      existing.src === previewEntry.src &&
      existing.width === previewEntry.width &&
      existing.height === previewEntry.height
    ) {
      return false;
    }
    manifest[sourceUrl] = previewEntry;
    const sorted = Object.fromEntries(
      Object.keys(manifest)
        .sort()
        .map((key) => [key, manifest[key]])
    );
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tempPath = `${filePath}.tmp-${process.pid}-${crypto.randomUUID()}`;
    await fs.writeFile(tempPath, `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');
    await fs.rename(tempPath, filePath);
    return true;
  });
}

async function ensureScopeSymlinkInMizukiSite(config, cleanScope) {
  if (!config?.mizukiSiteDir) return;
  if (!fsSync.existsSync(path.join(config.mizukiSiteDir, 'astro.config.mjs'))) return;
  const srcScopeDir = path.join(config.imagesDir, cleanScope);
  const destScopeLink = path.join(config.mizukiSiteDir, 'public', 'images', cleanScope);
  try {
    fsSync.lstatSync(destScopeLink);
    return;
  } catch (err) {
    if (err?.code !== 'ENOENT') return;
  }
  try {
    await fs.mkdir(path.dirname(destScopeLink), { recursive: true });
    const relTarget = path.relative(path.dirname(destScopeLink), srcScopeDir);
    fsSync.symlinkSync(relTarget, destScopeLink, 'junction');
  } catch {
    // Best-effort hot-mount while preview is already running
  }
}

export async function uploadMediaBuffer(
  config,
  {
    buffer,
    filename = 'image.png',
    mimeType = '',
    scope = 'posts',
    s3Client = null,
    signal = null,
  }
) {
  throwIfAborted(signal);
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error('Uploaded image buffer is empty.');
  }

  const { deliveryBuffer, deliveryName, deliveryContentType, preview } = await prepareUploadBuffers(
    buffer,
    filename,
    mimeType
  );
  throwIfAborted(signal);

  const sha1 = crypto.createHash('sha1').update(deliveryBuffer).digest('hex');
  const monthBucket = new Date().toISOString().slice(0, 7);
  const cleanScope = sanitizeFileName(scope, 'posts');

  if (config.r2.enabled) {
    const client = s3Client || createR2Client(config);
    const objectKey = `${config.r2.prefix}/${cleanScope}/${monthBucket}/${sha1.slice(0, 16)}-${deliveryName}`;
    const publicUrl = buildPublicUrlFromBase(config.r2.publicBaseUrl, objectKey);

    const head = await headR2IfExists(client, config.r2.bucket, objectKey, signal);
    let reused = false;
    if (head.exists) {
      reused = true;
    } else {
      throwIfAborted(signal);
      await client.send(
        new PutObjectCommand({
          Bucket: config.r2.bucket,
          Key: objectKey,
          Body: deliveryBuffer,
          ContentType: deliveryContentType,
          CacheControl: config.r2.cacheControl,
          Metadata: { 'content-sha1': sha1 },
        }),
        signal ? { abortSignal: signal } : undefined
      );
    }

    let previewUrl = '';
    if (preview) {
      throwIfAborted(signal);
      const previewHash = crypto
        .createHash('sha1')
        .update(`jpeg-800-70:${publicUrl}:${sha1}`)
        .digest('hex');
      const previewKey = `notion/previews/${previewHash}.jpg`;
      const previewHead = await headR2IfExists(client, config.r2.bucket, previewKey, signal);
      if (!previewHead.exists) {
        throwIfAborted(signal);
        await client.send(
          new PutObjectCommand({
            Bucket: config.r2.bucket,
            Key: previewKey,
            Body: preview.buffer,
            ContentType: 'image/jpeg',
            CacheControl: 'public, max-age=31536000, immutable',
            Metadata: {
              width: String(preview.width),
              height: String(preview.height),
            },
          }),
          signal ? { abortSignal: signal } : undefined
        );
      }
      throwIfAborted(signal);
      previewUrl = buildPublicUrlFromBase(config.r2.publicBaseUrl, previewKey);
      await upsertImagePreviewManifestEntry(config.imagePreviewsPath, publicUrl, {
        src: previewUrl,
        width: preview.width,
        height: preview.height,
      });
    }

    return {
      storage: 'r2',
      url: publicUrl,
      previewUrl,
      reused,
      sha1,
      width: preview?.width || null,
      height: preview?.height || null,
    };
  }

  const relFile = path.posix.join(
    'images',
    cleanScope,
    monthBucket,
    `${sha1.slice(0, 16)}-${deliveryName}`
  );
  const destPath = path.join(config.contentRoot, relFile);
  await fs.mkdir(path.dirname(destPath), { recursive: true });
  await fs.writeFile(destPath, deliveryBuffer);
  await ensureScopeSymlinkInMizukiSite(config, cleanScope);

  return {
    storage: 'local',
    url: `/${encodeUrlPathSegments(relFile)}`,
    previewUrl: '',
    reused: false,
    sha1,
    width: preview?.width || null,
    height: preview?.height || null,
  };
}

function updateFenceState(line, state) {
  const fenceMatch = String(line || '').match(/^\s*(`{3,}|~{3,})/);
  if (!fenceMatch) return state;
  const marker = fenceMatch[1];
  const markerChar = marker[0];
  if (!state.inFence) {
    return { inFence: true, markerChar, markerLength: marker.length };
  }
  if (markerChar === state.markerChar && marker.length >= state.markerLength) {
    return { inFence: false, markerChar: '', markerLength: 0 };
  }
  return state;
}

function findInlineCodeRanges(line) {
  const ranges = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] === '\\') {
      i += 2;
      continue;
    }
    if (line[i] !== '`') {
      i += 1;
      continue;
    }
    let tickLen = 1;
    while (i + tickLen < line.length && line[i + tickLen] === '`') {
      tickLen += 1;
    }
    const start = i;
    let cursor = i + tickLen;
    let closedAt = -1;
    while (cursor < line.length) {
      if (line[cursor] !== '`') {
        cursor += 1;
        continue;
      }
      let closeLen = 1;
      while (cursor + closeLen < line.length && line[cursor + closeLen] === '`') {
        closeLen += 1;
      }
      if (closeLen === tickLen) {
        closedAt = cursor + closeLen;
        break;
      }
      cursor += closeLen;
    }
    if (closedAt > 0) {
      ranges.push([start, closedAt]);
      i = closedAt;
    } else {
      i += tickLen;
    }
  }
  return ranges;
}

function isInsideRanges(index, ranges) {
  return ranges.some(([start, end]) => index >= start && index < end);
}

function isEscapedByBackslash(line, index) {
  let backslashes = 0;
  for (let pos = index - 1; pos >= 0 && line[pos] === '\\'; pos -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

function scanLineMarkdownImageSpans(line) {
  const spans = [];
  const inlineCodeRanges = findInlineCodeRanges(line);
  let idx = 0;

  while (idx < line.length) {
    const bang = line.indexOf('![', idx);
    if (bang < 0) break;
    if (isInsideRanges(bang, inlineCodeRanges) || isEscapedByBackslash(line, bang)) {
      idx = bang + 2;
      continue;
    }

    let altEnd = -1;
    let bracketDepth = 1;
    for (let pos = bang + 2; pos < line.length; pos += 1) {
      const ch = line[pos];
      if (ch === '\\') {
        pos += 1;
        continue;
      }
      if (ch === '[') {
        bracketDepth += 1;
      } else if (ch === ']') {
        bracketDepth -= 1;
        if (bracketDepth === 0) {
          altEnd = pos;
          break;
        }
      }
    }

    if (altEnd < 0 || line[altEnd + 1] !== '(') {
      idx = bang + 2;
      continue;
    }

    const openParen = altEnd + 1;
    let cursor = openParen + 1;
    while (cursor < line.length && /\s/.test(line[cursor])) cursor += 1;

    if (line[cursor] === '<') {
      const closeAngle = line.indexOf('>', cursor + 1);
      const closeParen = closeAngle > 0 ? line.indexOf(')', closeAngle + 1) : -1;
      if (closeAngle > 0 && closeParen > 0) {
        spans.push({
          urlStart: cursor + 1,
          urlEnd: closeAngle,
          url: line.slice(cursor + 1, closeAngle).trim(),
        });
        idx = closeParen + 1;
        continue;
      }
    }

    let depth = 1;
    let urlEnd = -1;
    let closeParen = -1;
    for (let pos = cursor; pos < line.length; pos += 1) {
      const ch = line[pos];
      if (ch === '\\') {
        pos += 1;
        continue;
      }
      if (ch === '(') {
        depth += 1;
        continue;
      }
      if (ch === ')') {
        depth -= 1;
        if (depth === 0) {
          closeParen = pos;
          if (urlEnd < 0) urlEnd = pos;
          break;
        }
        continue;
      }
      if (/\s/.test(ch) && depth === 1 && urlEnd < 0) {
        urlEnd = pos;
      }
    }

    if (closeParen > openParen && urlEnd > cursor) {
      spans.push({
        urlStart: cursor,
        urlEnd,
        url: line.slice(cursor, urlEnd).trim(),
      });
      idx = closeParen + 1;
    } else {
      idx = openParen + 1;
    }
  }

  // Scan <img ... src="..."> outside inline code, allowing opposite quote chars (e.g. apostrophes in double-quoted URLs)
  const imgTagPattern = /<img\b[^>]*>/gi;
  let tagMatch;
  while ((tagMatch = imgTagPattern.exec(line)) !== null) {
    if (isInsideRanges(tagMatch.index, inlineCodeRanges)) continue;
    const tagText = tagMatch[0];
    const attrPattern = /(?:^|\s)src\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
    let attrMatch;
    while ((attrMatch = attrPattern.exec(tagText)) !== null) {
      const quote = attrMatch[1] !== undefined ? '"' : "'";
      const urlVal = attrMatch[1] !== undefined ? attrMatch[1] : attrMatch[2];
      const quoteOpenOffset = attrMatch[0].indexOf(`${quote}${urlVal}${quote}`);
      if (quoteOpenOffset >= 0) {
        const urlStart = tagMatch.index + attrMatch.index + quoteOpenOffset + 1;
        spans.push({
          urlStart,
          urlEnd: urlStart + urlVal.length,
          url: urlVal.trim(),
        });
      }
    }
  }

  return spans.sort((a, b) => a.urlStart - b.urlStart);
}

export function extractMarkdownImageTargets(markdown) {
  const source = String(markdown || '');
  const lines = source.split(/\r?\n/);
  const targets = new Set();
  let fenceState = { inFence: false, markerChar: '', markerLength: 0 };

  for (const line of lines) {
    const nextFence = updateFenceState(line, fenceState);
    const isFenceLine = nextFence !== fenceState;
    if (!fenceState.inFence && !isFenceLine) {
      for (const span of scanLineMarkdownImageSpans(line)) {
        if (span.url) targets.add(span.url);
      }
    }
    fenceState = nextFence;
  }

  return [...targets];
}

export function rewriteMarkdownImageTargets(markdown, replacements) {
  if (!replacements || replacements.size === 0) return String(markdown || '');
  const source = String(markdown || '');
  const chunks = source.split(/(\r?\n)/);
  let fenceState = { inFence: false, markerChar: '', markerLength: 0 };

  for (let i = 0; i < chunks.length; i += 2) {
    const line = chunks[i];
    const nextFence = updateFenceState(line, fenceState);
    const isFenceLine = nextFence !== fenceState;
    if (!fenceState.inFence && !isFenceLine) {
      const spans = scanLineMarkdownImageSpans(line).filter((sp) => replacements.has(sp.url));
      if (spans.length > 0) {
        let rewritten = line;
        for (let s = spans.length - 1; s >= 0; s -= 1) {
          const sp = spans[s];
          rewritten =
            rewritten.slice(0, sp.urlStart) +
            replacements.get(sp.url) +
            rewritten.slice(sp.urlEnd);
        }
        chunks[i] = rewritten;
      }
    }
    fenceState = nextFence;
  }

  return chunks.join('');
}

function resolveLocalContentImagePath(config, rawUrl, sourceDir = config.postsDir) {
  const clean = String(rawUrl || '').trim().replace(/[?#].*$/, '');
  if (!clean || /^https?:\/\//i.test(clean) || clean.startsWith('data:')) {
    return null;
  }
  let decoded = clean;
  try {
    decoded = decodeURIComponent(clean);
  } catch {
    return null;
  }
  let candidatePath = null;
  if (decoded.startsWith('/images/')) {
    candidatePath = path.resolve(config.contentRoot, decoded.slice(1));
  } else if (decoded.startsWith('images/')) {
    candidatePath = path.resolve(config.contentRoot, decoded);
  } else if (decoded.startsWith('./') || decoded.startsWith('../')) {
    candidatePath = path.resolve(sourceDir || config.postsDir, decoded);
  }
  if (!candidatePath) return null;
  const imagesRoot = path.resolve(config.imagesDir);
  if (candidatePath !== imagesRoot && !candidatePath.startsWith(`${imagesRoot}${path.sep}`)) {
    return null;
  }
  return candidatePath;
}

export async function syncDocumentMedia(
  config,
  {
    coverImage = '',
    markdown = '',
    scope = 'posts',
    sourceDir = config.postsDir,
    onLog = () => {},
    signal = null,
  } = {}
) {
  throwIfAborted(signal);
  if (!config.r2.enabled) {
    return {
      coverImage,
      markdown,
      uploadedCount: 0,
      reusedCount: 0,
      replacements: new Map(),
    };
  }

  const s3Client = createR2Client(config);
  const replacements = new Map();
  let uploadedCount = 0;
  let reusedCount = 0;

  const maybePromoteLocalTarget = async (targetUrl) => {
    throwIfAborted(signal);
    if (!targetUrl || replacements.has(targetUrl)) return;
    const localFile = resolveLocalContentImagePath(config, targetUrl, sourceDir);
    if (!localFile) return;

    let buffer;
    try {
      buffer = await fs.readFile(localFile);
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      throw error;
    }

    onLog(`上传本地图片至 R2: ${path.relative(config.contentRoot, localFile)}`);
    const uploaded = await uploadMediaBuffer(config, {
      buffer,
      filename: path.basename(localFile),
      scope,
      s3Client,
      signal,
    });
    replacements.set(targetUrl, uploaded.url);
    if (uploaded.reused) reusedCount += 1;
    else uploadedCount += 1;
  };

  if (coverImage) {
    await maybePromoteLocalTarget(coverImage);
  }

  for (const target of extractMarkdownImageTargets(markdown)) {
    await maybePromoteLocalTarget(target);
  }

  throwIfAborted(signal);
  const nextCover = replacements.get(coverImage) || coverImage;
  const nextMarkdown = rewriteMarkdownImageTargets(markdown, replacements);

  return {
    coverImage: nextCover,
    markdown: nextMarkdown,
    uploadedCount,
    reusedCount,
    replacements,
  };
}
