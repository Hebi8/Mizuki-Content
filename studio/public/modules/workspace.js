import { addLog, apiFetch, showToast, waitForPendingUploads } from './api.js';
import { applyServerTaxonomy, ensurePostDirtyMap, flushAllDirtyPosts, flushPostSave, hasAnyDirtyLocale, normalizeUiPostLocale, recordAllVariantBases, syncProviderKeyDraftsFromServer, syncWysToState, updateSummaryFromCurrentPost } from './persistence.js';
import { DEFAULT_PROVIDER_MODELS, makeClientId, runtime, state } from './state.js';
import { renderCreateView, renderDiaryView, renderPagesView, renderSettingsModal } from './views-collections.js';
import { renderAll, renderLeftList, renderPostEditor, renderPublishReviewModal, renderSectionNav, renderThemeAndShell } from './views-posts.js';
import { closeNodePopover } from './widgets.js';

/* ===================================================================
   Data Normalizers, Clean Refresh & Bootstrap Loader
   =================================================================== */
export function normalizeProjectsFromServer(items, clientIdsByOrder = []) {
  return (items || []).map((p, idx) => ({
    ...p,
    _clientId: p._clientId || clientIdsByOrder[idx] || makeClientId(),
    techStack: Array.isArray(p.techStack) ? p.techStack : [],
    enDesc: p.translations?.en?.description || '',
    jaDesc: p.translations?.ja?.description || '',
  }));
}

export function normalizeFriendsFromServer(items, clientIdsByOrder = []) {
  return (items || []).map((f, idx) => ({
    ...f,
    _clientId: f._clientId || clientIdsByOrder[idx] || makeClientId(),
  }));
}

export function normalizeDiariesFromServer(items, prevItems = state.diaries) {
  const prevByDate = new Map();
  for (const prev of prevItems || []) {
    if (prev?.date && prev?._clientId && !prevByDate.has(prev.date)) {
      prevByDate.set(prev.date, prev._clientId);
    }
  }
  return (items || []).map((d) => ({
    ...d,
    _clientId: d._clientId || prevByDate.get(d.date) || makeClientId(),
    en: d.translations?.en?.content || '',
    ja: d.translations?.ja?.content || '',
  }));
}

export function applyServerAbout(about) {
  if (!about) return;
  state.about = {
    zh: about.body || '',
    revision: about.revision || '',
    variants: {
      en: {
        body: about.variants?.en?.body || '',
        revision: about.variants?.en?.revision || '',
      },
      ja: {
        body: about.variants?.ja?.body || '',
        revision: about.variants?.ja?.revision || '',
      },
    },
  };
}

export async function drainCurrentPostEdits() {
  while (true) {
    await waitForPendingUploads();
    if (!state.rawMdMode && state.wysMutated) syncWysToState();
    const cur = state.currentPost;
    if (!cur || (!state.postDirty && !hasAnyDirtyLocale(cur))) break;
    await flushPostSave(cur);
  }
}

export async function selectPost(slug, initialLocale = '', { forceReload = false } = {}) {
  if (!slug) return;
  const hasExplicitLocale = Boolean(String(initialLocale || '').trim());
  const normLocale = normalizeUiPostLocale(
    hasExplicitLocale
      ? initialLocale
      : state.currentPost?.slug === slug
        ? state.activeLocale
        : 'zh'
  );
  const reqSeq = ++state.selectPostSeq;

  // Same already-loaded saved post clicked in left tree: drain edits without a redundant GET that could overwrite late typing!
  if (
    !forceReload &&
    !hasExplicitLocale &&
    state.currentPost &&
    !state.currentPost.isNewUnsaved &&
    state.currentPost.slug === slug
  ) {
    await drainCurrentPostEdits();
    if (reqSeq !== state.selectPostSeq) return;
    closeNodePopover();
    state.activeLocale = normLocale;
    renderLeftList();
    renderPostEditor(true);
    return;
  }

  await drainCurrentPostEdits();
  if (reqSeq !== state.selectPostSeq) return;
  closeNodePopover();
  const editGenBeforeGet = state.postEditGen;
  let data = await apiFetch(`/api/post?slug=${encodeURIComponent(slug)}`);
  if (reqSeq !== state.selectPostSeq) return;
  // Drain any late typing made in the outgoing post (or detached save) while GET /api/post was in flight!
  await drainCurrentPostEdits();
  if (reqSeq !== state.selectPostSeq) return;
  if (state.postEditGen !== editGenBeforeGet) {
    await flushAllDirtyPosts();
    if (reqSeq !== state.selectPostSeq) return;
    data = await apiFetch(`/api/post?slug=${encodeURIComponent(slug)}`);
    if (reqSeq !== state.selectPostSeq) return;
  }
  data.post._clientId = makeClientId();
  ensurePostDirtyMap(data.post);
  recordAllVariantBases(data.post);
  state.currentPost = data.post;
  state.activeSlug = data.post.slug;
  state.activeLocale = normLocale;
  state.postDirty = false;
  state.wysMutated = false;
  state.showCoverUrlBar = false;
  updateSummaryFromCurrentPost(data.post);
  renderLeftList();
  renderPostEditor(true);
}

