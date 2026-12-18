const DIRECTIVE_START_PATTERN = /^\s*:{2,}[A-Za-z][A-Za-z0-9_-]*\b/;
const DIRECTIVE_CANDIDATE_PATTERN = /^\s*:{2,}[A-Za-z][A-Za-z0-9_-]*(?:\b|=)/m;
const LINKED_ATTRIBUTE_PATTERN =
  /^(\s*:{2,}[A-Za-z][A-Za-z0-9_-]*)(?:=)?\{\s*([A-Za-z][A-Za-z0-9_-]*)\s*=\s*[“”"']?\[([^\]\n]+)\]\(([^)\n]+)\)\s*$/;
const SMART_QUOTE_PATTERN = /[“”‘’]/;
const HTTP_URL_PATTERN = /https?:\/\/[^\s"'“”<>\]\)]+/i;

export const MIZUKI_DIRECTIVE_CATALOG = [
  {
    id: 'x',
    label: 'X 帖子卡片',
    syntax: '::x{url="https://x.com/user/status/123"}',
    kind: 'leaf',
    promptLabel: '输入 X / Twitter 帖子或长文链接',
    placeholder: 'https://x.com/username/status/...',
    build: (input) => `::x{url="${String(input || '').trim()}"}`,
  },
  {
    id: 'tg',
    label: 'Telegram 卡片',
    syntax: '::tg{url="https://t.me/channel/123"}',
    kind: 'leaf',
    promptLabel: '输入公开 Telegram 频道或消息链接',
    placeholder: 'https://t.me/channel/123',
    build: (input) => `::tg{url="${String(input || '').trim()}"}`,
  },
  {
    id: 'github',
    label: 'GitHub 仓库卡',
    syntax: '::github{repo="owner/repo"}',
    kind: 'leaf',
    promptLabel: '输入 GitHub 仓库（owner/repo 或完整链接）',
    placeholder: 'Hebi8/Mizuki',
    build: (input) => {
      const repo = extractGithubRepoSlug(input) || String(input || '').trim();
      return `::github{repo="${repo}"}`;
    },
  },
  {
    id: 'site',
    label: '网页链接卡片',
    syntax: '::site{url="https://example.com"}',
    kind: 'leaf',
    promptLabel: '输入网页 URL',
    placeholder: 'https://example.com/article',
    build: (input) => `::site{url="${String(input || '').trim()}"}`,
  },
  {
    id: 'grid',
    label: '多图网格 :::grid',
    syntax: ':::grid{columns="3" aspect="16 / 10" fit="cover"}\n![描述](图片URL)\n:::',
    kind: 'container',
    build: () => ':::grid{columns="3" aspect="16 / 10" fit="cover"}\n![]()\n:::',
  },
  {
    id: 'note',
    label: '提示块 :::note',
    syntax: ':::note[补充说明]\n内容\n:::',
    kind: 'container',
    build: (title) => `:::note${title ? `[${title}]` : ''}\n在这里填写说明内容\n:::`,
  },
  {
    id: 'tip',
    label: '技巧块 :::tip',
    syntax: ':::tip[实用技巧]\n内容\n:::',
    kind: 'container',
    build: (title) => `:::tip${title ? `[${title}]` : ''}\n在这里填写技巧建议\n:::`,
  },
  {
    id: 'important',
    label: '重点块 :::important',
    syntax: ':::important[关键前提]\n内容\n:::',
    kind: 'container',
    build: (title) => `:::important${title ? `[${title}]` : ''}\n在这里填写关键信息\n:::`,
  },
  {
    id: 'warning',
    label: '警告块 :::warning',
    syntax: ':::warning[踩坑提醒]\n内容\n:::',
    kind: 'container',
    build: (title) => `:::warning${title ? `[${title}]` : ''}\n在这里填写注意事项\n:::`,
  },
  {
    id: 'caution',
    label: '高危块 :::caution',
    syntax: ':::caution[不可逆操作]\n内容\n:::',
    kind: 'container',
    build: (title) => `:::caution${title ? `[${title}]` : ''}\n在这里填写风险提示\n:::`,
  },
];

function replaceSmartQuotes(value) {
  return String(value || '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'");
}

function findDirectiveAttributeBodySpan(line) {
  const directiveMatch = String(line || '').match(DIRECTIVE_START_PATTERN);
  if (!directiveMatch) return null;

  const openIndex = line.indexOf('{', directiveMatch[0].length);
  if (openIndex < 0) return null;

  let quote = '';
  let escaped = false;

  for (let index = openIndex + 1; index < line.length; index += 1) {
    const char = line[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '}') {
      return { start: openIndex + 1, end: index };
    }
  }
  return null;
}

function safeDecodeUriComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function extractHttpUrl(value) {
  const directMatch = String(value || '').match(HTTP_URL_PATTERN);
  if (directMatch) return directMatch[0];
  const decoded = safeDecodeUriComponent(String(value || ''));
  const decodedMatch = decoded.match(HTTP_URL_PATTERN);
  return decodedMatch ? decodedMatch[0] : '';
}

function normalizeDirectiveOuterBraces(line) {
  const directiveMatch = String(line || '').match(DIRECTIVE_START_PATTERN);
  if (!directiveMatch) return line;
  const prefixEnd = directiveMatch[0].length;
  const suffix = line.slice(prefixEnd);
  const openMatch = suffix.match(/^(?:=)?\\?\{/);
  if (!openMatch) return line;
  const normalizedSuffix = `{${suffix.slice(openMatch[0].length)}`.replace(/\\\}(\s*)$/, '}$1');
  return `${line.slice(0, prefixEnd)}${normalizedSuffix}`;
}

function normalizeLinkedDirectiveLine(line) {
  const match = String(line || '').match(LINKED_ATTRIBUTE_PATTERN);
  if (!match) return line;
  const [, directiveName, attributeName, linkText, linkTarget] = match;
  const url = extractHttpUrl(linkText) || extractHttpUrl(linkTarget);
  if (!url) return line;
  return `${directiveName}{${attributeName}="${url}"}`;
}

function normalizeDirectiveLine(line) {
  const braceNormalized = normalizeDirectiveOuterBraces(line);
  const linkedDirective = normalizeLinkedDirectiveLine(braceNormalized);
  if (linkedDirective !== braceNormalized) return linkedDirective;
  if (!SMART_QUOTE_PATTERN.test(braceNormalized)) return braceNormalized;

  const span = findDirectiveAttributeBodySpan(braceNormalized);
  if (!span) return braceNormalized;

  const before = braceNormalized.slice(0, span.start);
  const body = braceNormalized.slice(span.start, span.end);
  const after = braceNormalized.slice(span.end);
  return `${before}${replaceSmartQuotes(body)}${after}`;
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

export function normalizeDirectiveAttributeQuotes(markdown) {
  const source = String(markdown || '');
  if (!DIRECTIVE_CANDIDATE_PATTERN.test(source)) {
    return source;
  }

  const chunks = source.split(/(\r?\n)/);
  let changed = false;
  let fenceState = { inFence: false, markerChar: '', markerLength: 0 };

  for (let index = 0; index < chunks.length; index += 2) {
    const line = chunks[index];
    const nextFenceState = updateFenceState(line, fenceState);
    const isFenceLine = nextFenceState !== fenceState;
    if (!fenceState.inFence && !isFenceLine) {
      const normalized = normalizeDirectiveLine(line);
      if (normalized !== line) {
        chunks[index] = normalized;
        changed = true;
      }
    }
    fenceState = nextFenceState;
  }

  return changed ? chunks.join('') : source;
}

export function extractGithubRepoSlug(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) return '';
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(text)) {
    return text.replace(/\.git$/i, '');
  }
  try {
    const parsed = new URL(text);
    if (!/^(www\.)?github\.com$/i.test(parsed.hostname)) return '';
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length !== 2) return '';
    const [owner, repo] = segments;
    const reserved = new Set([
      'features',
      'marketplace',
      'explore',
      'topics',
      'trending',
      'collections',
      'events',
      'sponsors',
      'settings',
      'orgs',
      'users',
    ]);
    if (reserved.has(owner.toLowerCase())) return '';
    return `${owner}/${repo.replace(/\.git$/i, '')}`;
  } catch {
    return '';
  }
}

function classifyStandaloneUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const segments = parsed.pathname.split('/').filter(Boolean);

    if (host === 'x.com' || host === 'twitter.com') {
      const isStatus =
        (segments.length >= 3 && segments[1] === 'status') ||
        (segments.length >= 3 && segments[0] === 'i' && ['status', 'article'].includes(segments[1])) ||
        (segments.length >= 3 && segments[1] === 'article');
      if (isStatus || segments.length === 1) {
        const cleanUrl = `https://x.com${parsed.pathname}`;
        return {
          kind: 'x',
          title: '转换为 X 卡片 ::x',
          replacement: `::x{url="${cleanUrl}"}`,
        };
      }
    }

    if (host === 't.me' || host === 'telegram.me') {
      if (segments.length >= 1 && !segments[0].startsWith('+') && segments[0] !== 'joinchat') {
        const cleanPath =
          segments[0] === 's' && segments.length >= 2
            ? `/${segments.slice(1, 3).join('/')}`
            : `/${segments.slice(0, 2).join('/')}`;
        const cleanUrl = `https://t.me${cleanPath}`;
        return {
          kind: 'tg',
          title: '转换为 Telegram 卡片 ::tg',
          replacement: `::tg{url="${cleanUrl}"}`,
        };
      }
    }

    const ghRepo = extractGithubRepoSlug(urlString);
    if (ghRepo && !parsed.search && !parsed.hash) {
      return {
        kind: 'github',
        title: `转换为 GitHub 仓库卡片 ::github (${ghRepo})`,
        replacement: `::github{repo="${ghRepo}"}`,
      };
    }

    return {
      kind: 'site',
      title: `转换为网页预览卡片 ::site (${host})`,
      replacement: `::site{url="${urlString}"}`,
    };
  } catch {
    return null;
  }
}

