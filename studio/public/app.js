const MISSING_VARIANT_REVISION = '__MISSING__';

const state = {
  status: null,
  posts: [],
  filter: 'all',
  search: '',
  currentPost: null,
  activeLang: 'source', // 'source' | 'en' | 'ja'
  loadedRevision: '',
  dirty: false,
  editorRev: 0,
  clientUidSeq: 0,
  pendingUploads: new Set(),
  uploadCounter: 0,
  selectedTags: new Set(),
  previewLocale: 'cn',
  previewOpen: false,
  diary: [],
  diaryPendingImages: [],
  diaryUploadPromises: new Set(),
  diaryDraftRev: 0,
  projects: [],
  projectsLoaded: false,
  projectsDirty: false,
  projectsRev: 0,
  friends: [],
  friendsLoaded: false,
  friendsDirty: false,
  friendsRev: 0,
  about: null,
  aboutLoaded: false,
  aboutDirty: false,
  aboutDirtyLangs: new Set(),
  aboutBaseRevisions: {},
  aboutRev: 0,
  aboutLang: 'source',
  directiveModalCallback: null,
  publishTargetSlug: null,
  slashActive: false,
  slashIndex: 0,
  slashFiltered: [],
};

const $ = (id) => document.getElementById(id);

function nextClientUid(slug = '') {
  state.clientUidSeq += 1;
  return `doc_${state.clientUidSeq}_${slug || 'new'}`;
}

function isSamePostIdentity(postA, postB) {
  if (!postA || !postB) return false;
  if (postA === postB) return true;
  if (postA._clientUid && postB._clientUid && postA._clientUid === postB._clientUid) {
    return true;
  }
  return Boolean(!postA._isNew && !postB._isNew && postA.slug && postA.slug === postB.slug);
}

