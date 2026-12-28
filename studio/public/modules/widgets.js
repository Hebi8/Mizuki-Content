import { apiFetch, autoGrow, showToast } from './api.js';
import { renderLatexToHtml } from './math.js';
import { applyServerTaxonomy, resolveCategoryKey, resolveTagKey, scheduleArtworkSave, schedulePostSave, scheduleProjectsSave, syncWysToState } from './persistence.js';
import { DIRECTIVES, KNOWN_TECH_STACK, escapeHtml, runtime, state, todayIsoDate } from './state.js';
import { renderCreateView } from './views-collections.js';
import { renderPostEditor } from './views-posts.js';
import { refreshPublishBadgeSilently } from './workspace.js';
import { buildCardInnerHtml } from './wys-codec.js';
import { placeCaretAtWysUnit, syncWysUnitEmptyState } from './wys-editing.js';

/* ===================================================================
   Floating Node Popover (Math / Card / Link / Image / Rich Block)
   =================================================================== */
export function closeNodePopover() {
  if (state.activeNodeEl) {
    state.activeNodeEl.classList.remove('is-active-node');
    state.activeNodeEl = null;
  }
  document.getElementById('nodePopover')?.classList.add('hidden');
}

export function positionPopoverNearElement(el) {
  const pop = document.getElementById('nodePopover');
  if (!pop || !el) return;
  const r = el.getBoundingClientRect();
  const w = Number.parseInt(pop.style.width, 10) || 390;
  const top =
    r.bottom + 8 + 230 > window.innerHeight ? Math.max(52, r.top - 205) : Math.max(52, r.bottom + 8);
  const left = Math.min(window.innerWidth - w - 16, Math.max(12, r.left));
  pop.style.top = `${top}px`;
  pop.style.left = `${left}px`;
}

