import { addLog, apiFetch, autoGrow, resolveDisplayImageUrl, setSaveIndicator, showToast } from './modules/api.js';
import './modules/events-click.js';
import { renderLatexToHtml } from './modules/math.js';
import { activeDocFields, flushAllPendingSaves, flushSingleTaxonomyKey, markAllPostVariantsStaleOnSourceEdit, markPostLocaleDirty, scheduleAboutSave, scheduleArtworkSave, scheduleDiariesSave, scheduleFriendsSave, schedulePostSave, scheduleProjectsSave, scheduleSettingsSave, syncWysToState, updateSummaryFromCurrentPost } from './modules/persistence.js';
import { DEFAULT_PROVIDER_MODELS, PROVIDER_DEFAULT_API_BASES, escapeHtml, makeFallbackThumbUri, pendingTaxonomyTimers, runtime, state } from './modules/state.js';
import { renderSettingsModal } from './modules/views-collections.js';
import { isUnlockedDraftChange, renderLeftList, renderPostEditor, renderPublishReviewModal, renderThemeAndShell, renderWordCount } from './modules/views-posts.js';
import { applyYmdTargetValue, closeCaretMenu, closeNodePopover, closeYmdPicker, insertRenderedDirectiveFromMenu, renderCaretMenuList, renderCategoryPopoverList } from './modules/widgets.js';
import { loadWorkspaceData } from './modules/workspace.js';
import { buildCardInnerHtml, buildRichBlockPreviewHtml, markTopWysBlockEdited } from './modules/wys-codec.js';
import './modules/wys-editing.js';

