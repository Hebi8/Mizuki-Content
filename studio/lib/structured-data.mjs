import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

let structuredDataLock = Promise.resolve();
export function withStructuredDataLock(fn) {
  const next = structuredDataLock.then(fn, fn);
  structuredDataLock = next.catch(() => {});
  return next;
}

export function buildStructuredRecordIdentity(kind, item, fallbackIdx = 0) {
  if (kind === 'diary') {
    return `diary:${item.date || fallbackIdx}`;
  }
  return `project:${item.id || item.title || fallbackIdx}`;
}

export function extractStructuredTranslatableFields(kind, item) {
  if (kind === 'diary') {
    return { content: normalizeDiaryPlainText(item.content || '') };
  }
  return {
    title: String(item.title || ''),
    description: String(item.description || ''),
  };
}

export function hashStructuredFields(kind, fields) {
  return crypto.createHash('sha256').update(JSON.stringify({ kind, fields })).digest('hex');
}

function escapeTsString(value) {
  return JSON.stringify(String(value ?? ''));
}

function serializeTsStringArray(values, indent = '\t\t\t') {
  if (!Array.isArray(values) || values.length === 0) return '[]';
  if (values.length <= 2 && values.every((value) => String(value).length < 60)) {
    return `[${values.map((value) => escapeTsString(value)).join(', ')}]`;
  }
  const closingIndent = indent.slice(0, -1) || '';
  return `[\n${values.map((value) => `${indent}${escapeTsString(value)},`).join('\n')}\n${closingIndent}]`;
}

function findTsArrayEnd(source, arrayStart) {
  let bracketDepth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let index = arrayStart; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];

    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === quote) {
        quote = '';
      }
      continue;
    }

    if (char === '/' && next === '/') {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      continue;
    }
    if (char === '[') {
      bracketDepth += 1;
      continue;
    }
    if (char === ']') {
      bracketDepth -= 1;
      if (bracketDepth === 0) {
        return index + 1;
      }
    }
  }

  throw new Error('Failed to locate the end of the target TS data array.');
}

function extractTsArrayLiteral(fileContent, declarationPattern) {
  const source = String(fileContent || '');
  const match = source.match(declarationPattern);
  if (!match || !match[1]) {
    throw new Error('Failed to locate target array declaration in TS data file.');
  }
  const arrayStart = match.index + match[1].length;
  if (source[arrayStart] !== '[') {
    throw new Error('Target TS data declaration does not start with an array literal.');
  }
  return source.slice(arrayStart, findTsArrayEnd(source, arrayStart));
}

function replaceTsArrayLiteral(fileContent, declarationPattern, newArrayLiteral) {
  const match = fileContent.match(declarationPattern);
  if (!match || !match[1]) {
    throw new Error('Failed to locate target array declaration in TS data file.');
  }
  const arrayStart = match.index + match[1].length;
  if (fileContent[arrayStart] !== '[') {
    throw new Error('Target TS data declaration does not start with an array literal.');
  }
  const arrayEnd = findTsArrayEnd(fileContent, arrayStart);
  let replacementEnd = arrayEnd;
  while (/\s/.test(fileContent[replacementEnd] || '')) {
    replacementEnd += 1;
  }
  if (fileContent[replacementEnd] === ';') {
    replacementEnd += 1;
  }
  return `${fileContent.slice(0, arrayStart)}${newArrayLiteral};${fileContent.slice(replacementEnd)}`;
}