function showToast(msg, durationMs = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), durationMs);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: {
      ...(options.body && !(options.body instanceof Blob) && !(options.body instanceof File)
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...(options.headers || {}),
    },
    ...options,
    body:
      options.body &&
      typeof options.body === 'object' &&
      !(options.body instanceof Blob) &&
      !(options.body instanceof File)
        ? JSON.stringify(options.body)
        : options.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

function trackUploadPromise(promise, targetSet = state.pendingUploads) {
  targetSet.add(promise);
  const cleanup = () => targetSet.delete(promise);
  promise.then(cleanup, cleanup);
  return promise;
}

async function waitForPendingUploads(targetSet = state.pendingUploads) {
  while (targetSet.size > 0) {
    await Promise.allSettled([...targetSet]);
  }
}

async function uploadFileAsset(file, scope = 'posts') {
  const res = await fetch('/api/media/upload', {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-Filename': encodeURIComponent(file.name || `image-${Date.now()}.png`),
      'X-Scope': scope,
    },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Upload failed (${res.status})`);
  }
  return data.asset;
}

function escapeMarkdownAlt(rawAlt) {
  return String(rawAlt || 'image')
    .replace(/\\/g, '\\\\')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

function getPreviewOrigin() {
  const port = state.status?.preview?.port || 4321;
  return `${window.location.protocol}//${window.location.hostname}:${port}`;
}

function markDirty() {
  state.editorRev += 1;
  state.dirty = true;
  $('saveIndicator').textContent = '未保存改动 *';
}

function clearDirtyIndicator() {
  state.dirty = false;
  $('saveIndicator').textContent = '已保存';
}

function setStructuredControlsEnabled(kind, enabled) {
  const idsByKind = {
    projects: ['addProjectBtn', 'translateProjectsBtn', 'saveProjectsBtn'],
    friends: ['addFriendBtn', 'saveFriendsBtn'],
    about: ['translateAboutBtn', 'saveAboutBtn', 'aboutTextarea'],
  };
  for (const id of idsByKind[kind] || []) {
    const el = $(id);
    if (el) el.disabled = !enabled;
  }
}

function renderStatusHeader() {
  if (!state.status) return;
  const { r2, preview, jobs } = state.status;
  const r2Btn = $('r2StatusBadge');
  if (r2.enabled && r2.configured) {
    r2Btn.textContent = `R2: ${r2.bucket}`;
    r2Btn.classList.add('online');
  } else {
    r2Btn.textContent = '图片: 本地回退 (images/)';
    r2Btn.classList.remove('online');
  }

  const prevBtn = $('previewToggleBtn');
  if (preview.listening) {
    prevBtn.textContent = `预览运行中 :${preview.port}`;
    prevBtn.classList.add('online');
  } else if (preview.starting) {
    prevBtn.textContent = '预览启动中...';
  } else {
    prevBtn.textContent = `启动本地预览 (:${preview.port})`;
    prevBtn.classList.remove('online');
  }

  $('previewDiaryLink').href = `${getPreviewOrigin()}/diary/`;

  const runningJob = (jobs || []).find((j) => j.status === 'running' || j.status === 'queued');
  const latestJob = (jobs || [])[0];
  const dot = $('jobDot');
  const summary = $('jobSummaryText');
  dot.className = 'dot';

  if (runningJob) {
    dot.classList.add('running');
    summary.textContent = runningJob.title;
  } else if (latestJob?.status === 'failed') {
    dot.classList.add('err');
    summary.textContent = `上次失败: ${latestJob.title}`;
  } else if (latestJob?.status === 'succeeded') {
    dot.classList.add('ok');
    summary.textContent = '后台就绪';
  } else {
    summary.textContent = '后台空闲';
  }

  renderJobsDrawer(jobs || []);
}

function renderJobsDrawer(jobs) {
  const container = $('jobsDrawerBody');
  if (!jobs.length) {
    container.innerHTML = '<p class="muted">暂无后台任务记录</p>';
    return;
  }
  container.innerHTML = jobs
    .map(
      (job) => `
      <div class="job-card">
        <div class="job-title-row">
          <span>${escapeHtml(job.title)}</span>
          <span>${escapeHtml(job.status)}</span>
        </div>
        <pre class="job-logs">${escapeHtml((job.logs || []).slice(-40).join('\n') || '等待执行...')}</pre>
      </div>`
    )
    .join('');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderTaxonomyControls() {
  const taxonomy = state.status?.taxonomy;
  if (!taxonomy) return;

  const catSelect = $('fmCategory');
  const currentVal = catSelect.value;
  const options = ['<option value="">(未分类)</option>'];
  for (const [key, entry] of Object.entries(taxonomy.categories || {})) {
    options.push(
      `<option value="${escapeHtml(key)}">${escapeHtml(entry.labels.zh_CN)} (${escapeHtml(key)})</option>`
    );
  }
  catSelect.innerHTML = options.join('');
  if (currentVal) catSelect.value = currentVal;

  const chipsWrap = $('fmTagChips');
  chipsWrap.innerHTML = Object.entries(taxonomy.tags || {})
    .map(([key, entry]) => {
      const selected = state.selectedTags.has(key) ? 'selected' : '';
      return `<span class="tag-chip ${selected}" data-tag="${escapeHtml(key)}" title="${escapeHtml(key)}">${escapeHtml(entry.labels.zh_CN)}</span>`;
    })
    .join('');
}

function renderPostList() {
  const listEl = $('postList');
  const q = state.search.trim().toLowerCase();
  const filtered = state.posts.filter((post) => {
    if (state.filter === 'draft' && !post.draft) return false;
    if (state.filter === 'published' && post.draft) return false;
    if (state.filter === 'stale') {
      const statuses = Object.values(post.translationStatus || {});
      if (!statuses.some((s) => s === 'stale' || s === 'missing')) return false;
    }
    if (!q) return true;
    return (
      post.title.toLowerCase().includes(q) ||
      post.slug.toLowerCase().includes(q) ||
      (post.tags || []).some((t) => t.toLowerCase().includes(q))
    );
  });

  if (filtered.length === 0) {
    listEl.innerHTML = '<p class="muted" style="padding:12px">无匹配文章</p>';
    return;
  }

  listEl.innerHTML = filtered
    .map((post) => {
      const active = state.currentPost?.slug === post.slug ? 'active' : '';
      const langBadges = Object.entries(post.translationStatus || {})
        .map(([lang, st]) => {
          const label = lang.toUpperCase();
          const title = st === 'synced' ? '已同步' : st === 'stale' ? '源稿已改，待重译' : '未生成';
          return `<span class="lang-badge ${st}" title="${label}: ${title}">${label}</span>`;
        })
        .join('');
      return `
        <div class="post-item ${active}" data-slug="${escapeHtml(post.slug)}">
          <div class="post-item-title">
            ${post.draft ? '<span class="badge draft">草稿</span>' : ''}
            <span>${escapeHtml(post.title)}</span>
          </div>
          <div class="post-item-meta">
            <span class="mono">${escapeHtml(post.published || '')}</span>
            <span class="lang-badges">${langBadges}</span>
          </div>
        </div>
      `;
    })
    .join('');
}

function computeBufferRevision(post, lang) {
  if (!post || post._isNew) return '';
  if (lang === 'source') return post.revision || '';
  const variant = post.variants?.[lang];
  return variant?.exists && variant?.revision ? variant.revision : MISSING_VARIANT_REVISION;
}

function populateEditorFromCurrentPost() {
  const post = state.currentPost;
  if (!post) {
    state.loadedRevision = '';
    $('postEmptyState').classList.remove('hidden');
    $('postEditorShell').classList.add('hidden');
    return;
  }
  $('postEmptyState').classList.add('hidden');
  $('postEditorShell').classList.remove('hidden');

  const isSource = state.activeLang === 'source';
  const variant = !isSource ? post.variants?.[state.activeLang] : null;
  const fm = isSource
    ? post.frontmatter
    : variant?.exists && variant?.frontmatter
      ? variant.frontmatter
      : { title: '', description: '' };

  state.loadedRevision = computeBufferRevision(post, state.activeLang);

  $('fmTitle').value = fm.title || '';
  $('fmSlug').value = post.slug;
  $('fmSlug').disabled = !post._isNew;
  $('fmDescription').value = fm.description || '';
  $('fmCategory').value = post.frontmatter.category || '';
  $('fmDraft').checked = Boolean(post.frontmatter.draft);
  $('fmImage').value = post.frontmatter.image || '';
  $('fmPublished').value = post.frontmatter.published || '';
  $('fmUpdated').value = post.frontmatter.updated || '';
  $('fmPermalink').value = post.frontmatter.permalink || '';
  $('fmPinned').checked = Boolean(post.frontmatter.pinned);
  $('fmEncrypted').checked = Boolean(post.frontmatter.encrypted);
  $('fmPassword').value = post.frontmatter.password || '';
  $('fmPassword').classList.toggle('hidden', !$('fmEncrypted').checked);

  for (const wrapId of [
    'fmSlugWrap',
    'fmCategoryWrap',
    'fmDraftWrap',
    'fmCoverWrap',
    'fmPublishedWrap',
    'fmUpdatedWrap',
    'fmPermalinkWrap',
    'fmFlagsWrap',
    'fmTagsWrap',
  ]) {
    $(wrapId).style.opacity = isSource ? '1' : '0.55';
    $(wrapId).style.pointerEvents = isSource ? 'auto' : 'none';
  }

  $('retranslateVariantBtn').classList.toggle('hidden', isSource || Boolean(post._isNew));

  state.selectedTags = new Set(post.frontmatter.tags || []);
  renderTaxonomyControls();
  $('fmCategory').value = post.frontmatter.category || '';

  $('markdownTextarea').value = isSource ? post.body || '' : variant?.body || '';
  clearDirtyIndicator();
  scheduleDirectiveAnalysis();
  updateLivePreviewUrl();
}

async function selectPost(slug) {
  await waitForPendingUploads();
  if (state.dirty && !window.confirm('当前文章有未保存修改，确定切换吗？')) {
    return;
  }
  const { post } = await api(`/api/post?slug=${encodeURIComponent(slug)}`);
  post._clientUid = nextClientUid(post.slug);
  state.currentPost = post;
  state.activeLang = 'source';
  updateLangTabButtons();
  renderPostList();
  populateEditorFromCurrentPost();
}

function nextUniqueDraftSlug() {
  const today = new Date().toISOString().slice(0, 10);
  const existing = new Set((state.posts || []).map((p) => p.slug));
  if (state.currentPost?.slug) existing.add(state.currentPost.slug);
  const base = `draft-${today}`;
  if (!existing.has(base)) return base;
  let n = 2;
  while (existing.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

async function createNewDraft() {
  await waitForPendingUploads();
  if (state.dirty && !window.confirm('当前文章有未保存修改，确定新建吗？')) {
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  const defaultSlug = nextUniqueDraftSlug();
  state.currentPost = {
    _isNew: true,
    _clientUid: nextClientUid(defaultSlug),
    slug: defaultSlug,
    revision: '',
    frontmatter: {
      title: '',
      published: today,
      updated: today,
      description: '',
      permalink: defaultSlug,
      image: '',
      tags: [],
      category: '',
      draft: true,
      pinned: false,
      encrypted: false,
      password: '',
    },
    body: '',
    variants: {},
    previewPaths: {
      cn: `/${defaultSlug}/`,
      en: `/en/posts/${defaultSlug}/`,
      jp: `/jp/posts/${defaultSlug}/`,
    },
  };
  state.activeLang = 'source';
  updateLangTabButtons();
  populateEditorFromCurrentPost();
  $('fmTitle').focus();
}

function updateLangTabButtons() {
  document.querySelectorAll('#postLangTabs .lang-tab').forEach((btn) => {
    const lang = btn.dataset.lang;
    btn.classList.toggle('active', lang === state.activeLang);
    if (lang !== 'source' && state.currentPost) {
      const st = state.currentPost.variants?.[lang]?.status || 'missing';
      const suffix = st === 'synced' ? ' ✓' : st === 'stale' ? ' •' : '';
      btn.textContent =
        lang === 'en' ? `English (.en.md)${suffix}` : `日本語 (.ja.md)${suffix}`;
    }
  });
}

async function saveCurrentPost({ silent = false } = {}) {
  await waitForPendingUploads();
  if (!state.currentPost) return null;
  const slugInput = $('fmSlug').value.trim();
  if (!slugInput) {
    showToast('请先填写文章 Slug');
    return null;
  }

  if (state.activeLang === 'source' && $('fmEncrypted').checked && !$('fmPassword').value.trim()) {
    showToast('启用密码加密时必须填写访问密码', 3800);
    $('fmDetails').classList.remove('hidden');
    $('fmPassword').focus();
    return null;
  }

  const targetRefAtStart = state.currentPost;
  const clientUidAtStart = targetRefAtStart._clientUid || nextClientUid(slugInput);
  targetRefAtStart._clientUid = clientUidAtStart;
  const langAtStart = state.activeLang;
  const revAtStart = state.editorRev;
  const wasNew = Boolean(state.currentPost._isNew);
  const expectedRevision = wasNew ? '' : state.loadedRevision;
  let savedPost;

  try {
    if (langAtStart === 'source') {
      const frontmatter = {
        title: $('fmTitle').value.trim() || slugInput,
        published: $('fmPublished').value,
        updated: $('fmUpdated').value,
        description: $('fmDescription').value.trim(),
        permalink: $('fmPermalink').value.trim(),
        image: $('fmImage').value.trim(),
        category: $('fmCategory').value,
        tags: [...state.selectedTags],
        draft: $('fmDraft').checked,
        pinned: $('fmPinned').checked,
        encrypted: $('fmEncrypted').checked,
        password: $('fmEncrypted').checked ? $('fmPassword').value : '',
      };
      const res = await api('/api/post', {
        method: 'POST',
        body: {
          slug: slugInput,
          createOnly: wasNew,
          ...(expectedRevision ? { expectedRevision } : {}),
          frontmatter,
          body: $('markdownTextarea').value,
        },
      });
      savedPost = res.post;
    } else {
      if (wasNew) {
        showToast('请先切回源稿保存基础文章后再编辑译文');
        return null;
      }
      const res = await api('/api/post/variant', {
        method: 'POST',
        body: {
          slug: state.currentPost.slug,
          lang: langAtStart,
          title: $('fmTitle').value.trim(),
          description: $('fmDescription').value.trim(),
          body: $('markdownTextarea').value,
          markSynced: true,
          ...(expectedRevision ? { expectedVariantRevision: expectedRevision } : {}),
        },
      });
      savedPost = res.post;
    }
  } catch (err) {
    showToast(err.message, 4500);
    return null;
  }

  savedPost._clientUid = clientUidAtStart;
  await refreshPostsAndStatus();

  const samePost = isSamePostIdentity(state.currentPost, savedPost);
  const sameLang = state.activeLang === langAtStart;
  const untouchedSinceSubmit = state.editorRev === revAtStart && state.pendingUploads.size === 0;

  if (samePost && sameLang && untouchedSinceSubmit) {
    state.currentPost = savedPost;
    updateLangTabButtons();
    populateEditorFromCurrentPost();
  } else if (samePost) {
    state.currentPost = {
      ...savedPost,
      _clientUid: clientUidAtStart,
      body: state.activeLang === 'source' ? $('markdownTextarea').value : savedPost.body,
    };
    if (sameLang) {
      state.loadedRevision = computeBufferRevision(savedPost, langAtStart);
    }
    $('fmSlug').value = savedPost.slug;
    $('fmSlug').disabled = true;
    updateLangTabButtons();
  }

  if (!silent) showToast('已保存');
  return savedPost;
}

async function ensureSavedIfNeededForAction() {
  await waitForPendingUploads();
  if (!state.currentPost) return null;
  if (state.currentPost._isNew || state.dirty) {
    const saved = await saveCurrentPost({ silent: true });
    if (!saved) return null;
  }
  return state.currentPost;
}

async function reloadCurrentPostIfClean(targetSlug) {
  if (state.currentPost?.slug !== targetSlug) return;
  const uidBefore = state.currentPost._clientUid;
  const revBeforeFetch = state.editorRev;
  const { post } = await api(`/api/post?slug=${encodeURIComponent(targetSlug)}`);
  if (state.currentPost?.slug !== targetSlug) return;
  post._clientUid = uidBefore || nextClientUid(targetSlug);

  if (!state.dirty && state.editorRev === revBeforeFetch && state.pendingUploads.size === 0) {
    state.currentPost = post;
    updateLangTabButtons();
    populateEditorFromCurrentPost();
  } else {
    state.currentPost.variants = post.variants;
    updateLangTabButtons();
  }
}

// --- Directive Hints & Insertion ---
let analyzeTimer = null;
function scheduleDirectiveAnalysis() {
  clearTimeout(analyzeTimer);
  analyzeTimer = setTimeout(runDirectiveAnalysis, 280);
}

async function runDirectiveAnalysis() {
  const bar = $('directiveHintsBar');
  if (!state.currentPost) {
    bar.classList.add('hidden');
    return;
  }
  const markdown = $('markdownTextarea').value;
  const analysis = await api('/api/directives/analyze', {
    method: 'POST',
    body: { markdown },
  });

  const items = [];
  for (const warn of analysis.warnings || []) {
    items.push(`<span class="hint-item hint-warn">${escapeHtml(warn.message)}</span>`);
  }
  for (const sug of (analysis.suggestions || []).slice(0, 4)) {
    items.push(`
      <span class="hint-item">
        <span>${escapeHtml(sug.title)}</span>
        <button class="btn tiny primary" data-apply-sug="${escapeHtml(sug.id)}">转换</button>
      </span>
    `);
  }
  if ((analysis.suggestions || []).length > 1) {
    items.push(
      `<button class="btn tiny" id="applyAllSuggestionsBtn">一键转换全部 (${analysis.suggestions.length})</button>`
    );
  }

  if (items.length === 0) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  bar.innerHTML = items.join('');
  bar.classList.remove('hidden');
}

async function applySuggestions(ids = []) {
  if (!state.currentPost) return;
  const originPost = state.currentPost;
  const originLang = state.activeLang;
  const revAtStart = state.editorRev;

  const res = await api('/api/directives/apply', {
    method: 'POST',
    body: {
      markdown: $('markdownTextarea').value,
      suggestionIds: ids,
    },
  });

  if (
    !isSamePostIdentity(state.currentPost, originPost) ||
    state.activeLang !== originLang ||
    state.editorRev !== revAtStart
  ) {
    showToast('转换期间正文有新输入，已保留最新输入，请重新点击转换');
    return;
  }

  $('markdownTextarea').value = res.markdown;
  markDirty();
  runDirectiveAnalysis();
}

function insertAtCursor(text, replaceCurrentLine = false) {
  const ta = $('markdownTextarea');
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  const val = ta.value;

  if (replaceCurrentLine) {
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const lineEndIdx = val.indexOf('\n', start);
    const lineEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
    ta.value = val.slice(0, lineStart) + text + val.slice(lineEnd);
    const caret = lineStart + text.length;
    ta.selectionStart = ta.selectionEnd = caret;
  } else {
    const prefix = start > 0 && val[start - 1] !== '\n' ? '\n' : '';
    const suffix = end < val.length && val[end] !== '\n' ? '\n' : '';
    const chunk = `${prefix}${text}${suffix}`;
    ta.value = val.slice(0, start) + chunk + val.slice(end);
    const caret = start + chunk.length;
    ta.selectionStart = ta.selectionEnd = caret;
  }
  ta.focus();
  markDirty();
  scheduleDirectiveAnalysis();
}

function promptDirectiveInsert(kind, replaceCurrentLine = false) {
  const specs = {
    x: {
      title: '插入 X 帖子卡片 (::x)',
      label: 'X / Twitter 帖子或长文 URL',
      placeholder: 'https://x.com/username/status/...',
      format: (v) => `::x{url="${v}"}`,
    },
    tg: {
      title: '插入 Telegram 卡片 (::tg)',
      label: 'Telegram 公开频道或消息 URL',
      placeholder: 'https://t.me/channel/123',
      format: (v) => `::tg{url="${v}"}`,
    },
    github: {
      title: '插入 GitHub 仓库卡 (::github)',
      label: '仓库标识 (owner/repo 或 GitHub URL)',
      placeholder: 'Hebi8/Mizuki',
      format: (v) => {
        const clean = v
          .replace(/^https?:\/\/github\.com\//i, '')
          .replace(/\/+$/, '')
          .replace(/\.git$/i, '');
        return `::github{repo="${clean}"}`;
      },
    },
    site: {
      title: '插入网页预览卡 (::site)',
      label: '目标网页 URL',
      placeholder: 'https://example.com',
      format: (v) => `::site{url="${v}"}`,
    },
  };

  if (specs[kind]) {
    const spec = specs[kind];
    $('directiveModalTitle').textContent = spec.title;
    $('directiveModalLabel').textContent = spec.label;
    $('directiveModalInput').value = '';
    $('directiveModalInput').placeholder = spec.placeholder;
    $('directiveModal').classList.remove('hidden');
    $('directiveModalInput').focus();
    state.directiveModalCallback = (val) => {
      if (!val.trim()) return;
      insertAtCursor(spec.format(val.trim()), replaceCurrentLine);
    };
    return;
  }

  if (kind === 'grid') {
    insertAtCursor(
      ':::grid{columns="3" aspect="16 / 10" fit="cover"}\n![]()\n:::',
      replaceCurrentLine
    );
    return;
  }

  if (['note', 'tip', 'important', 'warning', 'caution'].includes(kind)) {
    const defaultTitles = {
      note: '补充说明',
      tip: '实用技巧',
      important: '关键前提',
      warning: '踩坑提醒',
      caution: '风险提示',
    };
    insertAtCursor(`:::${kind}[${defaultTitles[kind]}]\n在这里输入内容\n:::`, replaceCurrentLine);
  }
}

// --- Slash Menu in Editor ---
function updateSlashMenu() {
  const ta = $('markdownTextarea');
  const pos = ta.selectionStart;
  const val = ta.value;
  const lineStart = val.lastIndexOf('\n', pos - 1) + 1;
  const lineBeforeCursor = val.slice(lineStart, pos);
  const match = lineBeforeCursor.match(/^\/([a-z0-9_-]*)$/i);
  const menu = $('slashMenu');

  if (!match || !state.status?.directives) {
    state.slashActive = false;
    menu.classList.add('hidden');
    return;
  }

  const query = match[1].toLowerCase();
  const matches = state.status.directives.filter(
    (d) => d.id.includes(query) || d.label.toLowerCase().includes(query)
  );
  if (matches.length === 0) {
    state.slashActive = false;
    menu.classList.add('hidden');
    return;
  }

  state.slashActive = true;
  state.slashFiltered = matches;
  state.slashIndex = Math.min(state.slashIndex, matches.length - 1);

  menu.innerHTML = matches
    .map(
      (d, idx) => `
      <div class="slash-item ${idx === state.slashIndex ? 'active' : ''}" data-slash-id="${d.id}">
        <span>/${d.id} · ${escapeHtml(d.label)}</span>
        <span class="mono muted">${d.kind === 'leaf' ? '::' : ':::'}</span>
      </div>`
    )
    .join('');
  menu.classList.remove('hidden');
}

// --- Paste & Drop Images in Markdown Editor ---
async function handleEditorImageFiles(files) {
  if (!state.currentPost) return;
  const ta = $('markdownTextarea');
  const originPost = state.currentPost;
  if (!originPost._clientUid) originPost._clientUid = nextClientUid(originPost.slug);
  const originLang = state.activeLang;

  for (const file of files) {
    state.uploadCounter += 1;
    const token = `![上传中 ${file.name} #${state.uploadCounter}...]()`;
    insertAtCursor(token);

    const task = (async () => {
      try {
        const asset = await uploadFileAsset(file, 'posts');
        const rawAlt = (file.name || 'image').replace(/\.[^.]+$/, '');
        const safeAlt = escapeMarkdownAlt(rawAlt);
        const markdownImg = `![${safeAlt}](${asset.url})`;

        const stillSameView =
          isSamePostIdentity(state.currentPost, originPost) && state.activeLang === originLang;

        if (stillSameView) {
          ta.value = ta.value.replace(token, () => markdownImg);
          if (originLang === 'source' && state.currentPost) {
            state.currentPost.body = ta.value;
          }
          markDirty();
          scheduleDirectiveAnalysis();
        } else {
          const targetObj = isSamePostIdentity(state.currentPost, originPost)
            ? state.currentPost
            : originPost;
          if (originLang === 'source') {
            targetObj.body = String(targetObj.body || '').replace(token, () => markdownImg);
          } else if (targetObj.variants?.[originLang]) {
            targetObj.variants[originLang].body = String(
              targetObj.variants[originLang].body || ''
            ).replace(token, () => markdownImg);
          }
        }
        showToast(`图片已上传 (${asset.storage.toUpperCase()})`);
      } catch (err) {
        const stillSameView =
          isSamePostIdentity(state.currentPost, originPost) && state.activeLang === originLang;

        if (stillSameView) {
          ta.value = ta.value.replace(token, () => '');
          markDirty();
          scheduleDirectiveAnalysis();
        } else if (originLang === 'source') {
          originPost.body = String(originPost.body || '').replace(token, () => '');
        }
        showToast(`图片上传失败: ${err.message}`);
      }
    })();

    await trackUploadPromise(task);
  }
}

// --- Live Preview ---
function updateLivePreviewUrl() {
  if (!state.currentPost) return;
  const paths = state.currentPost.previewPaths || {
    cn: `/posts/${state.currentPost.slug}/`,
    en: `/en/posts/${state.currentPost.slug}/`,
    jp: `/jp/posts/${state.currentPost.slug}/`,
  };
  const targetPath = paths[state.previewLocale] || paths.cn;
  const fullUrl = `${getPreviewOrigin()}${targetPath}`;
  $('previewUrlText').textContent = fullUrl;
  $('openExternalPreviewLink').href = fullUrl;
  if (state.previewOpen && state.status?.preview?.listening) {
    if ($('previewIframe').dataset.loadedUrl !== fullUrl) {
      $('previewIframe').src = fullUrl;
      $('previewIframe').dataset.loadedUrl = fullUrl;
    }
  }
}

async function openSplitPreview() {
  const readyPost = await ensureSavedIfNeededForAction();
  if (!readyPost) return;
  if (!state.status?.preview?.listening) {
    showToast('正在启动本地 Astro 预览服务...');
    try {
      await api('/api/preview/start', { method: 'POST' });
      await refreshStatusOnly();
    } catch (err) {
      showToast(err.message, 4200);
      return;
    }
  }
  state.previewOpen = true;
  $('livePreviewPane').classList.remove('hidden');
  $('previewIframe').dataset.loadedUrl = '';
  updateLivePreviewUrl();
}

// --- Structured Data Views ---
async function loadDiaryView() {
  const { items } = await api('/api/data/diary');
  state.diary = items;
  $('diaryList').innerHTML = items
    .map(
      (item, idx) => `
      <div class="diary-card">
        <div class="diary-card-header">
          <span>#${item.id} · ${escapeHtml(new Date(item.date).toLocaleString('zh-CN'))}</span>
          <div class="inline-group">
            <span>${item.translations?.en ? 'EN ✓' : 'EN -'} / ${item.translations?.ja ? 'JA ✓' : 'JA -'}</span>
            <button class="btn danger-ghost tiny" data-del-diary="${idx}">删除</button>
          </div>
        </div>
        <div class="diary-card-body">${escapeHtml(item.content)}</div>
        ${
          Array.isArray(item.images) && item.images.length
            ? `<div class="muted mono">配图 (${item.images.length}): ${item.images.map((u) => `<a href="${escapeHtml(u)}" target="_blank" rel="noopener">查看</a>`).join(' · ')}</div>`
            : ''
        }
      </div>`
    )
    .join('');
}

function syncProjectsStateFromDom() {
  if (!state.projectsLoaded) return;
  const cards = [...document.querySelectorAll('#projectsList [data-proj-idx]')];
  if (cards.length === 0) {
    state.projects = [];
    return;
  }
  state.projects = cards.map((card) => {
    const idx = Number(card.dataset.projIdx);
    const prev = state.projects[idx] || {};
    const get = (f) => card.querySelector(`[data-pf="${f}"]`)?.value.trim() ?? '';
    return {
      ...prev,
      _prevId: prev._prevId || prev.id || '',
      id: get('id'),
      title: get('title'),
      description: get('description'),
      image: get('image'),
      techStack: get('techStack')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      liveDemo: get('liveDemo'),
      sourceCode: get('sourceCode'),
      status: get('status') || 'in-progress',
      startDate: get('startDate'),
    };
  });
}

async function saveProjects({ silent = false } = {}) {
  if (!state.projectsLoaded) return null;
  syncProjectsStateFromDom();
  const revAtStart = state.projectsRev;
  const { items } = await api('/api/data/projects', {
    method: 'POST',
    body: { items: state.projects },
  });
  if (state.projectsRev === revAtStart) {
    state.projects = items.map((it) => ({ ...it, _prevId: it.id }));
    state.projectsDirty = false;
    renderProjectsList();
  }
  if (!silent) showToast('已保存 data/projects.ts');
  return items;
}

async function loadProjectsView({ preserveDirty = false } = {}) {
  const revBefore = state.projectsRev;
  if (!state.projectsLoaded) {
    setStructuredControlsEnabled('projects', false);
  }
  const { items } = await api('/api/data/projects');

  // Re-evaluate dirty state AFTER await so edits typed during the fetch are never discarded
  if (state.projectsLoaded && (preserveDirty || state.projectsRev !== revBefore) && state.projectsDirty) {
    syncProjectsStateFromDom();
    const freshById = new Map(items.map((it) => [it.id, it]));
    state.projects = state.projects.map((localItem) => {
      const fresh = freshById.get(localItem._prevId || localItem.id);
      if (
        fresh &&
        fresh.title === localItem.title &&
        fresh.description === localItem.description
      ) {
        return { ...localItem, translations: fresh.translations, _prevId: fresh.id };
      }
      return localItem;
    });
    return;
  }

  state.projects = items.map((it) => ({ ...it, _prevId: it.id }));
  state.projectsLoaded = true;
  state.projectsDirty = false;
  setStructuredControlsEnabled('projects', true);
  renderProjectsList();
}

function renderProjectsList() {
  $('projectsList').innerHTML = state.projects
    .map(
      (p, idx) => `
      <div class="struct-card" data-proj-idx="${idx}">
        <div class="struct-grid">
          <label class="field"><span>ID</span><input class="input mono" data-pf="id" value="${escapeHtml(p.id)}" /></label>
          <label class="field"><span>名称 Title</span><input class="input" data-pf="title" value="${escapeHtml(p.title)}" /></label>
          <label class="field span-2"><span>描述 Description</span><input class="input" data-pf="description" value="${escapeHtml(p.description)}" /></label>
          <label class="field"><span>封面图 Image URL</span><input class="input mono" data-pf="image" value="${escapeHtml(p.image || '')}" /></label>
          <label class="field"><span>技术栈 (逗号分隔)</span><input class="input" data-pf="techStack" value="${escapeHtml((p.techStack || []).join(', '))}" /></label>
          <label class="field"><span>Live Demo</span><input class="input mono" data-pf="liveDemo" value="${escapeHtml(p.liveDemo || '')}" /></label>
          <label class="field"><span>Source Code</span><input class="input mono" data-pf="sourceCode" value="${escapeHtml(p.sourceCode || '')}" /></label>
          <label class="field"><span>状态 (in-progress / completed / planned)</span><input class="input mono" data-pf="status" value="${escapeHtml(p.status || 'in-progress')}" /></label>
          <label class="field"><span>开始日期</span><input class="input mono" data-pf="startDate" value="${escapeHtml(p.startDate || '')}" /></label>
        </div>
        <div style="margin-top:8px;text-align:right">
          <button class="btn danger-ghost tiny" data-del-proj="${idx}">移除该项目</button>
        </div>
      </div>`
    )
    .join('');
}

function syncFriendsStateFromDom() {
  if (!state.friendsLoaded) return;
  const cards = [...document.querySelectorAll('#friendsList [data-friend-idx]')];
  if (cards.length === 0) {
    state.friends = [];
    return;
  }
  state.friends = cards.map((card, i) => {
    const prev = state.friends[Number(card.dataset.friendIdx)] || {};
    const get = (f) => card.querySelector(`[data-ff="${f}"]`)?.value.trim() ?? '';
    return {
      ...prev,
      id: i + 1,
      title: get('title'),
      siteurl: get('siteurl'),
      imgurl: get('imgurl'),
      desc: get('desc'),
    };
  });
}

async function loadFriendsView() {
  const revBefore = state.friendsRev;
  if (!state.friendsLoaded) {
    setStructuredControlsEnabled('friends', false);
  }
  const { items } = await api('/api/data/friends');
  if (state.friendsLoaded && state.friendsDirty && state.friendsRev !== revBefore) {
    return;
  }
  state.friends = items;
  state.friendsLoaded = true;
  state.friendsDirty = false;
  setStructuredControlsEnabled('friends', true);
  renderFriendsList();
}

async function saveFriends() {
  if (!state.friendsLoaded) return null;
  syncFriendsStateFromDom();
  const revAtStart = state.friendsRev;
  const { items } = await api('/api/data/friends', {
    method: 'POST',
    body: { items: state.friends },
  });
  if (state.friendsRev === revAtStart) {
    state.friends = items;
    state.friendsDirty = false;
    renderFriendsList();
  }
  showToast('已保存 data/friends.ts');
  return items;
}

function renderFriendsList() {
  $('friendsList').innerHTML = state.friends
    .map(
      (f, idx) => `
      <div class="struct-card" data-friend-idx="${idx}">
        <div class="struct-grid">
          <label class="field"><span>名称</span><input class="input" data-ff="title" value="${escapeHtml(f.title)}" /></label>
          <label class="field"><span>站点 URL</span><input class="input mono" data-ff="siteurl" value="${escapeHtml(f.siteurl)}" /></label>
          <label class="field"><span>头像 URL</span><input class="input mono" data-ff="imgurl" value="${escapeHtml(f.imgurl)}" /></label>
          <label class="field"><span>简介</span><input class="input" data-ff="desc" value="${escapeHtml(f.desc)}" /></label>
        </div>
        <div style="margin-top:8px;text-align:right">
          <button class="btn danger-ghost tiny" data-del-friend="${idx}">移除友链</button>
        </div>
      </div>`
    )
    .join('');
}

function captureAboutBaseRevisions(aboutDoc) {
  const revs = { source: aboutDoc?.revision || '' };
  for (const [lang, variant] of Object.entries(aboutDoc?.variants || {})) {
    revs[lang] = variant?.exists ? variant.revision : MISSING_VARIANT_REVISION;
  }
  return revs;
}

async function loadAboutView({ preserveDirty = false } = {}) {
  const revBefore = state.aboutRev;
  if (!state.aboutLoaded) {
    setStructuredControlsEnabled('about', false);
  }
  const { about } = await api('/api/about');

  if (
    state.aboutLoaded &&
    state.about &&
    (preserveDirty || state.aboutRev !== revBefore) &&
    state.aboutDirtyLangs.size > 0
  ) {
    // Sync current visible textarea into state first
    if (state.aboutLang === 'source') {
      state.about.body = $('aboutTextarea').value;
    } else {
      state.about.variants[state.aboutLang] = state.about.variants[state.aboutLang] || {};
      state.about.variants[state.aboutLang].body = $('aboutTextarea').value;
    }

    if (!state.aboutDirtyLangs.has('source')) {
      state.about.body = about.body;
      state.about.revision = about.revision;
      state.aboutBaseRevisions.source = about.revision || '';
    }
    for (const [lang, variant] of Object.entries(about.variants || {})) {
      if (!state.aboutDirtyLangs.has(lang)) {
        state.about.variants[lang] = variant;
        state.aboutBaseRevisions[lang] = variant?.exists
          ? variant.revision
          : MISSING_VARIANT_REVISION;
      }
    }
    syncAboutTextarea();
    return;
  }

  state.about = about;
  state.aboutLang = 'source';
  state.aboutLoaded = true;
  state.aboutDirty = false;
  state.aboutDirtyLangs.clear();
  state.aboutBaseRevisions = captureAboutBaseRevisions(about);
  setStructuredControlsEnabled('about', true);
  syncAboutTextarea();
}

function syncAboutTextarea() {
  if (!state.about) return;
  document.querySelectorAll('#aboutLangTabs .lang-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.aboutLang === state.aboutLang);
  });
  $('aboutTextarea').value =
    state.aboutLang === 'source'
      ? state.about.body || ''
      : state.about.variants?.[state.aboutLang]?.body || '';
}

async function saveAbout({ silent = false } = {}) {
  if (!state.aboutLoaded || !state.about) return null;
  const revAtStart = state.aboutRev;
  if (state.aboutLang === 'source') {
    state.about.body = $('aboutTextarea').value;
  } else {
    state.about.variants[state.aboutLang] = state.about.variants[state.aboutLang] || {};
    state.about.variants[state.aboutLang].body = $('aboutTextarea').value;
  }

  const dirtySnapshot = new Set(state.aboutDirtyLangs);
  const submitSource = dirtySnapshot.size === 0 || dirtySnapshot.has('source');
  const variantsPayload = {};
  const expectedVariantRevisions = {};

  for (const [k, v] of Object.entries(state.about.variants || {})) {
    if (!dirtySnapshot.has(k)) continue;
    if (typeof v?.body === 'string') {
      variantsPayload[k] = v.body;
      if (state.aboutBaseRevisions[k]) {
        expectedVariantRevisions[k] = state.aboutBaseRevisions[k];
      }
    }
  }

  const payload = {
    ...(submitSource
      ? {
          body: state.about.body,
          ...(state.aboutBaseRevisions.source
            ? { expectedSourceRevision: state.aboutBaseRevisions.source }
            : {}),
        }
      : {}),
    variants: variantsPayload,
    ...(Object.keys(expectedVariantRevisions).length > 0 ? { expectedVariantRevisions } : {}),
  };

  const { about } = await api('/api/about', {
    method: 'POST',
    body: payload,
  });

  if (state.aboutRev === revAtStart) {
    state.about = about;
    state.aboutDirty = false;
    state.aboutDirtyLangs.clear();
    state.aboutBaseRevisions = captureAboutBaseRevisions(about);
    syncAboutTextarea();
  } else {
    for (const lang of dirtySnapshot) {
      if (lang === 'source') {
        state.aboutBaseRevisions.source = about.revision || '';
      } else if (about.variants?.[lang]) {
        state.aboutBaseRevisions[lang] = about.variants[lang].exists
          ? about.variants[lang].revision
          : MISSING_VARIANT_REVISION;
      }
    }
  }
  if (!silent) showToast('已保存 spec/about*.md');
  return about;
}

// --- Refresh & Background Job Polling ---
async function refreshStatusOnly() {
  state.status = await api('/api/status');
  renderStatusHeader();
}

async function refreshPostsAndStatus() {
  const [status, postsRes] = await Promise.all([api('/api/status'), api('/api/posts')]);
  state.status = status;
  state.posts = postsRes.posts || [];
  renderStatusHeader();
  renderTaxonomyControls();
  renderPostList();
}

let pollTimer = null;
function watchJobUntilDone(jobId, onComplete) {
  $('jobsDrawer').classList.remove('hidden');
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    await refreshStatusOnly();
    const job = (state.status?.jobs || []).find((j) => j.id === jobId);
    if (job && (job.status === 'succeeded' || job.status === 'failed')) {
      clearInterval(pollTimer);
      if (job.status === 'succeeded') {
        showToast(`完成: ${job.title}`);
        if (onComplete) await onComplete(job);
      } else {
        showToast(`任务失败: ${job.error || job.title}`, 4500);
      }
    }
  }, 1200);
}

// --- Event Wiring ---
function bindEvents() {
  setStructuredControlsEnabled('projects', false);
  setStructuredControlsEnabled('friends', false);
  setStructuredControlsEnabled('about', false);

  $('mainNav').addEventListener('click', async (e) => {
    const btn = e.target.closest('.nav-tab');
    if (!btn) return;
    const section = btn.dataset.section;
    document.querySelectorAll('.nav-tab').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.section-view').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `section-${section}`);
    });
    if (section === 'diary') await loadDiaryView();
    if (section === 'projects' && (!state.projectsLoaded || !state.projectsDirty)) {
      await loadProjectsView();
    }
    if (section === 'friends' && (!state.friendsLoaded || !state.friendsDirty)) {
      await loadFriendsView();
    }
    if (section === 'about' && (!state.aboutLoaded || state.aboutDirtyLangs.size === 0)) {
      await loadAboutView();
    }
  });

  $('jobsDrawerBtn').addEventListener('click', () => {
    $('jobsDrawer').classList.toggle('hidden');
  });
  $('closeJobsDrawerBtn').addEventListener('click', () => {
    $('jobsDrawer').classList.add('hidden');
  });

  $('previewToggleBtn').addEventListener('click', async () => {
    try {
      if (state.status?.preview?.listening && state.status?.preview?.managed) {
        await api('/api/preview/stop', { method: 'POST' });
        showToast('本地预览已停止');
      } else {
        showToast('正在启动 Astro 预览服务...');
        await api('/api/preview/start', { method: 'POST' });
        showToast('本地预览已就绪');
      }
      await refreshStatusOnly();
    } catch (err) {
      showToast(err.message, 4200);
    }
  });

  $('postSearchInput').addEventListener('input', (e) => {
    state.search = e.target.value;
    renderPostList();
  });

  $('postFilterPills').addEventListener('click', (e) => {
    const pill = e.target.closest('.pill');
    if (!pill) return;
    state.filter = pill.dataset.filter;
    document
      .querySelectorAll('#postFilterPills .pill')
      .forEach((p) => p.classList.toggle('active', p === pill));
    renderPostList();
  });

  $('postList').addEventListener('click', (e) => {
    const item = e.target.closest('.post-item');
    if (item) selectPost(item.dataset.slug);
  });

  $('newPostBtn').addEventListener('click', () => createNewDraft());

  $('postLangTabs').addEventListener('click', async (e) => {
    const tab = e.target.closest('.lang-tab');
    if (!tab || !state.currentPost) return;
    const nextLang = tab.dataset.lang;
    if (nextLang === state.activeLang) return;

    await waitForPendingUploads();
    if (state.currentPost._isNew || state.dirty) {
      const saved = await saveCurrentPost({ silent: true });
      if (!saved || state.dirty) return;
    }

    state.activeLang = nextLang;
    state.previewLocale =
      state.activeLang === 'en' ? 'en' : state.activeLang === 'ja' ? 'jp' : 'cn';
    document
      .querySelectorAll('#previewLocaleBtns .pill')
      .forEach((p) => p.classList.toggle('active', p.dataset.previewLoc === state.previewLocale));
    updateLangTabButtons();
    populateEditorFromCurrentPost();
  });

  $('retranslateVariantBtn').addEventListener('click', async () => {
    if (!state.currentPost || state.activeLang === 'source') return;
    const lang = state.activeLang;
    if (!window.confirm(`确定根据最新中文源稿强制重新生成 ${lang.toUpperCase()} 译文吗？`)) {
      return;
    }
    const targetSlug = state.currentPost.slug;
    const { job } = await api('/api/pipeline/prepare', {
      method: 'POST',
      body: {
        slug: targetSlug,
        languages: [lang],
        forceTranslate: true,
      },
    });
    showToast(`已加入队列: 重新翻译 ${lang.toUpperCase()}`);
    watchJobUntilDone(job.id, async () => {
      await refreshPostsAndStatus();
      await reloadCurrentPostIfClean(targetSlug);
    });
  });

  $('toggleFmDetailBtn').addEventListener('click', () => {
    $('fmDetails').classList.toggle('hidden');
  });

  $('fmEncrypted').addEventListener('change', (e) => {
    $('fmPassword').classList.toggle('hidden', !e.target.checked);
    markDirty();
  });

  $('fmSlug').addEventListener('input', (e) => {
    if (state.currentPost?._isNew) {
      $('fmPermalink').value = e.target.value.trim();
    }
    markDirty();
  });

  for (const id of [
    'fmTitle',
    'fmCategory',
    'fmDraft',
    'fmDescription',
    'fmImage',
    'fmPublished',
    'fmUpdated',
    'fmPermalink',
    'fmPinned',
    'fmPassword',
  ]) {
    $(id).addEventListener('input', markDirty);
    $(id).addEventListener('change', markDirty);
  }

  $('fmTagChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.tag-chip');
    if (!chip) return;
    const tag = chip.dataset.tag;
    if (state.selectedTags.has(tag)) state.selectedTags.delete(tag);
    else state.selectedTags.add(tag);
    chip.classList.toggle('selected', state.selectedTags.has(tag));
    markDirty();
  });

  $('coverUploadInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !state.currentPost) return;
    const originPost = state.currentPost;
    if (!originPost._clientUid) originPost._clientUid = nextClientUid(originPost.slug);
    const task = (async () => {
      try {
        showToast('正在上传封面图...');
        const asset = await uploadFileAsset(file, 'covers');
        if (isSamePostIdentity(state.currentPost, originPost)) {
          $('fmImage').value = asset.url;
          markDirty();
        } else if (originPost.frontmatter) {
          originPost.frontmatter.image = asset.url;
        }
        showToast('封面图已就绪');
      } catch (err) {
        showToast(`上传失败: ${err.message}`, 4000);
      } finally {
        e.target.value = '';
      }
    })();
    await trackUploadPromise(task);
  });

  $('deletePostBtn').addEventListener('click', async () => {
    await waitForPendingUploads();
    if (!state.currentPost || state.currentPost._isNew) return;
    if (!window.confirm(`确定删除文章 ${state.currentPost.slug} 及其所有语言译文吗？`)) return;
    await api(`/api/post?slug=${encodeURIComponent(state.currentPost.slug)}`, {
      method: 'DELETE',
    });
    state.currentPost = null;
    clearDirtyIndicator();
    await refreshPostsAndStatus();
    populateEditorFromCurrentPost();
    showToast('文章已删除');
  });

  const ta = $('markdownTextarea');
  ta.addEventListener('input', () => {
    markDirty();
    updateSlashMenu();
    scheduleDirectiveAnalysis();
  });

  ta.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveCurrentPost();
      return;
    }
    if (state.slashActive) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.slashIndex = (state.slashIndex + 1) % state.slashFiltered.length;
        updateSlashMenu();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.slashIndex =
          (state.slashIndex - 1 + state.slashFiltered.length) % state.slashFiltered.length;
        updateSlashMenu();
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = state.slashFiltered[state.slashIndex];
        $('slashMenu').classList.add('hidden');
        state.slashActive = false;
        if (chosen) promptDirectiveInsert(chosen.id, true);
      } else if (e.key === 'Escape') {
        $('slashMenu').classList.add('hidden');
        state.slashActive = false;
      }
    }
  });

  $('slashMenu').addEventListener('click', (e) => {
    const item = e.target.closest('.slash-item');
    if (!item) return;
    $('slashMenu').classList.add('hidden');
    state.slashActive = false;
    promptDirectiveInsert(item.dataset.slashId, true);
  });

  ta.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])].filter(
      (f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name || '')
    );
    if (files.length > 0) {
      e.preventDefault();
      handleEditorImageFiles(files);
    }
  });

  ta.addEventListener('dragover', (e) => e.preventDefault());
  ta.addEventListener('drop', (e) => {
    const files = [...(e.dataTransfer?.files || [])].filter(
      (f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name || '')
    );
    if (files.length > 0) {
      e.preventDefault();
      handleEditorImageFiles(files);
    }
  });

  $('inlineImageInput').addEventListener('change', (e) => {
    const files = [...(e.target.files || [])];
    if (files.length) handleEditorImageFiles(files);
    e.target.value = '';
  });

  document.querySelector('.directive-toolbar').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-directive]');
    if (btn) promptDirectiveInsert(btn.dataset.directive, false);
  });

  $('directiveHintsBar').addEventListener('click', (e) => {
    const singleBtn = e.target.closest('[data-apply-sug]');
    if (singleBtn) {
      applySuggestions([singleBtn.dataset.applySug]);
      return;
    }
    if (e.target.id === 'applyAllSuggestionsBtn') {
      applySuggestions([]);
    }
  });

  // 4-Step Pipeline Buttons
  $('savePostBtn').addEventListener('click', () => saveCurrentPost());

  $('preparePostBtn').addEventListener('click', async () => {
    const readyPost = await ensureSavedIfNeededForAction();
    if (!readyPost) return;
    const targetSlug = readyPost.slug;
    const { job } = await api('/api/pipeline/prepare', {
      method: 'POST',
      body: {
        slug: targetSlug,
        forceTranslate: false,
      },
    });
    showToast('已加入后台队列: 媒体同步 & 增量多语言翻译');
    watchJobUntilDone(job.id, async () => {
      await refreshPostsAndStatus();
      await reloadCurrentPostIfClean(targetSlug);
    });
  });

  $('splitPreviewBtn').addEventListener('click', openSplitPreview);

  $('previewLocaleBtns').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-preview-loc]');
    if (!pill) return;
    state.previewLocale = pill.dataset.previewLoc;
    document
      .querySelectorAll('#previewLocaleBtns .pill')
      .forEach((p) => p.classList.toggle('active', p === pill));
    $('previewIframe').dataset.loadedUrl = '';
    updateLivePreviewUrl();
  });

  $('reloadIframeBtn').addEventListener('click', () => {
    $('previewIframe').dataset.loadedUrl = '';
    updateLivePreviewUrl();
  });

  $('closePreviewPaneBtn').addEventListener('click', () => {
    state.previewOpen = false;
    $('livePreviewPane').classList.add('hidden');
  });

  function openPublishModal(slug = null) {
    state.publishTargetSlug = slug;
    $('publishModalTitle').textContent = slug ? `正式发布文章: ${slug}` : '整站静态构建与发布';
    $('publishModalDesc').textContent = slug
      ? '将自动把该文章及 EN/JA 译文置为正式态 (draft: false)，在本地完成 Astro + Pagefind 静态构建并直传 Cloudflare Pages（构建若失败自动恢复草稿状态）。'
      : '使用当前 Mizuki-Content 内容在本地完成静态构建并上传 dist 至 Cloudflare Pages。';
    $('pubRefreshAnime').checked = Boolean(state.status?.deploy?.refreshAnimeOnBuild);
    $('pubRunIndexNow').checked = Boolean(state.status?.deploy?.runIndexNowOnPublish);
    $('pubGitPush').checked = Boolean(state.status?.deploy?.gitPushOnPublish);
    $('pubCommitMsg').value = slug
      ? `post: publish ${slug}`
      : 'chore(content): publish content update';
    $('publishModal').classList.remove('hidden');
  }

  $('publishPostBtn').addEventListener('click', async () => {
    const readyPost = await ensureSavedIfNeededForAction();
    if (!readyPost || state.dirty) return;
    if (
      readyPost.frontmatter?.encrypted &&
      !String(readyPost.frontmatter?.password || '').trim()
    ) {
      showToast('启用密码加密时必须先填写访问密码', 3800);
      return;
    }
    openPublishModal(readyPost.slug);
  });

  $('globalPublishBtn').addEventListener('click', () => openPublishModal(null));

  $('cancelPublishModalBtn').addEventListener('click', () => {
    $('publishModal').classList.add('hidden');
  });

  $('confirmPublishModalBtn').addEventListener('click', async () => {
    $('publishModal').classList.add('hidden');
    const targetSlug = state.publishTargetSlug;
    const { job } = await api('/api/pipeline/publish', {
      method: 'POST',
      body: {
        slug: targetSlug,
        deployPages: $('pubDeployPages').checked,
        refreshAnime: $('pubRefreshAnime').checked,
        runIndexNow: $('pubRunIndexNow').checked,
        gitArchive: $('pubGitArchive').checked,
        gitPush: $('pubGitPush').checked,
        commitMessage: $('pubCommitMsg').value.trim(),
      },
    });
    watchJobUntilDone(job.id, async () => {
      await refreshPostsAndStatus();
      if (targetSlug) {
        await reloadCurrentPostIfClean(targetSlug);
      }
    });
  });

  // Taxonomy modal
  $('openAddTaxonomyBtn').addEventListener('click', () => {
    $('taxonomyModal').classList.remove('hidden');
    $('taxKey').focus();
  });
  $('cancelTaxonomyBtn').addEventListener('click', () => {
    $('taxonomyModal').classList.add('hidden');
  });
  $('confirmTaxonomyBtn').addEventListener('click', async () => {
    try {
      const { taxonomy } = await api('/api/taxonomy', {
        method: 'POST',
        body: {
          kind: $('taxKind').value,
          key: $('taxKey').value.trim(),
          zh_CN: $('taxZh').value.trim(),
          en: $('taxEn').value.trim(),
          ja: $('taxJa').value.trim(),
        },
      });
      state.status.taxonomy = taxonomy;
      renderTaxonomyControls();
      $('taxonomyModal').classList.add('hidden');
      $('taxKey').value = '';
      $('taxZh').value = '';
      $('taxEn').value = '';
      $('taxJa').value = '';
      showToast('已写入 data/post-taxonomy.mjs');
    } catch (err) {
      showToast(err.message, 4000);
    }
  });

  // Directive modal
  $('cancelDirectiveModalBtn').addEventListener('click', () => {
    $('directiveModal').classList.add('hidden');
  });
  $('confirmDirectiveModalBtn').addEventListener('click', () => {
    const val = $('directiveModalInput').value;
    $('directiveModal').classList.add('hidden');
    if (state.directiveModalCallback) {
      state.directiveModalCallback(val);
      state.directiveModalCallback = null;
    }
  });
  $('directiveModalInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('confirmDirectiveModalBtn').click();
    }
  });

  // Diary section
  $('diaryQuickContent').addEventListener('input', () => {
    state.diaryDraftRev += 1;
  });

  $('diaryImageInput').addEventListener('change', async (e) => {
    const files = [...(e.target.files || [])];
    for (const file of files) {
      const task = (async () => {
        try {
          showToast('正在上传动态图片...');
          const asset = await uploadFileAsset(file, 'diary');
          state.diaryPendingImages.push(asset.url);
          renderDiaryPendingImages();
        } catch (err) {
          showToast(`上传失败: ${err.message}`);
        }
      })();
      await trackUploadPromise(task, state.diaryUploadPromises);
    }
    e.target.value = '';
  });

  function renderDiaryPendingImages() {
    $('diaryPendingImages').innerHTML = state.diaryPendingImages
      .map(
        (url, i) => `
        <span class="thumb-pill">
          <span class="mono">${escapeHtml(url.split('/').pop().slice(0, 28))}</span>
          <button class="btn ghost tiny" data-rm-diary-img="${i}">×</button>
        </span>`
      )
      .join('');
  }

  $('diaryPendingImages').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rm-diary-img]');
    if (!btn) return;
    state.diaryPendingImages.splice(Number(btn.dataset.rmDiaryImg), 1);
    renderDiaryPendingImages();
  });

  $('diarySubmitBtn').addEventListener('click', async () => {
    await waitForPendingUploads(state.diaryUploadPromises);
    const content = $('diaryQuickContent').value.trim();
    if (!content) {
      showToast('请输入动态内容');
      return;
    }
    const revAtSubmit = state.diaryDraftRev;
    const submittedImages = [...state.diaryPendingImages];
    const res = await api('/api/diary/quick', {
      method: 'POST',
      body: {
        content,
        images: submittedImages,
        autoTranslate: $('diaryAutoTranslate').checked,
      },
    });
    if (state.diaryDraftRev === revAtSubmit) {
      $('diaryQuickContent').value = '';
    }
    // Remove only the images submitted in this batch so newer uploads remain attached
    for (const imgUrl of submittedImages) {
      const pos = state.diaryPendingImages.indexOf(imgUrl);
      if (pos >= 0) state.diaryPendingImages.splice(pos, 1);
    }
    renderDiaryPendingImages();
    await loadDiaryView();
    showToast('动态已写入 data/diary.ts');
    if (res.job) {
      watchJobUntilDone(res.job.id, loadDiaryView);
    }
  });

  $('diaryList').addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-del-diary]');
    if (!delBtn) return;
    const idx = Number(delBtn.dataset.delDiary);
    const target = state.diary[idx];
    if (!target) return;
    if (!window.confirm('确定删除这条动态吗？')) return;
    await api('/api/diary/delete', {
      method: 'POST',
      body: { date: target.date, content: target.content },
    });
    await loadDiaryView();
    showToast('已删除动态');
  });

  $('translateDiaryBtn').addEventListener('click', async () => {
    const { job } = await api('/api/pipeline/translate-data', {
      method: 'POST',
      body: { targets: ['diary'] },
    });
    watchJobUntilDone(job.id, loadDiaryView);
  });

  // Projects section
  $('projectsList').addEventListener('input', () => {
    state.projectsRev += 1;
    state.projectsDirty = true;
  });

  $('addProjectBtn').addEventListener('click', () => {
    if (!state.projectsLoaded) return;
    syncProjectsStateFromDom();
    state.projectsRev += 1;
    state.projectsDirty = true;
    state.projects.unshift({
      _prevId: '',
      id: `project-${Date.now()}`,
      title: '新项目',
      description: '项目简介',
      image: '',
      category: 'web',
      techStack: ['TypeScript'],
      status: 'in-progress',
      startDate: new Date().toISOString().slice(0, 10),
      featured: false,
    });
    renderProjectsList();
  });

  $('projectsList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-del-proj]');
    if (!btn || !state.projectsLoaded) return;
    syncProjectsStateFromDom();
    state.projectsRev += 1;
    state.projectsDirty = true;
    state.projects.splice(Number(btn.dataset.delProj), 1);
    renderProjectsList();
  });

  $('saveProjectsBtn').addEventListener('click', () => saveProjects());

  $('translateProjectsBtn').addEventListener('click', async () => {
    if (!state.projectsLoaded) return;
    await saveProjects({ silent: true });
    const { job } = await api('/api/pipeline/translate-data', {
      method: 'POST',
      body: { targets: ['projects'] },
    });
    watchJobUntilDone(job.id, () => loadProjectsView({ preserveDirty: true }));
  });

  // Friends section
  $('friendsList').addEventListener('input', () => {
    state.friendsRev += 1;
    state.friendsDirty = true;
  });

  $('addFriendBtn').addEventListener('click', () => {
    if (!state.friendsLoaded) return;
    syncFriendsStateFromDom();
    state.friendsRev += 1;
    state.friendsDirty = true;
    state.friends.push({
      id: state.friends.length + 1,
      title: '',
      siteurl: 'https://',
      imgurl: '',
      desc: '',
      tags: [],
    });
    renderFriendsList();
  });

  $('friendsList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-del-friend]');
    if (!btn || !state.friendsLoaded) return;
    syncFriendsStateFromDom();
    state.friendsRev += 1;
    state.friendsDirty = true;
    state.friends.splice(Number(btn.dataset.delFriend), 1);
    renderFriendsList();
  });

  $('saveFriendsBtn').addEventListener('click', () => saveFriends());

  // About section
  $('aboutTextarea').addEventListener('input', () => {
    state.aboutRev += 1;
    state.aboutDirty = true;
    state.aboutDirtyLangs.add(state.aboutLang);
  });

  $('aboutLangTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-about-lang]');
    if (!btn || !state.aboutLoaded || !state.about) return;
    if (state.aboutLang === 'source') {
      state.about.body = $('aboutTextarea').value;
    } else {
      state.about.variants[state.aboutLang] = state.about.variants[state.aboutLang] || {};
      state.about.variants[state.aboutLang].body = $('aboutTextarea').value;
    }
    state.aboutLang = btn.dataset.aboutLang;
    syncAboutTextarea();
  });

  $('saveAboutBtn').addEventListener('click', () => saveAbout());

  $('translateAboutBtn').addEventListener('click', async () => {
    if (!state.aboutLoaded) return;
    await saveAbout({ silent: true });
    const { job } = await api('/api/pipeline/translate-data', {
      method: 'POST',
      body: { targets: ['about'] },
    });
    watchJobUntilDone(job.id, () => loadAboutView({ preserveDirty: true }));
  });
}

(async function init() {
  bindEvents();
  await refreshPostsAndStatus();
  if (state.posts.length > 0) {
    await selectPost(state.posts[0].slug);
  }
})();
