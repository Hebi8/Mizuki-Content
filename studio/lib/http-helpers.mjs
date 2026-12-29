import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const MAX_JSON_BYTES = 8 * 1024 * 1024;
export const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;

export const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
};

export function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

export function parseCookieToken(cookieHeader) {
  const raw = String(cookieHeader || '');
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    if (k === 'studio_token') {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return '';
}

export function buildAuthCookieHeader(token) {
  if (!token) {
    return 'studio_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict';
  }
  return `studio_token=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict`;
}

export function verifyStudioToken(expectedToken, req) {
  if (!expectedToken) return true;
  const authHeader = String(req.headers.authorization || '').trim();
  let candidate = '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    candidate = authHeader.slice(7).trim();
  } else if (req.headers['x-studio-token']) {
    candidate = String(req.headers['x-studio-token']).trim();
  } else if (req.headers.cookie) {
    candidate = parseCookieToken(req.headers.cookie);
  }
  if (!candidate) return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function decodeHeaderValue(rawValue, headerName, defaultValue = '') {
  if (rawValue === undefined || rawValue === null || String(rawValue) === '') {
    return defaultValue;
  }
  const text = String(rawValue);
  try {
    return decodeURIComponent(text);
  } catch {
    const err = new Error(`请求头 ${headerName} 包含非法的 URL 编码。`);
    err.statusCode = 400;
    err.code = 'INVALID_HEADER_ENCODING';
    throw err;
  }
}

export async function readRawBody(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error(`Request body exceeds ${maxBytes} bytes limit.`);
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJsonBody(req) {
  const buf = await readRawBody(req, MAX_JSON_BYTES);
  if (buf.length === 0) return {};
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch (error) {
    const err = new Error(`Invalid JSON payload: ${error.message}`);
    err.statusCode = 400;
    throw err;
  }
}

function isWithinRealRoot(realTarget, realRoot) {
  return realTarget === realRoot || realTarget.startsWith(`${realRoot}${path.sep}`);
}

export async function serveSafeStaticFile(res, rootDir, relativeUrlPath) {
  let decoded = '';
  try {
    decoded = decodeURIComponent(relativeUrlPath).replace(/^\/+/, '');
  } catch {
    sendJson(res, 400, { error: 'Malformed URI path' });
    return;
  }
  const resolved = path.resolve(rootDir, decoded || 'index.html');
  const normalizedRoot = path.resolve(rootDir);
  if (resolved !== normalizedRoot && !resolved.startsWith(`${normalizedRoot}${path.sep}`)) {
    sendJson(res, 403, { error: 'Forbidden path' });
    return;
  }
  try {
    const realRoot = await fs.realpath(normalizedRoot);
    const realTarget = await fs.realpath(resolved);
    if (!isWithinRealRoot(realTarget, realRoot)) {
      sendJson(res, 403, { error: 'Forbidden path' });
      return;
    }
    const stat = await fs.stat(realTarget);
    let targetFile = realTarget;
    if (stat.isDirectory()) {
      const indexCandidate = path.join(realTarget, 'index.html');
      const realIndex = await fs.realpath(indexCandidate);
      if (!isWithinRealRoot(realIndex, realRoot)) {
        sendJson(res, 403, { error: 'Forbidden path' });
        return;
      }
      targetFile = realIndex;
    }
    const data = await fs.readFile(targetFile);
    const ext = path.extname(targetFile).toLowerCase();
    res.writeHead(200, {
      'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      sendJson(res, 404, { error: 'Not found' });
      return;
    }
    throw error;
  }
}

export function ensureUniqueIsoTimestamp(preferredDate, existingItems) {
  const used = new Set((existingItems || []).map((item) => String(item.date || '')));
  let baseMs = preferredDate ? Date.parse(preferredDate) : Date.now();
  if (Number.isNaN(baseMs)) baseMs = Date.now();
  let candidate =
    preferredDate && !used.has(preferredDate)
      ? String(preferredDate)
      : new Date(baseMs).toISOString();
  while (used.has(candidate)) {
    baseMs += 1;
    candidate = new Date(baseMs).toISOString();
  }
  return candidate;
}
