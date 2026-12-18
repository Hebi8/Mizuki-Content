import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import heicDecode from 'heic-decode';
import sharp from 'sharp';

const SUPPORTED_ARTWORK_EXTS = new Set(['.avif', '.gif', '.jpeg', '.jpg', '.png', '.webp']);
const SKIPPED_DIRS = new Set(['thumbs', 'thumbnails', '_thumbs']);
const DATE_PREFIX_RE = /(?:^|\/)(\d{4})[-_](\d{2})[-_](\d{2})(?:[-_]|$)/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

let artworkLock = Promise.resolve();
function withArtworkLock(fn) {
  const next = artworkLock.then(fn, fn);
  artworkLock = next.catch(() => {});
  return next;
}

export function getArtworksDir(config) {
  return path.join(config.mizukiSiteDir, 'public', 'images', 'artworks');
}

export function isValidIsoDate(value) {
  const m = String(value || '').match(ISO_DATE_RE);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function inferDateFromRelPath(relPath) {
  const m = String(relPath || '').match(DATE_PREFIX_RE);
  if (!m) return '';
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  return isValidIsoDate(iso) ? iso : '';
}

function inferTitleFromRelPath(relPath) {
  const parsed = path.posix.parse(relPath);
  const withoutDate = parsed.name.replace(/^\d{4}[-_]\d{2}[-_]\d{2}[-_]?/, '');
  return withoutDate.replace(/[-_]+/g, ' ').trim() || parsed.name;
}

export function normalizeArtworkRelativePath(value, { allowThumbDir = false } = {}) {
  const normalized = String(value || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
  const segments = normalized.split('/');
  if (
    !normalized ||
    path.posix.isAbsolute(normalized) ||
    normalized.toLowerCase() === 'gallery.json' ||
    segments.some((seg) => !seg || seg === '.' || seg === '..')
  ) {
    const err = new Error(`非法画廊作品路径: ${value}`);
    err.statusCode = 400;
    throw err;
  }
  if (
    !allowThumbDir &&
    segments.slice(0, -1).some((seg) => SKIPPED_DIRS.has(seg.toLowerCase()))
  ) {
    const err = new Error(`画廊作品路径不能位于缩略图保留目录 (${segments.join('/')}): ${value}`);
    err.statusCode = 400;
    throw err;
  }
  return normalized;
}

export function resolveArtworkFilePath(config, relPath) {
  const normalized = normalizeArtworkRelativePath(relPath);
  const dir = getArtworksDir(config);
  const abs = path.resolve(dir, normalized);
  const root = path.resolve(dir);
  if (abs === root || !abs.startsWith(`${root}${path.sep}`)) {
    const err = new Error(`画廊路径越界: ${relPath}`);
    err.statusCode = 403;
    throw err;
  }

  if (fs.existsSync(root)) {
    const realRoot = fs.realpathSync(root);
    // Validate every existing ancestor segment to block symlinked subdirectories
    const relParts = normalized.split('/');
    let walk = root;
    for (let i = 0; i < relParts.length - 1; i += 1) {
      walk = path.join(walk, relParts[i]);
      if (!fs.existsSync(walk)) break;
      const st = fs.lstatSync(walk);
      if (st.isSymbolicLink() || !st.isDirectory()) {
        const err = new Error(`画廊子目录不允许软链: ${normalized}`);
        err.statusCode = 400;
        throw err;
      }
      const realSub = fs.realpathSync(walk);
      if (realSub !== realRoot && !realSub.startsWith(`${realRoot}${path.sep}`)) {
        const err = new Error(`画廊子目录解析越界: ${normalized}`);
        err.statusCode = 403;
        throw err;
      }
    }

    if (fs.existsSync(abs)) {
      const stat = fs.lstatSync(abs);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        const err = new Error(`画廊作品必须为普通文件，不允许软链: ${normalized}`);
        err.statusCode = 400;
        throw err;
      }
      const realFile = fs.realpathSync(abs);
      if (!realFile.startsWith(`${realRoot}${path.sep}`)) {
        const err = new Error(`画廊文件解析越界: ${normalized}`);
        err.statusCode = 403;
        throw err;
      }
    }
  }
  return { normalized, abs, dir };
}

function collectArtworkFilesSync(dir, root = dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name.toLowerCase())) {
        results.push(...collectArtworkFilesSync(abs, root));
      }
      continue;
    }
    if (!entry.isFile()) continue;
    if (!SUPPORTED_ARTWORK_EXTS.has(path.extname(entry.name).toLowerCase())) continue;
    results.push(path.relative(root, abs).replace(/\\/g, '/'));
  }
  return results.sort((a, b) => a.localeCompare(b));
}