export async function requestWorkspaceChanges({ interactive = false } = {}) {
  const reqSeq = ++state.changesFetchSeq;
  if (interactive) {
    state.activeReviewReqSeq = reqSeq;
    state.publishReview.open = true;
    state.publishReview.loading = true;
    state.publishReview.error = '';
    renderPublishReviewModal();
  }
  try {
    const report = await apiFetch('/api/changes');
    if (interactive) {
      if (reqSeq !== state.activeReviewReqSeq) return report;
      state.activeReviewReqSeq = 0;
      state.changesAppliedSeq = Math.max(state.changesAppliedSeq, reqSeq);
      state.publishReview.changes = report.changes || [];
      state.publishReview.counts = report.counts || { all: 0, added: 0, modified: 0, deleted: 0 };
      state.publishReview.loading = false;
      state.publishReview.error = '';
      updatePublishBadgeDom();
      renderPublishReviewModal();
      return report;
    }

    // Background / badge refresh: never overwrite an active loading interactive review or a newer applied response!
    if (state.publishReview.loading && state.activeReviewReqSeq > 0) {
      return report;
    }
    if (reqSeq < state.changesAppliedSeq) {
      return report;
    }
    state.changesAppliedSeq = reqSeq;
    state.publishReview.changes = report.changes || [];
    state.publishReview.counts = report.counts || { all: 0, added: 0, modified: 0, deleted: 0 };
    state.publishReview.error = '';
    updatePublishBadgeDom();
    if (state.publishReview.open) {
      renderPublishReviewModal();
    }
    return report;
  } catch (err) {
    if (interactive && reqSeq === state.activeReviewReqSeq) {
      state.activeReviewReqSeq = 0;
      state.publishReview.loading = false;
      state.publishReview.error = err.message || '加载失败';
      renderPublishReviewModal();
    }
    if (interactive) throw err;
    return null;
  }
}

export async function refreshPublishBadgeSilently() {
  await requestWorkspaceChanges({ interactive: false });
}

export function updatePublishBadgeDom() {
  const badge = document.getElementById('pubCountBadge');
  if (!badge) return;
  const total = state.publishReview.changes.length;
  badge.textContent = String(total);
  badge.classList.toggle('hidden', total === 0);
}