function extractStandaloneLineUrl(trimmedLine) {
  if (/^https?:\/\/\S+$/i.test(trimmedLine)) {
    return trimmedLine;
  }
  const sameTextLink = trimmedLine.match(/^\[(https?:\/\/[^\]\s]+)\]\((https?:\/\/[^)\s]+)\)$/i);
  if (sameTextLink && sameTextLink[1] === sameTextLink[2]) {
    return sameTextLink[2];
  }
  const angleLink = trimmedLine.match(/^<(https?:\/\/[^>\s]+)>$/i);
  if (angleLink) {
    return angleLink[1];
  }
  return '';
}

const STANDALONE_IMAGE_LINE_PATTERN = /^!\[[^\]]*\]\([^)\n]+\)\s*$/;

export function analyzeMizukiDirectives(markdown) {
  const source = String(markdown || '');
  const lines = source.split(/\r?\n/);

  const suggestions = [];
  const warnings = [];

  let fenceState = { inFence: false, markerChar: '', markerLength: 0 };
  const containerStack = [];
  let consecutiveImages = [];

  const flushConsecutiveImages = () => {
    if (consecutiveImages.length >= 2) {
      const startLine = consecutiveImages[0].lineNumber;
      const endLine = consecutiveImages[consecutiveImages.length - 1].lineNumber;
      const cols = Math.min(3, consecutiveImages.length);
      const imageLines = consecutiveImages.map((item) => item.raw);
      suggestions.push({
        id: `grid:${startLine}-${endLine}`,
        kind: 'grid',
        startLine,
        endLine,
        title: `将第 ${startLine}–${endLine} 行连续 ${consecutiveImages.length} 张图片包裹为 :::grid 多图网格`,
        replacement: `:::grid{columns="${cols}" aspect="16 / 10" fit="cover"}\n${imageLines.join('\n')}\n:::`,
      });
    }
    consecutiveImages = [];
  };

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const lineNumber = idx + 1;
    const nextFenceState = updateFenceState(line, fenceState);
    const isFenceLine = nextFenceState !== fenceState;
    if (fenceState.inFence || isFenceLine) {
      flushConsecutiveImages();
      fenceState = nextFenceState;
      continue;
    }
    fenceState = nextFenceState;

    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }

    // Container directive open/close (`:::note`, `:::grid`, `:::`)
    const containerOpen = trimmed.match(/^(:{3,})([A-Za-z][A-Za-z0-9_-]*)(.*)$/);
    if (containerOpen) {
      flushConsecutiveImages();
      const [, colons, name] = containerOpen;
      containerStack.push({ name: name.toLowerCase(), colonsLength: colons.length, lineNumber });
      if (SMART_QUOTE_PATTERN.test(trimmed)) {
        warnings.push({
          lineNumber,
          message: `第 ${lineNumber} 行容器原语 :::${name} 含有中文弯引号，保存时会自动规范为英文引号。`,
        });
      }
      continue;
    }

    const containerClose = trimmed.match(/^(:{3,})\s*$/);
    if (containerClose) {
      flushConsecutiveImages();
      const colonsLength = containerClose[1].length;
      if (containerStack.length === 0) {
        warnings.push({
          lineNumber,
          message: `第 ${lineNumber} 行出现多余的闭合标记 "${trimmed}"，前面没有对应的开启容器。`,
        });
      } else {
        let matchIndex = -1;
        for (let s = containerStack.length - 1; s >= 0; s -= 1) {
          if (colonsLength >= containerStack[s].colonsLength) {
            matchIndex = s;
            break;
          }
        }
        if (matchIndex >= 0) {
          containerStack.splice(matchIndex, 1);
        } else {
          warnings.push({
            lineNumber,
            message: `第 ${lineNumber} 行闭合冒号数量不足以闭合 :::${containerStack[containerStack.length - 1].name}。`,
          });
        }
      }
      continue;
    }

    // Leaf directive validation (`::x`, `::tg`, `::telegram`, `::github`, `::site`)
    const leafMatch = trimmed.match(/^::([A-Za-z][A-Za-z0-9_-]*)(.*)$/);
    if (leafMatch && !trimmed.startsWith(':::')) {
      flushConsecutiveImages();
      const [, rawName, rest] = leafMatch;
      const name = rawName.toLowerCase();
      const normalizedLine = normalizeDirectiveLine(trimmed);
      if (SMART_QUOTE_PATTERN.test(trimmed)) {
        warnings.push({
          lineNumber,
          message: `第 ${lineNumber} 行 ::${rawName} 属性含有中文弯引号，保存时将自动修正。`,
        });
      }
      if (name === 'github') {
        const repoMatch = normalizedLine.match(/\brepo\s*=\s*["']([^"']+)["']/);
        if (!repoMatch || !extractGithubRepoSlug(repoMatch[1])) {
          warnings.push({
            lineNumber,
            message: `第 ${lineNumber} 行 ::github 缺少合法的 repo="owner/repo" 属性。`,
          });
        }
      } else if (['x', 'tg', 'telegram', 'site'].includes(name)) {
        const urlMatch = normalizedLine.match(/\burl\s*=\s*["'](https?:\/\/[^"']+)["']/i);
        if (!urlMatch) {
          warnings.push({
            lineNumber,
            message: `第 ${lineNumber} 行 ::${rawName} 缺少合法的 url="https://..." 属性（当前: ${rest || '空'}）。`,
          });
        }
      }
      continue;
    }

    const insideGrid = containerStack.some((item) => item.name === 'grid');
    if (!insideGrid && STANDALONE_IMAGE_LINE_PATTERN.test(trimmed)) {
      consecutiveImages.push({ lineNumber, raw: line });
      continue;
    }

    flushConsecutiveImages();

    const standaloneUrl = extractStandaloneLineUrl(trimmed);
    if (standaloneUrl) {
      const candidate = classifyStandaloneUrl(standaloneUrl);
      if (candidate) {
        suggestions.push({
          id: `${candidate.kind}:${lineNumber}`,
          kind: candidate.kind,
          startLine: lineNumber,
          endLine: lineNumber,
          title: `第 ${lineNumber} 行: ${candidate.title}`,
          original: line,
          replacement: candidate.replacement,
        });
      }
    }
  }

  flushConsecutiveImages();

  for (const unclosed of containerStack) {
    warnings.push({
      lineNumber: unclosed.lineNumber,
      message: `第 ${unclosed.lineNumber} 行开启的 :::${unclosed.name} 容器尚未闭合（缺少 :::）。`,
    });
  }

  return {
    suggestions,
    warnings,
    normalizedMarkdown: normalizeDirectiveAttributeQuotes(source),
  };
}

export function applyDirectiveSuggestions(markdown, suggestionIds = []) {
  const source = String(markdown || '');
  const analysis = analyzeMizukiDirectives(source);
  const idSet =
    Array.isArray(suggestionIds) && suggestionIds.length > 0
      ? new Set(suggestionIds)
      : new Set(analysis.suggestions.map((item) => item.id));

  const selected = analysis.suggestions
    .filter((item) => idSet.has(item.id))
    .sort((a, b) => b.startLine - a.startLine);

  if (selected.length === 0) {
    return normalizeDirectiveAttributeQuotes(source);
  }

  const lines = source.split(/\r?\n/);
  for (const item of selected) {
    const startIdx = item.startLine - 1;
    const deleteCount = item.endLine - item.startLine + 1;
    // Remove blank lines inside multi-line image blocks cleanly when replacing start..end
    lines.splice(startIdx, deleteCount, ...item.replacement.split('\n'));
  }

  return normalizeDirectiveAttributeQuotes(lines.join('\n'));
}