function tsArrayLiteralToJson(arrayLiteral) {
  let withoutComments = '';
  let quote = '';
  let escaped = false;

  for (let i = 0; i < arrayLiteral.length; i += 1) {
    const ch = arrayLiteral[i];
    const next = arrayLiteral[i + 1];

    if (quote) {
      if (quote === "'") {
        if (escaped) {
          if (ch === "'") {
            withoutComments += "'";
          } else {
            withoutComments += `\\${ch}`;
          }
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === "'") {
          withoutComments += '"';
          quote = '';
        } else if (ch === '"') {
          withoutComments += '\\"';
        } else {
          withoutComments += ch;
        }
      } else {
        withoutComments += ch;
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === quote) {
          quote = '';
        }
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < arrayLiteral.length && arrayLiteral[i] !== '\n') i += 1;
      withoutComments += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < arrayLiteral.length && !(arrayLiteral[i] === '*' && arrayLiteral[i + 1] === '/')) {
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === "'") {
      quote = "'";
      withoutComments += '"';
      continue;
    }
    if (ch === '"') {
      quote = '"';
      withoutComments += '"';
      continue;
    }
    withoutComments += ch;
  }

  let keyQuoted = '';
  quote = '';
  escaped = false;
  for (let i = 0; i < withoutComments.length; i += 1) {
    const ch = withoutComments[i];
    if (quote) {
      keyQuoted += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"') {
      quote = '"';
      keyQuoted += ch;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      let end = i + 1;
      while (end < withoutComments.length && /[A-Za-z0-9_$]/.test(withoutComments[end])) {
        end += 1;
      }
      const ident = withoutComments.slice(i, end);
      let ws = end;
      while (ws < withoutComments.length && /\s/.test(withoutComments[ws])) ws += 1;
      if (withoutComments[ws] === ':') {
        keyQuoted += `"${ident}"`;
        i = end - 1;
        continue;
      }
      keyQuoted += ident;
      i = end - 1;
      continue;
    }
    if (ch === ',') {
      let ws = i + 1;
      while (ws < withoutComments.length && /\s/.test(withoutComments[ws])) ws += 1;
      if (withoutComments[ws] === '}' || withoutComments[ws] === ']') {
        continue;
      }
    }
    keyQuoted += ch;
  }

  return JSON.parse(keyQuoted);
}