export function openNodePopover(nodeEl) {
  closeCaretMenu();
  if (state.activeNodeEl) state.activeNodeEl.classList.remove('is-active-node');
  state.activeNodeEl = nodeEl;
  nodeEl.classList.add('is-active-node');

  const pop = document.getElementById('nodePopover');
  const kind = nodeEl.dataset.wysNode;

  if (kind === 'math-inline' || kind === 'math-block') {
    const tex = nodeEl.dataset.latex || '';
    const isBlock = kind === 'math-block';
    pop.style.width = isBlock ? '436px' : '380px';
    pop.innerHTML = `
      <div class="np-head">
        <span>${isBlock ? '多行公式块（回车换行 · ⌘↩ 完成）' : '行内公式'}</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="quiet-link-btn" data-action="toggle-math-display">${isBlock ? '转为行内' : '转为独立块'}</button>
          <button type="button" class="quiet-link-btn" data-action="remove-active-node" style="color:var(--bad);">删除</button>
          <button type="button" class="quiet-link-btn" data-action="close-node-pop" style="color:var(--accent);">完成</button>
        </div>
      </div>
      ${
        isBlock
          ? `<textarea id="npMathInput" class="np-textarea" rows="3" spellcheck="false" placeholder="每行一条公式，或使用 \\\\ 换行...">${escapeHtml(tex)}</textarea>`
          : `<input type="text" id="npMathInput" class="np-input" value="${escapeHtml(tex)}" placeholder="输入行内 LaTeX..." />`
      }
      <div class="np-chips">
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\frac{a}{b}">分式</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\sum_{i=1}^{n}">求和</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\int_{a}^{b}">积分</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\equiv">≡</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\pmod p">pmod</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\mathbb{F}_p">𝔽ₚ</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}">多行对齐</button>
        <button type="button" class="qchip mono" data-action="np-ins-tex" data-tex="\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}">矩阵</button>
      </div>`;
    pop.classList.remove('hidden');
    positionPopoverNearElement(nodeEl);
    const inp = document.getElementById('npMathInput');
    if (isBlock) autoGrow(inp, 76);
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
    return;
  }

  if (kind === 'rich-block') {
    const rawMd = nodeEl.dataset.rawMd || '';
    const label = nodeEl.dataset.label || '结构块';
    pop.style.width = '460px';
    pop.innerHTML = `
      <div class="np-head">
        <span>${escapeHtml(label)}（⌘↩ 完成）</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="quiet-link-btn" data-action="remove-active-node" style="color:var(--bad);">删除</button>
          <button type="button" class="quiet-link-btn" data-action="close-node-pop" style="color:var(--accent);">完成</button>
        </div>
      </div>
      <textarea id="npRichMdInput" class="np-textarea" rows="5" spellcheck="false">${escapeHtml(rawMd)}</textarea>`;
    pop.classList.remove('hidden');
    positionPopoverNearElement(nodeEl);
    const inp = document.getElementById('npRichMdInput');
    autoGrow(inp, 100);
    inp.focus();
    return;
  }

  pop.style.width = '380px';

  if (kind === 'card') {
    const cKind = nodeEl.dataset.kind || 'site';
    const val = nodeEl.dataset.val || '';
    pop.innerHTML = `
      <div class="np-head">
        <div class="seg">
          <button type="button" class="${cKind === 'site' ? 'on' : ''}" data-action="set-card-kind" data-ck="site">::site</button>
          <button type="button" class="${cKind === 'x' ? 'on' : ''}" data-action="set-card-kind" data-ck="x">::x</button>
          <button type="button" class="${cKind === 'tg' ? 'on' : ''}" data-action="set-card-kind" data-ck="tg">::tg</button>
          <button type="button" class="${cKind === 'github' ? 'on' : ''}" data-action="set-card-kind" data-ck="github">::github</button>
        </div>
        <button type="button" class="quiet-link-btn" data-action="remove-active-node" style="color:var(--bad);">删除</button>
      </div>
      <input type="text" id="npCardInput" class="np-input" value="${escapeHtml(val)}" placeholder="${cKind === 'github' ? 'owner/repo' : 'https://...'}" />`;
    pop.classList.remove('hidden');
    positionPopoverNearElement(nodeEl);
    const inp = document.getElementById('npCardInput');
    inp.focus();
    inp.select();
    return;
  }

  if (kind === 'link') {
    const href = nodeEl.dataset.href || nodeEl.getAttribute('href') || '';
    const text = nodeEl.textContent || '';
    pop.innerHTML = `
      <div class="np-head">
        <span>编辑链接</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="quiet-link-btn" data-action="convert-link-to-card" style="color:var(--accent);">转为嵌入卡片</button>
          <button type="button" class="quiet-link-btn" data-action="close-node-pop">完成</button>
        </div>
      </div>
      <input type="text" id="npLinkText" class="np-input" style="font-family:var(--sans);" value="${escapeHtml(text)}" placeholder="显示文字" />
      <input type="text" id="npLinkHref" class="np-input" value="${escapeHtml(href)}" placeholder="https://..." />`;
    pop.classList.remove('hidden');
    positionPopoverNearElement(nodeEl);
    document.getElementById('npLinkHref')?.focus();
    return;
  }

  if (kind === 'image') {
    const src = nodeEl.dataset.src || '';
    const alt = nodeEl.dataset.alt || '';
    pop.innerHTML = `
      <div class="np-head">
        <span>图片属性</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="quiet-link-btn" data-action="replace-node-img" style="color:var(--accent);">上传替换图片</button>
          <button type="button" class="quiet-link-btn" data-action="remove-active-node" style="color:var(--bad);">删除</button>
        </div>
      </div>
      <input type="text" id="npImgAlt" class="np-input" style="font-family:var(--sans);" value="${escapeHtml(alt)}" placeholder="图片说明" />
      <input type="text" id="npImgSrc" class="np-input" value="${escapeHtml(src)}" placeholder="图片 URL" />`;
    pop.classList.remove('hidden');
    positionPopoverNearElement(nodeEl);
  }
}

/* ===================================================================
   WYSIWYG Typing Shortcuts (# Heading, :: Card Menu, $$ Equation)
   =================================================================== */
