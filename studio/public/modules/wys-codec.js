import { resolveDisplayImageUrl } from './api.js';
import { renderLatexToHtml } from './math.js';
import { escapeHtml, state } from './state.js';

/* ===================================================================
   Notion-Style Rendered WYSIWYG Builder & Per-Block Lossless Serializer
   =================================================================== */
export function buildCardInnerHtml(kind, targetVal) {
  const map = {
    x: { ico: '𝕏', name: 'X 推文卡片', badge: '::x' },
    tg: { ico: 'TG', name: 'Telegram 消息卡片', badge: '::tg' },
    github: { ico: 'GH', name: 'GitHub 仓库卡片', badge: '::github' },
    site: { ico: '↗', name: '链接引用卡片', badge: '::site' },
  };
  const info = map[kind] || map.site;
  return `
    <div class="mz-card-ico">${info.ico}</div>
    <div class="mz-card-body">
      <div class="mz-card-head"><span>${info.name}</span><span class="mz-card-badge">${info.badge}</span></div>
      <div class="mz-card-url">${escapeHtml(targetVal)}</div>
    </div>`;
}

export function hasComplexInlineConstructs(line) {
  // Raw HTML tags, autolinks <https://...>, escaped Markdown punctuation, inline images, footnotes, or leading/non-breaking whitespace
  if (/^[ \t\u00a0]/.test(line)) return true;
  if (/\\[[\]*_`$<>\\]/.test(line)) return true;
  if (/<[a-zA-Z!/][^>]*>|<https?:\/\/[^>]+>/.test(line)) return true;
  if (/!\[[^\]]*\]\([^)]+\)/.test(line) && !/^!\[[^\]]*\]\([^)]+\)$/.test(line.trim())) return true;
  if (/\[\^[^\]]+\]/.test(line)) return true;
  return false;
}

export function renderInlineToWysHtml(text) {
  const codes = [];
  let out = String(text || '').replace(/`([^`\n]+)`/g, (_, c) => {
    const idx = codes.push(`<code class="wys-inline-code">${escapeHtml(c)}</code>`) - 1;
    return `\u0000C${idx}\u0000`;
  });

  const maths = [];
  out = out.replace(/(?<!\\)\$(?!\$)([^$\n]+?)(?<!\\)\$/g, (_, tex) => {
    const idx =
      maths.push(
        `<span class="wys-math-inline" contenteditable="false" data-wys-node="math-inline" data-latex="${escapeHtml(tex)}">${renderLatexToHtml(tex, false)}</span>`
      ) - 1;
    return `\u0000M${idx}\u0000`;
  });

  const formatInlineEmphasis = (rawText) =>
    escapeHtml(rawText)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

  const links = [];
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => {
    const idx =
      links.push(
        `<a class="wys-link" href="${escapeHtml(href)}" data-wys-node="link" data-href="${escapeHtml(href)}">${formatInlineEmphasis(label)}</a>`
      ) - 1;
    return `\u0000L${idx}\u0000`;
  });

  out = formatInlineEmphasis(out);

  out = out.replace(/\u0000L(\d+)\u0000/g, (_, i) => links[Number(i)] || '');
  out = out.replace(/\u0000M(\d+)\u0000/g, (_, i) => maths[Number(i)] || '');
  out = out.replace(/\u0000C(\d+)\u0000/g, (_, i) => codes[Number(i)] || '');
  return out;
}

export function buildRichBlockPreviewHtml(rawMd, label = '结构块') {
  const trimmed = rawMd.trim();
  const lines = trimmed.split('\n');
  if (lines.length >= 2 && lines[0].includes('|') && /^\s*\|?[\s:-]+\|/.test(lines[1])) {
    const parseRow = (r) =>
      r
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim());
    const headers = parseRow(lines[0]);
    const bodyRows = lines.slice(2).filter((l) => l.trim()).map(parseRow);
    return `
      <div class="mz-card-head" style="margin-bottom:6px;">
        <span>表格（点击编辑 Markdown）</span>
        <span class="mz-card-badge">Table · ${bodyRows.length} 行</span>
      </div>
      <div style="overflow-x:auto;">
        <table class="tax-table" style="margin:0;">
          <thead><tr>${headers.map((h) => `<th>${renderInlineToWysHtml(h)}</th>`).join('')}</tr></thead>
          <tbody>${bodyRows
            .map((r) => `<tr>${r.map((c) => `<td>${renderInlineToWysHtml(c)}</td>`).join('')}</tr>`)
            .join('')}</tbody>
        </table>
      </div>`;
  }

  return `
    <div class="mz-card-head" style="margin-bottom:5px;">
      <span>${escapeHtml(label)}（点击在浮框中无损编辑）</span>
      <span class="mz-card-badge">${lines.length} 行</span>
    </div>
    <pre class="mono" style="margin:0;font-size:12px;color:var(--fg2);white-space:pre-wrap;max-height:190px;overflow:auto;">${escapeHtml(trimmed)}</pre>`;
}

export function wrapRichBlockNode(rawMd, label) {
  return `<div class="mz-card" style="flex-direction:column;align-items:stretch;" contenteditable="false" data-wys-node="rich-block" data-label="${escapeHtml(label)}" data-orig-md="${escapeHtml(rawMd)}" data-raw-md="${escapeHtml(rawMd)}">${buildRichBlockPreviewHtml(rawMd, label)}</div>`;
}

export function injectSepBeforeAttr(blockHtml, sepBefore) {
  return blockHtml.replace(/^(\s*<[a-zA-Z0-9-]+)/, `$1 data-sep-before="${escapeHtml(sepBefore)}"`);
}

export function buildWysDomFromMarkdown(md, { readOnly = false } = {}) {
  const normalizedMd = String(md ?? '').replace(/\r\n/g, '\n');
  if (normalizedMd === '') {
    const ce = readOnly ? 'false' : 'true';
    return `<p contenteditable="${ce}" data-wys-edited="1" data-placeholder="输入正文，或键入 :: 插入卡片..."></p>`;
  }
  const hasTrailingNewline = normalizedMd.endsWith('\n');
  const bodyCore = hasTrailingNewline ? normalizedMd.slice(0, -1) : normalizedMd;
  const lines = bodyCore.split('\n');
  const htmlParts = [];
  let i = 0;
  let lastBlockEndLine = 0;
  let pendingSepBefore = '';
  const pushBlock = (rawBlockHtml) => {
    htmlParts.push(injectSepBeforeAttr(rawBlockHtml, pendingSepBefore));
    lastBlockEndLine = i;
  };

  while (i < lines.length) {
    while (i < lines.length && !lines[i].trim()) {
      i += 1;
    }
    if (i >= lines.length) break;

    pendingSepBefore =
      htmlParts.length === 0
        ? i > 0
          ? `${lines.slice(0, i).join('\n')}\n`
          : ''
        : ['', ...lines.slice(lastBlockEndLine, i), ''].join('\n');

    const line = lines[i];
    const t = line.trim();

    // 1. Top-level unindented fenced code block (``` or ~~~)
    const fenceMatch = line.match(/^(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const startIdx = i;
      const fenceChars = fenceMatch[1];
      const fenceChar = fenceChars[0];
      const fenceLen = fenceChars.length;
      const lang = fenceMatch[2].trim() || '';
      const buf = [];
      i += 1;
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      while (i < lines.length && !closeRe.test(lines[i])) {
        buf.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const origMd = lines.slice(startIdx, i).join('\n');
      const codeStr = buf.join('\n');
      const preHtmlContent = escapeHtml(codeStr.startsWith('\n') ? `\n${codeStr}` : codeStr);
      pushBlock(`
        <div class="orbit-codeblock" data-wys-block="code" data-orig-md="${escapeHtml(origMd)}" data-fence="${escapeHtml(fenceChars)}" data-lang="${escapeHtml(lang)}">
          <div class="orbit-code-lang" contenteditable="false">${escapeHtml(lang || 'text')}</div>
          <pre contenteditable="true" spellcheck="false">${preHtmlContent}</pre>
        </div>`);
      continue;
    }

    // 2. Display math $$...$$
    if (line.startsWith('$$')) {
      const startIdx = i;
      let tex = '';
      if (t.length > 4 && t.endsWith('$$')) {
        tex = t.slice(2, -2).trim();
        i += 1;
      } else {
        const buf = [];
        if (t.length > 2) buf.push(t.slice(2));
        i += 1;
        while (i < lines.length && !lines[i].trim().endsWith('$$')) {
          buf.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) {
          const lastTrim = lines[i].trim();
          if (lastTrim !== '$$') buf.push(lastTrim.slice(0, -2));
          i += 1;
        }
        tex = buf.join('\n').trim();
      }
      const origMd = lines.slice(startIdx, i).join('\n');
      pushBlock(
        `<div class="wys-math-block" contenteditable="false" data-wys-node="math-block" data-orig-md="${escapeHtml(origMd)}" data-latex="${escapeHtml(tex)}">${renderLatexToHtml(tex, true)}</div>`
      );
      continue;
    }

    // 3. Container directive :::tip / :::note / :::warning / :::grid / etc.
    const containerMatch = line.match(/^(:{3,})([a-zA-Z0-9_-]+)(.*)$/);
    if (containerMatch) {
      const colons = containerMatch[1];
      const kind = containerMatch[2].toLowerCase();
      const rest = containerMatch[3] || '';
      const rawLines = [line];
      const innerLines = [];
      i += 1;
      const closeDirRe = new RegExp(`^:{${colons.length},}\\s*$`);
      while (i < lines.length && lines[i].trim() !== colons && !closeDirRe.test(lines[i])) {
        rawLines.push(lines[i]);
        innerLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        rawLines.push(lines[i]);
        i += 1;
      }
      const origMd = rawLines.join('\n');
      const isSimpleAdmonition =
        ['tip', 'note', 'warning', 'caution', 'important'].includes(kind) &&
        (!rest || /^\[[^\]]*\]$/.test(rest.trim())) &&
        !innerLines.some((l) => !l.trim() || /^(`{3,}|~{3,}|:{2,}|\|)/.test(l.trim()) || hasComplexInlineConstructs(l));

      if (isSimpleAdmonition) {
        const titleMatch = rest.trim().match(/^\[([^\]]*)\]$/);
        const hasTitleBracket = Boolean(titleMatch);
        const title = titleMatch ? titleMatch[1] : '';
        pushBlock(`
          <div class="mz-admonition ${kind === 'warning' || kind === 'caution' ? 'warn' : ''}" data-wys-block="callout" data-orig-md="${escapeHtml(origMd)}" data-kind="${escapeHtml(kind)}" data-has-bracket="${hasTitleBracket ? '1' : '0'}">
            <div class="mz-admonition-title" contenteditable="true">${escapeHtml(title || kind.toUpperCase())}</div>
            <div class="mz-admonition-body" contenteditable="true">${innerLines.map(renderInlineToWysHtml).join('<br/>')}</div>
          </div>`);
      } else {
        pushBlock(wrapRichBlockNode(origMd, `:::${kind} 容器块`));
      }
      continue;
    }

    // 4. Leaf directive ::x / ::tg / ::telegram / ::github / ::site
    const dm = line.match(/^::(x|tg|telegram|github|site)\{([^}]*)\}$/);
    if (dm) {
      const rawKind = dm[1];
      const kind = rawKind === 'telegram' ? 'tg' : rawKind;
      const attrMatch = dm[2].match(/([a-zA-Z0-9_-]+)\s*=\s*"([^"]*)"/);
      const attr = attrMatch ? attrMatch[1] : kind === 'github' ? 'repo' : 'url';
      const val = attrMatch ? attrMatch[2] : '';
      i += 1;
      if (dm[2].trim() === `${attr}="${val}"`) {
        pushBlock(
          `<div class="mz-card" contenteditable="false" data-wys-node="card" data-orig-md="${escapeHtml(line)}" data-raw-directive="${escapeHtml(rawKind)}" data-kind="${escapeHtml(kind)}" data-attr="${escapeHtml(attr)}" data-val="${escapeHtml(val)}">${buildCardInnerHtml(kind, val)}</div>`
        );
      } else {
        pushBlock(wrapRichBlockNode(line, `::${rawKind} 卡片`));
      }
      continue;
    }

    // 5. Markdown Table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const tbl = [line, lines[i + 1]];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        tbl.push(lines[i]);
        i += 1;
      }
      pushBlock(wrapRichBlockNode(tbl.join('\n'), '表格'));
      continue;
    }

    // 6. Raw HTML block (<details>, <div>, <iframe>, etc.)
    if (/^<[a-zA-Z!][^>]*>/.test(t) && !/^<https?:\/\//.test(t)) {
      const tagMatch = t.match(/^<([a-zA-Z0-9-]+)\b/);
      const tagName = tagMatch ? tagMatch[1].toLowerCase() : '';
      const closeTagRe = tagName ? new RegExp(`</${tagName}>`, 'i') : null;
      const htmlBuf = [line];
      i += 1;
      if (closeTagRe && !closeTagRe.test(t) && !/\/>$/.test(t)) {
        while (i < lines.length) {
          htmlBuf.push(lines[i]);
          if (closeTagRe.test(lines[i])) {
            i += 1;
            break;
          }
          i += 1;
        }
      }
      pushBlock(wrapRichBlockNode(htmlBuf.join('\n'), `HTML <${tagName || 'block'}>`));
      continue;
    }

    // 7. Standalone Markdown Image ![alt](src)
    const imgM = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (imgM) {
      const alt = imgM[1] || '';
      const src = imgM[2];
      const displaySrc = resolveDisplayImageUrl(src, 'post', alt || '图片');
      i += 1;
      pushBlock(`
        <figure class="wys-figure" contenteditable="false" data-wys-node="image" data-orig-md="${escapeHtml(line)}" data-src="${escapeHtml(src)}" data-alt="${escapeHtml(alt)}">
          <img src="${escapeHtml(displaySrc)}" alt="${escapeHtml(alt)}" />
          <figcaption>${escapeHtml(alt || '图片')} · <span class="mono">${escapeHtml(src)}</span></figcaption>
        </figure>`);
      continue;
    }

    // 8. Heading (# .. ######)
    const hm = line.match(/^(#{1,6})[ \t]+([\s\S]*)$/);
    if (hm && !hasComplexInlineConstructs(hm[2])) {
      const lvl = hm[1].length;
      i += 1;
      pushBlock(
        `<h${lvl} contenteditable="true" data-orig-md="${escapeHtml(line)}">${renderInlineToWysHtml(hm[2])}</h${lvl}>`
      );
      continue;
    }

    // 9. Blockquote (> ...)
    if (/^>\s?/.test(line)) {
      const qBuf = [];
      let complexQuote = false;
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        const stripped = lines[i].replace(/^>\s?/, '');
        if (!stripped.trim() || hasComplexInlineConstructs(stripped) || /^([#`>-]|:{2,})/.test(stripped.trim())) {
          complexQuote = true;
        }
        qBuf.push(lines[i]);
        i += 1;
      }
      const origMd = qBuf.join('\n');
      if (complexQuote) {
        pushBlock(wrapRichBlockNode(origMd, '引用块'));
      } else {
        const cleanLines = qBuf.map((l) => l.replace(/^>\s?/, ''));
        pushBlock(
          `<blockquote contenteditable="true" data-orig-md="${escapeHtml(origMd)}">${cleanLines.map(renderInlineToWysHtml).join('<br/>')}</blockquote>`
        );
      }
      continue;
    }

    // 9b. Leading-whitespace / tab-indented block (indented lists or indented code blocks)
    if (/^[ \t]+\S/.test(line)) {
      const indBuf = [line];
      i += 1;
      while (i < lines.length) {
        if (/^[ \t]+\S/.test(lines[i])) {
          indBuf.push(lines[i]);
          i += 1;
          continue;
        }
        if (!lines[i].trim()) {
          let look = i + 1;
          while (look < lines.length && !lines[look].trim()) look += 1;
          if (look < lines.length && /^[ \t]+\S/.test(lines[look])) {
            while (i < look) {
              indBuf.push(lines[i]);
              i += 1;
            }
            continue;
          }
        }
        break;
      }
      pushBlock(wrapRichBlockNode(indBuf.join('\n'), '缩进结构块'));
      continue;
    }

    // 10. Unordered or Ordered List — keep multi-paragraph / indented-fence lists intact!
    if (/^([-*]|\d+\.)\s+/.test(line)) {
      const isOrdered = /^\d+\.\s+/.test(line);
      const rawList = [];
      let isComplexList = false;
      let inIndentedFence = false;
      let indentedFenceRe = null;

      while (i < lines.length) {
        const cur = lines[i];
        const curTrim = cur.trim();

        if (inIndentedFence) {
          rawList.push(cur);
          if (indentedFenceRe.test(curTrim)) {
            inIndentedFence = false;
            indentedFenceRe = null;
          }
          i += 1;
          continue;
        }

        if (curTrim === '') {
          // Peek ahead to next non-blank line: if indented continuation or same list type, absorb blank lines into this list!
          let look = i + 1;
          while (look < lines.length && lines[look].trim() === '') look += 1;
          if (
            look < lines.length &&
            (/^[ \t]+\S/.test(lines[look]) ||
              (isOrdered ? /^\d+\.\s+/.test(lines[look]) : /^[-*]\s+/.test(lines[look])))
          ) {
            isComplexList = true;
            while (i < look) {
              rawList.push(lines[i]);
              i += 1;
            }
            continue;
          }
          break;
        }

        const topItemMatch = isOrdered ? /^\d+\.\s+/.test(cur) : /^[-*]\s+/.test(cur);
        const indentedCont = /^[ \t]+\S/.test(cur);
        if (!topItemMatch && !indentedCont) break;

        if (indentedCont) {
          isComplexList = true;
          const subFence = curTrim.match(/^(`{3,}|~{3,})/);
          if (subFence) {
            inIndentedFence = true;
            indentedFenceRe = new RegExp(`^${subFence[1][0]}{${subFence[1].length},}\\s*$`);
          }
        } else {
          if (/^[-*]\s+\[[ xX]\]/.test(curTrim)) isComplexList = true;
          const contentPart = cur.replace(/^([-*]|\d+\.)\s+/, '');
          if (hasComplexInlineConstructs(contentPart)) isComplexList = true;
        }

        rawList.push(cur);
        i += 1;
      }

      // Check sequential numbering on ordered list (1, 2, 3...)
      if (!isComplexList && isOrdered) {
        rawList.forEach((l, idx) => {
          const num = Number.parseInt(l, 10);
          if (num !== idx + 1) isComplexList = true;
        });
      }

      const origMd = rawList.join('\n');
      if (isComplexList) {
        pushBlock(wrapRichBlockNode(origMd, '复合列表'));
      } else {
        const tag = isOrdered ? 'ol' : 'ul';
        const stripRe = isOrdered ? /^\d+\.\s+/ : /^[-*]\s+/;
        const markerAttr = !isOrdered && rawList[0].startsWith('* ') ? '*' : '-';
        const liHtml = rawList
          .map((l) => `<li contenteditable="true">${renderInlineToWysHtml(l.replace(stripRe, ''))}</li>`)
          .join('');
        pushBlock(`<${tag} data-orig-md="${escapeHtml(origMd)}" data-bullet="${markerAttr}">${liHtml}</${tag}>`);
      }
      continue;
    }

    // 11. Separator or paragraph
    const paraLines = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^[ \t]+\S/.test(lines[i]) &&
      !/^(#{1,6}\s|`{3,}|~{3,}|\$\$|:{2,}|>\s?|([-*]|\d+\.)\s+|!\[|<[a-zA-Z!])/.test(lines[i].trim()) &&
      !(lines[i].includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|/.test(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }

    const origMd = paraLines.join('\n');
    if (
      paraLines.some(hasComplexInlineConstructs) ||
      /^(-{3,}|\*{3,}|={3,})$/.test(t)
    ) {
      pushBlock(wrapRichBlockNode(origMd, 'Markdown 块'));
    } else {
      pushBlock(
        `<p contenteditable="true" data-orig-md="${escapeHtml(origMd)}" data-placeholder="输入正文，或键入 :: 插入卡片...">${paraLines.map(renderInlineToWysHtml).join('<br/>')}</p>`
      );
    }
  }

  const trailingAfterLast =
    lastBlockEndLine < lines.length
      ? `${['', ...lines.slice(lastBlockEndLine)].join('\n')}${hasTrailingNewline ? '\n' : ''}`
      : hasTrailingNewline
        ? '\n'
        : '';

  if (!htmlParts.length) {
    htmlParts.push('<p contenteditable="true" data-wys-edited="1" data-placeholder="输入正文，或键入 :: 插入卡片..."></p>');
  } else if (trailingAfterLast) {
    htmlParts[htmlParts.length - 1] = htmlParts[htmlParts.length - 1].replace(
      /^(\s*<[a-zA-Z0-9-]+)/,
      `$1 data-trailing-ws="${escapeHtml(trailingAfterLast)}"`
    );
  }

  // Ensure an editable trailing paragraph when the document ends on a non-editable root block (e.g., ::x card / image / math / code / callout)
  if (!readOnly && htmlParts.length > 0) {
    const lastPart = htmlParts[htmlParts.length - 1];
    const rootTagMatch = lastPart.match(/^\s*<([a-zA-Z0-9-]+)([^>]*)>/);
    const rootAttrs = rootTagMatch ? rootTagMatch[2] : '';
    const isNonEditableRoot =
      /\bdata-wys-block="(?:code|callout)"/.test(rootAttrs) ||
      /\bcontenteditable="false"/.test(rootAttrs);
    if (isNonEditableRoot) {
      htmlParts.push('<p contenteditable="true" data-wys-tail="1" data-placeholder="继续输入..."></p>');
    }
  }

  const joined = htmlParts.join('');
  return readOnly ? joined.replace(/contenteditable="true"/g, 'contenteditable="false"') : joined;
}

export function serializeCodePreNode(preEl) {
  if (!preEl) return '';
  let out = '';
  const walk = (node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === 3) {
        out += child.nodeValue;
      } else if (child.nodeType === 1) {
        if (child.tagName === 'BR') {
          out += '\n';
        } else if (child.tagName === 'DIV' || child.tagName === 'P') {
          if (out.length > 0 && !out.endsWith('\n')) out += '\n';
          walk(child);
        } else {
          walk(child);
        }
      }
    });
  };
  walk(preEl);
  // Only drop Chromium's phantom trailing <br> cursor placeholder, preserving real trailing blank lines in text nodes
  const endsWithPhantomBr =
    preEl.lastChild?.nodeType === 1 && preEl.lastChild.tagName === 'BR';
  return endsWithPhantomBr ? out.replace(/\n$/, '') : out;
}

export function serializeInlineNode(el) {
  let out = '';
  el.childNodes.forEach((n) => {
    if (n.nodeType === 3) {
      out += n.nodeValue;
    } else if (n.nodeType === 1) {
      if (n.dataset.wysNode === 'math-inline') {
        out += `$${n.dataset.latex || ''}$`;
      } else if (n.dataset.wysNode === 'link') {
        out += `[${serializeInlineNode(n)}](${n.dataset.href || n.getAttribute('href') || ''})`;
      } else if (n.tagName === 'CODE') {
        out += `\`${n.textContent}\``;
      } else if (n.tagName === 'STRONG' || n.tagName === 'B') {
        out += `**${serializeInlineNode(n)}**`;
      } else if (n.tagName === 'DEL' || n.tagName === 'S') {
        out += `~~${serializeInlineNode(n)}~~`;
      } else if (n.tagName === 'EM' || n.tagName === 'I') {
        out += `*${serializeInlineNode(n)}*`;
      } else if (n.tagName === 'BR') {
        out += '\n';
      } else if (n.tagName === 'DIV' || n.tagName === 'P') {
        if (out.length > 0 && !out.endsWith('\n')) out += '\n';
        out += serializeInlineNode(n);
      } else {
        out += serializeInlineNode(n);
      }
    }
  });
  return out;
}

export function serializeWysSurfaceElement(surface) {
  if (!surface) return '';
  const blocks = [];
  const seps = [];
  let trailingWs = '';

  Array.from(surface.children).forEach((child) => {
    if (child.dataset.wysTail === '1' && child.dataset.wysEdited !== '1') {
      return;
    }
    const isFirstEmitted = blocks.length === 0;
    const sep =
      child.dataset.sepBefore !== undefined &&
      !(isFirstEmitted && child.dataset.wysEdited === '1') &&
      !(!isFirstEmitted && child.dataset.sepBefore === '')
        ? child.dataset.sepBefore
        : isFirstEmitted
          ? ''
          : '\n\n';
    // Reset trailingWs on each non-tail block so earlier blocks never leak trailing whitespace
    trailingWs = child.dataset.trailingWs || '';

    // Preserve untouched blocks verbatim byte-for-byte!
    if (child.dataset.wysEdited !== '1' && child.dataset.origMd !== undefined) {
      seps.push(sep);
      blocks.push(child.dataset.origMd);
      return;
    }

    const tag = child.tagName;
    if (child.dataset.wysNode === 'rich-block') {
      blocks.push(child.dataset.rawMd || '');
    } else if (tag === 'H1') {
      blocks.push(`# ${serializeInlineNode(child).trim()}`);
    } else if (tag === 'H2') {
      blocks.push(`## ${serializeInlineNode(child).trim()}`);
    } else if (tag === 'H3') {
      blocks.push(`### ${serializeInlineNode(child).trim()}`);
    } else if (tag === 'H4') {
      blocks.push(`#### ${serializeInlineNode(child).trim()}`);
    } else if (tag === 'H5') {
      blocks.push(`##### ${serializeInlineNode(child).trim()}`);
    } else if (tag === 'H6') {
      blocks.push(`###### ${serializeInlineNode(child).trim()}`);
    } else if (tag === 'BLOCKQUOTE') {
      const qLines = serializeInlineNode(child)
        .split('\n')
        .map((l) => `> ${l}`.trimEnd());
      blocks.push(qLines.join('\n'));
    } else if (tag === 'UL') {
      const bullet = child.dataset.bullet === '*' ? '*' : '-';
      const prefix = `${bullet} `;
      const lines = Array.from(child.querySelectorAll(':scope > li')).map((li) =>
        serializeInlineNode(li)
          .trim()
          .split('\n')
          .map((l, k) => (k === 0 ? `${prefix}${l}` : `${' '.repeat(prefix.length)}${l}`))
          .join('\n')
      );
      blocks.push(lines.join('\n'));
    } else if (tag === 'OL') {
      const lines = Array.from(child.querySelectorAll(':scope > li')).map((li, idx) => {
        const prefix = `${idx + 1}. `;
        return serializeInlineNode(li)
          .trim()
          .split('\n')
          .map((l, k) => (k === 0 ? `${prefix}${l}` : `${' '.repeat(prefix.length)}${l}`))
          .join('\n');
      });
      blocks.push(lines.join('\n'));
    } else if (child.dataset.wysNode === 'math-block') {
      blocks.push(`$$\n${child.dataset.latex || ''}\n$$`);
    } else if (child.dataset.wysNode === 'card') {
      const dirName = child.dataset.rawDirective || child.dataset.kind || 'site';
      blocks.push(`::${dirName}{${child.dataset.attr || 'url'}="${child.dataset.val || ''}"}`);
    } else if (child.dataset.wysNode === 'image') {
      blocks.push(`![${child.dataset.alt || ''}](${child.dataset.src || ''})`);
    } else if (child.dataset.wysBlock === 'code') {
      const lang = child.dataset.lang || '';
      const pre = child.querySelector('pre');
      const codeBody = serializeCodePreNode(pre);
      let fence = child.dataset.fence || '```';
      while (codeBody.includes(fence)) {
        fence += fence[0];
      }
      blocks.push(`${fence}${lang}\n${codeBody}\n${fence}`);
    } else if (child.dataset.wysBlock === 'callout') {
      const kind = child.dataset.kind || 'tip';
      const titleText = child.querySelector('.mz-admonition-title')?.textContent.trim() || '';
      const defaultUpper = kind.toUpperCase();
      const showBracket =
        child.dataset.hasBracket === '1' || (titleText && titleText !== defaultUpper);
      const bEl = child.querySelector('.mz-admonition-body');
      const body = bEl ? serializeInlineNode(bEl).trim() : '';
      blocks.push(`:::${kind}${showBracket && titleText ? `[${titleText}]` : ''}\n${body}\n:::`);
    } else {
      const txt = serializeInlineNode(child).trim();
      if (txt) {
        seps.push(sep);
        blocks.push(txt);
      }
      return;
    }
    seps.push(sep);
  });

  let out = '';
  for (let k = 0; k < blocks.length; k += 1) {
    out += (k === 0 ? seps[0] || '' : seps[k] ?? '\n\n') + blocks[k];
  }
  return out + trailingWs;
}

export function serializeWysSurfaceToMarkdown() {
  return serializeWysSurfaceElement(typeof document !== 'undefined' ? document.getElementById('wysSurface') : null);
}

export function markTopWysBlockEdited(targetNode) {
  if (!targetNode) return;
  const el =
    targetNode.nodeType === 1
      ? targetNode
      : targetNode.parentElement;
  const topBlock = el?.closest('#wysSurface > *');
  if (topBlock) {
    topBlock.dataset.wysEdited = '1';
    if (topBlock.dataset.wysTail === '1') {
      delete topBlock.dataset.wysTail;
    }
  }
  state.wysMutated = true;
}