export function normalizeDiaryPlainText(value) {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function serializeTranslations(translations, fieldNames, { requiredFields = [] } = {}) {
  const entries = Object.entries(translations || {}).filter(([, value]) => value);
  if (entries.length === 0) return [];

  const lines = ['\t\ttranslations: {'];
  for (const [language, translation] of entries) {
    const hasAllRequired = requiredFields.every(
      (reqField) =>
        typeof translation[reqField] === 'string' && translation[reqField].trim() !== ''
    );
    if (!hasAllRequired) continue;

    const presentFields = fieldNames.filter(
      (fieldName) =>
        typeof translation[fieldName] === 'string' && translation[fieldName].trim() !== ''
    );
    if (presentFields.length === 0) continue;
    lines.push(`\t\t\t${escapeTsString(language)}: {`);
    for (const fieldName of presentFields) {
      lines.push(`\t\t\t\t${fieldName}: ${escapeTsString(translation[fieldName])},`);
    }
    lines.push('\t\t\t},');
  }
  lines.push('\t\t},');
  return lines.length > 2 ? lines : [];
}

function serializeDiaryArray(items) {
  const lines = ['['];
  for (const item of items) {
    lines.push('\t{');
    lines.push(`\t\tid: ${Number(item.id)},`);
    lines.push(`\t\tcontent: ${escapeTsString(normalizeDiaryPlainText(item.content))},`);
    if (item.lang) lines.push(`\t\tlang: ${escapeTsString(item.lang)},`);
    const normalizedTranslations = Object.fromEntries(
      Object.entries(item.translations || {}).map(([language, translation]) => [
        language,
        {
          ...translation,
          content: normalizeDiaryPlainText(translation?.content),
        },
      ])
    );
    lines.push(
      ...serializeTranslations(normalizedTranslations, ['content', 'location', 'mood'], {
        requiredFields: ['content'],
      })
    );
    lines.push(`\t\tdate: ${escapeTsString(item.date)},`);
    if (Array.isArray(item.images) && item.images.length > 0) {
      lines.push(`\t\timages: ${serializeTsStringArray(item.images)},`);
    }
    if (item.location) lines.push(`\t\tlocation: ${escapeTsString(item.location)},`);
    if (item.mood) lines.push(`\t\tmood: ${escapeTsString(item.mood)},`);
    if (Array.isArray(item.tags) && item.tags.length > 0) {
      lines.push(`\t\ttags: ${serializeTsStringArray(item.tags)},`);
    }
    lines.push('\t},');
  }
  lines.push(']');
  return lines.join('\n');
}

function serializeProjectsArray(items) {
  const lines = ['['];
  for (const item of items) {
    lines.push('\t{');
    lines.push(`\t\tid: ${escapeTsString(item.id)},`);
    lines.push(`\t\ttitle: ${escapeTsString(item.title)},`);
    lines.push(`\t\tdescription: ${escapeTsString(item.description)},`);
    if (item.lang) lines.push(`\t\tlang: ${escapeTsString(item.lang)},`);
    lines.push(
      ...serializeTranslations(item.translations, ['title', 'description'], {
        requiredFields: ['title', 'description'],
      })
    );
    lines.push(`\t\timage: ${escapeTsString(item.image || '')},`);
    lines.push(`\t\tcategory: ${escapeTsString(item.category || 'other')},`);
    lines.push(`\t\ttechStack: ${serializeTsStringArray(item.techStack || [])},`);
    lines.push(`\t\tstatus: ${escapeTsString(item.status || 'in-progress')},`);
    if (item.liveDemo) lines.push(`\t\tliveDemo: ${escapeTsString(item.liveDemo)},`);
    if (item.sourceCode) lines.push(`\t\tsourceCode: ${escapeTsString(item.sourceCode)},`);
    if (item.visitUrl) lines.push(`\t\tvisitUrl: ${escapeTsString(item.visitUrl)},`);
    lines.push(`\t\tstartDate: ${escapeTsString(item.startDate || '')},`);
    if (item.endDate) lines.push(`\t\tendDate: ${escapeTsString(item.endDate)},`);
    if (typeof item.featured === 'boolean') {
      lines.push(`\t\tfeatured: ${item.featured ? 'true' : 'false'},`);
    }
    if (Array.isArray(item.tags) && item.tags.length > 0) {
      lines.push(`\t\ttags: ${serializeTsStringArray(item.tags)},`);
    }
    lines.push('\t},');
  }
  lines.push(']');
  return lines.join('\n');
}

function serializeFriendsArray(items) {
  const lines = ['['];
  for (const item of items) {
    lines.push('\t{');
    lines.push(`\t\tid: ${Number(item.id)},`);
    lines.push(`\t\ttitle: ${escapeTsString(item.title)},`);
    lines.push(`\t\timgurl: ${escapeTsString(item.imgurl || '')},`);
    lines.push(`\t\tdesc: ${escapeTsString(item.desc || '')},`);
    lines.push(`\t\tsiteurl: ${escapeTsString(item.siteurl || '')},`);
    lines.push(`\t\ttags: ${serializeTsStringArray(item.tags || [])},`);
    lines.push('\t},');
  }
  lines.push(']');
  return lines.join('\n');
}

const DIARY_DECL = /(const diaryData:\s*DiaryItem\[\]\s*=\s*)/;
const PROJECTS_DECL = /(export const projectsData:\s*Project\[\]\s*=\s*)/;
const FRIENDS_DECL = /(export const friendsData:\s*FriendItem\[\]\s*=\s*)/;

export function parseDiaryTs(content) {
  return tsArrayLiteralToJson(extractTsArrayLiteral(content, DIARY_DECL));
}

export function renderDiaryTs(content, items) {
  const sorted = [...items]
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .map((item, idx) => ({ ...item, id: idx + 1 }));
  return replaceTsArrayLiteral(content, DIARY_DECL, serializeDiaryArray(sorted));
}

export function parseProjectsTs(content) {
  return tsArrayLiteralToJson(extractTsArrayLiteral(content, PROJECTS_DECL));
}

export function renderProjectsTs(content, items) {
  return replaceTsArrayLiteral(content, PROJECTS_DECL, serializeProjectsArray(items));
}

export function parseFriendsTs(content) {
  return tsArrayLiteralToJson(extractTsArrayLiteral(content, FRIENDS_DECL));
}

export function renderFriendsTs(content, items) {
  const numbered = items.map((item, idx) => ({ ...item, id: idx + 1 }));
  return replaceTsArrayLiteral(content, FRIENDS_DECL, serializeFriendsArray(numbered));
}

async function atomicWriteFile(filePath, content) {
  const tempPath = `${filePath}.tmp-${process.pid}-${crypto.randomUUID()}`;
  await fs.writeFile(tempPath, content, 'utf8');
  await fs.rename(tempPath, filePath);
}

function canonicalizeJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalizeJson).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(value[k])}`).join(',')}}`;
}