export function checkWysTypingShortcuts() {
  if (runtime.isComposing) return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
  const range = sel.getRangeAt(0);
  const node = range.startContainer;
  if (node.nodeType !== Node.TEXT_NODE) return;

  const textBefore = node.nodeValue.slice(0, range.startOffset);
  const blockEl = node.parentElement?.closest(
    '#wysSurface > p, #wysSurface > h1, #wysSurface > h2, #wysSurface > h3, #wysSurface > h4, #wysSurface > h5, #wysSurface > h6'
  );

  if (blockEl && blockEl.tagName === 'P' && node === blockEl.firstChild) {
    const hm = textBefore.match(/^(#{1,6})\s$/);
    if (hm) {
      const lvl = hm[1].length;
      const h = document.createElement(`h${lvl}`);
      h.contentEditable = 'true';
      h.dataset.wysEdited = '1';
      if (blockEl.dataset.sepBefore !== undefined) h.dataset.sepBefore = blockEl.dataset.sepBefore;
      if (blockEl.dataset.trailingWs !== undefined) h.dataset.trailingWs = blockEl.dataset.trailingWs;
      node.nodeValue = node.nodeValue.slice(hm[0].length);
      while (blockEl.firstChild) h.appendChild(blockEl.firstChild);
      if (h.firstChild?.nodeType === Node.TEXT_NODE && h.firstChild.nodeValue === '' && h.childNodes.length === 1) {
        h.firstChild.remove();
      }
      blockEl.replaceWith(h);
      syncWysUnitEmptyState(h);
      placeCaretAtWysUnit(h, false);
      state.wysMutated = true;
      syncWysToState();
      return;
    }

    const ulm = textBefore.match(/^([-*])\s$/);
    if (ulm) {
      const ul = document.createElement('ul');
      ul.dataset.wysEdited = '1';
      if (blockEl.dataset.sepBefore !== undefined) ul.dataset.sepBefore = blockEl.dataset.sepBefore;
      if (blockEl.dataset.trailingWs !== undefined) ul.dataset.trailingWs = blockEl.dataset.trailingWs;
      ul.dataset.bullet = ulm[1];
      const li = document.createElement('li');
      li.contentEditable = 'true';
      node.nodeValue = node.nodeValue.slice(ulm[0].length);
      while (blockEl.firstChild) li.appendChild(blockEl.firstChild);
      if (li.firstChild?.nodeType === Node.TEXT_NODE && li.firstChild.nodeValue === '' && li.childNodes.length === 1) {
        li.firstChild.remove();
      }
      ul.appendChild(li);
      blockEl.replaceWith(ul);
      syncWysUnitEmptyState(li);
      placeCaretAtWysUnit(li, false);
      state.wysMutated = true;
      syncWysToState();
      return;
    }

    const olm = textBefore.match(/^1\.\s$/);
    if (olm) {
      const ol = document.createElement('ol');
      ol.dataset.wysEdited = '1';
      if (blockEl.dataset.sepBefore !== undefined) ol.dataset.sepBefore = blockEl.dataset.sepBefore;
      if (blockEl.dataset.trailingWs !== undefined) ol.dataset.trailingWs = blockEl.dataset.trailingWs;
      const li = document.createElement('li');
      li.contentEditable = 'true';
      node.nodeValue = node.nodeValue.slice(olm[0].length);
      while (blockEl.firstChild) li.appendChild(blockEl.firstChild);
      if (li.firstChild?.nodeType === Node.TEXT_NODE && li.firstChild.nodeValue === '' && li.childNodes.length === 1) {
        li.firstChild.remove();
      }
      ol.appendChild(li);
      blockEl.replaceWith(ol);
      syncWysUnitEmptyState(li);
      placeCaretAtWysUnit(li, false);
      state.wysMutated = true;
      syncWysToState();
      return;
    }

    const qm = textBefore.match(/^>\s$/);
    if (qm) {
      const bq = document.createElement('blockquote');
      bq.contentEditable = 'true';
      bq.dataset.wysEdited = '1';
      if (blockEl.dataset.sepBefore !== undefined) bq.dataset.sepBefore = blockEl.dataset.sepBefore;
      if (blockEl.dataset.trailingWs !== undefined) bq.dataset.trailingWs = blockEl.dataset.trailingWs;
      node.nodeValue = node.nodeValue.slice(qm[0].length);
      while (blockEl.firstChild) bq.appendChild(blockEl.firstChild);
      if (bq.firstChild?.nodeType === Node.TEXT_NODE && bq.firstChild.nodeValue === '' && bq.childNodes.length === 1) {
        bq.firstChild.remove();
      }
      blockEl.replaceWith(bq);
      syncWysUnitEmptyState(bq);
      placeCaretAtWysUnit(bq, false);
      state.wysMutated = true;
      syncWysToState();
      return;
    }
  }

  const mathM = textBefore.match(/(?:^|\s)(\$\$|￥￥)$/);
  if (mathM && blockEl) {
    const tokLen = mathM[1].length;
    const startOff = range.startOffset - tokLen;
    const fullLine = blockEl.textContent.trim();
    node.nodeValue = node.nodeValue.slice(0, startOff) + node.nodeValue.slice(range.startOffset);
    state.wysMutated = true;

    if (fullLine === '$$' || fullLine === '￥￥') {
      const mathBlock = document.createElement('div');
      mathBlock.className = 'wys-math-block';
      mathBlock.contentEditable = 'false';
      mathBlock.dataset.wysNode = 'math-block';
      mathBlock.dataset.wysEdited = '1';
      mathBlock.dataset.latex = '';
      mathBlock.innerHTML = renderLatexToHtml('', true);
      blockEl.replaceWith(mathBlock);
      syncWysToState();
      openNodePopover(mathBlock);
    } else {
      blockEl.dataset.wysEdited = '1';
      const span = document.createElement('span');
      span.className = 'wys-math-inline';
      span.contentEditable = 'false';
      span.dataset.wysNode = 'math-inline';
      span.dataset.latex = '';
      span.innerHTML = renderLatexToHtml('', false);
      const afterText = node.splitText(startOff);
      node.parentNode.insertBefore(span, afterText);
      syncWysToState();
      openNodePopover(span);
    }
    return;
  }

  const dirM = textBefore.match(/(?:^|\s)(::|：：|:：|：:)([a-zA-Z]*)$/);
  if (dirM) {
    const query = (dirM[2] || '').toLowerCase();
    const tokLen = dirM[1].length + dirM[2].length;
    const items = DIRECTIVES.filter(
      (d) => !query || d.key.includes(query) || d.syntax.includes(query)
    );
    if (items.length) {
      const rect = range.getBoundingClientRect();
      state.caretMenu = {
        open: true,
        items,
        selectedIdx: 0,
        textNode: node,
        triggerOffset: range.startOffset - tokLen,
        endOffset: range.startOffset,
      };
      const menu = document.getElementById('caretMenu');
      menu.style.top = `${Math.min(window.innerHeight - 260, Math.max(52, rect.bottom + 6))}px`;
      menu.style.left = `${Math.min(window.innerWidth - 304, Math.max(12, rect.left))}px`;
      menu.classList.remove('hidden');
      renderCaretMenuList();
      return;
    }
  }

  closeCaretMenu();
}

export function closeCaretMenu() {
  state.caretMenu.open = false;
  document.getElementById('caretMenu')?.classList.add('hidden');
}

export function renderCaretMenuList() {
  const el = document.getElementById('caretMenuList');
  if (!el) return;
  el.innerHTML = state.caretMenu.items
    .map(
      (item, idx) => `
      <button type="button" class="cmenu-item ${idx === state.caretMenu.selectedIdx ? 'active' : ''}" data-action="pick-directive" data-didx="${idx}">
        <span class="cmenu-syntax">${escapeHtml(item.syntax)}</span>
        <span class="cmenu-desc">${escapeHtml(item.label)}</span>
      </button>`
    )
    .join('');
}

export function insertRenderedDirectiveFromMenu(idx) {
  const cm = state.caretMenu;
  const item = cm.items[idx];
  if (!item) return;

  let anchorBlock = null;
  if (cm.textNode && cm.textNode.parentNode) {
    anchorBlock = cm.textNode.parentElement?.closest('#wysSurface > *');
    if (anchorBlock) anchorBlock.dataset.wysEdited = '1';
    cm.textNode.nodeValue =
      cm.textNode.nodeValue.slice(0, cm.triggerOffset) + cm.textNode.nodeValue.slice(cm.endOffset);
  }
  closeCaretMenu();

  const surface = document.getElementById('wysSurface');
  let insertedEl;
  if (item.isCallout) {
    insertedEl = document.createElement('div');
    insertedEl.className = `mz-admonition${item.kind === 'warning' ? ' warn' : ''}`;
    insertedEl.dataset.wysBlock = 'callout';
    insertedEl.dataset.wysEdited = '1';
    insertedEl.dataset.kind = item.kind;
    insertedEl.dataset.hasBracket = '1';
    insertedEl.innerHTML = `<div class="mz-admonition-title" contenteditable="true">${escapeHtml(item.title)}</div><div class="mz-admonition-body" contenteditable="true">输入内容...</div>`;
  } else {
    insertedEl = document.createElement('div');
    insertedEl.className = 'mz-card';
    insertedEl.contentEditable = 'false';
    insertedEl.dataset.wysNode = 'card';
    insertedEl.dataset.wysEdited = '1';
    insertedEl.dataset.rawDirective = item.key;
    insertedEl.dataset.kind = item.key;
    insertedEl.dataset.attr = item.attr;
    insertedEl.dataset.val = item.defaultVal;
    insertedEl.innerHTML = buildCardInnerHtml(item.key, item.defaultVal);
  }

  if (anchorBlock && anchorBlock.textContent.trim() === '') {
    anchorBlock.replaceWith(insertedEl);
  } else if (anchorBlock && anchorBlock.nextSibling) {
    surface.insertBefore(insertedEl, anchorBlock.nextSibling);
  } else {
    surface.appendChild(insertedEl);
  }

  if (!insertedEl.nextElementSibling) {
    const nextP = document.createElement('p');
    nextP.contentEditable = 'true';
    nextP.dataset.wysEdited = '1';
    nextP.dataset.placeholder = '继续输入...';
    surface.appendChild(nextP);
  }

  state.wysMutated = true;
  syncWysToState();
  if (!item.isCallout) openNodePopover(insertedEl);
}

/* ===================================================================
   Tag / TechStack Prefix Autocomplete & Custom YYYY-MM-DD Calendar
   =================================================================== */
export function highlightPrefix(text, q) {
  if (!q) return escapeHtml(text);
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return escapeHtml(text);
  return (
    escapeHtml(text.slice(0, idx)) +
    `<span class="tsug-match">${escapeHtml(text.slice(idx, idx + q.length))}</span>` +
    escapeHtml(text.slice(idx + q.length))
  );
}

export function closeTagSuggest() {
  state.tagSuggest.open = false;
  document.getElementById('tagSuggestMenu')?.classList.add('hidden');
}

export function computeTagSuggestions(targetKind, query) {
  const q = String(query || '').trim().toLowerCase();
  if (targetKind === 'post') {
    const existing = new Set((state.currentPost?.frontmatter?.tags || []).map(resolveTagKey));
    const entries = Object.entries(state.tags)
      .filter(([k]) => !existing.has(k))
      .map(([k, v]) => ({
        key: k,
        label: v.zh,
        sub: k,
        score: !q
          ? 1
          : k.startsWith(q) || v.zh.toLowerCase().startsWith(q)
            ? 0
            : k.includes(q) || v.zh.toLowerCase().includes(q) || (v.aliases || '').toLowerCase().includes(q)
              ? 1
              : 99,
      }))
      .filter((it) => it.score < 99)
      .sort((a, b) => a.score - b.score || a.key.localeCompare(b.key));
    if (q && !entries.some((e) => e.key === q || e.label.toLowerCase() === q)) {
      entries.push({ key: '__create__', raw: query.trim(), label: `＋ 新建「${query.trim()}」`, sub: '回车创建' });
    }
    return entries.slice(0, 8);
  }

  const proj = (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
  const used = new Set((proj?.techStack || []).map((t) => t.toLowerCase()));
  const pool = [...new Set([...KNOWN_TECH_STACK, ...state.projects.flatMap((p) => p.techStack || [])])];
  const entries = pool
    .filter((t) => !used.has(t.toLowerCase()))
    .map((t) => ({
      key: t,
      label: t,
      sub: '技术栈',
      score: !q ? 1 : t.toLowerCase().startsWith(q) ? 0 : t.toLowerCase().includes(q) ? 1 : 99,
    }))
    .filter((it) => it.score < 99)
    .sort((a, b) => a.score - b.score);
  if (q && !entries.some((e) => e.label.toLowerCase() === q)) {
    entries.push({ key: '__create__', raw: query.trim(), label: `＋ 添加「${query.trim()}」`, sub: '回车添加' });
  }
  return entries.slice(0, 8);
}

export function renderTagSuggestMenu() {
  const ts = state.tagSuggest;
  const menu = document.getElementById('tagSuggestMenu');
  if (!menu) return;
  if (!ts.open || !ts.items.length || !ts.inputEl) {
    menu.classList.add('hidden');
    return;
  }
  const r = ts.inputEl.getBoundingClientRect();
  menu.style.top = `${Math.min(window.innerHeight - 230, r.bottom + 5)}px`;
  menu.style.left = `${Math.min(window.innerWidth - 248, Math.max(12, r.left))}px`;
  menu.innerHTML = ts.items
    .map(
      (it, idx) => `
      <button type="button" class="tsug-item ${idx === ts.selectedIdx ? 'active' : ''}" data-action="pick-tag-sug" data-sidx="${idx}">
        <span>${it.key === '__create__' ? escapeHtml(it.label) : highlightPrefix(it.label, ts.rawQuery)}</span>
        <span class="mono" style="color:var(--faint);font-size:10.5px;">${escapeHtml(it.sub)}</span>
      </button>`
    )
    .join('');
  menu.classList.remove('hidden');
}

export async function ensureTaxonomyTermRegistered(kind, rawInput) {
  const parts = String(rawInput || '').trim().split(/[:：]/);
  const first = (parts[0] || '').trim();
  if (!first) return '';
  const existingKey = kind === 'categories' ? resolveCategoryKey(first) : resolveTagKey(first);
  const registry = kind === 'categories' ? state.categories : state.tags;
  if (registry[existingKey]) return existingKey;

  let cleanKey = first.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!cleanKey || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanKey)) {
    cleanKey = `${kind === 'categories' ? 'cat' : 'tag'}-${Date.now().toString(36).slice(-4)}`;
  }
  const zh = (parts[1] || first).trim();
  const en = (parts[2] || cleanKey).trim();
  const ja = (parts[3] || zh).trim();

  const res = await apiFetch('/api/taxonomy/upsert', {
    json: { kind, key: cleanKey, zh_CN: zh, en, ja },
  });
  applyServerTaxonomy(res.taxonomy);
  refreshPublishBadgeSilently();
  return cleanKey;
}

export async function addPostTagsFromInput(raw) {
  const originId = state.currentPost?._clientId;
  if (!originId) return;
  const tokens = String(raw || '').split(/[,，、]+/).map((s) => s.trim()).filter(Boolean);
  for (const tok of tokens) {
    const key = await ensureTaxonomyTermRegistered('tags', tok);
    if (state.currentPost?._clientId !== originId) return;
    if (key && !state.currentPost.frontmatter.tags.includes(key)) {
      state.currentPost.frontmatter.tags.push(key);
    }
  }
  schedulePostSave();
  renderPostEditor(false);
  document.getElementById('tagInlineAdd')?.focus();
}

export async function commitPickedTagSuggestion(idx) {
  const ts = state.tagSuggest;
  const item = ts.items[idx];
  if (!item) return;
  const targetKind = ts.targetKind;
  closeTagSuggest();

  if (targetKind === 'post') {
    if (!state.currentPost) return;
    if (item.key === '__create__') {
      await addPostTagsFromInput(item.raw);
    } else {
      if (!state.currentPost.frontmatter.tags.includes(item.key)) {
        state.currentPost.frontmatter.tags.push(item.key);
      }
      schedulePostSave();
      renderPostEditor(false);
      document.getElementById('tagInlineAdd')?.focus();
    }
    return;
  }

  const proj = (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
  if (proj) {
    const val = item.key === '__create__' ? item.raw : item.key;
    if (val && !proj.techStack.includes(val)) proj.techStack.push(val);
    scheduleProjectsSave();
    renderCreateView();
    document.getElementById('projTechAddInput')?.focus();
  }
}

export function wireTagAutocompleteInput(inp, targetKind) {
  if (!inp) return;
  const refresh = () => {
    const items = computeTagSuggestions(targetKind, inp.value);
    state.tagSuggest = {
      open: items.length > 0,
      targetKind,
      inputEl: inp,
      items,
      selectedIdx: 0,
      rawQuery: inp.value.trim(),
    };
    renderTagSuggestMenu();
  };
  inp.addEventListener('focus', refresh);
  inp.addEventListener('input', refresh);
  inp.addEventListener('keydown', (e) => {
    if (e.isComposing || runtime.isComposing) return;
    if (e.key === 'Backspace' && inp.value === '') {
      e.preventDefault();
      closeTagSuggest();
      if (targetKind === 'post' && state.currentPost?.frontmatter?.tags?.length) {
        state.currentPost.frontmatter.tags.pop();
        schedulePostSave();
        renderPostEditor(false);
        document.getElementById('tagInlineAdd')?.focus();
      } else if (targetKind === 'project') {
        const proj = (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
        if (proj && proj.techStack.length) {
          proj.techStack.pop();
          scheduleProjectsSave();
          renderCreateView();
          document.getElementById('projTechAddInput')?.focus();
        }
      }
      return;
    }
    if (state.tagSuggest.open && state.tagSuggest.items.length) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.tagSuggest.selectedIdx = (state.tagSuggest.selectedIdx + 1) % state.tagSuggest.items.length;
        renderTagSuggestMenu();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.tagSuggest.selectedIdx =
          (state.tagSuggest.selectedIdx - 1 + state.tagSuggest.items.length) % state.tagSuggest.items.length;
        renderTagSuggestMenu();
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        if (inp.value.trim() || e.key === 'Enter') {
          e.preventDefault();
          commitPickedTagSuggestion(state.tagSuggest.selectedIdx).catch((err) => showToast(err.message));
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeTagSuggest();
        return;
      }
    }
    if ((e.key === 'Enter' || e.key === ',') && inp.value.trim()) {
      e.preventDefault();
      const val = inp.value.trim();
      inp.value = '';
      if (targetKind === 'post') {
        addPostTagsFromInput(val).catch((err) => showToast(err.message));
      } else {
        const proj = (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
        if (proj && !proj.techStack.includes(val)) {
          proj.techStack.push(val);
          scheduleProjectsSave();
          renderCreateView();
          document.getElementById('projTechAddInput')?.focus();
        }
      }
    }
  });
}

export function renderCategoryPopoverList() {
  const q = state.catSuggest.query.trim().toLowerCase();
  const curCat = resolveCategoryKey(state.currentPost?.frontmatter?.category);
  const matches = Object.entries(state.categories)
    .map(([k, v]) => ({
      key: k,
      zh: v.zh,
      score: !q
        ? 1
        : k.startsWith(q) || v.zh.toLowerCase().startsWith(q)
          ? 0
          : k.includes(q) || v.zh.toLowerCase().includes(q)
            ? 1
            : 99,
    }))
    .filter((it) => it.score < 99)
    .sort((a, b) => a.score - b.score);

  if (q && !matches.some((m) => m.key === q || m.zh.toLowerCase() === q)) {
    matches.push({
      key: '__new__',
      raw: state.catSuggest.query.trim(),
      zh: `＋ 新建分类「${state.catSuggest.query.trim()}」`,
    });
  }
  state.catSuggest.matches = matches;
  if (state.catSuggest.selectedIdx >= matches.length) state.catSuggest.selectedIdx = 0;

  document.getElementById('catOptionsList').innerHTML = matches
    .map(
      (m, idx) => `
      <button type="button" class="cat-opt ${idx === state.catSuggest.selectedIdx || curCat === m.key ? 'on' : ''}" data-action="pick-cat" data-cat="${escapeHtml(m.key)}" data-raw="${escapeHtml(m.raw || '')}">
        <span>${m.key === '__new__' ? escapeHtml(m.zh) : highlightPrefix(m.zh, q)}</span>
        <span class="mono" style="color:var(--faint);">${m.key === '__new__' ? '回车' : highlightPrefix(m.key, q)}</span>
      </button>`
    )
    .join('');
}

/* Custom Theme-Adapted YYYY-MM-DD Date Picker */
export function getYmdTargetValue(targetKind) {
  if (targetKind === 'post') return state.currentPost?.frontmatter?.published || todayIsoDate();
  if (targetKind === 'project') {
    return (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId))?.startDate || todayIsoDate();
  }
  if (targetKind === 'artwork') {
    return state.artworks.find((x) => x.file === state.activeArtworkFile)?.publishedAt || todayIsoDate();
  }
  return todayIsoDate();
}

export function applyYmdTargetValue(targetKind, ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return;
  if (targetKind === 'post' && state.currentPost) {
    state.currentPost.frontmatter.published = ymd;
    schedulePostSave();
    renderPostEditor(false);
  } else if (targetKind === 'project') {
    const proj = (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
    if (proj) {
      proj.startDate = ymd;
      scheduleProjectsSave();
      renderCreateView();
    }
  } else if (targetKind === 'artwork') {
    const art = state.artworks.find((x) => x.file === state.activeArtworkFile);
    if (art) {
      art.publishedAt = ymd;
      art._metaDirty = true;
      scheduleArtworkSave(art);
      renderCreateView();
    }
  }
}

export function closeYmdPicker() {
  if (state.ymdPicker.triggerEl) state.ymdPicker.triggerEl.classList.remove('is-open');
  state.ymdPicker.open = false;
  state.ymdPicker.triggerEl = null;
  document.getElementById('datePickerPopover')?.classList.add('hidden');
}

export function openYmdPicker(triggerEl, targetKind) {
  const cur = getYmdTargetValue(targetKind);
  const [yStr, mStr] = cur.split('-');
  const now = new Date();
  const year = Number(yStr) || now.getFullYear();
  const month = Number(mStr) || now.getMonth() + 1;
  if (state.ymdPicker.triggerEl) state.ymdPicker.triggerEl.classList.remove('is-open');
  triggerEl.classList.add('is-open');
  state.ymdPicker = { open: true, targetKind, value: cur, viewYear: year, viewMonth: month, triggerEl };

  const pop = document.getElementById('datePickerPopover');
  const r = triggerEl.getBoundingClientRect();
  pop.style.top = `${Math.min(window.innerHeight - 310, r.bottom + 6)}px`;
  pop.style.left = `${Math.min(window.innerWidth - 278, Math.max(12, r.left))}px`;
  pop.classList.remove('hidden');
  renderYmdPopover();
}

export function renderYmdPopover() {
  const pk = state.ymdPicker;
  const pop = document.getElementById('datePickerPopover');
  if (!pop) return;
  const y = pk.viewYear;
  const m = pk.viewMonth;
  const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(y, m, 0).getDate();
  const prevMonthDays = new Date(y, m - 1, 0).getDate();
  const todayStr = todayIsoDate();

  const fmt = (yy, mm, dd) => {
    const dObj = new Date(yy, mm - 1, dd);
    return `${dObj.getFullYear()}-${String(dObj.getMonth() + 1).padStart(2, '0')}-${String(dObj.getDate()).padStart(2, '0')}`;
  };

  const cells = [];
  for (let i = firstDow - 1; i >= 0; i -= 1) {
    const d = prevMonthDays - i;
    cells.push(`<button type="button" class="ymd-day other-month" data-action="pick-ymd-day" data-ymd="${fmt(y, m - 1, d)}">${d}</button>`);
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    const iso = fmt(y, m, d);
    const cls = ['ymd-day', iso === todayStr ? 'is-today' : '', iso === pk.value ? 'is-selected' : '']
      .filter(Boolean)
      .join(' ');
    cells.push(`<button type="button" class="${cls}" data-action="pick-ymd-day" data-ymd="${iso}">${d}</button>`);
  }
  while (cells.length % 7 !== 0) {
    const nextD = cells.length - (firstDow + daysInMonth) + 1;
    cells.push(`<button type="button" class="ymd-day other-month" data-action="pick-ymd-day" data-ymd="${fmt(y, m + 1, nextD)}">${nextD}</button>`);
  }

  pop.innerHTML = `
    <div class="ymd-top-inp-row">
      <input type="text" id="ymdDirectInput" class="ymd-direct-inp" value="${escapeHtml(pk.value)}" placeholder="YYYY-MM-DD" maxlength="10" />
      <button type="button" class="btn-mini" data-action="pick-ymd-today" style="height:26px;">今天</button>
    </div>
    <div class="ymd-nav">
      <div class="ymd-nav-btns">
        <button type="button" class="ymd-nav-btn" data-action="ymd-step" data-dy="-1" data-dm="0" title="上一年">«</button>
        <button type="button" class="ymd-nav-btn" data-action="ymd-step" data-dy="0" data-dm="-1" title="上一月">‹</button>
      </div>
      <span class="mono">${y}-${String(m).padStart(2, '0')}</span>
      <div class="ymd-nav-btns">
        <button type="button" class="ymd-nav-btn" data-action="ymd-step" data-dy="0" data-dm="1" title="下一月">›</button>
        <button type="button" class="ymd-nav-btn" data-action="ymd-step" data-dy="1" data-dm="0" title="下一年">»</button>
      </div>
    </div>
    <div class="ymd-weekdays"><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>
    <div class="ymd-days">${cells.join('')}</div>`;
}
