import { isPreviewMode } from './preview.js';
import { addLog, apiFetch, setSaveIndicator, showToast, waitForPendingUploads } from './api.js';
import { dirtyPostsSet, getBrowserStorage, inFlightTaxonomySaves, makeClientId, pendingTaxonomyTimers, postSaveTimers, runtime, saveTimers, state } from './state.js';
import { renderCreateView } from './views-collections.js';
import { getConfiguredPostLocaleSpecs, renderLeftList, renderPostEditor, renderPostLocaleIndicators, renderThemeAndShell, renderWordCount } from './views-posts.js';
import { applyServerAbout, normalizeDiariesFromServer, normalizeFriendsFromServer, normalizeProjectsFromServer, refreshPublishBadgeSilently } from './workspace.js';
import { serializeWysSurfaceToMarkdown } from './wys-codec.js';

/* ===================================================================
   Taxonomy Adapter
   =================================================================== */
export function applyServerTaxonomy(taxonomy) {
  const cats = {};
  for (const [k, v] of Object.entries(taxonomy?.categories || {})) {
    cats[k] = {
      zh: v.labels?.zh_CN || k,
      en: v.labels?.en || k,
      ja: v.labels?.ja || v.labels?.zh_CN || k,
      aliases: Array.isArray(v.aliases) ? v.aliases.join(', ') : '',
    };
  }
  const tgs = {};
  for (const [k, v] of Object.entries(taxonomy?.tags || {})) {
    tgs[k] = {
      zh: v.labels?.zh_CN || k,
      en: v.labels?.en || k,
      ja: v.labels?.ja || v.labels?.zh_CN || k,
      aliases: Array.isArray(v.aliases) ? v.aliases.join(', ') : '',
    };
  }
  state.categories = cats;
  state.tags = tgs;
}

export function resolveCategoryKey(rawCat) {
  const val = String(rawCat || '').trim();
  if (!val) return Object.keys(state.categories)[0] || 'notes';
  if (state.categories[val]) return val;
  const hit = Object.entries(state.categories).find(
    ([k, v]) => k === val.toLowerCase() || v.zh === val || v.en.toLowerCase() === val.toLowerCase()
  );
  return hit ? hit[0] : val;
}

