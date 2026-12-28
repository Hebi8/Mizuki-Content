import { addLog, autoGrow, resolveDisplayImageUrl, showToast, uploadMediaFile } from './api.js';
import { activeDocFields, schedulePostSave, syncWysToState } from './persistence.js';
import { escapeHtml, getWysSurface, runtime, state } from './state.js';
import { checkWysTypingShortcuts, closeNodePopover, openNodePopover } from './widgets.js';
import { markTopWysBlockEdited } from './wys-codec.js';

/* ===================================================================
   Event Wiring (WYSIWYG Surface, Bound Uploads, Actions, Inputs)
   =================================================================== */
export function insertUploadedImageNodeForOrigin(originClientId, originLocale, url, altText) {
  if (!state.currentPost || state.currentPost._clientId !== originClientId) {
    addLog(`已上传图片 ${url}（文章已切换，未插入到新文章）`);
    return;
  }
  if (state.activeLocale !== originLocale) {
    const doc = activeDocFields(state.currentPost, originLocale);
    doc.body = `${String(doc.body || '').trimEnd()}\n\n![${altText}](${url})\n`;
    schedulePostSave();
    return;
  }
  const surface = document.getElementById('wysSurface');
  if (state.rawMdMode) {
    const ta = document.getElementById('rawMdTextarea');
    const pos = ta.selectionStart || ta.value.length;
    const mdImg = `\n![${altText}](${url})\n`;
    ta.value = ta.value.slice(0, pos) + mdImg + ta.value.slice(pos);
    activeDocFields().body = ta.value;
    autoGrow(ta, 380);
    schedulePostSave();
    return;
  }
  const fig = document.createElement('figure');
  fig.className = 'wys-figure';
  fig.contentEditable = 'false';
  fig.dataset.wysNode = 'image';
  fig.dataset.wysEdited = '1';
  fig.dataset.src = url;
  fig.dataset.alt = altText;
  const disp = resolveDisplayImageUrl(url, 'post', altText);
  fig.innerHTML = `<img src="${escapeHtml(disp)}" alt="${escapeHtml(altText)}" /><figcaption>${escapeHtml(altText)} · <span class="mono">${escapeHtml(url)}</span></figcaption>`;
  surface.appendChild(fig);
  const nextP = document.createElement('p');
  nextP.contentEditable = 'true';
  nextP.dataset.wysEdited = '1';
  nextP.dataset.placeholder = '继续输入...';
  surface.appendChild(nextP);
  state.wysMutated = true;
  syncWysToState();
}

if (typeof document !== 'undefined') document.getElementById('hiddenImagePicker')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  const cb = state.pickerCallback;
  state.pickerCallback = null;
  if (!file || !cb) return;
  try {
    await cb(file);
  } catch (err) {
    showToast(err.message);
  }
});


export const WYS_EDITABLE_UNIT_SEL =
  '#wysSurface > p[contenteditable="true"], #wysSurface > h1[contenteditable="true"], #wysSurface > h2[contenteditable="true"], #wysSurface > h3[contenteditable="true"], #wysSurface > h4[contenteditable="true"], #wysSurface > h5[contenteditable="true"], #wysSurface > h6[contenteditable="true"], #wysSurface > blockquote[contenteditable="true"], #wysSurface > ul > li[contenteditable="true"], #wysSurface > ol > li[contenteditable="true"], #wysSurface .orbit-codeblock pre[contenteditable="true"], #wysSurface .mz-admonition-title[contenteditable="true"], #wysSurface .mz-admonition-body[contenteditable="true"]';

export function getWysEditableUnits() {
  if (!getWysSurface()) return [];
  return Array.from(getWysSurface().querySelectorAll(WYS_EDITABLE_UNIT_SEL));
}

export function getActiveWysEditableUnit(node) {
  if (!node) return null;
  const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  return el?.closest(WYS_EDITABLE_UNIT_SEL) || null;
}

export function createEditableParagraph(placeholder = '继续输入...') {
  const p = document.createElement('p');
  p.contentEditable = 'true';
  p.dataset.wysEdited = '1';
  p.dataset.placeholder = placeholder;
  return p;
}