async function seedStructuredTranslationCacheBeforeWrite(config, kind, previousItems) {
  if (kind !== 'diary' && kind !== 'projects') return;
  let cache = {};
  try {
    cache = JSON.parse(await fs.readFile(config.dataTranslationCachePath, 'utf8'));
  } catch {
    cache = {};
  }
  const entries =
    cache && typeof cache.entries === 'object' && !Array.isArray(cache.entries)
      ? { ...cache.entries }
      : {};
  let mutated = false;

  for (let i = 0; i < previousItems.length; i += 1) {
    const prev = previousItems[i];
    const key = buildStructuredRecordIdentity(kind, prev, i);
    if (entries[key]) continue;
    if (!prev.translations || Object.keys(prev.translations).length === 0) continue;
    const fields = extractStructuredTranslatableFields(kind, prev);
    entries[key] = {
      kind,
      sourceHash: hashStructuredFields(kind, fields),
      translations: prev.translations,
    };
    mutated = true;
  }

  if (mutated) {
    const nextCache = {
      version: 2,
      sourceLanguage: cache.sourceLanguage || 'zh_CN',
      translationRevision: cache.translationRevision || 'studio-structured-v1',
      targetLanguages: cache.targetLanguages || ['en', 'ja'],
      entries,
    };
    await fs.mkdir(path.dirname(config.dataTranslationCachePath), { recursive: true });
    await atomicWriteFile(
      config.dataTranslationCachePath,
      `${JSON.stringify(nextCache, null, 2)}\n`
    );
  }
}

// Reconcile incoming items against on-disk previous items by identity (never colliding distinct records that share translated text)
function reconcileStructuredItemsOnWrite(kind, previousItems, incomingItems) {
  const prevEntries = previousItems.map((item, idx) => ({
    key: buildStructuredRecordIdentity(kind, item, idx),
    item,
    hash: hashStructuredFields(kind, extractStructuredTranslatableFields(kind, item)),
  }));
  const prevByKey = new Map(prevEntries.map((entry) => [entry.key, entry]));

  const claimedPrevKeys = new Set();
  for (let idx = 0; idx < incomingItems.length; idx += 1) {
    const raw = incomingItems[idx] || {};
    const directKey =
      kind === 'projects' && raw._prevId
        ? `project:${raw._prevId}`
        : buildStructuredRecordIdentity(kind, raw, idx);
    if (prevByKey.has(directKey)) {
      claimedPrevKeys.add(directKey);
    }
  }

  // Unclaimed previous records (e.g. direct API rename where `_prevId` wasn't passed)
  const unclaimedPrev = prevEntries.filter((entry) => !claimedPrevKeys.has(entry.key));

  return incomingItems.map((rawItem, idx) => {
    const { _prevId, ...it } = rawItem || {};
    const currentKey = buildStructuredRecordIdentity(kind, it, idx);
    const explicitLookupKey = kind === 'projects' && _prevId ? `project:${_prevId}` : currentKey;
    let matchedPrev = prevByKey.get(explicitLookupKey) || null;

    // If not matched by ID/key (renamed directly in-memory) and carries identical inline translations to an unclaimed previous record, pair them
    if (!matchedPrev && it.translations && unclaimedPrev.length > 0) {
      const itTransJson = canonicalizeJson(it.translations);
      const unclaimedIdx = unclaimedPrev.findIndex(
        (cand) =>
          cand.item.translations && canonicalizeJson(cand.item.translations) === itTransJson
      );
      if (unclaimedIdx >= 0) {
        matchedPrev = unclaimedPrev.splice(unclaimedIdx, 1)[0];
      }
    }

    const cleanTranslationObj = (transObj) => {
      if (!transObj || typeof transObj !== 'object') return undefined;
      const out = {};
      for (const [lk, lv] of Object.entries(transObj)) {
        if (lv && typeof lv === 'object') out[lk] = lv;
      }
      return Object.keys(out).length > 0 ? out : undefined;
    };

    const newHash = hashStructuredFields(kind, extractStructuredTranslatableFields(kind, it));

    if (matchedPrev) {
      if (matchedPrev.hash !== newHash) {
        // Source Chinese fields changed: drop any locale whose incoming translation merely echoed the previous disk value;
        // retain ONLY locales whose translation was simultaneously edited to a new value in this write.
        const cleanedIncoming = cleanTranslationObj(it.translations);
        const prevTrans = matchedPrev.item.translations || {};
        const freshlyEditedLocales = {};
        if (cleanedIncoming) {
          for (const [lk, lv] of Object.entries(cleanedIncoming)) {
            if (canonicalizeJson(lv) !== canonicalizeJson(prevTrans[lk])) {
              freshlyEditedLocales[lk] = lv;
            }
          }
        }
        const { translations: _rawT, ...rest } = it;
        return Object.keys(freshlyEditedLocales).length > 0
          ? { ...rest, translations: freshlyEditedLocales }
          : rest;
      }

      // Source Chinese fields unchanged: merge existing translations by locale and delete only explicit `null` entries!
      const mergedTrans = { ...(matchedPrev.item.translations || {}) };
      if (it.translations && typeof it.translations === 'object') {
        for (const [lk, lv] of Object.entries(it.translations)) {
          if (lv === null) {
            delete mergedTrans[lk];
          } else if (lv && typeof lv === 'object') {
            mergedTrans[lk] = lv;
          }
        }
      }
      const { translations: _rawT, ...rest } = it;
      const finalTrans = cleanTranslationObj(mergedTrans);
      return {
        ...rest,
        ...(it.lang || matchedPrev.item.lang ? { lang: it.lang || matchedPrev.item.lang } : {}),
        ...(finalTrans ? { translations: finalTrans } : {}),
      };
    }

    const cleaned = cleanTranslationObj(it.translations);
    const { translations: _rawT, ...rest } = it;
    return cleaned ? { ...rest, translations: cleaned } : rest;
  });
}

