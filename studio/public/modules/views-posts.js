import { autoGrow, resolveDisplayImageUrl } from './api.js';
import { activeDocFields, normalizeUiPostLocale, resolveCategoryKey, resolveTagKey } from './persistence.js';
import { escapeHtml, makeFallbackThumbUri, state, todayIsoDate } from './state.js';
import { renderCreateView, renderDiaryView, renderPagesView, renderSettingsModal } from './views-collections.js';
import { closeNodePopover, wireTagAutocompleteInput } from './widgets.js';
import { buildWysDomFromMarkdown } from './wys-codec.js';

/* ===================================================================
   View Renderers
   =================================================================== */
export function renderThemeAndShell() {
  document.documentElement.setAttribute('data-palette', state.palette);
  document.documentElement.setAttribute('data-mode', state.theme);
  document.getElementById('palCoolBtn')?.classList.toggle('on', state.palette === 'cool');
  document.getElementById('palWarmBtn')?.classList.toggle('on', state.palette === 'warm');
  const themeBtn = document.getElementById('themeToggleBtn');
  if (themeBtn) themeBtn.textContent = state.theme === 'dark' ? '深色' : '浅色';

  const ws = document.getElementById('workspaceGrid');
  ws?.classList.toggle('left-collapsed', state.leftCollapsed);
  ws?.classList.toggle('right-open', state.rightOpen);
  document.getElementById('toggleLeftBtn')?.classList.toggle('on', !state.leftCollapsed);
  document.getElementById('toggleRightBtn')?.classList.toggle('on', state.rightOpen);

  const storageEl = document.getElementById('storageReadout');
  if (storageEl) {
    storageEl.innerHTML = state.settings.r2Enabled
      ? `<span class="sd ok" style="margin-right:5px;"></span>R2`
      : `<span class="sd wait" style="margin-right:5px;"></span>本地图片`;
  }

  const prevEl = document.getElementById('previewReadout');
  const stopBtn = document.getElementById('stopPreviewBtn');
  if (prevEl) {
    prevEl.innerHTML = state.previewStatus?.running
      ? `<span class="sd ok" style="margin-right:5px;"></span>预览运行中 :${state.previewStatus.port || state.settings.previewPort}`
      : '预览休眠';
  }
  stopBtn?.classList.toggle('hidden', !state.previewStatus?.running);
}

export function renderSectionNav() {
  document.querySelectorAll('#sectionSwitch button').forEach((b) => {
    b.classList.toggle('on', b.dataset.sec === state.section);
  });

  const subNav = document.getElementById('sideSubNav');
  const listTools = document.getElementById('sideListTools');
  const filterStrip = document.getElementById('postFilterStrip');
  document.getElementById('rawToggleBtn')?.classList.toggle('hidden', state.section !== 'posts');
  filterStrip?.classList.toggle('hidden', state.section !== 'posts');

  // Hide top prep button on non-translatable views (artworks & friends)
  const noPrepApplicable =
    (state.section === 'create' && state.createTab === 'artworks') ||
    (state.section === 'pages' && state.pagesTab === 'friends');
  document.getElementById('prepActionBtn')?.classList.toggle('hidden', noPrepApplicable);

  if (state.section === 'create') {
    subNav.classList.remove('hidden');
    subNav.innerHTML = `
      <button type="button" class="sub-pill ${state.createTab === 'projects' ? 'on' : ''}" data-action="set-create-tab" data-ctab="projects">项目 (${state.projects.length})</button>
      <button type="button" class="sub-pill ${state.createTab === 'artworks' ? 'on' : ''}" data-action="set-create-tab" data-ctab="artworks">画廊 (${state.artworks.length})</button>`;
    listTools.classList.remove('hidden');
  } else if (state.section === 'pages') {
    subNav.classList.remove('hidden');
    subNav.innerHTML = `
      <button type="button" class="sub-pill ${state.pagesTab === 'friends' ? 'on' : ''}" data-action="set-pages-tab" data-ptab="friends">友链 (${state.friends.length})</button>
      <button type="button" class="sub-pill ${state.pagesTab === 'about' ? 'on' : ''}" data-action="set-pages-tab" data-ptab="about">关于</button>`;
    listTools.classList.toggle('hidden', state.pagesTab === 'about');
  } else if (state.section === 'posts') {
    subNav.classList.add('hidden');
    listTools.classList.remove('hidden');
  } else {
    subNav.classList.add('hidden');
    listTools.classList.add('hidden');
  }

  document.getElementById('viewPosts')?.classList.toggle('hidden', state.section !== 'posts');
  document.getElementById('viewCreate')?.classList.toggle('hidden', state.section !== 'create');
  document.getElementById('viewDiary')?.classList.toggle('hidden', state.section !== 'diary');
  document.getElementById('viewPages')?.classList.toggle('hidden', state.section !== 'pages');

  const titles = { posts: '文章', create: '创作', diary: '动态', pages: '页面' };
  document.getElementById('crumbSection').textContent = titles[state.section] || '文章';
}