export function placeCaretAtWysUnit(el, atEnd = false) {
  if (!el) return;
  el.focus({ preventScroll: false });
  const sel = window.getSelection();
  if (!sel) return;
  const r = document.createRange();
  if (!atEnd) {
    if (el.firstChild?.nodeType === Node.TEXT_NODE) {
      r.setStart(el.firstChild, 0);
    } else {
      r.setStart(el, 0);
    }
  } else {
    const last = el.lastChild;
    if (last && last.nodeType === Node.ELEMENT_NODE && last.tagName === 'BR') {
      r.setStartBefore(last);
    } else if (last?.nodeType === Node.TEXT_NODE) {
      r.setStart(last, last.nodeValue.length);
    } else {
      r.setStart(el, el.childNodes.length);
    }
  }
  r.collapse(true);
  sel.removeAllRanges();
  sel.addRange(r);
}

export function isWysUnitEmpty(el) {
  if (!el) return true;
  if (el.querySelector('[data-wys-node]')) return false;
  return (el.textContent || '').replace(/\u200B/g, '') === '';
}

export function syncWysUnitEmptyState(el) {
  if (!el || el.nodeType !== 1) return;
  if (isWysUnitEmpty(el)) {
    const children = Array.from(el.childNodes);
    const hasOnlyEmptyOrLoneBr =
      children.length > 0 &&
      children.every((n) => (n.nodeType === 3 && n.nodeValue.replace(/\u200B/g, '') === '') || (n.nodeType === 1 && n.tagName === 'BR')) &&
      children.filter((n) => n.nodeType === 1 && n.tagName === 'BR').length <= 1;
    if (hasOnlyEmptyOrLoneBr) {
      children.forEach((n) => {
        if (n.nodeType === 1 && n.tagName === 'BR') n.remove();
      });
    }
    el.dataset.wysEmpty = '1';
  } else {
    delete el.dataset.wysEmpty;
  }
}

export function isCaretAtStartOfUnit(range, unit) {
  if (!range.collapsed) return false;
  if (isWysUnitEmpty(unit)) return true;
  const pre = range.cloneRange();
  pre.selectNodeContents(unit);
  pre.setEnd(range.startContainer, range.startOffset);
  if (pre.toString().length > 0) return false;
  const frag = pre.cloneContents();
  return !frag.querySelector('br, [data-wys-node]');
}

export function isCaretAtEndOfUnit(range, unit) {
  if (!range.collapsed) return false;
  if (isWysUnitEmpty(unit)) return true;
  const post = range.cloneRange();
  post.selectNodeContents(unit);
  post.setStart(range.endContainer, range.endOffset);
  if (post.toString().length > 0) return false;
  const frag = post.cloneContents();
  if (frag.querySelector('[data-wys-node]')) return false;
  const brs = frag.querySelectorAll('br');
  return brs.length === 0 || (brs.length === 1 && unit.lastChild?.tagName === 'BR');
}

export function isCaretOnVisualEdge(range, unit, edge) {
  if (!range.collapsed) return false;
  if (isWysUnitEmpty(unit)) return true;
  if (edge === 'top' && isCaretAtStartOfUnit(range, unit)) return true;
  if (edge === 'bottom' && isCaretAtEndOfUnit(range, unit)) return true;
  const rects = range.getClientRects();
  const caretRect = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
  const unitRect = unit.getBoundingClientRect();
  if (!caretRect || (!caretRect.height && !caretRect.top)) return false;
  const lh = Math.max(caretRect.height || 18, 16);
  if (edge === 'top') return caretRect.top - unitRect.top < lh * 0.75;
  return unitRect.bottom - caretRect.bottom < lh * 0.75;
}

export function removeTopWysBlock(block) {
  if (!block || !getWysSurface()?.contains(block)) return;
  const next = block.nextElementSibling;
  const wasFirst = block === getWysSurface().firstElementChild;
  block.remove();
  if (wasFirst && next) {
    delete next.dataset.sepBefore;
  }
  if (!getWysSurface().firstElementChild) {
    const p = createEditableParagraph('输入正文，或键入 :: 插入卡片...');
    getWysSurface().appendChild(p);
    placeCaretAtWysUnit(p, false);
  }
}

