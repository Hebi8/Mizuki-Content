import { isPreviewMode } from './preview.js';
import { addLog, apiFetch, promptLocalFile, resolveDisplayImageUrl, setSaveIndicator, showToast, trackUpload, uploadMediaFile, waitForPendingUploads } from './api.js';
import { renderLatexToHtml } from './math.js';
import { activeDocFields, applyServerTaxonomy, cancelPendingTaxonomyKey, cancelPostSaveTimer, flushAboutSave, flushAllPendingSaves, flushArtworkSave, flushDiariesSave, flushDiariesSaveUnlocked, flushFriendsSave, flushProjectsSave, flushSettingsSave, normalizeUiPostLocale, runSerializedDiaryMutation, scheduleArtworkSave, scheduleDiariesSave, scheduleFriendsSave, schedulePostSave, scheduleProjectsSave, scheduleSettingsSave, syncWysToState, updateSummaryFromCurrentPost } from './persistence.js';
import { dirtyPostsSet, escapeHtml, getBrowserStorage, getWysSurface, makeClientId, saveTimers, state, todayIsoDate } from './state.js';
import { renderCreateView, renderDiaryView, renderNewDiaryThumbs, renderPagesView, renderSettingsModal } from './views-collections.js';
import { isUnlockedDraftChange, renderAll, renderLeftList, renderLogs, renderPostCoverSlot, renderPostEditor, renderPublishReviewModal, renderThemeAndShell, resolveDraftPublishDecision } from './views-posts.js';
import { applyYmdTargetValue, closeCaretMenu, closeNodePopover, closeTagSuggest, closeYmdPicker, commitPickedTagSuggestion, ensureTaxonomyTermRegistered, insertRenderedDirectiveFromMenu, openNodePopover, openYmdPicker, renderCategoryPopoverList, renderYmdPopover } from './widgets.js';
import { drainCurrentPostEdits, loadWorkspaceData, normalizeDiariesFromServer, refreshPublishBadgeSilently, requestWorkspaceChanges, selectPost, watchBackgroundJob } from './workspace.js';
import { buildCardInnerHtml, markTopWysBlockEdited } from './wys-codec.js';
import { insertUploadedImageNodeForOrigin } from './wys-editing.js';