export function resolveTagKey(rawTag) {
  const val = String(rawTag || '').trim();
  if (!val) return '';
  if (state.tags[val]) return val;
  const low = val.toLowerCase();
  const hit = Object.entries(state.tags).find(([k, v]) => {
    if (k === low || v.zh.toLowerCase() === low || v.en.toLowerCase() === low) return true;
    const aliases = (v.aliases || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    return aliases.includes(low);
  });
  return hit ? hit[0] : val;
}


/* ===================================================================
   Active Post Helpers & Concurrency-Safe Persistence
   =================================================================== */
export function normalizeUiPostLocale(rawLoc) {
  const clean = String(rawLoc || '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-');
  if (!clean || ['zh', 'zh-cn', 'cn', 'zh-hans'].includes(clean)) return 'zh';
  if (clean === 'ja' || clean === 'jp' || clean === 'ja-jp') return 'ja';
  if (clean === 'en' || clean.startsWith('en-')) return 'en';
  if (clean === 'zh-tw' || clean === 'tw' || clean === 'zh-hant') return 'zh-tw';
  return clean;
}

export function recordVariantBase(vv) {
  if (!vv || typeof vv !== 'object') return vv;
  vv._baseSnap = {
    title: String(vv.frontmatter?.title ?? ''),
    description: String(vv.frontmatter?.description ?? ''),
    body: String(vv.body ?? ''),
  };
  return vv;
}

export function recordAllVariantBases(post) {
  if (!post?.variants) return post;
  for (const [vk, vv] of Object.entries(post.variants)) {
    const normVk = normalizeUiPostLocale(vk);
    if (normVk !== vk) {
      delete post.variants[vk];
      post.variants[normVk] = vv;
    }
    recordVariantBase(vv);
  }
  return post;
}

export function variantMatchesRecordedBase(localVar, serverVar) {
  if (!localVar?._baseSnap || !serverVar) return false;
  return (
    localVar._baseSnap.title === String(serverVar.frontmatter?.title ?? '') &&
    localVar._baseSnap.description === String(serverVar.frontmatter?.description ?? '') &&
    localVar._baseSnap.body === String(serverVar.body ?? '')
  );
}

export function activeDocFields(post = state.currentPost, rawLocale = state.activeLocale) {
  if (!post) return { title: '', description: '', body: '' };
  const locale = normalizeUiPostLocale(rawLocale);
  if (locale === 'zh') {
    return {
      get title() { return post.frontmatter.title; },
      set title(v) { post.frontmatter.title = v; },
      get description() { return post.frontmatter.description; },
      set description(v) { post.frontmatter.description = v; },
      get body() { return post.body; },
      set body(v) { post.body = v; },
    };
  }
  if (!post.variants[locale]) {
    post.variants[locale] = recordVariantBase({
      lang: locale,
      exists: false,
      revision: '__MISSING__',
      status: 'missing',
      frontmatter: {
        ...post.frontmatter,
        title: post.frontmatter.title,
        description: post.frontmatter.description,
      },
      body: '',
    });
  }
  const v = post.variants[locale];
  if (!v.frontmatter) {
    v.frontmatter = {
      ...post.frontmatter,
      title: post.frontmatter.title,
      description: post.frontmatter.description,
    };
  }
  return {
    get title() { return v.frontmatter.title; },
    set title(val) { v.frontmatter.title = val; },
    get description() { return v.frontmatter.description; },
    set description(val) { v.frontmatter.description = val; },
    get body() { return v.body; },
    set body(val) { v.body = val; },
  };
}

export function updateSummaryFromCurrentPost(post = state.currentPost, prevSlug = '') {
  if (!post) return;
  const idx = state.postsList.findIndex(
    (item) =>
      (post._clientId && item._clientId === post._clientId) ||
      (prevSlug && item.slug === prevSlug) ||
      item.slug === post.slug
  );
  const prevSummary = idx >= 0 ? state.postsList[idx] : null;
  const translationStatus = { ...(prevSummary?.translationStatus || {}) };
  for (const sp of getConfiguredPostLocaleSpecs()) {
    translationStatus[sp.key] = post.variants?.[sp.key]?.status || 'missing';
  }
  for (const [vk, vv] of Object.entries(post.variants || {})) {
    const normVk = normalizeUiPostLocale(vk);
    if (normVk !== 'zh') {
      translationStatus[normVk] = vv?.status || 'missing';
    }
  }
  const summary = {
    _clientId: post._clientId,
    slug: post.slug,
    relativePath: post.relativePath || `${post.slug}.md`,
    title: post.frontmatter.title || post.slug,
    published: post.frontmatter.published,
    updated: post.frontmatter.updated || post.frontmatter.published,
    description: post.frontmatter.description,
    permalink: post.frontmatter.permalink,
    image: post.frontmatter.image,
    tags: post.frontmatter.tags,
    category: post.frontmatter.category,
    draft: post.frontmatter.draft,
    publishExclude: Boolean(post.frontmatter.publishExclude),
    pinned: post.frontmatter.pinned,
    encrypted: post.frontmatter.encrypted,
    translationStatus,
    previewPaths: post.previewPaths,
  };
  if (idx >= 0) state.postsList[idx] = summary;
  else state.postsList.unshift(summary);
}

export function markAllPostVariantsStaleOnSourceEdit(post) {
  if (!post?.variants) return;
  for (const vv of Object.values(post.variants)) {
    if (vv?.exists) vv.status = 'stale';
  }
}

export function syncWysToState() {
  if (state.rawMdMode || !state.currentPost || !state.wysMutated) return;
  const md = serializeWysSurfaceToMarkdown();
  const doc = activeDocFields();
  if (doc.body === md) return;
  doc.body = md;
  if (state.activeLocale === 'zh') {
    markAllPostVariantsStaleOnSourceEdit(state.currentPost);
  }
  schedulePostSave();
}

export function ensurePostDirtyMap(post) {
  if (!post._clientId) post._clientId = makeClientId();
  if (!post._dirtyByLoc) post._dirtyByLoc = {};
  if (!post._genByLoc) post._genByLoc = {};
}

export function hasAnyDirtyLocale(post) {
  if (!post?._dirtyByLoc) return false;
  return Object.values(post._dirtyByLoc).some(Boolean);
}

export function markPostLocaleDirty(post, loc = state.activeLocale) {
  if (!post) return;
  ensurePostDirtyMap(post);
  const key = post.isNewUnsaved ? 'zh' : normalizeUiPostLocale(loc);
  post._dirtyByLoc[key] = true;
  post._genByLoc[key] = (post._genByLoc[key] || 0) + 1;
}

export function cancelPostSaveTimer(post) {
  if (!post?._clientId) return;
  const t = postSaveTimers.get(post._clientId);
  if (t) {
    clearTimeout(t);
    postSaveTimers.delete(post._clientId);
  }
}

export function schedulePostSave(prevSlug = '', targetLocale = state.activeLocale, targetPost = state.currentPost) {
  if (!targetPost) return;
  ensurePostDirtyMap(targetPost);
  state.postEditGen += 1;
  markPostLocaleDirty(targetPost, targetLocale);
  dirtyPostsSet.add(targetPost);
  if (targetPost === state.currentPost) {
    state.postDirty = true;
  }
  setSaveIndicator('dirty', '待保存');
  updateSummaryFromCurrentPost(targetPost, prevSlug);
  renderLeftList();
  renderWordCount();
  cancelPostSaveTimer(targetPost);
  const timer = setTimeout(() => {
    postSaveTimers.delete(targetPost._clientId);
    flushPostSave(targetPost).catch((err) => showToast(err.message));
  }, 650);
  postSaveTimers.set(targetPost._clientId, timer);
}

export function flushPostSave(explicitTargetPost = null) {
  const targetRef = explicitTargetPost || state.currentPost;
  if (targetRef) cancelPostSaveTimer(targetRef);

  const run = async () => {
    const post = targetRef || state.currentPost;
    if (!post) return;
    cancelPostSaveTimer(post);
    ensurePostDirtyMap(post);
    if (!hasAnyDirtyLocale(post) && !(post === state.currentPost && state.postDirty)) {
      dirtyPostsSet.delete(post);
      return;
    }

    if (post.frontmatter.encrypted && !String(post.frontmatter.password || '').trim()) {
      setSaveIndicator('error', '需填写加密密码');
      throw new Error('启用密码加密时必须先填写访问密码');
    }

    if (!hasAnyDirtyLocale(post)) {
      markPostLocaleDirty(post, post.isNewUnsaved ? 'zh' : state.activeLocale);
    }

    const clientId = post._clientId;
    setSaveIndicator('saving');

    try {
      while (hasAnyDirtyLocale(post)) {
        const dirtyLocs = Object.keys(post._dirtyByLoc).filter((k) => post._dirtyByLoc[k]);
        // Save 'zh' first so newly created posts exist before any variant save
        dirtyLocs.sort((a, b) => (a === 'zh' ? -1 : b === 'zh' ? 1 : 0));
        const loc = dirtyLocs[0];
        const genAtSave = post._genByLoc[loc] || 0;
        const oldSlug = post.slug;
        const wasNew = Boolean(post.isNewUnsaved);

        let saved;
        if (loc === 'zh' || wasNew) {
          const payload = {
            slug: post.slug,
            createOnly: wasNew,
            ...(wasNew ? {} : { expectedRevision: post.revision }),
            frontmatter: structuredClone(post.frontmatter),
            body: post.body,
          };
          const res = await apiFetch('/api/post', { json: payload });
          saved = res.post;
        } else {
          const v = post.variants[loc];
          const res = await apiFetch('/api/post/variant', {
            json: {
              slug: post.slug,
              lang: loc,
              title: v?.frontmatter?.title ?? post.frontmatter.title,
              description: v?.frontmatter?.description ?? post.frontmatter.description,
              body: v?.body || '',
              expectedVariantRevision: v?.revision || '',
            },
          });
          saved = res.post;
        }

        saved._clientId = clientId;
        post.slug = saved.slug;
        post.relativePath = saved.relativePath;
        post.revision = saved.revision;
        post.isNewUnsaved = false;
        post.previewPaths = saved.previewPaths;

        let replacedActiveCleanVariant = false;
        for (const [rawVk, vv] of Object.entries(saved.variants || {})) {
          const vk = normalizeUiPostLocale(rawVk);
          const localV = post.variants[vk];
          const isThisSavedAndSettled = vk === loc && (post._genByLoc[vk] || 0) === genAtSave;
          if (!localV || !post._dirtyByLoc[vk] || isThisSavedAndSettled) {
            const hadDifferentBodyOrFm =
              Boolean(localV) &&
              (localV.body !== vv.body ||
                (localV.frontmatter?.title || '') !== (vv.frontmatter?.title || '') ||
                (localV.frontmatter?.description || '') !== (vv.frontmatter?.description || ''));
            post.variants[vk] = recordVariantBase(vv);
            if (!post._dirtyByLoc[vk] && vk === state.activeLocale && hadDifferentBodyOrFm) {
              replacedActiveCleanVariant = true;
            }
          } else if (vk === loc) {
            // Same variant had additional typing while its own save was in flight: advance expected revision to our own write
            localV.revision = vv.revision;
            localV.exists = vv.exists;
            localV.relativePath = vv.relativePath;
            recordVariantBase(vv);
            localV._baseSnap = vv._baseSnap;
          } else if (variantMatchesRecordedBase(localV, vv)) {
            // Independently dirty variant whose disk body/title/desc was NOT externally changed (only shared frontmatter synced)
            localV.revision = vv.revision;
            localV.exists = vv.exists;
            localV.relativePath = vv.relativePath;
          }
          // Otherwise, an external/background translation modified vk on disk while vk was also dirty locally:
          // keep localV.revision untouched so savePostVariant detects the 409 VARIANT_REVISION_CONFLICT!
        }

        if ((post._genByLoc[loc] || 0) === genAtSave) {
          post._dirtyByLoc[loc] = false;
        }
        updateSummaryFromCurrentPost(post, oldSlug);
        if (replacedActiveCleanVariant && state.currentPost?._clientId === clientId && state.section === 'posts') {
          renderPostEditor(true);
        }
      }

      if (!hasAnyDirtyLocale(post)) {
        dirtyPostsSet.delete(post);
      }

      if (state.currentPost?._clientId === clientId) {
        state.activeSlug = post.slug;
        state.postDirty = hasAnyDirtyLocale(post);
        if (!state.postDirty) {
          state.wysMutated = false;
          setSaveIndicator('ok', '已保存');
        }
        renderPostLocaleIndicators();
      }
      renderLeftList();
      refreshPublishBadgeSilently();
    } catch (err) {
      setSaveIndicator('error', '保存冲突或失败');
      addLog(`保存文章失败: ${err.message}`);
      throw err;
    }
  };

  const next = runtime.postSaveChain.then(run, run);
  runtime.postSaveChain = next.catch(() => {});
  return next;
}

export async function flushAllDirtyPosts() {
  const targets = new Set([...dirtyPostsSet]);
  if (state.currentPost) targets.add(state.currentPost);
  for (const p of targets) {
    cancelPostSaveTimer(p);
    if (hasAnyDirtyLocale(p) || (p === state.currentPost && state.postDirty)) {
      await flushPostSave(p);
    } else {
      dirtyPostsSet.delete(p);
    }
  }
}

export function scheduleProjectsSave() {
  state.projectsEditGen += 1;
  state.projectsDirty = true;
  setSaveIndicator('dirty', '待保存');
  renderLeftList();
  clearTimeout(saveTimers.projects);
  saveTimers.projects = setTimeout(() => {
    flushProjectsSave().catch((err) => showToast(err.message));
  }, 650);
}

export async function flushProjectsSave() {
  clearTimeout(saveTimers.projects);
  saveTimers.projects = null;
  if (!state.projectsDirty) return;

  // Validate unique project IDs (including any pending draftId) before persisting
  const seenIds = new Set();
  for (const p of state.projects) {
    const candidateId = p.draftId !== undefined ? p.draftId.trim() : p.id;
    if (!candidateId) {
      setSaveIndicator('error', '项目标识不能为空');
      throw new Error('项目标识不能为空');
    }
    if (seenIds.has(candidateId)) {
      setSaveIndicator('error', `项目标识重复: ${candidateId}`);
      throw new Error(`项目标识 "${candidateId}" 已存在，请使用唯一标识`);
    }
    seenIds.add(candidateId);
  }

  const genAtSave = state.projectsEditGen;
  const clientIdsByOrder = state.projects.map((p) => p._clientId || makeClientId());
  setSaveIndicator('saving');
  const serializedItems = state.projects.map((p) => {
    const finalId = p.draftId !== undefined ? p.draftId.trim() : p.id;
    const prevId = p._prevId || (finalId !== p.id ? p.id : undefined);
    const translations = {};
    if (String(p.enDesc || '').trim()) {
      translations.en = {
        title: p.translations?.en?.title || p.title,
        description: String(p.enDesc).trim(),
      };
    } else if (p.translations?.en || p._editedTranslations) {
      translations.en = null;
    }
    if (String(p.jaDesc || '').trim()) {
      translations.ja = {
        title: p.translations?.ja?.title || p.title,
        description: String(p.jaDesc).trim(),
      };
    } else if (p.translations?.ja || p._editedTranslations) {
      translations.ja = null;
    }
    const { _clientId: _cid, draftId: _did, enDesc: _en, jaDesc: _ja, _editedTranslations: _et, ...cleanP } = p;
    return {
      ...cleanP,
      id: finalId,
      ...(prevId ? { _prevId: prevId } : {}),
      translations: Object.keys(translations).length ? translations : undefined,
    };
  });
  const res = await apiFetch('/api/data/projects', { json: { items: serializedItems } });
  if (state.projectsEditGen === genAtSave) {
    state.projects = normalizeProjectsFromServer(res.items || [], clientIdsByOrder);
    const activeProj =
      state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects[0];
    if (activeProj) {
      state.activeProjectClientId = activeProj._clientId;
      state.activeProjectId = activeProj.id;
    }
    state.projectsDirty = false;
    setSaveIndicator('ok');
  } else {
    scheduleProjectsSave();
  }
  refreshPublishBadgeSilently();
}

export function scheduleArtworkSave(targetArt = null) {
  const art = targetArt || state.artworks.find((a) => a.file === state.activeArtworkFile);
  if (art) {
    art._dirty = true;
    art._editGen = (art._editGen || 0) + 1;
  }
  state.artworkEditGen += 1;
  state.artworkDirty = true;
  setSaveIndicator('dirty', '待保存');
  renderLeftList();
  clearTimeout(saveTimers.artwork);
  saveTimers.artwork = setTimeout(() => {
    flushArtworkSave().catch((err) => showToast(err.message));
  }, 650);
}

export function flushArtworkSave() {
  clearTimeout(saveTimers.artwork);
  saveTimers.artwork = null;

  const run = async () => {
    while (state.artworks.some((a) => a._dirty)) {
      const art = state.artworks.find((a) => a._dirty);
      if (!art) break;
      const itemGenAtSave = art._editGen || 0;
      const origFile = art.file;
      const proposedFile = art.draftFile !== undefined ? art.draftFile.trim() : origFile;
      setSaveIndicator('saving');
      try {
        const res = await apiFetch('/api/artworks/update', {
          json: {
            file: origFile,
            nextFile: proposedFile && proposedFile !== origFile ? proposedFile : '',
            title: art.title,
            alt: art.alt,
            publishedAt: art.publishedAt,
            description: art.description,
            hidden: Boolean(art.hidden),
          },
        });
        const newFile = res.artwork?.file || origFile;
        art.file = newFile;
        if (state.activeArtworkFile === origFile) {
          state.activeArtworkFile = newFile;
        }
        if ((art._editGen || 0) === itemGenAtSave) {
          art._dirty = false;
          art._metaDirty = false;
          art._fileDirty = false;
          delete art.draftFile;
          // Merge clean server artworks while preserving any other dirty in-memory artwork objects!
          const dirtyMap = new Map(
            state.artworks.filter((x) => x._dirty).map((x) => [x.file, x])
          );
          state.artworks = (res.artworks || []).map((srv) => dirtyMap.get(srv.file) || srv);
        }
      } catch (err) {
        if (proposedFile && proposedFile !== origFile) {
          delete art.draftFile;
          art._fileDirty = false;
          art._dirty = Boolean(art._metaDirty);
        }
        state.artworkDirty = state.artworks.some((x) => x._dirty);
        setSaveIndicator('error', '作品保存失败');
        if (state.section === 'create' && state.createTab === 'artworks') renderCreateView();
        throw err;
      }
    }
    state.artworkDirty = false;
    setSaveIndicator('ok');
    renderLeftList();
    if (state.section === 'create' && state.createTab === 'artworks') {
      document.getElementById('crumbLeaf').textContent = state.activeArtworkFile;
    }
    refreshPublishBadgeSilently();
  };

  const next = runtime.artworkSaveChain.then(run, run);
  runtime.artworkSaveChain = next.catch(() => {});
  return next;
}

export function runSerializedDiaryMutation(fn) {
  const next = runtime.diaryMutationChain.then(fn, fn);
  runtime.diaryMutationChain = next.catch(() => {});
  return next;
}

export function scheduleDiariesSave() {
  state.diariesEditGen += 1;
  state.diariesDirty = true;
  setSaveIndicator('dirty', '待保存');
  clearTimeout(saveTimers.diaries);
  saveTimers.diaries = setTimeout(() => {
    flushDiariesSave().catch((err) => showToast(err.message));
  }, 650);
}

export async function flushDiariesSaveUnlocked() {
  clearTimeout(saveTimers.diaries);
  saveTimers.diaries = null;
  if (!state.diariesDirty) return;
  const genAtSave = state.diariesEditGen;
  setSaveIndicator('saving');
  const items = state.diaries.map((d) => {
    const translations = {};
    if (String(d.en || '').trim()) {
      translations.en = { ...(d.translations?.en || {}), content: String(d.en).trim() };
    } else if (d.translations?.en || d._editedTranslations) {
      translations.en = null;
    }
    if (String(d.ja || '').trim()) {
      translations.ja = { ...(d.translations?.ja || {}), content: String(d.ja).trim() };
    } else if (d.translations?.ja || d._editedTranslations) {
      translations.ja = null;
    }
    const { _clientId: _cid, en: _en, ja: _ja, _editedTranslations: _et, ...cleanD } = d;
    return {
      ...cleanD,
      translations: Object.keys(translations).length ? translations : undefined,
    };
  });
  const res = await apiFetch('/api/data/diary', { json: { items } });
  if (state.diariesEditGen === genAtSave) {
    state.diaries = normalizeDiariesFromServer(res.items || []);
    state.diariesDirty = false;
    setSaveIndicator('ok');
  } else {
    scheduleDiariesSave();
  }
  renderLeftList();
  refreshPublishBadgeSilently();
}

export function flushDiariesSave() {
  clearTimeout(saveTimers.diaries);
  saveTimers.diaries = null;
  return runSerializedDiaryMutation(async () => {
    while (state.diariesDirty) {
      await flushDiariesSaveUnlocked();
    }
  });
}

export function scheduleFriendsSave() {
  state.friendsEditGen += 1;
  state.friendsDirty = true;
  setSaveIndicator('dirty', '待保存');
  renderLeftList();
  clearTimeout(saveTimers.friends);
  saveTimers.friends = setTimeout(() => {
    flushFriendsSave().catch((err) => showToast(err.message));
  }, 650);
}

export async function flushFriendsSave() {
  clearTimeout(saveTimers.friends);
  saveTimers.friends = null;
  if (!state.friendsDirty) return;
  const genAtSave = state.friendsEditGen;
  const sentCids = state.friends.map((f) => f._clientId || makeClientId());
  const activeCid =
    (state.activeFriendClientId &&
      state.friends.find((f) => f._clientId === state.activeFriendClientId)?._clientId) ||
    state.friends.find((f) => f.id === state.activeFriendId)?._clientId ||
    sentCids[0];
  setSaveIndicator('saving');
  const cleanPayload = state.friends.map(({ _clientId: _c, ...rest }) => rest);
  const res = await apiFetch('/api/data/friends', { json: { items: cleanPayload } });
  if (state.friendsEditGen === genAtSave) {
    state.friends = normalizeFriendsFromServer(res.items || [], sentCids);
    const matched = state.friends.find((f) => f._clientId === activeCid) || state.friends[0];
    state.activeFriendClientId = matched?._clientId || '';
    state.activeFriendId = matched?.id || 0;
    state.friendsDirty = false;
    setSaveIndicator('ok');
  } else {
    scheduleFriendsSave();
  }
  renderLeftList();
  refreshPublishBadgeSilently();
}

export function scheduleAboutSave() {
  state.aboutEditGen += 1;
  state.aboutDirty = true;
  setSaveIndicator('dirty', '待保存');
  clearTimeout(saveTimers.about);
  saveTimers.about = setTimeout(() => {
    flushAboutSave().catch((err) => showToast(err.message));
  }, 650);
}

export async function flushAboutSave() {
  clearTimeout(saveTimers.about);
  saveTimers.about = null;
  if (!state.aboutDirty) return;
  const genAtSave = state.aboutEditGen;
  setSaveIndicator('saving');
  const res = await apiFetch('/api/about', {
    json: {
      body: state.about.zh,
      expectedSourceRevision: state.about.revision || '',
      variants: {
        en: state.about.variants.en?.body ?? '',
        ja: state.about.variants.ja?.body ?? '',
      },
      expectedVariantRevisions: {
        ...(state.about.variants.en?.revision ? { en: state.about.variants.en.revision } : {}),
        ...(state.about.variants.ja?.revision ? { ja: state.about.variants.ja.revision } : {}),
      },
    },
  });
  if (state.aboutEditGen === genAtSave) {
    applyServerAbout(res.about);
    state.aboutDirty = false;
    setSaveIndicator('ok');
  } else {
    state.about.revision = res.about?.revision || state.about.revision;
    if (res.about?.variants?.en && state.about.variants.en) {
      state.about.variants.en.revision = res.about.variants.en.revision;
    }
    if (res.about?.variants?.ja && state.about.variants.ja) {
      state.about.variants.ja.revision = res.about.variants.ja.revision;
    }
    scheduleAboutSave();
  }
  refreshPublishBadgeSilently();
}

export function scheduleSettingsSave() {
  state.settingsEditGen += 1;
  clearTimeout(saveTimers.settings);
  saveTimers.settings = setTimeout(() => {
    flushSettingsSave().catch((err) => showToast(err.message));
  }, 550);
}


export function flushSingleTaxonomyKey(mapKey) {
  const rec = pendingTaxonomyTimers.get(mapKey);
  if (!rec) return inFlightTaxonomySaves.get(mapKey) || Promise.resolve();
  clearTimeout(rec.timer);
  pendingTaxonomyTimers.delete(mapKey);
  const p = apiFetch('/api/taxonomy/upsert', { json: rec.payload })
    .then((res) => {
      applyServerTaxonomy(res.taxonomy);
      refreshPublishBadgeSilently();
    })
    .finally(() => {
      if (inFlightTaxonomySaves.get(mapKey) === p) inFlightTaxonomySaves.delete(mapKey);
    });
  inFlightTaxonomySaves.set(mapKey, p);
  return p;
}

export async function cancelPendingTaxonomyKey(mapKey) {
  const rec = pendingTaxonomyTimers.get(mapKey);
  if (rec) {
    clearTimeout(rec.timer);
    pendingTaxonomyTimers.delete(mapKey);
  }
  const inf = inFlightTaxonomySaves.get(mapKey);
  if (inf) await inf.catch(() => {});
}

export async function flushAllPendingTaxonomySaves() {
  const keys = [...pendingTaxonomyTimers.keys()];
  await Promise.all([
    ...keys.map((k) => flushSingleTaxonomyKey(k)),
    ...inFlightTaxonomySaves.values(),
  ]);
}

export function syncProviderKeyDraftsFromServer(srvSettings) {
  if (!srvSettings) return;
  const hasMap = srvSettings.providerHasKeys || {};
  for (const prov of ['openai-api', 'anthropic-api', 'gemini-api']) {
    state.providerKeyDrafts[prov] = hasMap[prov] ? '••••••••' : '';
  }
  state.clearProviderKeys = {};
  state.settings.llmApiKey =
    srvSettings.llmBackend === 'codex-cli'
      ? ''
      : state.providerKeyDrafts[srvSettings.llmBackend] || '';
}

export async function flushSettingsSave() {
  clearTimeout(saveTimers.settings);
  saveTimers.settings = null;
  const genAtStart = state.settingsEditGen;
  const snapshot = {
    ...structuredClone(state.settings),
    providerKeyDrafts: structuredClone(state.providerKeyDrafts),
    clearProviderKeys: structuredClone(state.clearProviderKeys),
  };
  setSaveIndicator('saving', '保存设置...');
  const res = await apiFetch('/api/settings', { json: snapshot });
  if (snapshot.studioToken !== undefined && snapshot.studioToken !== '••••••••') {
    state.authToken = String(snapshot.studioToken || '');
    const storage = getBrowserStorage();
    if (!isPreviewMode() && storage) {
      if (state.authToken) storage.setItem('mizuki_studio_token', state.authToken);
      else storage.removeItem('mizuki_studio_token');
    }
  }
  if (res.preview) {
    state.previewStatus = res.preview;
  }
  if (res.settings && state.settingsEditGen === genAtStart) {
    const prevDetected = state.settings.detectedModels;
    const prevProbe = state.settings.lastProbeStatus;
    Object.assign(state.settings, res.settings);
    syncProviderKeyDraftsFromServer(res.settings);
    state.settings.detectedModels = prevDetected;
    state.settings.lastProbeStatus = prevProbe;
  }
  setSaveIndicator('ok', '设置已保存');
  renderThemeAndShell();
  if (state.section === 'posts') {
    renderLeftList();
    renderPostLocaleIndicators();
  }
}

export async function flushAllPendingSaves() {
  await waitForPendingUploads();
  if (!state.rawMdMode && state.section === 'posts' && state.wysMutated) {
    syncWysToState();
  }
  await Promise.all([
    flushAllDirtyPosts(),
    flushProjectsSave(),
    flushArtworkSave(),
    flushDiariesSave(),
    flushFriendsSave(),
    flushAboutSave(),
    flushAllPendingTaxonomySaves(),
    saveTimers.settings ? flushSettingsSave() : Promise.resolve(),
  ]);
}