export function unwrapListItemToParagraph(li) {
  const listEl = li?.parentElement;
  if (!listEl || (listEl.tagName !== 'UL' && listEl.tagName !== 'OL')) return null;
  const p = createEditableParagraph();
  if (!isWysUnitEmpty(li)) {
    while (li.firstChild) p.appendChild(li.firstChild);
  }
  const afterItems = [];
  let cursor = li.nextElementSibling;
  while (cursor) {
    const nxt = cursor.nextElementSibling;
    afterItems.push(cursor);
    cursor = nxt;
  }
  li.remove();
  listEl.dataset.wysEdited = '1';

  const hasBefore = listEl.children.length > 0;
  if (hasBefore) {
    if (listEl.nextSibling) getWysSurface().insertBefore(p, listEl.nextSibling);
    else getWysSurface().appendChild(p);
  } else {
    if (listEl.dataset.sepBefore !== undefined) p.dataset.sepBefore = listEl.dataset.sepBefore;
    if (afterItems.length === 0 && listEl.dataset.trailingWs !== undefined) {
      p.dataset.trailingWs = listEl.dataset.trailingWs;
    }
    listEl.replaceWith(p);
  }

  if (afterItems.length > 0) {
    const tailList = document.createElement(listEl.tagName.toLowerCase());
    tailList.dataset.wysEdited = '1';
    if (listEl.dataset.bullet) tailList.dataset.bullet = listEl.dataset.bullet;
    if (listEl.dataset.trailingWs !== undefined) tailList.dataset.trailingWs = listEl.dataset.trailingWs;
    afterItems.forEach((item) => tailList.appendChild(item));
    if (p.nextSibling) getWysSurface().insertBefore(tailList, p.nextSibling);
    else getWysSurface().appendChild(tailList);
  }
  syncWysUnitEmptyState(p);
  return p;
}

export function mergeEditableIntoTarget(sourceEl, targetEl) {
  // Record exact merge boundary using a temporary text marker
  const marker = document.createTextNode('');
  // Remove lone browser placeholder <br> inside target if empty
  if (isWysUnitEmpty(targetEl)) {
    targetEl.innerHTML = '';
  }
  targetEl.appendChild(marker);
  while (sourceEl.firstChild) {
    targetEl.appendChild(sourceEl.firstChild);
  }
  markTopWysBlockEdited(targetEl);
  targetEl.focus({ preventScroll: false });
  const sel = window.getSelection();
  if (sel) {
    const r = document.createRange();
    r.setStart(marker, 0);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  }
  marker.remove();
}

getWysSurface()?.addEventListener('input', (e) => {
  markTopWysBlockEdited(e.target);
  const unit = getActiveWysEditableUnit(e.target);
  if (unit) syncWysUnitEmptyState(unit);
  checkWysTypingShortcuts();
  syncWysToState();
});

// Allow clicking gaps between blocks, empty bottom canvas, or between adjacent cards to focus / insert a line!
getWysSurface()?.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || state.rawMdMode) return;
  if (e.target !== getWysSurface() && e.target.tagName !== 'UL' && e.target.tagName !== 'OL') return;
  e.preventDefault();
  closeNodePopover();

  const children = Array.from(getWysSurface().children);
  if (!children.length) {
    const p = createEditableParagraph('输入正文，或键入 :: 插入卡片...');
    getWysSurface().appendChild(p);
    placeCaretAtWysUnit(p, false);
    return;
  }

  const y = e.clientY;
  const firstRect = children[0].getBoundingClientRect();
  if (y < firstRect.top) {
    const firstUnit = getActiveWysEditableUnit(children[0]) || children[0].querySelector(WYS_EDITABLE_UNIT_SEL);
    if (firstUnit && children[0].isContentEditable) {
      placeCaretAtWysUnit(firstUnit, false);
    } else {
      const p = createEditableParagraph();
      if (children[0].dataset.sepBefore === '') delete children[0].dataset.sepBefore;
      getWysSurface().insertBefore(p, children[0]);
      placeCaretAtWysUnit(p, false);
      state.wysMutated = true;
      syncWysToState();
    }
    return;
  }

  const lastChild = children[children.length - 1];
  if (y > lastChild.getBoundingClientRect().bottom) {
    if (lastChild.tagName === 'P' && lastChild.isContentEditable) {
      placeCaretAtWysUnit(lastChild, true);
    } else {
      const p = createEditableParagraph();
      getWysSurface().appendChild(p);
      placeCaretAtWysUnit(p, false);
      state.wysMutated = true;
      syncWysToState();
    }
    return;
  }

  for (let i = 0; i < children.length; i += 1) {
    const cur = children[i];
    const r = cur.getBoundingClientRect();
    if (y >= r.top && y <= r.bottom) {
      const unit = cur.matches(WYS_EDITABLE_UNIT_SEL) ? cur : cur.querySelector(WYS_EDITABLE_UNIT_SEL);
      if (unit) placeCaretAtWysUnit(unit, true);
      return;
    }
    const nxt = children[i + 1];
    if (nxt) {
      const nr = nxt.getBoundingClientRect();
      if (y > r.bottom && y < nr.top) {
        const curEditable = cur.matches(WYS_EDITABLE_UNIT_SEL)
          ? cur
          : cur.tagName === 'UL' || cur.tagName === 'OL'
            ? cur.lastElementChild
            : cur.matches('.orbit-codeblock, .mz-admonition')
              ? Array.from(cur.querySelectorAll(WYS_EDITABLE_UNIT_SEL)).pop() || null
              : null;
        const nxtEditable = nxt.matches(WYS_EDITABLE_UNIT_SEL)
          ? nxt
          : nxt.tagName === 'UL' || nxt.tagName === 'OL'
            ? nxt.firstElementChild
            : nxt.matches('.orbit-codeblock, .mz-admonition')
              ? nxt.querySelector(WYS_EDITABLE_UNIT_SEL) || null
              : null;
        if (!curEditable && !nxtEditable) {
          const p = createEditableParagraph();
          getWysSurface().insertBefore(p, nxt);
          placeCaretAtWysUnit(p, false);
          state.wysMutated = true;
          syncWysToState();
        } else if (curEditable && (!nxtEditable || y - r.bottom <= nr.top - y)) {
          placeCaretAtWysUnit(curEditable, true);
        } else if (nxtEditable) {
          placeCaretAtWysUnit(nxtEditable, false);
        }
        return;
      }
    }
  }
});