export async function refreshCleanWorkspaceSlices() {
  const slugAtStart = state.activeSlug;
  const cidAtStart = state.currentPost?._clientId;
  const seqAtStart = state.selectPostSeq;
  const editGenAtStart = state.postEditGen;
  const canFetchPost = !state.postDirty && !state.currentPost?.isNewUnsaved && Boolean(slugAtStart);

  const [
    statusRes,
    postsRes,
    freshPostRes,
    projRes,
    artRes,
    diaryRes,
    friendsRes,
    aboutRes,
  ] = await Promise.all([
    apiFetch('/api/status'),
    apiFetch('/api/posts'),
    canFetchPost
      ? apiFetch(`/api/post?slug=${encodeURIComponent(slugAtStart)}`).catch(() => null)
      : Promise.resolve(null),
    !state.projectsDirty ? apiFetch('/api/data/projects').catch(() => null) : Promise.resolve(null),
    !state.artworkDirty ? apiFetch('/api/artworks').catch(() => null) : Promise.resolve(null),
    !state.diariesDirty ? apiFetch('/api/data/diary').catch(() => null) : Promise.resolve(null),
    !state.friendsDirty ? apiFetch('/api/data/friends').catch(() => null) : Promise.resolve(null),
    !state.aboutDirty ? apiFetch('/api/about').catch(() => null) : Promise.resolve(null),
    requestWorkspaceChanges({ interactive: false }),
  ]);

  applyServerTaxonomy(statusRes.taxonomy);
  state.previewStatus = statusRes.preview || state.previewStatus;

  let refreshedActivePost = false;
  if (!state.postDirty && !state.currentPost?.isNewUnsaved && !state.wysMutated) {
    state.postsList = postsRes.posts || [];
    if (
      freshPostRes?.post &&
      state.postsList.some((p) => p.slug === slugAtStart) &&
      state.activeSlug === slugAtStart &&
      state.currentPost?._clientId === cidAtStart &&
      state.selectPostSeq === seqAtStart &&
      state.postEditGen === editGenAtStart
    ) {
      freshPostRes.post._clientId = cidAtStart || makeClientId();
      ensurePostDirtyMap(freshPostRes.post);
      recordAllVariantBases(freshPostRes.post);
      state.currentPost = freshPostRes.post;
      state.wysMutated = false;
      updateSummaryFromCurrentPost(freshPostRes.post);
      refreshedActivePost = true;
    }
  }
  if (projRes && !state.projectsDirty) {
    state.projects = normalizeProjectsFromServer(projRes.items);
  }
  if (artRes && !state.artworkDirty) {
    state.artworks = artRes.artworks || [];
  }
  if (diaryRes && !state.diariesDirty) {
    state.diaries = normalizeDiariesFromServer(diaryRes.items);
  }
  if (friendsRes && !state.friendsDirty) {
    state.friends = normalizeFriendsFromServer(friendsRes.items);
    const activeF =
      (state.activeFriendClientId &&
        state.friends.find((x) => x._clientId === state.activeFriendClientId)) ||
      state.friends.find((x) => x.id === state.activeFriendId) ||
      state.friends[0];
    state.activeFriendClientId = activeF?._clientId || '';
    state.activeFriendId = activeF?.id || 0;
  }
  if (aboutRes?.about && !state.aboutDirty) {
    applyServerAbout(aboutRes.about);
  }

  renderThemeAndShell();
  renderSectionNav();
  renderLeftList();
  if (state.section === 'posts' && (refreshedActivePost || (!state.postDirty && !state.wysMutated))) {
    renderPostEditor(true);
  } else if (state.section === 'create') {
    if (state.createTab === 'projects' && !state.projectsDirty) renderCreateView();
    if (state.createTab === 'artworks' && !state.artworkDirty) renderCreateView();
  } else if (state.section === 'diary' && !state.diariesDirty) {
    renderDiaryView();
  } else if (state.section === 'pages') {
    if (state.pagesTab === 'friends' && !state.friendsDirty) renderPagesView();
    if (state.pagesTab === 'about' && !state.aboutDirty) renderPagesView();
  }
  renderSettingsModal();
  renderPublishReviewModal();
}