export function getConfiguredPostLocaleSpecs() {
  const rawList = Array.isArray(state.settings.transLangs) ? state.settings.transLangs : ['en', 'ja'];
  const specs = [];
  const seen = new Set();
  for (const raw of rawList) {
    const norm = String(raw || '').trim().toLowerCase().replace(/_/g, '-');
    if (!norm) continue;
    let key = norm;
    let badge = norm.toUpperCase();
    if (norm === 'ja' || norm === 'jp' || norm === 'ja-jp') {
      key = 'ja';
      badge = 'JA';
    } else if (norm === 'en' || norm.startsWith('en-')) {
      key = 'en';
      badge = 'EN';
    } else if (norm === 'zh-tw' || norm === 'tw') {
      key = 'zh-tw';
      badge = 'TW';
    }
    if (!seen.has(key)) {
      seen.add(key);
      specs.push({ key, statusKey: key === 'zh-tw' ? 'zh_TW' : key, badge });
    }
  }
  return specs;
}

export function isPostLocaleSynced(post, spec) {
  const ts = post.translationStatus || {};
  return ts[spec.key] === 'synced' || ts[spec.statusKey] === 'synced';
}

export function renderLeftList() {
  const box = document.getElementById('leftItemList');
  if (!box) return;
  const q = state.search.trim().toLowerCase();

  if (state.section === 'posts') {
    const langSpecs = getConfiguredPostLocaleSpecs();
    const items = state.postsList.filter((p) => {
      const allSynced = langSpecs.every((sp) => isPostLocaleSynced(p, sp));
      if (state.filter === 'draft' && !p.draft) return false;
      if (state.filter === 'stale' && (langSpecs.length === 0 || allSynced)) return false;
      return !q || (p.title || '').toLowerCase().includes(q) || p.slug.toLowerCase().includes(q);
    });
    box.innerHTML = items
      .map((p) => {
        const allSynced = langSpecs.every((sp) => isPostLocaleSynced(p, sp));
        const dot = p.draft || !allSynced ? 'wait' : 'ok';
        const catKey = resolveCategoryKey(p.category);
        const catName = state.categories[catKey]?.zh || p.category || '未分类';
        const chipsHtml = langSpecs
          .map(
            (sp) =>
              `<span class="loc-chip ${isPostLocaleSynced(p, sp) ? 'ok' : 'stale'}">${escapeHtml(sp.badge)}</span>`
          )
          .join('');
        return `
          <button type="button" class="tree-item ${p.slug === state.activeSlug ? 'on' : ''}" data-action="select-post" data-slug="${escapeHtml(p.slug)}">
            <div class="tree-col">
              <div class="tree-item-top"><span class="sd ${dot}"></span><span class="tree-title">${escapeHtml(p.title || p.slug)}</span>${p.publishExclude ? '<span class="tree-lock-tag">不发</span>' : ''}</div>
              <div class="tree-sub" style="padding-left:13px;">
                <span>${escapeHtml(catName)}</span><span>·</span><span class="mono">${escapeHtml(p.published || '')}</span>
                ${chipsHtml ? `<span class="locale-mini">${chipsHtml}</span>` : ''}
              </div>
            </div>
          </button>`;
      })
      .join('');
    return;
  }

  if (state.section === 'create' && state.createTab === 'projects') {
    const items = state.projects.filter(
      (p) => !q || (p.title || '').toLowerCase().includes(q) || (p.id || '').toLowerCase().includes(q)
    );
    box.innerHTML = items
      .map((p) => {
        const thumb = resolveDisplayImageUrl(p.image, 'project', p.title) || makeFallbackThumbUri('project', p.title, p.category);
        const isOn = state.activeProjectClientId
          ? p._clientId === state.activeProjectClientId
          : p.id === state.activeProjectId;
        return `
          <button type="button" class="tree-item ${isOn ? 'on' : ''}" data-action="select-project" data-id="${escapeHtml(p.id)}" data-cid="${escapeHtml(p._clientId || '')}">
            <img class="tree-thumb" src="${escapeHtml(thumb)}" alt="" />
            <div class="tree-col">
              <div class="tree-item-top"><span class="tree-title">${escapeHtml(p.title || p.id)}</span></div>
              <div class="tree-sub"><span>${escapeHtml(p.category || 'other')}</span><span>·</span><span class="mono">${escapeHtml(p.startDate || '')}</span></div>
            </div>
          </button>`;
      })
      .join('');
    return;
  }

  if (state.section === 'create' && state.createTab === 'artworks') {
    const items = state.artworks.filter(
      (a) => !q || (a.title || '').toLowerCase().includes(q) || a.file.toLowerCase().includes(q)
    );
    box.innerHTML = items
      .map(
        (a) => `
        <button type="button" class="tree-item ${a.file === state.activeArtworkFile ? 'on' : ''}" data-action="select-artwork" data-file="${escapeHtml(a.file)}">
          <img class="tree-thumb" src="${escapeHtml(a.previewUrl || makeFallbackThumbUri('artwork', a.title, a.publishedAt))}" alt="" />
          <div class="tree-col">
            <div class="tree-item-top"><span class="tree-title">${escapeHtml(a.title)}</span></div>
            <div class="tree-sub"><span class="mono">${escapeHtml(a.publishedAt)}</span><span>·</span><span>${a.hidden ? '隐藏' : '公开'}</span></div>
          </div>
        </button>`
      )
      .join('');
    return;
  }

  if (state.section === 'pages' && state.pagesTab === 'friends') {
    const items = state.friends.filter((f) => !q || (f.title || '').toLowerCase().includes(q));
    box.innerHTML = items
      .map((f) => {
        const av = resolveDisplayImageUrl(f.imgurl, 'friend', f.title) || makeFallbackThumbUri('friend', f.title, '');
        const isOn = state.activeFriendClientId
          ? f._clientId === state.activeFriendClientId
          : f.id === state.activeFriendId;
        return `
          <button type="button" class="tree-item ${isOn ? 'on' : ''}" data-action="select-friend" data-id="${f.id}" data-cid="${escapeHtml(f._clientId || '')}">
            <img class="tree-thumb round" src="${escapeHtml(av)}" alt="" />
            <div class="tree-col">
              <div class="tree-item-top"><span class="tree-title">${escapeHtml(f.title)}</span></div>
              <div class="tree-sub"><span class="mono">${escapeHtml(String(f.siteurl || '').replace(/^https?:\/\//, ''))}</span></div>
            </div>
          </button>`;
      })
      .join('');
    return;
  }

  if (state.section === 'diary') {
    box.innerHTML = state.diaries
      .map(
        (d) => `
        <div class="tree-item">
          <div class="tree-col">
            <div class="tree-title">${escapeHtml(String(d.content || '').split('\n')[0] || '动态')}</div>
            <div class="tree-sub"><span class="mono">${escapeHtml(String(d.date || '').slice(0, 16).replace('T', ' '))}</span></div>
          </div>
        </div>`
      )
      .join('');
    return;
  }

  box.innerHTML = '';
}