if (typeof document !== 'undefined') document.addEventListener('click', async (e) => {
  if (!e.target.closest('#catPopover, #catPickerBtn')) {
    document.getElementById('catPopover')?.classList.add('hidden');
  }
  if (state.tagSuggest.open && !e.target.closest('#tagSuggestMenu, #tagInlineAdd, #projTechAddInput')) {
    closeTagSuggest();
  }
  if (state.ymdPicker.open && !e.target.closest('#datePickerPopover, [data-action="open-ymd-picker"]')) {
    closeYmdPicker();
  }
  if (state.caretMenu.open && !e.target.closest('#caretMenu')) {
    closeCaretMenu();
  }
  if (e.target.id === 'settingsModal') {
    state.settingsOpen = false;
    renderSettingsModal();
    return;
  }
  if (e.target.id === 'publishReviewModal') {
    state.publishReview.open = false;
    renderPublishReviewModal();
    return;
  }

  const richNode = e.target.closest('[data-wys-node="rich-block"]');
  const wysNode = richNode || e.target.closest('[data-wys-node]');
  if (wysNode && getWysSurface()?.contains(wysNode)) {
    e.preventDefault();
    openNodePopover(wysNode);
    return;
  }
  if (state.activeNodeEl && !e.target.closest('#nodePopover, [data-wys-node]')) {
    closeNodePopover();
  }

  const btn = e.target.closest('button, [data-action]');
  if (!btn?.dataset?.action) return;
  const action = btn.dataset.action;

  try {
    if (action === 'submit-auth-token') {
      const tok = document.getElementById('authTokenInput')?.value.trim() || '';
      state.authToken = tok;
      const storage = getBrowserStorage();
      if (!isPreviewMode() && storage) storage.setItem('mizuki_studio_token', tok);
      const chk = await apiFetch('/api/auth/check');
      if (chk.authenticated) {
        document.getElementById('authModal')?.classList.add('hidden');
        await loadWorkspaceData(false);
      } else {
        showToast('访问口令无效');
      }
    } else if (action === 'toggle-left') {
      state.leftCollapsed = !state.leftCollapsed;
      renderThemeAndShell();
    } else if (action === 'toggle-right') {
      state.rightOpen = !state.rightOpen;
      renderThemeAndShell();
    } else if (action === 'set-palette') {
      state.palette = btn.dataset.pal;
      getBrowserStorage()?.setItem('mizuki_studio_palette', state.palette);
      renderThemeAndShell();
    } else if (action === 'toggle-theme') {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      getBrowserStorage()?.setItem('mizuki_studio_theme', state.theme);
      renderThemeAndShell();
    } else if (action === 'open-publish-review') {
      await flushAllPendingSaves();
      await requestWorkspaceChanges({ interactive: true });
    } else if (action === 'close-publish-review') {
      state.publishReview.open = false;
      renderPublishReviewModal();
    } else if (action === 'set-pub-filter') {
      state.publishReview.filter = btn.dataset.pfilt;
      renderPublishReviewModal();
    } else if (action === 'toggle-chg-draft-pub') {
      const slug = btn.dataset.slug;
      const item = (state.publishReview.changes || []).find((c) => c.kind === 'post' && c.slug === slug);
      if (item && !item.publishExclude) {
        state.publishReview.draftPublishMap[slug] = !resolveDraftPublishDecision(item);
        renderPublishReviewModal();
      }
    } else if (action === 'toggle-chg-item') {
      const k = btn.dataset.ckey;
      state.publishReview.expandedKeys[k] = !state.publishReview.expandedKeys[k];
      renderPublishReviewModal();
    } else if (action === 'set-chg-vtab') {
      state.publishReview.viewTabs[btn.dataset.ckey] = btn.dataset.vtab;
      renderPublishReviewModal();
    } else if (action === 'jump-to-change') {
      const target = state.publishReview.changes.find((c) => c.key === btn.dataset.ckey);
      if (target?.jump) {
        state.publishReview.open = false;
        state.section = target.jump.section;
        if (target.jump.section === 'posts') {
          await selectPost(target.jump.id, target.jump.locale || 'zh', { forceReload: true });
        } else if (target.jump.section === 'create') {
          state.createTab = target.jump.sub || 'projects';
          if (state.createTab === 'projects') {
            state.activeProjectId = target.jump.id;
            state.activeProjectClientId =
              state.projects.find((x) => x.id === target.jump.id)?._clientId || '';
          } else {
            state.activeArtworkFile = target.jump.id;
          }
        } else if (target.jump.section === 'pages') {
          state.pagesTab = target.jump.sub || 'friends';
          if (target.jump.id) {
            state.activeFriendId = Number(target.jump.id);
            state.activeFriendClientId =
              state.friends.find((x) => x.id === state.activeFriendId)?._clientId || '';
          }
        }
        renderAll(true);
      }
    } else if (action === 'confirm-publish') {
      if (state.publishReview.loading || state.publishReview.error || state.publishReview.submitting) {
        return;
      }
      state.publishReview.submitting = true;
      renderPublishReviewModal();
      try {
        await flushAllPendingSaves();
        const selectedDraftSlugs = (state.publishReview.changes || [])
          .filter((c) => isUnlockedDraftChange(c) && resolveDraftPublishDecision(c))
          .map((c) => c.slug);
        const res = await apiFetch('/api/pipeline/publish', {
          json: {
            slugs: selectedDraftSlugs,
            flipDrafts: selectedDraftSlugs.length > 0,
          },
        });
        state.publishReview.open = false;
        renderPublishReviewModal();
        watchBackgroundJob(res.job);
      } finally {
        state.publishReview.submitting = false;
        if (state.publishReview.open) renderPublishReviewModal();
      }
    } else if (action === 'open-settings') {
      state.settingsOpen = true;
      renderSettingsModal();
    } else if (action === 'close-settings') {
      if (saveTimers.settings) await flushSettingsSave();
      state.settingsOpen = false;
      renderSettingsModal();
      if (state.section === 'posts') renderPostEditor(false);
    } else if (action === 'set-settings-tab') {
      state.settingsTab = btn.dataset.stab;
      renderSettingsModal();
    } else if (action === 'set-mizuki-src') {
      state.settings.mizukiSourceMode = btn.dataset.src;
      scheduleSettingsSave();
      renderSettingsModal();
    } else if (action === 'sync-mizuki-repo') {
      await flushSettingsSave();
      const res = await apiFetch('/api/settings/sync-repo', {
        json: {
          repoUrl: state.settings.mizukiRepoUrl,
          branch: state.settings.mizukiRepoBranch,
          targetDir: state.settings.mizukiDir,
        },
      });
      watchBackgroundJob(res.job);
      showToast('已启动主站仓库同步任务');
    } else if (action === 'clear-provider-key') {
      const prov = state.settings.llmBackend;
      if (prov && prov !== 'codex-cli') {
        state.providerKeyDrafts[prov] = '';
        state.clearProviderKeys[prov] = true;
        state.settings.llmApiKey = '';
        if (state.settings.providerHasKeys) state.settings.providerHasKeys[prov] = false;
        scheduleSettingsSave();
        renderSettingsModal();
      }
    } else if (action === 'probe-models') {
      btn.disabled = true;
      btn.textContent = '探测中...';
      try {
        const probe = await apiFetch('/api/settings/probe-models', {
          json: {
            llmBackend: state.settings.llmBackend,
            llmApiBase: state.settings.llmApiBase,
            llmApiKey: state.settings.llmApiKey,
          },
        });
        if (Array.isArray(probe.models) && probe.models.length) {
          state.settings.detectedModels = state.settings.llmModel
            ? [...new Set([state.settings.llmModel, ...probe.models])]
            : [...probe.models];
        }
        state.settings.lastProbeStatus = probe.message || `已探测 ${state.settings.detectedModels.length} 个模型`;
        showToast(state.settings.lastProbeStatus);
      } finally {
        btn.disabled = false;
        renderSettingsModal();
      }
    } else if (action === 'test-s3-conn') {
      btn.disabled = true;
      btn.textContent = '测试中...';
      try {
        const out = await apiFetch('/api/settings/test-s3', { json: state.settings });
        addLog(`存储桶连接正常: ${out.bucket}`);
        showToast(`连接成功 (${out.bucket})`);
      } finally {
        btn.disabled = false;
        btn.textContent = '测试连接';
      }
    } else if (action === 'toggle-secret-vis') {
      state.showSecretKey = !state.showSecretKey;
      renderSettingsModal();
    } else if (action === 'add-tax-row') {
      const kind = btn.dataset.kind;
      const inp = document.getElementById(kind === 'categories' ? 'addCatRowInp' : 'addTagRowInp');
      const parts = (inp?.value || '').trim().split(/[:：]/);
      const key = (parts[0] || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
      if (!key) {
        showToast('请按 key:中文:EN:JA 格式输入');
        return;
      }
      const zh = (parts[1] || parts[0]).trim();
      const en = (parts[2] || key).trim();
      const ja = (parts[3] || zh).trim();
      const res = await apiFetch('/api/taxonomy/upsert', {
        json: { kind, key, zh_CN: zh, en, ja },
      });
      applyServerTaxonomy(res.taxonomy);
      inp.value = '';
      renderSettingsModal();
      refreshPublishBadgeSilently();
      showToast('已添加');
    } else if (action === 'del-tax') {
      const mapKey = `${btn.dataset.kind}:${btn.dataset.key}`;
      await cancelPendingTaxonomyKey(mapKey);
      const res = await apiFetch('/api/taxonomy/delete', {
        json: { kind: btn.dataset.kind, key: btn.dataset.key },
      });
      applyServerTaxonomy(res.taxonomy);
      renderSettingsModal();
      refreshPublishBadgeSilently();
      showToast('已删除');
    } else if (action === 'switch-section') {
      await flushAllPendingSaves();
      state.section = btn.dataset.sec;
      state.search = '';
      const searchEl = document.getElementById('listSearch');
      if (searchEl) searchEl.value = '';
      closeNodePopover();
      renderAll(true);
    } else if (action === 'set-create-tab') {
      await flushAllPendingSaves();
      state.createTab = btn.dataset.ctab;
      renderAll(false);
    } else if (action === 'set-pages-tab') {
      await flushAllPendingSaves();
      state.pagesTab = btn.dataset.ptab;
      renderAll(false);
    } else if (action === 'set-filter') {
      state.filter = btn.dataset.filter;
      document.querySelectorAll('#postFilterStrip .filter-btn').forEach((b) =>
        b.classList.toggle('on', b.dataset.filter === state.filter)
      );
      renderLeftList();
    } else if (action === 'select-post') {
      await selectPost(btn.dataset.slug);
    } else if (action === 'select-project') {
      const targetCid = btn.dataset.cid || '';
      const targetId = btn.dataset.id || '';
      await flushProjectsSave();
      const matched =
        (targetCid && state.projects.find((x) => x._clientId === targetCid)) ||
        state.projects.find((x) => x.id === targetId) ||
        state.projects[0];
      state.activeProjectClientId = matched?._clientId || '';
      state.activeProjectId = matched?.id || '';
      renderLeftList();
      renderCreateView();
    } else if (action === 'select-artwork') {
      const targetFile = btn.dataset.file;
      await flushArtworkSave();
      state.activeArtworkFile = targetFile;
      renderLeftList();
      renderCreateView();
    } else if (action === 'select-friend') {
      const targetCid = btn.dataset.cid || '';
      const fallbackId = Number(btn.dataset.id);
      await flushFriendsSave();
      const matched =
        (targetCid && state.friends.find((x) => x._clientId === targetCid)) ||
        state.friends.find((x) => x.id === fallbackId) ||
        state.friends[0];
      state.activeFriendClientId = matched?._clientId || '';
      state.activeFriendId = matched?.id || 0;
      renderLeftList();
      renderPagesView();
    } else if (action === 'create-item') {
      await flushAllPendingSaves();
      const today = todayIsoDate();
      if (state.section === 'posts') {
        let idx = state.postsList.length + 1;
        let slug = `draft-${today}-${idx}`;
        while (state.postsList.some((p) => p.slug === slug)) {
          idx += 1;
          slug = `draft-${today}-${idx}`;
        }
        const defaultCat = Object.keys(state.categories)[0] || 'notes';
        state.currentPost = {
          _clientId: makeClientId(),
          slug,
          relativePath: `${slug}.md`,
          isNewUnsaved: true,
          revision: '',
          frontmatter: {
            title: '',
            published: today,
            updated: today,
            description: '',
            permalink: slug,
            image: '',
            tags: [],
            category: defaultCat,
            draft: true,
            publishExclude: false,
            pinned: false,
            encrypted: false,
            password: '',
          },
          body: '',
          variants: {},
        };
        state.activeSlug = slug;
        state.activeLocale = 'zh';
        state.postDirty = true;
        state.wysMutated = false;
        updateSummaryFromCurrentPost(state.currentPost);
        renderAll(true);
        document.getElementById('titleInput')?.focus();
      } else if (state.section === 'create' && state.createTab === 'projects') {
        const id = `project-${Date.now().toString(36).slice(-4)}`;
        const cid = makeClientId();
        state.projects.unshift({
          _clientId: cid,
          id,
          title: '新项目',
          category: 'web',
          status: 'in-progress',
          startDate: today,
          featured: false,
          liveDemo: '',
          sourceCode: '',
          image: '',
          techStack: ['TypeScript'],
          description: '项目简介...',
          enDesc: '',
          jaDesc: '',
        });
        state.activeProjectClientId = cid;
        state.activeProjectId = id;
        scheduleProjectsSave();
        renderAll(false);
      } else if (state.section === 'create' && state.createTab === 'artworks') {
        promptLocalFile(async (file) => {
          setSaveIndicator('saving', '上传作品中...');
          const out = await trackUpload(
            apiFetch('/api/artworks/upload', {
              method: 'POST',
              headers: {
                'Content-Type': file.type || 'application/octet-stream',
                'X-Filename': encodeURIComponent(file.name),
                'X-Published-At': today,
              },
              body: file,
            })
          );
          const dirtyOthers = new Map(
            state.artworks.filter((x) => x._dirty).map((x) => [x.file, x])
          );
          state.artworks = (out.artworks || []).map((srv) => dirtyOthers.get(srv.file) || srv);
          state.artworkDirty = state.artworks.some((x) => x._dirty);
          if (out.artwork) {
            state.activeArtworkFile = out.artwork.file;
          }
          if (state.artworkDirty) {
            setSaveIndicator('dirty', '待保存');
          } else {
            setSaveIndicator('ok');
          }
          renderAll(false);
          refreshPublishBadgeSilently();
          showToast('作品已入库并生成预览');
        });
      } else if (state.section === 'pages' && state.pagesTab === 'friends') {
        const tempId = Math.max(0, ...state.friends.map((f) => Number(f.id) || 0)) + 1;
        const cid = makeClientId();
        state.friends.unshift({
          _clientId: cid,
          id: tempId,
          title: '新友链',
          siteurl: 'https://example.com',
          imgurl: '',
          desc: '',
          tags: [],
        });
        state.activeFriendClientId = cid;
        state.activeFriendId = tempId;
        scheduleFriendsSave();
        renderAll(false);
      }
    } else if (action === 'delete-current-post') {
      const post = state.currentPost;
      if (!post) return;
      if (!window.confirm(`确定删除文章「${post.frontmatter.title || post.slug}」及其多语言变体？`)) return;
      cancelPostSaveTimer(post);
      dirtyPostsSet.delete(post);
      if (post._dirtyByLoc) post._dirtyByLoc = {};
      state.currentPost = null;
      state.activeSlug = '';
      state.postDirty = false;
      state.wysMutated = false;
      if (!post.isNewUnsaved) {
        await apiFetch(`/api/post?slug=${encodeURIComponent(post.slug)}`, { method: 'DELETE' });
      }
      state.postsList = state.postsList.filter(
        (p) => p._clientId !== post._clientId && p.slug !== post.slug
      );
      if (state.postsList[0]) {
        await selectPost(state.postsList[0].slug);
      }
      renderAll(true);
      refreshPublishBadgeSilently();
      showToast('文章已删除');
    } else if (action === 'upload-post-cover') {
      if (!state.currentPost || state.activeLocale !== 'zh') return;
      const originId = state.currentPost._clientId;
      promptLocalFile(async (file) => {
        const { url } = await uploadMediaFile(file, 'covers');
        if (state.currentPost?._clientId !== originId) return;
        state.currentPost.frontmatter.image = url;
        schedulePostSave();
        renderPostCoverSlot();
        showToast('封面已更新');
      });
    } else if (action === 'add-cover-by-url') {
      if (state.activeLocale !== 'zh') return;
      state.showCoverUrlBar = true;
      renderPostCoverSlot();
      document.getElementById('postCoverUrlInp')?.focus();
    } else if (action === 'toggle-cover-url') {
      if (state.activeLocale !== 'zh') return;
      state.showCoverUrlBar = !state.showCoverUrlBar;
      renderPostCoverSlot();
      if (state.showCoverUrlBar) document.getElementById('postCoverUrlInp')?.focus();
    } else if (action === 'remove-post-cover') {
      if (!state.currentPost || state.activeLocale !== 'zh') return;
      state.currentPost.frontmatter.image = '';
      state.showCoverUrlBar = false;
      schedulePostSave();
      renderPostCoverSlot();
    } else if (action === 'upload-proj-cover') {
      const originCid = state.activeProjectClientId;
      promptLocalFile(async (file) => {
        const { url } = await uploadMediaFile(file, 'projects');
        const p = state.projects.find((x) => x._clientId === originCid);
        if (!p) return;
        p.image = url;
        scheduleProjectsSave();
        if (state.activeProjectClientId === originCid) renderCreateView();
      });
    } else if (action === 'upload-artwork-img') {
      await flushArtworkSave();
      const targetArt = state.artworks.find((a) => a.file === state.activeArtworkFile);
      const targetArtFile = targetArt?.file || '';
      if (!targetArt || !targetArtFile) return;
      const genAtStart = targetArt._editGen || 0;
      promptLocalFile(async (file) => {
        setSaveIndicator('saving', '替换作品图中...');
        const out = await trackUpload(
          apiFetch('/api/artworks/replace', {
            method: 'POST',
            headers: {
              'Content-Type': file.type || 'application/octet-stream',
              'X-Target-File': encodeURIComponent(targetArtFile),
              'X-Filename': encodeURIComponent(file.name),
            },
            body: file,
          })
        );
        const newFile = out.artwork?.file || targetArtFile;
        const dirtyOthers = new Map(
          state.artworks.filter((x) => x._dirty && x.file !== targetArtFile).map((x) => [x.file, x])
        );
        if ((targetArt._editGen || 0) !== genAtStart) {
          // Concurrent metadata edit happened on targetArt while replace was uploading: keep newer fields & flush!
          targetArt.file = newFile;
          if (out.artwork) targetArt.previewUrl = out.artwork.previewUrl;
          dirtyOthers.set(newFile, targetArt);
          state.artworks = (out.artworks || []).map((srv) => dirtyOthers.get(srv.file) || srv);
          if (state.activeArtworkFile === targetArtFile) state.activeArtworkFile = newFile;
          scheduleArtworkSave(targetArt);
        } else {
          state.artworks = (out.artworks || []).map((srv) => dirtyOthers.get(srv.file) || srv);
          if (state.activeArtworkFile === targetArtFile) state.activeArtworkFile = newFile;
          setSaveIndicator('ok');
        }
        renderAll(false);
        refreshPublishBadgeSilently();
        showToast('作品图已无损替换');
      });
    } else if (action === 'upload-friend-avatar') {
      await flushFriendsSave();
      const originFriend =
        (state.activeFriendClientId &&
          state.friends.find((x) => x._clientId === state.activeFriendClientId)) ||
        state.friends.find((x) => x.id === state.activeFriendId);
      if (!originFriend) return;
      const originCid = originFriend._clientId;
      promptLocalFile(async (file) => {
        const { url } = await uploadMediaFile(file, 'friends');
        const target = state.friends.find((x) => x._clientId === originCid);
        if (!target) return;
        target.imgurl = url;
        scheduleFriendsSave();
        if (state.section === 'pages' && state.pagesTab === 'friends') renderPagesView();
      });
    } else if (action === 'toggle-raw-md') {
      if (!state.rawMdMode && state.wysMutated) syncWysToState();
      state.rawMdMode = !state.rawMdMode;
      renderPostEditor(true);
    } else if (action === 'toggle-draft') {
      if (!state.currentPost || state.activeLocale !== 'zh') return;
      if (state.currentPost.frontmatter.publishExclude) {
        showToast('已开启「锁定不发」，请先在属性区取消锁定再切换发布态');
        return;
      }
      state.currentPost.frontmatter.draft = !state.currentPost.frontmatter.draft;
      schedulePostSave();
      renderPostEditor(false);
    } else if (action === 'set-locale') {
      const nextLoc = normalizeUiPostLocale(btn.dataset.loc);
      if (nextLoc === state.activeLocale) return;
      await drainCurrentPostEdits();
      state.activeLocale = nextLoc;
      closeNodePopover();
      renderPostEditor(true);
    } else if (action === 'retranslate-current-locale') {
      if (!state.currentPost || state.activeLocale === 'zh') return;
      await flushAllPendingSaves();
      const res = await apiFetch('/api/pipeline/prepare', {
        json: {
          slug: state.currentPost.slug,
          languages: [state.activeLocale],
          forceTranslate: true,
        },
      });
      watchBackgroundJob(res.job);
    } else if (action === 'toggle-yaml-mode') {
      state.yamlMode = !state.yamlMode;
      renderPostEditor(false);
    } else if (action === 'generate-seo-desc') {
      if (!state.currentPost) return;
      if (!state.rawMdMode && state.wysMutated) syncWysToState();
      const originPost = state.currentPost;
      const originId = originPost._clientId;
      const originLoc = state.activeLocale;
      const snapDoc = activeDocFields(originPost, originLoc);
      const reqTitle = snapDoc.title;
      const reqBody = snapDoc.body;
      const prevDesc = snapDoc.description;
      btn.disabled = true;
      btn.textContent = '提炼中...';
      try {
        const res = await apiFetch('/api/post/generate-seo', {
          json: { title: reqTitle, body: reqBody },
        });
        if (res.description) {
          const targetObj = state.currentPost?._clientId === originId ? state.currentPost : originPost;
          const liveDoc = activeDocFields(targetObj, originLoc);
          if (liveDoc.description !== prevDesc) {
            showToast('检测到摘要已被手动修改，未覆盖手写内容');
          } else {
            liveDoc.description = res.description;
            schedulePostSave('', originLoc, targetObj);
            if (state.currentPost?._clientId === originId && state.activeLocale === originLoc) {
              renderPostEditor(false);
            }
            showToast('已提炼文章摘要');
          }
        }
      } finally {
        btn.disabled = false;
        btn.textContent = '自动提炼';
      }
    } else if (action === 'remove-tag') {
      if (!state.currentPost) return;
      state.currentPost.frontmatter.tags = state.currentPost.frontmatter.tags.filter(
        (t) => t !== btn.dataset.tag
      );
      schedulePostSave();
      renderPostEditor(false);
    } else if (action === 'open-cat-popover') {
      const rect = btn.getBoundingClientRect();
      const pop = document.getElementById('catPopover');
      state.catSuggest = { query: '', selectedIdx: 0, matches: [] };
      pop.style.top = `${rect.bottom + 5}px`;
      pop.style.left = `${rect.left}px`;
      pop.classList.remove('hidden');
      const fInp = document.getElementById('catFilterInput');
      fInp.value = '';
      renderCategoryPopoverList();
      fInp.focus();
    } else if (action === 'pick-cat') {
      if (!state.currentPost) return;
      const originId = state.currentPost._clientId;
      let chosen = btn.dataset.cat;
      if (chosen === '__new__') {
        chosen = await ensureTaxonomyTermRegistered('categories', btn.dataset.raw || '');
      }
      if (chosen && state.currentPost?._clientId === originId) {
        state.currentPost.frontmatter.category = chosen;
        document.getElementById('catPopover')?.classList.add('hidden');
        schedulePostSave();
        renderPostEditor(false);
      }
    } else if (action === 'pick-tag-sug') {
      await commitPickedTagSuggestion(Number(btn.dataset.sidx));
    } else if (action === 'open-ymd-picker') {
      openYmdPicker(btn, btn.dataset.ymdTarget);
    } else if (action === 'ymd-step') {
      let nm = state.ymdPicker.viewMonth + Number(btn.dataset.dm);
      let ny = state.ymdPicker.viewYear + Number(btn.dataset.dy);
      if (nm < 1) { nm = 12; ny -= 1; }
      if (nm > 12) { nm = 1; ny += 1; }
      state.ymdPicker.viewYear = ny;
      state.ymdPicker.viewMonth = nm;
      renderYmdPopover();
    } else if (action === 'pick-ymd-day') {
      const ymd = btn.dataset.ymd;
      state.ymdPicker.value = ymd;
      applyYmdTargetValue(state.ymdPicker.targetKind, ymd);
      closeYmdPicker();
    } else if (action === 'pick-ymd-today') {
      const today = todayIsoDate();
      state.ymdPicker.value = today;
      applyYmdTargetValue(state.ymdPicker.targetKind, today);
      closeYmdPicker();
    } else if (action === 'pick-directive') {
      insertRenderedDirectiveFromMenu(Number(btn.dataset.didx));
    } else if (action === 'insert-card-node') {
      const card = document.createElement('div');
      card.className = 'mz-card';
      card.contentEditable = 'false';
      card.dataset.wysNode = 'card';
      card.dataset.wysEdited = '1';
      card.dataset.rawDirective = 'tg';
      card.dataset.kind = 'tg';
      card.dataset.attr = 'url';
      card.dataset.val = 'https://t.me/channel/1';
      card.innerHTML = buildCardInnerHtml('tg', card.dataset.val);
      getWysSurface().appendChild(card);
      state.wysMutated = true;
      syncWysToState();
      openNodePopover(card);
    } else if (action === 'insert-math-node') {
      const mb = document.createElement('div');
      mb.className = 'wys-math-block';
      mb.contentEditable = 'false';
      mb.dataset.wysNode = 'math-block';
      mb.dataset.wysEdited = '1';
      mb.dataset.latex = '';
      mb.innerHTML = renderLatexToHtml('', true);
      getWysSurface().appendChild(mb);
      state.wysMutated = true;
      syncWysToState();
      openNodePopover(mb);
    } else if (action === 'pick-inline-image') {
      if (!state.currentPost) return;
      const originId = state.currentPost._clientId;
      const originLoc = state.activeLocale;
      promptLocalFile(async (file) => {
        const { url, fileName } = await uploadMediaFile(file, 'posts');
        insertUploadedImageNodeForOrigin(originId, originLoc, url, fileName.replace(/\.[^.]+$/, ''));
        showToast('图片已上传并插入正文');
      });
    } else if (action === 'np-ins-tex') {
      const inp = document.getElementById('npMathInput');
      if (inp && state.activeNodeEl) {
        const pos = inp.selectionStart ?? inp.value.length;
        const ins = btn.dataset.tex;
        inp.value = inp.value.slice(0, pos) + ins + inp.value.slice(pos);
        inp.focus();
        state.activeNodeEl.dataset.latex = inp.value;
        state.activeNodeEl.innerHTML = renderLatexToHtml(
          inp.value,
          state.activeNodeEl.dataset.wysNode === 'math-block'
        );
        markTopWysBlockEdited(state.activeNodeEl);
        syncWysToState();
      }
    } else if (action === 'toggle-math-display') {
      const el = state.activeNodeEl;
      if (!el) return;
      const tex = el.dataset.latex || '';
      state.wysMutated = true;
      if (el.dataset.wysNode === 'math-block') {
        const p = document.createElement('p');
        p.contentEditable = 'true';
        p.dataset.wysEdited = '1';
        const sp = document.createElement('span');
        sp.className = 'wys-math-inline';
        sp.contentEditable = 'false';
        sp.dataset.wysNode = 'math-inline';
        sp.dataset.latex = tex;
        sp.innerHTML = renderLatexToHtml(tex, false);
        p.appendChild(sp);
        el.replaceWith(p);
        syncWysToState();
        openNodePopover(sp);
      } else {
        const blk = document.createElement('div');
        blk.className = 'wys-math-block';
        blk.contentEditable = 'false';
        blk.dataset.wysNode = 'math-block';
        blk.dataset.wysEdited = '1';
        blk.dataset.latex = tex;
        blk.innerHTML = renderLatexToHtml(tex, true);
        const topBlock = el.closest('#wysSurface > *');
        const parentLi = el.closest('li');
        if (topBlock?.tagName === 'P' && topBlock.textContent.trim() === el.textContent.trim()) {
          topBlock.replaceWith(blk);
        } else {
          if (topBlock) topBlock.dataset.wysEdited = '1';
          if (parentLi && parentLi.textContent.trim() === el.textContent.trim()) {
            const listEl = parentLi.parentElement;
            parentLi.remove();
            if (listEl && listEl.children.length === 0) {
              listEl.replaceWith(blk);
              syncWysToState();
              openNodePopover(blk);
              return;
            }
          } else {
            el.remove();
          }
          if (topBlock?.nextSibling) getWysSurface().insertBefore(blk, topBlock.nextSibling);
          else getWysSurface().appendChild(blk);
        }
        syncWysToState();
        openNodePopover(blk);
      }
    } else if (action === 'set-card-kind') {
      const el = state.activeNodeEl;
      if (!el) return;
      const ck = btn.dataset.ck;
      el.dataset.kind = ck;
      el.dataset.rawDirective = ck;
      el.dataset.attr = ck === 'github' ? 'repo' : 'url';
      el.dataset.wysEdited = '1';
      el.innerHTML = buildCardInnerHtml(ck, el.dataset.val || '');
      state.wysMutated = true;
      syncWysToState();
      openNodePopover(el);
    } else if (action === 'convert-link-to-card') {
      const el = state.activeNodeEl;
      if (!el) return;
      const u = el.dataset.href || '';
      let kind = 'site';
      let val = u;
      if (/(?:x|twitter)\.com\/[^/]+\/status\/\d+/i.test(u)) {
        kind = 'x';
        val = u.replace('twitter.com', 'x.com').split('?')[0];
      } else if (/t\.me\/(?:s\/)?([a-zA-Z0-9_]+)\/(\d+)/i.test(u)) {
        const m = u.match(/t\.me\/(?:s\/)?([a-zA-Z0-9_]+)\/(\d+)/i);
        kind = 'tg';
        val = `https://t.me/${m[1]}/${m[2]}`;
      } else if (/github\.com\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)/i.test(u)) {
        kind = 'github';
        val = u.match(/github\.com\/([a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+)/i)[1].replace(/\.git$/, '');
      }
      const card = document.createElement('div');
      card.className = 'mz-card';
      card.contentEditable = 'false';
      card.dataset.wysNode = 'card';
      card.dataset.wysEdited = '1';
      card.dataset.rawDirective = kind;
      card.dataset.kind = kind;
      card.dataset.attr = kind === 'github' ? 'repo' : 'url';
      card.dataset.val = val;
      card.innerHTML = buildCardInnerHtml(kind, val);
      const topBlock = el.closest('#wysSurface > *');
      const parentLi = el.closest('li');
      if (topBlock?.tagName === 'P' && topBlock.textContent.trim() === el.textContent.trim()) {
        topBlock.replaceWith(card);
      } else {
        if (topBlock) topBlock.dataset.wysEdited = '1';
        if (parentLi && parentLi.textContent.trim() === el.textContent.trim()) {
          const listEl = parentLi.parentElement;
          parentLi.remove();
          if (listEl && listEl.children.length === 0) {
            listEl.replaceWith(card);
            state.wysMutated = true;
            syncWysToState();
            openNodePopover(card);
            return;
          }
        } else {
          el.remove();
        }
        if (topBlock && topBlock.nextSibling) getWysSurface().insertBefore(card, topBlock.nextSibling);
        else getWysSurface().appendChild(card);
      }
      state.wysMutated = true;
      syncWysToState();
      openNodePopover(card);
    } else if (action === 'replace-node-img') {
      const el = state.activeNodeEl;
      if (!el || !state.currentPost) return;
      const originId = state.currentPost._clientId;
      promptLocalFile(async (file) => {
        const { url, fileName } = await uploadMediaFile(file, 'posts');
        if (state.currentPost?._clientId !== originId || !getWysSurface().contains(el)) return;
        const alt = fileName.replace(/\.[^.]+$/, '');
        el.dataset.src = url;
        el.dataset.alt = alt;
        el.dataset.wysEdited = '1';
        const disp = resolveDisplayImageUrl(url, 'post', alt);
        el.innerHTML = `<img src="${escapeHtml(disp)}" alt="${escapeHtml(alt)}" /><figcaption>${escapeHtml(alt)} · <span class="mono">${escapeHtml(url)}</span></figcaption>`;
        state.wysMutated = true;
        syncWysToState();
        closeNodePopover();
      });
    } else if (action === 'remove-active-node') {
      if (state.activeNodeEl) {
        markTopWysBlockEdited(state.activeNodeEl.parentElement);
        state.activeNodeEl.remove();
        state.wysMutated = true;
        closeNodePopover();
        syncWysToState();
      }
    } else if (action === 'close-node-pop') {
      closeNodePopover();
    } else if (action === 'remove-proj-tech') {
      const p =
        state.projects.find((x) => x._clientId === state.activeProjectClientId) ||
        (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
      if (p) {
        p.techStack = p.techStack.filter((t) => t !== btn.dataset.tech);
        scheduleProjectsSave();
        renderCreateView();
      }
    } else if (action === 'translate-project') {
      await flushProjectsSave();
      const res = await apiFetch('/api/pipeline/translate-data', {
        json: { targets: ['projects'] },
      });
      watchBackgroundJob(res.job);
    } else if (action === 'delete-project') {
      const p =
        state.projects.find((x) => x._clientId === state.activeProjectClientId) ||
        (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId));
      if (!p || !window.confirm(`确定移除项目「${p.title}」？`)) return;
      state.projects = state.projects.filter((x) => x._clientId !== p._clientId);
      state.activeProjectClientId = state.projects[0]?._clientId || '';
      state.activeProjectId = state.projects[0]?.id || '';
      state.projectsEditGen += 1;
      state.projectsDirty = true;
      await flushProjectsSave();
      renderAll(false);
    } else if (action === 'delete-artwork') {
      const art = state.artworks.find((a) => a.file === state.activeArtworkFile);
      if (!art || !window.confirm(`确定从画廊删除作品「${art.title}」(${art.file})？`)) return;
      art._dirty = false;
      art._metaDirty = false;
      art._fileDirty = false;
      delete art.draftFile;
      const dirtyOthers = new Map(
        state.artworks.filter((x) => x._dirty && x.file !== art.file).map((x) => [x.file, x])
      );
      if (!dirtyOthers.size) {
        clearTimeout(saveTimers.artwork);
        saveTimers.artwork = null;
      }
      const out = await apiFetch('/api/artworks/delete', { json: { file: art.file } });
      state.artworks = (out.artworks || []).map((srv) => dirtyOthers.get(srv.file) || srv);
      state.artworkDirty = state.artworks.some((x) => x._dirty);
      state.activeArtworkFile = state.artworks[0]?.file || '';
      renderAll(false);
      refreshPublishBadgeSilently();
      showToast('作品已移除');
    } else if (action === 'pick-diary-image') {
      promptLocalFile(async (file) => {
        const { url } = await uploadMediaFile(file, 'diary');
        state.newDiaryImages.push(url);
        renderDiaryView();
      });
    } else if (action === 'remove-new-diary-img') {
      state.newDiaryImages.splice(Number(btn.dataset.idx), 1);
      renderDiaryView();
    } else if (action === 'add-diary') {
      await waitForPendingUploads();
      await runSerializedDiaryMutation(async () => {
        while (state.diariesDirty) {
          await flushDiariesSaveUnlocked();
        }
        const inp = document.getElementById('newDiaryText');
        const txt = inp?.value.trim() || '';
        if (!txt) return;
        const submittedImages = [...state.newDiaryImages];
        state.newDiaryImages = [];
        if (inp) inp.value = '';
        renderNewDiaryThumbs();
        setSaveIndicator('saving', '写入动态...');
        const genBeforeQuick = state.diariesEditGen;
        try {
          const res = await apiFetch('/api/diary/quick', {
            json: {
              content: txt,
              images: submittedImages,
              autoTranslate: true,
            },
          });
          const serverItems = normalizeDiariesFromServer(res.items || []);
          if (state.diariesEditGen === genBeforeQuick && !state.diariesDirty) {
            state.diaries = serverItems;
            renderDiaryView();
          } else {
            // Preserve concurrent edits & active focus on existing diary items while prepending the newly added entry
            const existingDates = new Set(state.diaries.map((d) => d.date));
            const addedItems = serverItems.filter((d) => !existingDates.has(d.date));
            if (addedItems.length) {
              state.diaries.unshift(...addedItems);
              renderDiaryView();
              state.diariesDirty = true;
              await flushDiariesSaveUnlocked();
            }
          }
          if (!state.diariesDirty) setSaveIndicator('ok');
          renderLeftList();
          refreshPublishBadgeSilently();
          if (res.job) watchBackgroundJob(res.job);
          else showToast('动态已写入');
        } catch (err) {
          const curInp = document.getElementById('newDiaryText');
          if (curInp) {
            curInp.value = curInp.value ? `${txt}\n${curInp.value}` : txt;
          }
          state.newDiaryImages = [...submittedImages, ...state.newDiaryImages];
          renderNewDiaryThumbs();
          throw err;
        }
      });
    } else if (action === 'translate-all-diaries') {
      await flushDiariesSave();
      const res = await apiFetch('/api/pipeline/translate-data', {
        json: { targets: ['diary'] },
      });
      watchBackgroundJob(res.job);
    } else if (action === 'delete-diary') {
      await flushDiariesSave();
      const targetCid = btn.dataset.diaryCid || '';
      const targetDate = btn.dataset.diaryDate || '';
      const target =
        (targetCid && state.diaries.find((x) => x._clientId === targetCid)) ||
        (targetDate && state.diaries.find((x) => x.date === targetDate));
      if (!target || !window.confirm('确定删除这条动态？')) return;
      const genBeforeDel = state.diariesEditGen;
      const res = await apiFetch('/api/diary/delete', {
        json: { date: target.date, content: target.content },
      });
      if (state.diariesEditGen === genBeforeDel && !state.diariesDirty) {
        state.diaries = normalizeDiariesFromServer(res.items || []);
      } else {
        state.diaries = state.diaries.filter(
          (d) => d._clientId !== target._clientId && !(d.date === target.date && d.content === target.content)
        );
        scheduleDiariesSave();
      }
      renderDiaryView();
      renderLeftList();
      refreshPublishBadgeSilently();
    } else if (action === 'delete-friend') {
      const f =
        (state.activeFriendClientId &&
          state.friends.find((x) => x._clientId === state.activeFriendClientId)) ||
        state.friends.find((x) => x.id === state.activeFriendId);
      if (!f || !window.confirm(`确定移除友链「${f.title}」？`)) return;
      state.friends = state.friends.filter((x) => x._clientId !== f._clientId);
      state.activeFriendClientId = state.friends[0]?._clientId || '';
      state.activeFriendId = state.friends[0]?.id || 0;
      state.friendsEditGen += 1;
      state.friendsDirty = true;
      await flushFriendsSave();
      renderAll(false);
    } else if (action === 'set-about-loc') {
      await flushAboutSave();
      state.aboutLocale = btn.dataset.loc;
      renderPagesView();
    } else if (action === 'translate-about') {
      await flushAboutSave();
      const res = await apiFetch('/api/pipeline/translate-data', {
        json: { targets: ['about'] },
      });
      watchBackgroundJob(res.job);
    } else if (action === 'stop-preview') {
      const res = await apiFetch('/api/preview/stop', { json: {} });
      state.previewStatus = res.preview;
      renderThemeAndShell();
      addLog('已停用本地预览进程');
      showToast('本地预览已休眠');
    } else if (action === 'run-step') {
      const step = btn.dataset.step;
      await flushAllPendingSaves();

      if (step === 'save') {
        showToast('已保存');
      } else if (step === 'prep') {
        if (state.section === 'posts' && state.currentPost) {
          const res = await apiFetch('/api/pipeline/prepare', {
            json: { slug: state.currentPost.slug },
          });
          watchBackgroundJob(res.job);
        } else if (state.section === 'create' && state.createTab === 'projects') {
          const res = await apiFetch('/api/pipeline/translate-data', {
            json: { targets: ['projects'] },
          });
          watchBackgroundJob(res.job);
        } else if (state.section === 'diary') {
          const res = await apiFetch('/api/pipeline/translate-data', {
            json: { targets: ['diary'] },
          });
          watchBackgroundJob(res.job);
        } else if (state.section === 'pages' && state.pagesTab === 'about') {
          const res = await apiFetch('/api/pipeline/translate-data', {
            json: { targets: ['about'] },
          });
          watchBackgroundJob(res.job);
        }
      } else if (step === 'preview') {
        showToast('正在唤醒本地预览...');
        const res = await apiFetch('/api/preview/start', { json: {} });
        state.previewStatus = res.preview;
        renderThemeAndShell();
        if (isPreviewMode()) {
          addLog('离线预览模式已模拟就绪（未连接本地 Astro 端口）');
          showToast('离线预览模式已就绪');
          return;
        }
        const port = res.preview?.port || state.settings.previewPort || 4321;
        const origin = `${window.location.protocol}//${window.location.hostname}:${port}`;
        let subPath = '/';
        if (state.section === 'posts' && state.currentPost) {
          const locKey =
            state.activeLocale === 'zh'
              ? 'cn'
              : state.activeLocale === 'ja'
                ? 'jp'
                : state.activeLocale;
          subPath =
            state.currentPost.previewPaths?.[locKey] ||
            (locKey === 'cn' && state.currentPost.frontmatter.permalink
              ? `/${state.currentPost.frontmatter.permalink.replace(/^\/+|\/+$/g, '')}/`
              : `${locKey === 'cn' ? '' : `/${locKey}`}/posts/${state.currentPost.slug}/`);
        } else if (state.section === 'create') {
          subPath = state.createTab === 'artworks' ? '/gallery/' : '/projects/';
        } else if (state.section === 'diary') {
          subPath = '/diary/';
        } else if (state.section === 'pages') {
          subPath = state.pagesTab === 'about' ? '/about/' : '/friends/';
        }
        const targetUrl = `${origin}${subPath}`;
        addLog(`本地预览就绪: ${targetUrl}`);
        window.open(targetUrl, '_blank', 'noopener');
      }
    } else if (action === 'clear-logs') {
      state.logs = [];
      renderLogs();
    }
  } catch (err) {
    if (err?.message) showToast(err.message);
  }
});