getWysSurface()?.addEventListener('keydown', (e) => {
  if (state.caretMenu.open || e.isComposing || runtime.isComposing) return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const unit = getActiveWysEditableUnit(range.startContainer);
  if (!unit) return;
  const topBlock = unit.closest('#wysSurface > *');
  const isCodePre = unit.tagName === 'PRE';
  const isCalloutPart = unit.classList.contains('mz-admonition-title') || unit.classList.contains('mz-admonition-body');

  // 1. Cross-block Arrow navigation (ArrowUp / ArrowDown / ArrowLeft / ArrowRight)
  if (!e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
    if (e.key === 'ArrowLeft' && isCaretAtStartOfUnit(range, unit)) {
      const units = getWysEditableUnits();
      const idx = units.indexOf(unit);
      if (idx > 0) {
        e.preventDefault();
        placeCaretAtWysUnit(units[idx - 1], true);
      }
      return;
    }
    if (e.key === 'ArrowRight' && isCaretAtEndOfUnit(range, unit)) {
      const units = getWysEditableUnits();
      const idx = units.indexOf(unit);
      if (idx >= 0 && idx < units.length - 1) {
        e.preventDefault();
        placeCaretAtWysUnit(units[idx + 1], false);
      }
      return;
    }
    if (e.key === 'ArrowUp' && isCaretOnVisualEdge(range, unit, 'top')) {
      const units = getWysEditableUnits();
      const idx = units.indexOf(unit);
      if (idx > 0) {
        e.preventDefault();
        placeCaretAtWysUnit(units[idx - 1], true);
      }
      return;
    }
    if (e.key === 'ArrowDown' && isCaretOnVisualEdge(range, unit, 'bottom')) {
      const units = getWysEditableUnits();
      const idx = units.indexOf(unit);
      if (idx >= 0 && idx < units.length - 1) {
        e.preventDefault();
        placeCaretAtWysUnit(units[idx + 1], false);
      }
      return;
    }
  }

  // 2. Enter (split paragraph/heading/list/blockquote cleanly)
  if (e.key === 'Enter' && !e.shiftKey && !isCodePre && !isCalloutPart) {
    if (unit.tagName === 'LI') {
      e.preventDefault();
      if (isWysUnitEmpty(unit)) {
        const p = unwrapListItemToParagraph(unit);
        if (p) {
          placeCaretAtWysUnit(p, false);
          state.wysMutated = true;
          syncWysToState();
        }
        return;
      }
      if (topBlock) topBlock.dataset.wysEdited = '1';
      const tailRange = range.cloneRange();
      tailRange.selectNodeContents(unit);
      tailRange.setStart(range.endContainer, range.endOffset);
      const frag = tailRange.extractContents();
      const nextLi = document.createElement('li');
      nextLi.contentEditable = 'true';
      nextLi.appendChild(frag);
      if (isWysUnitEmpty(nextLi)) nextLi.innerHTML = '';
      if (unit.nextSibling) unit.parentElement.insertBefore(nextLi, unit.nextSibling);
      else unit.parentElement.appendChild(nextLi);
      placeCaretAtWysUnit(nextLi, false);
      state.wysMutated = true;
      syncWysToState();
      return;
    }

    if (/^(P|H[1-6]|BLOCKQUOTE)$/.test(unit.tagName)) {
      e.preventDefault();
      unit.dataset.wysEdited = '1';
      delete unit.dataset.wysTail;
      if (/^H[1-6]$/.test(unit.tagName) && isCaretAtStartOfUnit(range, unit) && !isWysUnitEmpty(unit)) {
        const aboveP = createEditableParagraph();
        if (unit.dataset.sepBefore === '') delete unit.dataset.sepBefore;
        getWysSurface().insertBefore(aboveP, unit);
        placeCaretAtWysUnit(unit, false);
        state.wysMutated = true;
        syncWysToState();
        return;
      }
      if (unit.tagName === 'BLOCKQUOTE' && isWysUnitEmpty(unit)) {
        const p = createEditableParagraph();
        unit.replaceWith(p);
        placeCaretAtWysUnit(p, false);
        state.wysMutated = true;
        syncWysToState();
        return;
      }
      const tailRange = range.cloneRange();
      tailRange.selectNodeContents(unit);
      tailRange.setStart(range.endContainer, range.endOffset);
      const frag = tailRange.extractContents();

      const nextP = createEditableParagraph();
      nextP.appendChild(frag);
      if (isWysUnitEmpty(nextP)) nextP.innerHTML = '';
      if (unit.nextSibling) getWysSurface().insertBefore(nextP, unit.nextSibling);
      else getWysSurface().appendChild(nextP);

      placeCaretAtWysUnit(nextP, false);
      state.wysMutated = true;
      syncWysToState();
      return;
    }
  }

  // 3. Backspace at start of block: unwrap # / > / - / 1. or delete empty line / merge up!
  if (e.key === 'Backspace' && !isCodePre && !isCalloutPart && isCaretAtStartOfUnit(range, unit)) {
    if (/^H[1-6]$/.test(unit.tagName) || unit.tagName === 'BLOCKQUOTE') {
      e.preventDefault();
      const p = createEditableParagraph();
      if (unit.dataset.sepBefore !== undefined) p.dataset.sepBefore = unit.dataset.sepBefore;
      if (unit.dataset.trailingWs !== undefined) p.dataset.trailingWs = unit.dataset.trailingWs;
      if (!isWysUnitEmpty(unit)) {
        while (unit.firstChild) p.appendChild(unit.firstChild);
      }
      syncWysUnitEmptyState(p);
      unit.replaceWith(p);
      placeCaretAtWysUnit(p, false);
      state.wysMutated = true;
      syncWysToState();
      return;
    }

    if (unit.tagName === 'LI') {
      e.preventDefault();
      const prevLi = unit.previousElementSibling;
      if (!prevLi || isWysUnitEmpty(unit)) {
        const p = unwrapListItemToParagraph(unit);
        if (p) {
          placeCaretAtWysUnit(p, false);
          state.wysMutated = true;
          syncWysToState();
        }
      } else {
        mergeEditableIntoTarget(unit, prevLi);
        unit.remove();
        if (topBlock) topBlock.dataset.wysEdited = '1';
        state.wysMutated = true;
        syncWysToState();
      }
      return;
    }

    if (unit.tagName === 'P') {
      const prevBlock = unit.previousElementSibling;
      if (!prevBlock) return;
      e.preventDefault();

      const prevTarget =
        prevBlock.matches('#wysSurface > p, #wysSurface > h1, #wysSurface > h2, #wysSurface > h3, #wysSurface > h4, #wysSurface > h5, #wysSurface > h6, #wysSurface > blockquote')
          ? prevBlock
          : prevBlock.tagName === 'UL' || prevBlock.tagName === 'OL'
            ? prevBlock.lastElementChild
            : null;

      if (prevTarget) {
        if (isWysUnitEmpty(unit)) {
          removeTopWysBlock(unit);
          placeCaretAtWysUnit(prevTarget, true);
        } else {
          mergeEditableIntoTarget(unit, prevTarget);
          removeTopWysBlock(unit);
        }
        state.wysMutated = true;
        syncWysToState();
      } else {
        // Previous sibling is a non-editable block (card / image / math / code / callout)
        const units = getWysEditableUnits();
        const idx = units.indexOf(unit);
        const removed = isWysUnitEmpty(unit) && Boolean(unit.nextElementSibling);
        if (removed) {
          removeTopWysBlock(unit);
          state.wysMutated = true;
          syncWysToState();
        }
        if (idx > 0) {
          placeCaretAtWysUnit(units[idx - 1], true);
        } else if (removed && units[1]) {
          placeCaretAtWysUnit(units[1], false);
        }
      }
      return;
    }
  }

  // 4. Forward Delete at end of block: pull next editable block up or delete next empty line!
  if (e.key === 'Delete' && !isCodePre && !isCalloutPart && isCaretAtEndOfUnit(range, unit)) {
    if (unit.tagName === 'LI') {
      const nextLi = unit.nextElementSibling;
      if (nextLi) {
        e.preventDefault();
        mergeEditableIntoTarget(nextLi, unit);
        nextLi.remove();
        if (topBlock) topBlock.dataset.wysEdited = '1';
        state.wysMutated = true;
        syncWysToState();
      }
      return;
    }

    if (/^(P|H[1-6]|BLOCKQUOTE)$/.test(unit.tagName)) {
      const nextBlock = unit.nextElementSibling;
      if (!nextBlock) return;
      if (/^(P|H[1-6]|BLOCKQUOTE)$/.test(nextBlock.tagName)) {
        e.preventDefault();
        if (isWysUnitEmpty(nextBlock)) {
          removeTopWysBlock(nextBlock);
        } else {
          mergeEditableIntoTarget(nextBlock, unit);
          removeTopWysBlock(nextBlock);
        }
        state.wysMutated = true;
        syncWysToState();
      } else if ((nextBlock.tagName === 'UL' || nextBlock.tagName === 'OL') && nextBlock.firstElementChild) {
        e.preventDefault();
        const firstLi = nextBlock.firstElementChild;
        mergeEditableIntoTarget(firstLi, unit);
        firstLi.remove();
        if (!nextBlock.firstElementChild) removeTopWysBlock(nextBlock);
        else nextBlock.dataset.wysEdited = '1';
        state.wysMutated = true;
        syncWysToState();
      }
    }
  }
});