export async function loadWorkspaceData(keepSelection = false) {
  const initChangesSeq = ++state.changesFetchSeq;
  const [statusRes, settingsRes, postsRes, projRes, artRes, diaryRes, friendsRes, aboutRes, changesRes] =
    await Promise.all([
      apiFetch('/api/status'),
      apiFetch('/api/settings'),
      apiFetch('/api/posts'),
      apiFetch('/api/data/projects').catch(() => ({ items: [] })),
      apiFetch('/api/artworks').catch(() => ({ artworks: [] })),
      apiFetch('/api/data/diary').catch(() => ({ items: [] })),
      apiFetch('/api/data/friends').catch(() => ({ items: [] })),
      apiFetch('/api/about').catch(() => ({ about: null })),
      apiFetch('/api/changes').catch(() => ({ changes: [], counts: { all: 0 } })),
    ]);

  applyServerTaxonomy(statusRes.taxonomy);
  state.previewStatus = statusRes.preview || state.previewStatus;

  if (settingsRes.settings) {
    const prevDetected = state.settings.detectedModels;
    const prevProbeMsg = state.settings.lastProbeStatus;
    Object.assign(state.settings, settingsRes.settings);
    syncProviderKeyDraftsFromServer(settingsRes.settings);
    const defaultList =
      DEFAULT_PROVIDER_MODELS[state.settings.llmBackend] || DEFAULT_PROVIDER_MODELS['codex-cli'];
    const mergedModels = [
      ...new Set([state.settings.llmModel, ...(prevDetected || []), ...defaultList].filter(Boolean)),
    ];
    state.settings.detectedModels = mergedModels;
    state.settings.lastProbeStatus = prevProbeMsg;
  }

  state.postsList = postsRes.posts || [];
  state.projects = normalizeProjectsFromServer(projRes.items);
  state.artworks = artRes.artworks || [];
  state.diaries = normalizeDiariesFromServer(diaryRes.items);
  state.friends = normalizeFriendsFromServer(friendsRes.items);
  applyServerAbout(aboutRes.about);

  if (!state.publishReview.loading && initChangesSeq >= state.changesAppliedSeq) {
    state.changesAppliedSeq = initChangesSeq;
    state.publishReview.changes = changesRes.changes || [];
    state.publishReview.counts = changesRes.counts || { all: 0, added: 0, modified: 0, deleted: 0 };
    updatePublishBadgeDom();
  }

  if (!keepSelection || !state.activeProjectId || !state.projects.some((p) => p.id === state.activeProjectId)) {
    state.activeProjectId = state.projects[0]?.id || '';
    state.activeProjectClientId = state.projects[0]?._clientId || '';
  } else {
    state.activeProjectClientId =
      state.projects.find((p) => p.id === state.activeProjectId)?._clientId ||
      state.projects[0]?._clientId ||
      '';
  }
  if (!keepSelection || !state.activeArtworkFile || !state.artworks.some((a) => a.file === state.activeArtworkFile)) {
    state.activeArtworkFile = state.artworks[0]?.file || '';
  }
  if (!keepSelection || !state.activeFriendId || !state.friends.some((f) => f.id === state.activeFriendId)) {
    state.activeFriendId = state.friends[0]?.id || 0;
    state.activeFriendClientId = state.friends[0]?._clientId || '';
  } else {
    state.activeFriendClientId =
      state.friends.find((f) => f.id === state.activeFriendId)?._clientId ||
      state.friends[0]?._clientId ||
      '';
  }

  const targetSlug =
    keepSelection && state.activeSlug && state.postsList.some((p) => p.slug === state.activeSlug)
      ? state.activeSlug
      : state.postsList[0]?.slug || '';

  if (targetSlug) {
    await selectPost(targetSlug);
  } else {
    state.currentPost = null;
    state.activeSlug = '';
  }

  renderAll(true);

  apiFetch('/api/settings/probe-models', {
    json: { llmBackend: state.settings.llmBackend },
  })
    .then((probe) => {
      if (Array.isArray(probe.models) && probe.models.length) {
        state.settings.detectedModels = [
          ...new Set([state.settings.llmModel, ...probe.models].filter(Boolean)),
        ];
      }
      state.settings.lastProbeStatus = probe.message || '';
      if (state.settingsOpen && state.settingsTab === 'llm') renderSettingsModal();
    })
    .catch(() => {});
}

/* ===================================================================
   Background Job Poller
   =================================================================== */
export function watchBackgroundJob(job) {
  if (!job?.id) return;
  state.watchedJobs.add(job.id);
  state.rightOpen = true;
  renderThemeAndShell();
  addLog(`任务开始: ${job.title}`);
  if (!runtime.jobPollTimer) {
    runtime.jobPollTimer = setInterval(pollWatchedJobs, 950);
  }
}

export async function pollWatchedJobs() {
  if (state.watchedJobs.size === 0) {
    clearInterval(runtime.jobPollTimer);
    runtime.jobPollTimer = null;
    return;
  }
  for (const jobId of [...state.watchedJobs]) {
    try {
      const { job } = await apiFetch(`/api/jobs/${encodeURIComponent(jobId)}`);
      const prevIdx = state.seenJobLogCounts[jobId] || 0;
      const logs = Array.isArray(job.logs) ? job.logs : [];
      for (let i = prevIdx; i < logs.length; i += 1) {
        const line = typeof logs[i] === 'string' ? logs[i] : logs[i]?.message || '';
        if (line) addLog(line);
      }
      state.seenJobLogCounts[jobId] = logs.length;

      if (job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled') {
        state.watchedJobs.delete(jobId);
        if (job.status === 'succeeded') {
          showToast(`已完成：${job.title}`);
          await refreshCleanWorkspaceSlices();
        } else {
          const errMsg = job.error || '执行异常';
          addLog(`任务失败 (${job.title}): ${errMsg}`);
          showToast(`任务失败：${errMsg}`);
          await refreshPublishBadgeSilently();
        }
      }
    } catch {
      state.watchedJobs.delete(jobId);
    }
  }
}