async function readGalleryManifest(dir) {
  const manifestPath = path.join(dir, 'gallery.json');
  try {
    const raw = await fsp.readFile(manifestPath, 'utf8');
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.artworks)
        ? parsed.artworks
        : [];
    const map = new Map();
    for (const item of list) {
      if (item && typeof item.file === 'string') {
        try {
          const norm = normalizeArtworkRelativePath(item.file);
          map.set(norm, { ...item, file: norm });
        } catch {}
      }
    }
    return map;
  } catch (err) {
    if (err?.code === 'ENOENT') return new Map();
    throw err;
  }
}

async function writeGalleryManifest(dir, entriesMap, existingFileSet) {
  await fsp.mkdir(dir, { recursive: true });
  const artworks = [];
  for (const [file, entry] of entriesMap.entries()) {
    if (existingFileSet && !existingFileSet.has(file)) continue;
    const clean = { file };
    if (entry.title && String(entry.title).trim()) clean.title = String(entry.title).trim();
    if (entry.alt && String(entry.alt).trim()) clean.alt = String(entry.alt).trim();
    if (entry.publishedAt && isValidIsoDate(entry.publishedAt)) {
      clean.publishedAt = entry.publishedAt;
    }
    if (entry.description && String(entry.description).trim()) {
      clean.description = String(entry.description).trim();
    }
    if (entry.thumbnail && String(entry.thumbnail).trim()) {
      try {
        const normThumb = normalizeArtworkRelativePath(entry.thumbnail, { allowThumbDir: true });
        if (fs.existsSync(path.join(dir, normThumb))) {
          clean.thumbnail = normThumb;
        }
      } catch {}
    }
    if (Number.isFinite(entry.width)) clean.width = entry.width;
    if (Number.isFinite(entry.height)) clean.height = entry.height;
    if (entry.hidden) clean.hidden = true;
    artworks.push(clean);
  }
  artworks.sort((a, b) => a.file.localeCompare(b.file));
  const manifestPath = path.join(dir, 'gallery.json');
  const tmpPath = `${manifestPath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    await fsp.writeFile(tmpPath, `${JSON.stringify({ artworks }, null, '\t')}\n`, 'utf8');
    await fsp.rename(tmpPath, manifestPath);
  } catch (err) {
    await fsp.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

function remapDependentThumbnails(manifest, oldFile, newFileOrEmpty) {
  for (const [, entry] of manifest.entries()) {
    if (!entry.thumbnail) continue;
    try {
      const normThumb = normalizeArtworkRelativePath(entry.thumbnail, { allowThumbDir: true });
      if (normThumb === oldFile) {
        if (newFileOrEmpty) entry.thumbnail = newFileOrEmpty;
        else delete entry.thumbnail;
      }
    } catch {}
  }
}

function toPreviewUrl(relPath) {
  return (
    '/artworks-media/' +
    relPath
      .split('/')
      .map((s) => encodeURIComponent(s))
      .join('/')
  );
}

export async function listArtworks(config) {
  const dir = getArtworksDir(config);
  if (!fs.existsSync(dir)) return [];
  const manifest = await readGalleryManifest(dir);
  const files = collectArtworkFilesSync(dir);
  const items = files.map((file) => {
    const meta = manifest.get(file) || {};
    const inferredDate = inferDateFromRelPath(file);
    const publishedAt =
      (meta.publishedAt && isValidIsoDate(meta.publishedAt) ? meta.publishedAt : '') ||
      inferredDate ||
      new Date().toISOString().slice(0, 10);
    const inferredTitle = inferTitleFromRelPath(file);
    return {
      file,
      title: String(meta.title || '').trim() || inferredTitle,
      alt: String(meta.alt || '').trim() || String(meta.title || '').trim() || inferredTitle,
      publishedAt,
      description: String(meta.description || '').trim(),
      hidden: Boolean(meta.hidden),
      previewUrl: toPreviewUrl(file),
    };
  });
  items.sort(
    (a, b) =>
      Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || b.file.localeCompare(a.file)
  );
  return items;
}

const SHARP_FORMAT_TO_EXT = {
  png: '.png',
  jpeg: '.jpg',
  webp: '.webp',
  avif: '.avif',
  gif: '.gif',
};

async function normalizeArtworkBuffer(buffer, filename, mimeType) {
  const ext = path.extname(filename || '').toLowerCase();
  const cleanMime = String(mimeType || '').toLowerCase();
  if (ext === '.svg' || cleanMime === 'image/svg+xml') {
    const err = new Error('画廊不支持 SVG 矢量图，请上传 PNG / JPEG / WebP / AVIF / GIF / HEIC 位图文件');
    err.statusCode = 400;
    throw err;
  }

  const isHeic =
    ext === '.heic' ||
    ext === '.heif' ||
    cleanMime === 'image/heic' ||
    cleanMime === 'image/heif';

  if (isHeic) {
    const decoded = await heicDecode({ buffer });
    const converted = await sharp(Buffer.from(decoded.data), {
      raw: { width: decoded.width, height: decoded.height, channels: 4 },
    })
      .jpeg({ quality: 92 })
      .toBuffer();
    return { buffer: converted, ext: '.jpg' };
  }

  const meta = await sharp(buffer, { animated: true }).metadata().catch(() => null);
  const detectedFormat =
    meta?.format === 'heif' && meta?.compression === 'av1' ? 'avif' : meta?.format || '';
  if (detectedFormat === 'heif') {
    try {
      const decoded = await heicDecode({ buffer });
      const converted = await sharp(Buffer.from(decoded.data), {
        raw: { width: decoded.width, height: decoded.height, channels: 4 },
      })
        .jpeg({ quality: 92 })
        .toBuffer();
      return { buffer: converted, ext: '.jpg' };
    } catch {
      const err = new Error('HEIC / HEIF 图片数据损坏或无法解码');
      err.statusCode = 400;
      throw err;
    }
  }
  const canonicalExt = detectedFormat ? SHARP_FORMAT_TO_EXT[detectedFormat] : '';
  if (!canonicalExt) {
    const err = new Error('不支持的画廊作品图片格式（仅支持 PNG / JPEG / WebP / AVIF / GIF / HEIC）');
    err.statusCode = 400;
    throw err;
  }

  // Force complete pixel decode so truncated or corrupt images are rejected before staging/replacing
  try {
    await sharp(buffer, { animated: true }).raw().toBuffer();
  } catch {
    const err = new Error('图片数据损坏或未完整解码，已拒绝写入画廊');
    err.statusCode = 400;
    throw err;
  }

  const matchesDeclaredExt =
    SUPPORTED_ARTWORK_EXTS.has(ext) &&
    (detectedFormat === 'jpeg' ? ext === '.jpg' || ext === '.jpeg' : ext === canonicalExt);
  return { buffer, ext: matchesDeclaredExt ? ext : canonicalExt };
}

function buildCandidateArtworkFilename(dir, dateStr, filename, ext, ignoreExistingFile = '') {
  const rawStem =
    path
      .basename(filename, path.extname(filename))
      .replace(/^\d{4}[-_]\d{2}[-_]\d{2}[-_]?/, '')
      .replace(/[^a-zA-Z0-9._\u4e00-\u9fa5-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'artwork';

  let candidateFile = `${dateStr}-${rawStem}${ext}`;
  let seq = 2;
  while (candidateFile !== ignoreExistingFile && fs.existsSync(path.join(dir, candidateFile))) {
    candidateFile = `${dateStr}-${rawStem}-${seq}${ext}`;
    seq += 1;
  }
  return candidateFile;
}

export function uploadArtworkFile(
  config,
  {
    buffer,
    filename = 'artwork.png',
    mimeType = '',
    title = '',
    publishedAt = '',
    description = '',
    alt = '',
    hidden = false,
  }
) {
  return withArtworkLock(async () => {
    if (!fs.existsSync(config.mizukiSiteDir)) {
      const err = new Error(`未找到本地 Mizuki 主站目录: ${config.mizukiSiteDir}`);
      err.statusCode = 400;
      throw err;
    }
    const dir = getArtworksDir(config);
    await fsp.mkdir(dir, { recursive: true });
    const manifest = await readGalleryManifest(dir);

    const { buffer: outBuf, ext } = await normalizeArtworkBuffer(buffer, filename, mimeType);
    const dateStr = isValidIsoDate(publishedAt)
      ? publishedAt
      : inferDateFromRelPath(filename) || new Date().toISOString().slice(0, 10);

    const candidateFile = buildCandidateArtworkFilename(dir, dateStr, filename, ext);
    const { abs } = resolveArtworkFilePath(config, candidateFile);
    await fsp.writeFile(abs, outBuf);

    try {
      const filesSet = new Set(collectArtworkFilesSync(dir));
      const finalTitle = String(title || '').trim() || inferTitleFromRelPath(candidateFile);
      manifest.set(candidateFile, {
        file: candidateFile,
        title: finalTitle,
        alt: String(alt || '').trim() || finalTitle,
        publishedAt: dateStr,
        description: String(description || '').trim(),
        hidden: Boolean(hidden),
      });
      await writeGalleryManifest(dir, manifest, filesSet);
    } catch (err) {
      await fsp.unlink(abs).catch(() => {});
      throw err;
    }

    const all = await listArtworks(config);
    return {
      artwork: all.find((a) => a.file === candidateFile),
      artworks: all,
    };
  });
}

export function replaceArtworkFile(
  config,
  { targetFile, buffer, filename = 'artwork.png', mimeType = '' }
) {
  return withArtworkLock(async () => {
    const { normalized: curFile, abs: curAbs, dir } = resolveArtworkFilePath(config, targetFile);
    if (!fs.existsSync(curAbs)) {
      const err = new Error(`待替换的画廊作品不存在: ${curFile}`);
      err.statusCode = 404;
      throw err;
    }
    const manifest = await readGalleryManifest(dir);
    const prevMeta = manifest.get(curFile) || {};
    const effectiveDate =
      (prevMeta.publishedAt && isValidIsoDate(prevMeta.publishedAt) ? prevMeta.publishedAt : '') ||
      inferDateFromRelPath(curFile) ||
      new Date().toISOString().slice(0, 10);

    const { buffer: outBuf, ext } = await normalizeArtworkBuffer(buffer, filename, mimeType);
    const nextFile = buildCandidateArtworkFilename(dir, effectiveDate, filename, ext, curFile);
    const { abs: nextAbs } = resolveArtworkFilePath(config, nextFile);

    const backupAbs = `${curAbs}.${process.pid}.${crypto.randomUUID()}.bak`;
    await fsp.copyFile(curAbs, backupAbs);

    try {
      await fsp.writeFile(nextAbs, outBuf);
      if (nextFile !== curFile) {
        await fsp.unlink(curAbs);
        manifest.delete(curFile);
        remapDependentThumbnails(manifest, curFile, nextFile);
      }
      const preservedTitle = String(prevMeta.title || '').trim() || inferTitleFromRelPath(curFile);
      manifest.set(nextFile, {
        ...prevMeta,
        file: nextFile,
        title: preservedTitle,
        alt: String(prevMeta.alt || '').trim() || preservedTitle,
        publishedAt: effectiveDate,
        description: String(prevMeta.description || '').trim(),
        hidden: Boolean(prevMeta.hidden),
      });
      const filesSet = new Set(collectArtworkFilesSync(dir));
      await writeGalleryManifest(dir, manifest, filesSet);
      await fsp.unlink(backupAbs).catch(() => {});
    } catch (err) {
      if (nextFile !== curFile) await fsp.unlink(nextAbs).catch(() => {});
      await fsp.rename(backupAbs, curAbs).catch(() => {});
      throw err;
    }

    const all = await listArtworks(config);
    return {
      artwork: all.find((a) => a.file === nextFile),
      artworks: all,
    };
  });
}

export function updateArtworkMetadata(
  config,
  { file, nextFile = '', title, alt, publishedAt, description, hidden }
) {
  return withArtworkLock(async () => {
    const { normalized: curFile, abs: curAbs, dir } = resolveArtworkFilePath(config, file);
    if (!fs.existsSync(curAbs)) {
      const err = new Error(`画廊作品不存在: ${curFile}`);
      err.statusCode = 404;
      throw err;
    }

    if (publishedAt !== undefined && publishedAt !== '' && !isValidIsoDate(publishedAt)) {
      const err = new Error(`日期格式必须为 YYYY-MM-DD: ${publishedAt}`);
      err.statusCode = 400;
      throw err;
    }

    const manifest = await readGalleryManifest(dir);

    let targetFile = curFile;
    let targetAbs = curAbs;
    if (nextFile && normalizeArtworkRelativePath(nextFile) !== curFile) {
      const candidate = normalizeArtworkRelativePath(nextFile);
      if (!SUPPORTED_ARTWORK_EXTS.has(path.extname(candidate).toLowerCase())) {
        const err = new Error(`不支持的作品图片后缀: ${candidate}`);
        err.statusCode = 400;
        throw err;
      }
      const resolvedNext = resolveArtworkFilePath(config, candidate);
      if (fs.existsSync(resolvedNext.abs)) {
        const err = new Error(`目标文件名已存在: ${candidate}`);
        err.statusCode = 409;
        throw err;
      }
      targetFile = candidate;
      targetAbs = resolvedNext.abs;
    }

    if (targetFile !== curFile) {
      await fsp.mkdir(path.dirname(targetAbs), { recursive: true });
      await fsp.rename(curAbs, targetAbs);
    }

    try {
      const prev = manifest.get(curFile) || {};
      if (targetFile !== curFile) {
        manifest.delete(curFile);
        remapDependentThumbnails(manifest, curFile, targetFile);
      }

      const effectiveDate =
        (publishedAt && isValidIsoDate(publishedAt) ? publishedAt : '') ||
        prev.publishedAt ||
        inferDateFromRelPath(targetFile) ||
        new Date().toISOString().slice(0, 10);

      manifest.set(targetFile, {
        ...prev,
        file: targetFile,
        title: title !== undefined ? String(title).trim() : prev.title,
        alt: alt !== undefined ? String(alt).trim() : prev.alt,
        publishedAt: effectiveDate,
        description: description !== undefined ? String(description).trim() : prev.description,
        hidden: hidden !== undefined ? Boolean(hidden) : Boolean(prev.hidden),
      });

      const filesSet = new Set(collectArtworkFilesSync(dir));
      await writeGalleryManifest(dir, manifest, filesSet);
    } catch (err) {
      if (targetFile !== curFile) {
        await fsp.rename(targetAbs, curAbs).catch(() => {});
      }
      throw err;
    }

    const all = await listArtworks(config);
    return {
      artwork: all.find((a) => a.file === targetFile),
      artworks: all,
    };
  });
}

export function deleteArtwork(config, { file }) {
  return withArtworkLock(async () => {
    const { normalized: curFile, abs: curAbs, dir } = resolveArtworkFilePath(config, file);
    const manifest = await readGalleryManifest(dir);

    let backupAbs = '';
    if (fs.existsSync(curAbs)) {
      backupAbs = `${curAbs}.${process.pid}.${crypto.randomUUID()}.bak`;
      await fsp.rename(curAbs, backupAbs);
    }

    try {
      manifest.delete(curFile);
      remapDependentThumbnails(manifest, curFile, '');
      const filesSet = new Set(collectArtworkFilesSync(dir));
      await writeGalleryManifest(dir, manifest, filesSet);
      if (backupAbs) await fsp.unlink(backupAbs).catch(() => {});
    } catch (err) {
      if (backupAbs) await fsp.rename(backupAbs, curAbs).catch(() => {});
      throw err;
    }

    return { deleted: curFile, artworks: await listArtworks(config) };
  });
}