export function renderPostCoverSlot() {
  const slot = document.getElementById('postCoverSlot');
  const post = state.currentPost;
  if (!slot || !post) return;
  const isSource = state.activeLocale === 'zh';
  const imgUrl = post.frontmatter.image || '';
  if (imgUrl) {
    const src = resolveDisplayImageUrl(imgUrl, 'post', post.frontmatter.title || post.slug);
    slot.innerHTML = `
      <div class="hero-cover-wrap">
        <img class="hero-cover-img" id="postHeroImg" src="${escapeHtml(src)}" alt="封面预览" />
        ${
          isSource
            ? `<div class="hero-cover-actions">
                <button type="button" class="cover-overlay-btn" data-action="upload-post-cover">上传新封面</button>
                <button type="button" class="cover-overlay-btn" data-action="toggle-cover-url">修改地址</button>
                <button type="button" class="cover-overlay-btn" data-action="remove-post-cover">移除</button>
              </div>`
            : ''
        }
      </div>
      ${
        isSource && state.showCoverUrlBar
          ? `<div class="cover-url-bar">
              <input type="text" id="postCoverUrlInp" class="quiet-input mono" value="${escapeHtml(imgUrl)}" placeholder="输入图片 URL..." />
              <button type="button" class="btn-mini" data-action="toggle-cover-url">收起</button>
            </div>`
          : ''
      }`;
    const heroImg = document.getElementById('postHeroImg');
    if (heroImg) {
      heroImg.onerror = () => {
        heroImg.onerror = null;
        heroImg.src = makeFallbackThumbUri('post', post.frontmatter.title || post.slug, imgUrl);
      };
    }
  } else if (isSource) {
    slot.innerHTML = `
      <div class="add-cover-strip">
        <button type="button" class="quiet-link-btn" data-action="upload-post-cover">＋ 添加封面图</button>
        <button type="button" class="quiet-link-btn" data-action="add-cover-by-url">粘贴封面链接</button>
      </div>
      ${
        state.showCoverUrlBar
          ? `<div class="cover-url-bar" style="margin-bottom:10px;">
              <input type="text" id="postCoverUrlInp" class="quiet-input mono" value="" placeholder="粘贴封面图片 URL..." />
              <button type="button" class="btn-mini" data-action="toggle-cover-url">收起</button>
            </div>`
          : ''
      }`;
  } else {
    slot.innerHTML = '';
  }
}