export async function readStructuredDataUnlocked(config, kind) {
  if (kind === 'diary') {
    const raw = await fs.readFile(path.join(config.dataDir, 'diary.ts'), 'utf8');
    return parseDiaryTs(raw);
  }
  if (kind === 'projects') {
    const raw = await fs.readFile(path.join(config.dataDir, 'projects.ts'), 'utf8');
    return parseProjectsTs(raw);
  }
  if (kind === 'friends') {
    const raw = await fs.readFile(path.join(config.dataDir, 'friends.ts'), 'utf8');
    return parseFriendsTs(raw);
  }
  throw new Error(`Unsupported structured data kind: ${kind}`);
}

export async function readStructuredData(config, kind) {
  return readStructuredDataUnlocked(config, kind);
}

async function syncStructuredTranslationCacheAfterWrite(config, kind, incomingRawItems, reconciledItems) {
  if ((kind !== 'diary' && kind !== 'projects') || !config?.dataTranslationCachePath) return;
  let cache = null;
  const cacheExists = await fs
    .stat(config.dataTranslationCachePath)
    .then(() => true)
    .catch(() => false);
  if (cacheExists) {
    try {
      cache = JSON.parse(await fs.readFile(config.dataTranslationCachePath, 'utf8'));
    } catch {
      cache = {};
    }
  }
  const hasAnyInline = reconciledItems.some(
    (it) => it?.translations && Object.keys(it.translations).length > 0
  );
  if (!cacheExists && !hasAnyInline) return;

  const entries =
    cache && typeof cache.entries === 'object' && !Array.isArray(cache.entries)
      ? { ...cache.entries }
      : {};
  let mutated = false;

  // Remove old renamed project keys so stale legacy entries do not shadow renamed records
  if (kind === 'projects') {
    for (const raw of incomingRawItems) {
      if (raw?._prevId && raw.id && raw._prevId !== raw.id) {
        const oldKey = `project:${raw._prevId}`;
        if (entries[oldKey]) {
          delete entries[oldKey];
          mutated = true;
        }
      }
    }
  }

  for (let i = 0; i < reconciledItems.length; i += 1) {
    const item = reconciledItems[i];
    const key = buildStructuredRecordIdentity(kind, item, i);
    const fields = extractStructuredTranslatableFields(kind, item);
    const sourceHash = hashStructuredFields(kind, fields);
    const nextTrans =
      item.translations && Object.keys(item.translations).length > 0 ? item.translations : null;

    if (nextTrans) {
      const nextEntry = { kind, sourceHash, translations: nextTrans };
      if (canonicalizeJson(entries[key]) !== canonicalizeJson(nextEntry)) {
        entries[key] = nextEntry;
        mutated = true;
      }
    } else if (entries[key]) {
      delete entries[key];
      mutated = true;
    }

    // Keep any legacy hash-matched entries for the same (kind, sourceHash) consistent with manual edits/clears
    for (const [ek, ev] of Object.entries(entries)) {
      if (ek !== key && ev?.kind === kind && ev?.sourceHash === sourceHash) {
        if (nextTrans) {
          if (canonicalizeJson(ev.translations) !== canonicalizeJson(nextTrans)) {
            entries[ek] = { ...ev, translations: nextTrans };
            mutated = true;
          }
        } else {
          delete entries[ek];
          mutated = true;
        }
      }
    }
  }

  if (mutated) {
    const nextCache = {
      version: 2,
      sourceLanguage: cache?.sourceLanguage || 'zh_CN',
      translationRevision: cache?.translationRevision || 'studio-structured-v1',
      targetLanguages: cache?.targetLanguages || ['en', 'ja'],
      entries,
    };
    await fs.mkdir(path.dirname(config.dataTranslationCachePath), { recursive: true });
    await atomicWriteFile(
      config.dataTranslationCachePath,
      `${JSON.stringify(nextCache, null, 2)}
`
    );
  }
}