getWysSurface()?.addEventListener('paste', async (e) => {
  const files = Array.from(e.clipboardData?.files || []).filter(
    (f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name || '')
  );
  if (files.length > 0 && state.currentPost) {
    e.preventDefault();
    const originId = state.currentPost._clientId;
    const originLoc = state.activeLocale;
    for (const file of files) {
      try {
        const { url, fileName } = await uploadMediaFile(file, 'posts');
        insertUploadedImageNodeForOrigin(originId, originLoc, url, fileName.replace(/\.[^.]+$/, ''));
        showToast('粘贴图片已上传插入');
      } catch (err) {
        showToast(err.message);
      }
    }
    return;
  }

  const pasted = (e.clipboardData?.getData('text') || '').trim();
  if (/^https?:\/\/[^\s]+$/i.test(pasted)) {
    e.preventDefault();
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    markTopWysBlockEdited(range.startContainer);
    range.deleteContents();
    const a = document.createElement('a');
    a.className = 'wys-link';
    a.href = pasted;
    a.dataset.wysNode = 'link';
    a.dataset.href = pasted;
    a.textContent = pasted;
    range.insertNode(a);
    range.setStartAfter(a);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    syncWysToState();
    openNodePopover(a);
  }
});

if (typeof document !== 'undefined') for (const dropZoneId of ['wysSurface', 'rawMdTextarea']) {
  const dz = document.getElementById(dropZoneId);
  dz?.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  dz?.addEventListener('drop', async (e) => {
    const files = Array.from(e.dataTransfer?.files || []).filter(
      (f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name || '')
    );
    if (!files.length || !state.currentPost) return;
    e.preventDefault();
    const originId = state.currentPost._clientId;
    const originLoc = state.activeLocale;
    for (const file of files) {
      try {
        const { url, fileName } = await uploadMediaFile(file, 'posts');
        insertUploadedImageNodeForOrigin(originId, originLoc, url, fileName.replace(/\.[^.]+$/, ''));
        showToast('拖入图片已上传插入');
      } catch (err) {
        showToast(err.message);
      }
    }
  });
}

if (typeof document !== 'undefined') document.addEventListener('compositionstart', () => {
  runtime.isComposing = true;
});
if (typeof document !== 'undefined') document.addEventListener('compositionend', (e) => {
  runtime.isComposing = false;
  if (document.activeElement?.closest('#wysSurface')) {
    markTopWysBlockEdited(e.target);
    checkWysTypingShortcuts();
    syncWysToState();
  }
});