export function getPostEditorLocaleTabSpecs(post) {
  const specs = getConfiguredPostLocaleSpecs();
  const seen = new Set(specs.map((s) => s.key));
  const extraKeys = [
    ...Object.keys(post?.variants || {}).filter((k) => post.variants[k]?.exists),
    ...(state.activeLocale && state.activeLocale !== 'zh' ? [state.activeLocale] : []),
  ];
  for (const raw of extraKeys) {
    const k = normalizeUiPostLocale(raw);
    if (!k || k === 'zh' || seen.has(k)) continue;
    seen.add(k);
    specs.push({
      key: k,
      statusKey: k === 'zh-tw' ? 'zh_TW' : k,
      badge: k === 'zh-tw' ? 'TW' : k.toUpperCase(),
    });
  }
  return specs;
}

export function renderPostLocaleIndicators() {
  const post = state.currentPost;
  if (!post) return;
  const tabsBox = document.getElementById('localeTabs');
  if (tabsBox) {
    const tabSpecs = getPostEditorLocaleTabSpecs(post);
    const labelFor = (k, badge) => (k === 'zh-tw' ? '繁中' : badge);
    const variantBtns = tabSpecs
      .map((sp) => {
        const ok = post.variants?.[sp.key]?.status === 'synced';
        const isOn = state.activeLocale === sp.key;
        return `<button type="button" class="${isOn ? 'on' : ''}" data-action="set-locale" data-loc="${escapeHtml(sp.key)}">${escapeHtml(labelFor(sp.key, sp.badge))} <span>${ok ? '✓' : '●'}</span></button>`;
      })
      .join('');
    tabsBox.innerHTML = `<button type="button" class="${state.activeLocale === 'zh' ? 'on' : ''}" data-action="set-locale" data-loc="zh">中文</button>${variantBtns}`;
  }
  document.getElementById('retranslateOneBtn')?.classList.toggle('hidden', state.activeLocale === 'zh');
}