export async function writeStructuredDataUnlocked(config, kind, items) {
  if (!Array.isArray(items)) {
    throw new Error(`Expected array for ${kind} items.`);
  }
  if (kind === 'diary') {
    const filePath = path.join(config.dataDir, 'diary.ts');
    const raw = await fs.readFile(filePath, 'utf8');
    const previous = parseDiaryTs(raw);
    await seedStructuredTranslationCacheBeforeWrite(config, 'diary', previous);
    const reconciled = reconcileStructuredItemsOnWrite('diary', previous, items);
    const next = renderDiaryTs(raw, reconciled);
    await atomicWriteFile(filePath, next);
    const parsedNext = parseDiaryTs(next);
    await syncStructuredTranslationCacheAfterWrite(config, 'diary', items, parsedNext);
    return parsedNext;
  }
  if (kind === 'projects') {
    const filePath = path.join(config.dataDir, 'projects.ts');
    const raw = await fs.readFile(filePath, 'utf8');
    const previous = parseProjectsTs(raw);
    await seedStructuredTranslationCacheBeforeWrite(config, 'projects', previous);
    const reconciled = reconcileStructuredItemsOnWrite('projects', previous, items);
    const next = renderProjectsTs(raw, reconciled);
    await atomicWriteFile(filePath, next);
    const parsedNext = parseProjectsTs(next);
    await syncStructuredTranslationCacheAfterWrite(config, 'projects', items, parsedNext);
    return parsedNext;
  }
  if (kind === 'friends') {
    const filePath = path.join(config.dataDir, 'friends.ts');
    const raw = await fs.readFile(filePath, 'utf8');
    const next = renderFriendsTs(raw, items);
    await atomicWriteFile(filePath, next);
    return parseFriendsTs(next);
  }
  throw new Error(`Unsupported structured data kind: ${kind}`);
}

export function writeStructuredData(config, kind, items) {
  return withStructuredDataLock(() => writeStructuredDataUnlocked(config, kind, items));
}

export function mutateStructuredData(config, kind, mutatorFn) {
  return withStructuredDataLock(async () => {
    const current = await readStructuredDataUnlocked(config, kind);
    const nextItems = await mutatorFn(current);
    return writeStructuredDataUnlocked(config, kind, nextItems);
  });
}