document.addEventListener('input', (e) => {
  const el = e.target;
  if (!el) return;

  if (el.id === 'listSearch') {
    state.search = el.value;
    renderLeftList();
  } else if (el.id === 'titleInput' && state.currentPost) {
    autoGrow(el, 32);
    activeDocFields().title = el.value;
    if (state.activeLocale === 'zh') markAllPostVariantsStaleOnSourceEdit(state.currentPost);
    schedulePostSave();
  } else if (el.id === 'descInput' && state.currentPost) {
    autoGrow(el, 38);
    activeDocFields().description = el.value;
    if (state.activeLocale === 'zh') markAllPostVariantsStaleOnSourceEdit(state.currentPost);
    document.getElementById('descCountText').textContent = `${el.value.length} 字`;
    schedulePostSave();
  } else if (el.id === 'postCoverUrlInp' && state.currentPost && state.activeLocale === 'zh') {
    const val = el.value.trim();
    state.currentPost.frontmatter.image = val;
    const heroImg = document.getElementById('postHeroImg');
    if (heroImg && val) {
      heroImg.src = resolveDisplayImageUrl(val, 'post', state.currentPost.frontmatter.title);
    }
    schedulePostSave();
  } else if (el.id === 'slugInput' && state.currentPost) {
    const prevSlug = state.currentPost.slug;
    const clean = el.value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9/_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (state.currentPost.isNewUnsaved) {
      if (clean) {
        state.currentPost.slug = clean;
        state.activeSlug = clean;
        state.currentPost.frontmatter.permalink = clean.split('/').pop();
        document.getElementById('crumbLeaf').textContent = `${clean}.md`;
      }
    } else {
      state.currentPost.frontmatter.permalink = clean;
    }
    schedulePostSave(prevSlug);
  } else if (el.id === 'pubFlipDraftsChk') {
    const unlocked = (state.publishReview.changes || []).filter(isUnlockedDraftChange);
    for (const c of unlocked) {
      state.publishReview.draftPublishMap[c.slug] = el.checked;
    }
    renderPublishReviewModal();
  } else if (el.id === 'publishExcludeCheck' && state.currentPost) {
    state.currentPost.frontmatter.publishExclude = el.checked;
    if (el.checked) {
      state.currentPost.frontmatter.draft = true;
    }
    schedulePostSave();
    renderPostEditor(false);
  } else if (el.id === 'pinnedCheck' && state.currentPost) {
    state.currentPost.frontmatter.pinned = el.checked;
    schedulePostSave();
  } else if (el.id === 'encryptedCheck' && state.currentPost) {
    state.currentPost.frontmatter.encrypted = el.checked;
    if (!el.checked) {
      state.currentPost.frontmatter.password = '';
      const pwInp = document.getElementById('passwordInput');
      if (pwInp) pwInp.value = '';
    }
    document.getElementById('passwordInput')?.classList.toggle('hidden', !el.checked);
    if (el.checked && !String(state.currentPost.frontmatter.password || '').trim()) {
      state.postEditGen += 1;
      state.postDirty = true;
      markPostLocaleDirty(state.currentPost, 'zh');
      setSaveIndicator('dirty', '需填写加密密码');
      updateSummaryFromCurrentPost(state.currentPost);
      renderLeftList();
      document.getElementById('passwordInput')?.focus();
    } else {
      schedulePostSave();
    }
  } else if (el.id === 'passwordInput' && state.currentPost) {
    state.currentPost.frontmatter.password = el.value;
    schedulePostSave();
  } else if (el.id === 'rawMdTextarea' && state.currentPost) {
    autoGrow(el, 380);
    activeDocFields().body = el.value;
    if (state.activeLocale === 'zh') {
      markAllPostVariantsStaleOnSourceEdit(state.currentPost);
    }
    schedulePostSave();
    renderWordCount();
  } else if (el.id === 'npMathInput' && state.activeNodeEl) {
    if (el.tagName === 'TEXTAREA') autoGrow(el, 76);
    state.activeNodeEl.dataset.latex = el.value;
    state.activeNodeEl.innerHTML = renderLatexToHtml(
      el.value,
      state.activeNodeEl.dataset.wysNode === 'math-block'
    );
    markTopWysBlockEdited(state.activeNodeEl);
    syncWysToState();
  } else if (el.id === 'npRichMdInput' && state.activeNodeEl) {
    autoGrow(el, 100);
    state.activeNodeEl.dataset.rawMd = el.value;
    state.activeNodeEl.innerHTML = buildRichBlockPreviewHtml(
      el.value,
      state.activeNodeEl.dataset.label || '结构块'
    );
    markTopWysBlockEdited(state.activeNodeEl);
    syncWysToState();
  } else if (el.id === 'catFilterInput') {
    state.catSuggest.query = el.value;
    state.catSuggest.selectedIdx = 0;
    renderCategoryPopoverList();
  } else if (el.id === 'ymdDirectInput') {
    const v = el.value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      const [yy, mm] = v.split('-').map(Number);
      if (mm >= 1 && mm <= 12) {
        state.ymdPicker.value = v;
        state.ymdPicker.viewYear = yy;
        state.ymdPicker.viewMonth = mm;
        applyYmdTargetValue(state.ymdPicker.targetKind, v);
      }
    }
  } else if (el.id === 'npCardInput' && state.activeNodeEl) {
    state.activeNodeEl.dataset.val = el.value;
    state.activeNodeEl.innerHTML = buildCardInnerHtml(state.activeNodeEl.dataset.kind, el.value);
    markTopWysBlockEdited(state.activeNodeEl);
    syncWysToState();
  } else if ((el.id === 'npLinkText' || el.id === 'npLinkHref') && state.activeNodeEl) {
    const txt = document.getElementById('npLinkText').value;
    const href = document.getElementById('npLinkHref').value;
    state.activeNodeEl.textContent = txt || href;
    state.activeNodeEl.dataset.href = href;
    state.activeNodeEl.setAttribute('href', href);
    markTopWysBlockEdited(state.activeNodeEl);
    syncWysToState();
  } else if ((el.id === 'npImgAlt' || el.id === 'npImgSrc') && state.activeNodeEl) {
    const alt = document.getElementById('npImgAlt').value;
    const src = document.getElementById('npImgSrc').value;
    state.activeNodeEl.dataset.alt = alt;
    state.activeNodeEl.dataset.src = src;
    const img = state.activeNodeEl.querySelector('img');
    const cap = state.activeNodeEl.querySelector('figcaption');
    if (img) img.src = resolveDisplayImageUrl(src, 'post', alt);
    if (cap) cap.innerHTML = `${escapeHtml(alt || '图片')} · <span class="mono">${escapeHtml(src)}</span>`;
    markTopWysBlockEdited(state.activeNodeEl);
    syncWysToState();
  } else if (el.id === 'aboutMdTextarea') {
    autoGrow(el, 260);
    if (state.aboutLocale === 'zh') {
      state.about.zh = el.value;
    } else {
      if (!state.about.variants[state.aboutLocale]) {
        state.about.variants[state.aboutLocale] = { body: '', revision: '' };
      }
      state.about.variants[state.aboutLocale].body = el.value;
    }
    scheduleAboutSave();
  } else if (el.dataset.pfield) {
    const p =
      state.projects.find((x) => x._clientId === state.activeProjectClientId) ||
      (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
    if (!p) return;
    const f = el.dataset.pfield;
    if (f === 'id') {
      if (!p._prevId) p._prevId = p.id;
      p.draftId = el.value.trim();
      document.getElementById('crumbLeaf').textContent = p.draftId || p.id;
    } else {
      p[f] = el.type === 'checkbox' ? el.checked : el.value;
      if (f === 'enDesc' || f === 'jaDesc') p._editedTranslations = true;
    }
    if (f === 'image') {
      const hero = document.getElementById('projHeroImg');
      if (hero && p.image) hero.src = resolveDisplayImageUrl(p.image, 'project', p.title);
    }
    if (el.tagName === 'TEXTAREA') autoGrow(el, 60);
    scheduleProjectsSave();
  } else if (el.dataset.afield) {
    const a = state.artworks.find((x) => x.file === state.activeArtworkFile);
    if (!a) return;
    const f = el.dataset.afield;
    if (f === 'file') {
      a.draftFile = el.value.trim();
      a._fileDirty = true;
    } else {
      a[f] = el.type === 'checkbox' ? el.checked : el.value;
      a._metaDirty = true;
    }
    if (el.tagName === 'TEXTAREA') autoGrow(el, 60);
    scheduleArtworkSave(a);
  } else if (el.dataset.diaryCid || el.dataset.diaryDate) {
    const d =
      (el.dataset.diaryCid && state.diaries.find((x) => x._clientId === el.dataset.diaryCid)) ||
      (el.dataset.diaryDate && state.diaries.find((x) => x.date === el.dataset.diaryDate));
    if (!d) return;
    d[el.dataset.dfield] = el.value;
    if (el.dataset.dfield === 'en' || el.dataset.dfield === 'ja') d._editedTranslations = true;
    if (el.tagName === 'TEXTAREA') autoGrow(el, 46);
    scheduleDiariesSave();
  } else if (el.dataset.ffield) {
    const f =
      (state.activeFriendClientId &&
        state.friends.find((x) => x._clientId === state.activeFriendClientId)) ||
      state.friends.find((x) => x.id === state.activeFriendId);
    if (!f) return;
    const k = el.dataset.ffield;
    f[k] = el.value;
    if (k === 'imgurl') {
      const av = document.getElementById('friendHeroImg');
      if (av) av.src = resolveDisplayImageUrl(f.imgurl, 'friend', f.title) || makeFallbackThumbUri('friend', f.title, '');
    }
    if (el.tagName === 'TEXTAREA') autoGrow(el, 52);
    scheduleFriendsSave();
  } else if (el.dataset.sfield) {
    const sf = el.dataset.sfield;
    if (el.type === 'checkbox') state.settings[sf] = el.checked;
    else if (el.type === 'number') state.settings[sf] = Number(el.value) || 0;
    else state.settings[sf] = el.value;

    if (sf === 'llmApiKey') {
      const curProv = state.settings.llmBackend;
      if (curProv && curProv !== 'codex-cli') {
        state.providerKeyDrafts[curProv] = el.value;
        if (el.value === '') {
          state.clearProviderKeys[curProv] = true;
        } else {
          delete state.clearProviderKeys[curProv];
        }
      }
    } else if (sf === 'llmBackend') {
      const nextBackend = el.value;
      const allDefaults = Object.values(PROVIDER_DEFAULT_API_BASES);
      if (!state.settings.llmApiBase || allDefaults.includes(state.settings.llmApiBase)) {
        state.settings.llmApiBase =
          PROVIDER_DEFAULT_API_BASES[nextBackend] || PROVIDER_DEFAULT_API_BASES['openai-api'];
      }
      state.settings.llmApiKey =
        nextBackend === 'codex-cli'
          ? ''
          : state.providerKeyDrafts[nextBackend] ??
            (state.settings.providerHasKeys?.[nextBackend] ? '••••••••' : '');
      const fallback = DEFAULT_PROVIDER_MODELS[nextBackend] || DEFAULT_PROVIDER_MODELS['openai-api'];
      state.settings.detectedModels = [...fallback];
      if (state.settings.llmModel && !fallback.includes(state.settings.llmModel)) {
        state.settings.llmModel = '';
      }
      state.settings.lastProbeStatus = '正在自动探测模型...';
      const probeSeq = ++state.modelProbeSeq;
      renderSettingsModal();
      apiFetch('/api/settings/probe-models', {
        json: {
          llmBackend: state.settings.llmBackend,
          llmApiBase: state.settings.llmApiBase,
          llmApiKey: state.settings.llmApiKey,
        },
      })
        .then((probe) => {
          if (probeSeq !== state.modelProbeSeq || state.settings.llmBackend !== nextBackend) return;
          if (Array.isArray(probe.models) && probe.models.length) {
            state.settings.detectedModels = state.settings.llmModel
              ? [...new Set([state.settings.llmModel, ...probe.models])]
              : [...probe.models];
          }
          state.settings.lastProbeStatus = probe.message || '';
          if (state.settingsOpen && state.settingsTab === 'llm') renderSettingsModal();
        })
        .catch(() => {});
    }
    renderThemeAndShell();
    scheduleSettingsSave();
  } else if (el.dataset.transLang) {
    const langSet = new Set(Array.isArray(state.settings.transLangs) ? state.settings.transLangs : []);
    if (el.checked) langSet.add(el.dataset.transLang);
    else langSet.delete(el.dataset.transLang);
    state.settings.transLangs = [...langSet];
    scheduleSettingsSave();
  } else if (el.dataset.taxKind) {
    const kind = el.dataset.taxKind;
    const key = el.dataset.taxKey;
    const entry = state[kind]?.[key];
    if (entry) {
      entry[el.dataset.taxCol] = el.value;
      const mapKey = `${kind}:${key}`;
      const prev = pendingTaxonomyTimers.get(mapKey);
      if (prev) clearTimeout(prev.timer);
      const payload = {
        kind,
        key,
        zh_CN: entry.zh,
        en: entry.en,
        ja: entry.ja,
        aliases: entry.aliases,
      };
      const timer = setTimeout(() => {
        flushSingleTaxonomyKey(mapKey).catch((err) => showToast(err.message));
      }, 600);
      pendingTaxonomyTimers.set(mapKey, { timer, payload });
    }
  }
});

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    flushAllPendingSaves()
      .then(() => showToast('已保存'))
      .catch((err) => showToast(err.message));
    return;
  }

  if (state.caretMenu.open && !runtime.isComposing) {
    const items = state.caretMenu.items;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      state.caretMenu.selectedIdx = (state.caretMenu.selectedIdx + 1) % items.length;
      renderCaretMenuList();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      state.caretMenu.selectedIdx = (state.caretMenu.selectedIdx - 1 + items.length) % items.length;
      renderCaretMenuList();
      return;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      insertRenderedDirectiveFromMenu(state.caretMenu.selectedIdx);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeCaretMenu();
      return;
    }
  }

  if (e.key === 'Escape') {
    if (state.activeNodeEl) {
      e.preventDefault();
      closeNodePopover();
    } else if (state.publishReview.open) {
      e.preventDefault();
      state.publishReview.open = false;
      renderPublishReviewModal();
    } else if (state.settingsOpen) {
      e.preventDefault();
      state.settingsOpen = false;
      renderSettingsModal();
    }
  }

  if (e.target?.id === 'catFilterInput' && !runtime.isComposing) {
    const list = state.catSuggest.matches || [];
    if (e.key === 'ArrowDown' && list.length) {
      e.preventDefault();
      state.catSuggest.selectedIdx = (state.catSuggest.selectedIdx + 1) % list.length;
      renderCategoryPopoverList();
      return;
    }
    if (e.key === 'ArrowUp' && list.length) {
      e.preventDefault();
      state.catSuggest.selectedIdx = (state.catSuggest.selectedIdx - 1 + list.length) % list.length;
      renderCategoryPopoverList();
      return;
    }
    if (e.key === 'Enter' && list.length) {
      e.preventDefault();
      const picked = list[state.catSuggest.selectedIdx];
      const btnEl = document.querySelector(`#catOptionsList [data-cat="${picked.key}"]`);
      btnEl?.click();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      document.getElementById('catPopover')?.classList.add('hidden');
      return;
    }
  }

  if (e.target?.id === 'ymdDirectInput' && e.key === 'Enter') {
    e.preventDefault();
    const v = e.target.value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      applyYmdTargetValue(state.ymdPicker.targetKind, v);
      closeYmdPicker();
    }
    return;
  }

  if (e.target?.id === 'npMathInput' || e.target?.id === 'npRichMdInput') {
    const isTextarea = e.target.tagName === 'TEXTAREA';
    if ((!isTextarea && e.key === 'Enter') || (isTextarea && e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
      e.preventDefault();
      closeNodePopover();
      return;
    }
  }

  if (e.key === 'Enter' && (e.target?.id === 'npCardInput' || e.target?.id === 'npLinkHref' || e.target?.id === 'authTokenInput')) {
    e.preventDefault();
    if (e.target.id === 'authTokenInput') {
      document.querySelector('[data-action="submit-auth-token"]')?.click();
    } else {
      closeNodePopover();
    }
  }
});

window.addEventListener('beforeunload', (e) => {
  if (
    state.postDirty ||
    state.projectsDirty ||
    state.artworkDirty ||
    state.diariesDirty ||
    state.friendsDirty ||
    state.aboutDirty ||
    state.pendingUploads.size > 0
  ) {
    e.preventDefault();
    e.returnValue = '';
  }
});

/* ===================================================================
   Boot
   =================================================================== */
renderThemeAndShell();
apiFetch('/api/auth/check')
  .then((chk) => {
    if (chk.authRequired && !chk.authenticated) {
      document.getElementById('authModal')?.classList.remove('hidden');
      document.getElementById('authTokenInput')?.focus();
      return;
    }
    return loadWorkspaceData(false);
  })
  .catch((err) => {
    addLog(`初始化连接提示: ${err.message}`);
  });

window.addEventListener('katex-ready', () => {
  document.querySelectorAll('[data-wys-node="math-block"], [data-wys-node="math-inline"]').forEach((el) => {
    el.innerHTML = renderLatexToHtml(el.dataset.latex || '', el.dataset.wysNode === 'math-block');
  });
});