export function renderPostEditor(rebuildBody = true) {
  const post = state.currentPost;
  const emptyHint = document.getElementById('postEmptyHint');
  const editorWrap = document.getElementById('postEditorWrap');
  if (!post) {
    emptyHint?.classList.remove('hidden');
    editorWrap?.classList.add('hidden');
    return;
  }
  emptyHint?.classList.add('hidden');
  editorWrap?.classList.remove('hidden');

  const doc = activeDocFields();
  const fm = post.frontmatter;
  const isSource = state.activeLocale === 'zh';

  if (state.section === 'posts') {
    document.getElementById('crumbLeaf').textContent = isSource
      ? `${post.slug}.md`
      : `${post.slug}.${state.activeLocale}.md`;
  }

  renderPostCoverSlot();

  const badge = document.getElementById('draftToggleBtn');
  badge.className = `status-badge ${fm.draft || fm.publishExclude ? 'is-draft' : 'is-live'}`;
  badge.disabled = !isSource;
  badge.style.opacity = isSource ? '1' : '0.65';
  document.getElementById('draftDot').className = `sd ${fm.draft || fm.publishExclude ? 'wait' : 'ok'}`;
  document.getElementById('draftLabel').textContent = fm.publishExclude
    ? '锁定不发'
    : fm.draft
      ? '草稿'
      : '已发布';

  document.querySelectorAll('#localeTabs button').forEach((b) => {
    b.classList.toggle('on', b.dataset.loc === state.activeLocale);
  });
  renderPostLocaleIndicators();

  document.getElementById('sourceOnlyProps')?.classList.toggle('hidden', !isSource);
  document.getElementById('metaModeBtn').classList.toggle('on', state.yamlMode);
  document.getElementById('metaFormWrap').classList.toggle('hidden', state.yamlMode);
  document.getElementById('metaYamlWrap').classList.toggle('hidden', !state.yamlMode);

  if (state.yamlMode) {
    const yEl = document.getElementById('yamlTextarea');
    yEl.value = [
      '---',
      `title: '${doc.title || ''}'`,
      `published: ${fm.published}`,
      fm.updated ? `updated: ${fm.updated}` : null,
      `description: '${doc.description || ''}'`,
      isSource && fm.permalink ? `permalink: '${fm.permalink}'` : null,
      `image: '${fm.image || ''}'`,
      `category: '${fm.category || ''}'`,
      `tags: [${(fm.tags || []).map((t) => `'${t}'`).join(', ')}]`,
      `draft: ${Boolean(fm.draft || fm.publishExclude)}`,
      fm.publishExclude ? 'publishExclude: true' : null,
      !isSource ? `lang: '${state.activeLocale}'` : null,
      '---',
    ]
      .filter(Boolean)
      .join('\n');
    autoGrow(yEl, 150);
  } else {
    const titleEl = document.getElementById('titleInput');
    if (document.activeElement !== titleEl) titleEl.value = doc.title || '';
    autoGrow(titleEl, 32);

    const descEl = document.getElementById('descInput');
    if (document.activeElement !== descEl) descEl.value = doc.description || '';
    autoGrow(descEl, 38);
    document.getElementById('descCountText').textContent = `${(doc.description || '').length} 字`;

    const catKey = resolveCategoryKey(fm.category);
    document.getElementById('catDisplayText').textContent =
      state.categories[catKey]?.zh || fm.category || '选择分类';

    const slugEl = document.getElementById('slugInput');
    if (document.activeElement !== slugEl) {
      slugEl.value = post.isNewUnsaved ? post.slug : fm.permalink || post.slug;
    }

    document.getElementById('postDateText').textContent = fm.published || todayIsoDate();
    document.getElementById('pinnedCheck').checked = Boolean(fm.pinned);
    document.getElementById('encryptedCheck').checked = Boolean(fm.encrypted);
    const pubExEl = document.getElementById('publishExcludeCheck');
    if (pubExEl) pubExEl.checked = Boolean(fm.publishExclude);
    const pwEl = document.getElementById('passwordInput');
    if (document.activeElement !== pwEl) pwEl.value = fm.password || '';
    pwEl.classList.toggle('hidden', !fm.encrypted);

    const tagsBox = document.getElementById('tagsContainer');
    const pills = (fm.tags || [])
      .map((rawT) => {
        const k = resolveTagKey(rawT);
        const label = state.tags[k]?.zh || rawT;
        return `<span class="tag-pill">${escapeHtml(label)} <button type="button" data-action="remove-tag" data-tag="${escapeHtml(rawT)}">×</button></span>`;
      })
      .join('');
    tagsBox.innerHTML = `${pills}<input type="text" id="tagInlineAdd" class="tag-add-input" autocomplete="off" placeholder="输入前缀选择 · 退格删除" />`;
    wireTagAutocompleteInput(document.getElementById('tagInlineAdd'), 'post');
  }

  document.getElementById('rawToggleBtn').classList.toggle('on', state.rawMdMode);
  const wys = document.getElementById('wysSurface');
  const rawTa = document.getElementById('rawMdTextarea');
  document.getElementById('wysToolbar').classList.toggle('hidden', state.rawMdMode);

  if (state.rawMdMode) {
    wys.classList.add('hidden');
    rawTa.classList.remove('hidden');
    if (document.activeElement !== rawTa) rawTa.value = doc.body || '';
    autoGrow(rawTa, 380);
    closeNodePopover();
  } else {
    rawTa.classList.add('hidden');
    wys.classList.remove('hidden');
    if (rebuildBody) {
      wys.innerHTML = buildWysDomFromMarkdown(doc.body || '');
      state.wysMutated = false;
    }
  }
  renderWordCount();
}


/* ===================================================================
   Pre-Publish Changes Directory & Inspection Modal
   =================================================================== */
export function isUnlockedDraftChange(c) {
  return Boolean(c && c.kind === 'post' && c.status !== 'deleted' && c.isDraft && !c.publishExclude && c.slug);
}

export function resolveDraftPublishDecision(c) {
  if (!isUnlockedDraftChange(c)) return false;
  if (Object.prototype.hasOwnProperty.call(state.publishReview.draftPublishMap, c.slug)) {
    return Boolean(state.publishReview.draftPublishMap[c.slug]);
  }
  // Safe default: only brand-new drafts (status === 'added') default to publishing;
  // existing committed drafts (wasDraftInHead) or posts switched to draft stay as drafts unless explicitly toggled on!
  return c.status === 'added' && !c.wasDraftInHead;
}

export function renderPublishReviewModal() {
  const modal = document.getElementById('publishReviewModal');
  if (!modal) return;
  modal.classList.toggle('hidden', !state.publishReview.open);
  if (!state.publishReview.open) return;

  const changes = state.publishReview.changes || [];
  const counts = {
    all: changes.length,
    added: changes.filter((c) => c.status === 'added').length,
    modified: changes.filter((c) => c.status === 'modified').length,
    deleted: changes.filter((c) => c.status === 'deleted').length,
  };

  document.getElementById('pubSummarySub').textContent = state.publishReview.loading
    ? '正在核对本地变更...'
    : state.publishReview.error
      ? `变更核对失败：${state.publishReview.error}`
      : changes.length
        ? `相对于上次提交共 ${changes.length} 处变动（点击条目展开查看差异与渲染内容）`
        : '当前工作区与上次提交一致，无待发布变更';

  const curFilt = state.publishReview.filter;
  document.getElementById('pubFilterBar').innerHTML = [
    { k: 'all', label: `全部 ${counts.all}` },
    { k: 'added', label: `新增 +${counts.added}` },
    { k: 'modified', label: `变更 ~${counts.modified}` },
    { k: 'deleted', label: `删除 -${counts.deleted}` },
  ]
    .map(
      (f) =>
        `<button type="button" class="pfilt-btn ${curFilt === f.k ? 'on' : ''}" data-action="set-pub-filter" data-pfilt="${f.k}">${f.label}</button>`
    )
    .join('');

  const visible = curFilt === 'all' ? changes : changes.filter((c) => c.status === curFilt);
  const statusMeta = {
    added: { label: '新增', cls: 'added' },
    modified: { label: '变更', cls: 'modified' },
    deleted: { label: '删除', cls: 'deleted' },
  };

  const listEl = document.getElementById('pubChangesList');
  if (!visible.length) {
    listEl.innerHTML = `<div style="padding:36px 12px;text-align:center;color:var(--muted);">该筛选下暂无变更条目</div>`;
  } else {
    listEl.innerHTML = visible
      .map((c) => {
        const sm = statusMeta[c.status] || statusMeta.modified;
        const expanded = Boolean(state.publishReview.expandedKeys[c.key]);
        const vtab = state.publishReview.viewTabs[c.key] || (c.status === 'added' ? 'preview' : 'diff');
        const thumbSrc =
          resolveDisplayImageUrl(c.thumb, c.status === 'deleted' ? 'deleted' : c.kind || 'post', c.title) ||
          makeFallbackThumbUri(c.status === 'deleted' ? 'deleted' : c.kind || 'post', c.title, c.path);

        let detailHtml = '';
        if (expanded) {
          const diffLines = Array.isArray(c.diffLines) ? c.diffLines : [];
          const diffBody = diffLines
            .map((dl) => `<div class="diff-line ${escapeHtml(dl.type)}">${escapeHtml(dl.text)}</div>`)
            .join('');
          const renderedHtml =
            c.kind === 'artwork' && c.thumb
              ? `<img src="${escapeHtml(thumbSrc)}" style="max-height:190px;border-radius:7px;margin-bottom:8px;display:block;" alt="" /><div>${escapeHtml(c.previewMarkdown || c.title)}</div>`
              : buildWysDomFromMarkdown(c.previewMarkdown || '', { readOnly: true });

          detailHtml = `
            <div class="chg-detail">
              <div class="chg-detail-bar">
                <div class="seg">
                  <button type="button" class="${vtab === 'diff' ? 'on' : ''}" data-action="set-chg-vtab" data-ckey="${escapeHtml(c.key)}" data-vtab="diff">差异对比</button>
                  <button type="button" class="${vtab === 'preview' ? 'on' : ''}" data-action="set-chg-vtab" data-ckey="${escapeHtml(c.key)}" data-vtab="preview">渲染内容</button>
                </div>
                ${c.jump ? `<button type="button" class="btn-mini" data-action="jump-to-change" data-ckey="${escapeHtml(c.key)}" style="height:24px;">打开编辑 ↗</button>` : ''}
              </div>
              ${
                vtab === 'diff'
                  ? `<div class="diff-box">${diffBody || '<div class="diff-line ctx">（元数据或图片文件变更）</div>'}</div>`
                  : `<div class="chg-rendered-preview">${renderedHtml}</div>`
              }
            </div>`;
        }

        let draftActionHtml = '';
        if (c.kind === 'post' && c.status !== 'deleted' && (c.isDraft || c.publishExclude)) {
          if (c.publishExclude) {
            draftActionHtml = `<span class="chg-draft-pill is-locked" title="已在文章属性开启锁定不发，本次构建绝不公开">锁定不发 · 保持草稿</span>`;
          } else {
            const willPub = resolveDraftPublishDecision(c);
            draftActionHtml = willPub
              ? `<button type="button" class="chg-draft-pill will-pub" data-action="toggle-chg-draft-pub" data-slug="${escapeHtml(c.slug)}" title="点击切换为保持草稿（不公开）">✓ 转为正式发布</button>`
              : `<button type="button" class="chg-draft-pill keep-draft" data-action="toggle-chg-draft-pub" data-slug="${escapeHtml(c.slug)}" title="点击切换为本次转为正式发布">保持草稿（不发）</button>`;
          }
        }

        return `
          <div class="chg-card ${expanded ? 'is-expanded' : ''}">
            <div class="chg-row">
              <button type="button" class="chg-row-hit" data-action="toggle-chg-item" data-ckey="${escapeHtml(c.key)}">
                <img class="chg-thumb" src="${escapeHtml(thumbSrc)}" alt="" />
                <div class="chg-main">
                  <div class="chg-title-row">
                    <span class="chg-tag ${sm.cls}">${sm.label}</span>
                    <span class="chg-title ${c.status === 'deleted' ? 'is-del' : ''}">${escapeHtml(c.title)}</span>
                  </div>
                  <div class="chg-meta-row">
                    <span>${escapeHtml(c.kindLabel || '')}</span>
                    <span>·</span>
                    <span class="mono">${escapeHtml(c.path || '')}</span>
                    <span>·</span>
                    <span>${escapeHtml(c.summary || '')}</span>
                  </div>
                </div>
              </button>
              ${draftActionHtml}
              <button type="button" class="chg-chevron-btn" data-action="toggle-chg-item" data-ckey="${escapeHtml(c.key)}" aria-label="展开详情">
                <span class="chg-chevron">▾</span>
              </button>
            </div>
            ${detailHtml}
          </div>`;
      })
      .join('');
  }

  const unlockedDrafts = changes.filter(isUnlockedDraftChange);
  const lockedDrafts = changes.filter(
    (c) => c.kind === 'post' && c.status !== 'deleted' && c.publishExclude
  );
  const selectedDraftCount = unlockedDrafts.filter((c) => resolveDraftPublishDecision(c)).length;

  const masterChk = document.getElementById('pubFlipDraftsChk');
  const masterLbl = document.getElementById('pubFlipDraftsLabel');
  if (masterChk) {
    masterChk.disabled = unlockedDrafts.length === 0;
    masterChk.checked = unlockedDrafts.length > 0 && selectedDraftCount === unlockedDrafts.length;
    masterChk.indeterminate = selectedDraftCount > 0 && selectedDraftCount < unlockedDrafts.length;
  }
  if (masterLbl) {
    if (unlockedDrafts.length === 0 && lockedDrafts.length === 0) {
      masterLbl.textContent = '当前变更中无待转正草稿';
    } else if (unlockedDrafts.length === 0) {
      masterLbl.textContent = `${lockedDrafts.length} 篇草稿已锁定不发（保持草稿）`;
    } else {
      masterLbl.textContent = `草稿转为正式发布（已选 ${selectedDraftCount}/${unlockedDrafts.length} 篇${lockedDrafts.length ? ` · ${lockedDrafts.length} 篇锁定不发` : ''}）`;
    }
  }

  const confirmBtn = document.getElementById('confirmPublishBtn');
  if (confirmBtn) {
    confirmBtn.disabled = Boolean(
      state.publishReview.loading || state.publishReview.error || state.publishReview.submitting
    );
    confirmBtn.textContent = state.publishReview.loading
      ? '正在核对变更...'
      : state.publishReview.submitting
        ? '正在提交发布...'
        : changes.length
          ? `确认构建并发布 (${changes.length} 项)`
          : '重新构建并发布整站';
  }
}

export function renderWordCount() {
  const el = document.getElementById('wordCountReadout');
  if (!el) return;
  const body = state.currentPost ? activeDocFields().body || '' : '';
  const len = String(body).replace(/\s+/g, '').length;
  el.textContent = `${len} 字`;
}

export function renderLogs() {
  const el = document.getElementById('pipelineLogs');
  if (!el) return;
  el.innerHTML = state.logs.length
    ? state.logs.map((l) => `<div>${escapeHtml(l)}</div>`).join('')
    : '<div style="color:var(--faint);">暂无任务日志</div>';
}

export function renderAll(rebuildBody = true) {
  renderThemeAndShell();
  renderSectionNav();
  renderLeftList();
  if (state.section === 'posts') renderPostEditor(rebuildBody);
  else if (state.section === 'create') renderCreateView();
  else if (state.section === 'diary') renderDiaryView();
  else if (state.section === 'pages') renderPagesView();
  renderSettingsModal();
  renderPublishReviewModal();
  renderLogs();
}
