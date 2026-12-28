import { autoGrow, resolveDisplayImageUrl } from './api.js';
import { DEFAULT_PROVIDER_MODELS, escapeHtml, makeClientId, makeFallbackThumbUri, state, todayIsoDate } from './state.js';
import { wireTagAutocompleteInput } from './widgets.js';

export function renderCreateView() {
  const projPane = document.getElementById('projectEditorPane');
  const artPane = document.getElementById('artworkEditorPane');
  if (!projPane || !artPane) return;

  if (state.createTab === 'projects') {
    projPane.classList.remove('hidden');
    artPane.classList.add('hidden');
    const p =
      (state.activeProjectClientId &&
        state.projects.find((x) => x._clientId === state.activeProjectClientId)) ||
      (state.projects.find((x) => x._clientId === state.activeProjectClientId) || state.projects.find((x) => x.id === state.activeProjectId)) ||
      state.projects[0];
    if (!p) {
      projPane.innerHTML = '<p style="color:var(--muted);">暂无项目，点击左侧「＋ 新建」添加</p>';
      return;
    }
    state.activeProjectClientId = p._clientId;
    state.activeProjectId = p.id;
    document.getElementById('crumbLeaf').textContent = p.draftId ?? p.id;

    const heroSrc = resolveDisplayImageUrl(p.image, 'project', p.title);
    const stackPills = (p.techStack || [])
      .map(
        (t) =>
          `<span class="tag-pill">${escapeHtml(t)} <button type="button" data-action="remove-proj-tech" data-tech="${escapeHtml(t)}">×</button></span>`
      )
      .join('');

    projPane.innerHTML = `
      <div class="form-section">
        <div class="hero-cover-wrap">
          ${
            heroSrc
              ? `<img class="hero-cover-img" id="projHeroImg" src="${escapeHtml(heroSrc)}" alt="${escapeHtml(p.title)}" />`
              : `<div style="height:100%;display:flex;align-items:center;justify-content:center;color:var(--muted);">尚未设置项目封面图</div>`
          }
          <div class="hero-cover-actions always-on">
            <button type="button" class="cover-overlay-btn" data-action="upload-proj-cover">上传封面图</button>
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;">
          <h2 style="margin:0;font-size:19px;font-weight:650;">${escapeHtml(p.title || '未命名项目')}</h2>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn-mini" data-action="translate-project">同步 EN / JA 简介</button>
            <button type="button" class="btn-mini danger" data-action="delete-project">删除</button>
          </div>
        </div>

        <div class="form-grid-2">
          <div class="fgroup">
            <label class="flabel">项目名称</label>
            <input type="text" class="finput" data-pfield="title" value="${escapeHtml(p.title || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">项目标识</label>
            <input type="text" class="finput mono" data-pfield="id" value="${escapeHtml(p.draftId ?? p.id ?? '')}" />
          </div>
          <div class="fgroup span-2">
            <label class="flabel">封面图 URL（修改后上方实时刷新预览）</label>
            <input type="text" class="finput mono" data-pfield="image" value="${escapeHtml(p.image || '')}" placeholder="https://..." />
          </div>
          <div class="fgroup">
            <label class="flabel">类型</label>
            <select class="fselect" data-pfield="category">
              <option value="web" ${p.category === 'web' ? 'selected' : ''}>Web</option>
              <option value="desktop" ${p.category === 'desktop' ? 'selected' : ''}>Desktop</option>
              <option value="mobile" ${p.category === 'mobile' ? 'selected' : ''}>Mobile</option>
              <option value="other" ${p.category === 'other' ? 'selected' : ''}>Other</option>
            </select>
          </div>
          <div class="fgroup">
            <label class="flabel">状态</label>
            <select class="fselect" data-pfield="status">
              <option value="in-progress" ${p.status === 'in-progress' ? 'selected' : ''}>进行中</option>
              <option value="completed" ${p.status === 'completed' ? 'selected' : ''}>已完成</option>
              <option value="planned" ${p.status === 'planned' ? 'selected' : ''}>计划中</option>
            </select>
          </div>
          <div class="fgroup">
            <label class="flabel">访问地址</label>
            <input type="text" class="finput mono" data-pfield="liveDemo" value="${escapeHtml(p.liveDemo || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">仓库地址</label>
            <input type="text" class="finput mono" data-pfield="sourceCode" value="${escapeHtml(p.sourceCode || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">起始日期</label>
            <button type="button" class="ymd-trigger full-w" data-action="open-ymd-picker" data-ymd-target="project">
              <span>${escapeHtml(p.startDate || todayIsoDate())}</span>
              <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M5 1.8v2.2M11 1.8v2.2M2 6.5h12"/></svg>
            </button>
          </div>
          <div class="fgroup" style="justify-content:flex-end;">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;height:34px;">
              <input type="checkbox" data-pfield="featured" ${p.featured ? 'checked' : ''} /> 精选展示
            </label>
          </div>
          <div class="fgroup span-2">
            <label class="flabel">技术栈</label>
            <div class="prop-val" style="padding:6px 8px;border-radius:7px;border:1px solid var(--line2);background:var(--panel);">
              ${stackPills}
              <input type="text" id="projTechAddInput" class="tag-add-input" autocomplete="off" placeholder="输入前缀选择 · 退格删除" />
            </div>
          </div>
          <div class="fgroup span-2">
            <label class="flabel">中文简介</label>
            <textarea class="ftextarea" data-pfield="description">${escapeHtml(p.description || '')}</textarea>
          </div>
          <div class="fgroup span-2">
            <label class="flabel">English 简介</label>
            <textarea class="ftextarea" data-pfield="enDesc">${escapeHtml(p.enDesc || '')}</textarea>
          </div>
          <div class="fgroup span-2">
            <label class="flabel">日本語 简介</label>
            <textarea class="ftextarea" data-pfield="jaDesc">${escapeHtml(p.jaDesc || '')}</textarea>
          </div>
        </div>
      </div>`;

    const heroImg = document.getElementById('projHeroImg');
    if (heroImg) {
      heroImg.onerror = () => {
        heroImg.onerror = null;
        heroImg.src = makeFallbackThumbUri('project', p.title || p.id, p.image);
      };
    }
    projPane.querySelectorAll('.ftextarea').forEach((ta) => autoGrow(ta, 60));
    wireTagAutocompleteInput(document.getElementById('projTechAddInput'), 'project');
    return;
  }

  projPane.classList.add('hidden');
  artPane.classList.remove('hidden');
  const art = state.artworks.find((a) => a.file === state.activeArtworkFile) || state.artworks[0];
  if (!art) {
    artPane.innerHTML = '<p style="color:var(--muted);">暂无画廊作品，点击左侧「＋ 新建」上传图片</p>';
    return;
  }
  state.activeArtworkFile = art.file;
  document.getElementById('crumbLeaf').textContent = art.file;

  artPane.innerHTML = `
    <div class="form-section">
      <div class="hero-cover-wrap tall">
        <img class="hero-cover-img" src="${escapeHtml(art.previewUrl)}" alt="${escapeHtml(art.title)}" />
        <div class="hero-cover-actions always-on">
          <button type="button" class="cover-overlay-btn" data-action="upload-artwork-img">替换作品图</button>
        </div>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h2 style="margin:0;font-size:19px;font-weight:650;">${escapeHtml(art.title)}</h2>
        <button type="button" class="btn-mini danger" data-action="delete-artwork">移除作品</button>
      </div>
      <div class="form-grid-2">
        <div class="fgroup">
          <label class="flabel">作品标题</label>
          <input type="text" class="finput" data-afield="title" value="${escapeHtml(art.title || '')}" />
        </div>
        <div class="fgroup">
          <label class="flabel">日期</label>
          <button type="button" class="ymd-trigger full-w" data-action="open-ymd-picker" data-ymd-target="artwork">
            <span>${escapeHtml(art.publishedAt || todayIsoDate())}</span>
            <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2" y="3" width="12" height="11" rx="2"/><path d="M5 1.8v2.2M11 1.8v2.2M2 6.5h12"/></svg>
          </button>
        </div>
        <div class="fgroup">
          <label class="flabel">文件名</label>
          <input type="text" class="finput mono" data-afield="file" value="${escapeHtml(art.draftFile ?? art.file)}" />
        </div>
        <div class="fgroup">
          <label class="flabel">替代文本</label>
          <input type="text" class="finput" data-afield="alt" value="${escapeHtml(art.alt || '')}" />
        </div>
        <div class="fgroup span-2">
          <label class="flabel">作品描述</label>
          <textarea class="ftextarea" data-afield="description">${escapeHtml(art.description || '')}</textarea>
        </div>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
          <input type="checkbox" data-afield="hidden" ${art.hidden ? 'checked' : ''} /> 在画廊页隐藏
        </label>
      </div>
    </div>`;
  artPane.querySelectorAll('.ftextarea').forEach((ta) => autoGrow(ta, 60));
}

export function renderNewDiaryThumbs() {
  const thumbsEl = document.getElementById('newDiaryThumbs');
  if (!thumbsEl) return;
  thumbsEl.innerHTML = state.newDiaryImages
    .map(
      (u, idx) => `
      <span class="tag-pill">
        <img src="${escapeHtml(resolveDisplayImageUrl(u, 'diary', '配图'))}" style="width:18px;height:18px;border-radius:3px;object-fit:cover;" alt="" />
        <span class="mono">${escapeHtml(u.split('/').pop().slice(-14))}</span>
        <button type="button" data-action="remove-new-diary-img" data-idx="${idx}">×</button>
      </span>`
    )
    .join('');
}

export function buildDiaryCardHtml(d) {
  if (!d._clientId) d._clientId = makeClientId();
  return `
    <div style="padding:12px 14px;border-radius:10px;background:var(--panel);border:1px solid var(--line);" data-diary-card-cid="${escapeHtml(d._clientId)}">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <span class="mono" style="color:var(--faint);">#${d.id} · ${escapeHtml(String(d.date || '').slice(0, 19).replace('T', ' '))}</span>
        <button type="button" class="quiet-link-btn" data-action="delete-diary" data-diary-cid="${escapeHtml(d._clientId)}" data-diary-date="${escapeHtml(d.date || '')}" style="color:var(--bad);">删除</button>
      </div>
      ${
        Array.isArray(d.images) && d.images.length
          ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
              ${d.images.map((img) => `<img src="${escapeHtml(resolveDisplayImageUrl(img, 'diary', ''))}" style="height:64px;border-radius:6px;object-fit:cover;border:1px solid var(--line2);" alt="" />`).join('')}
            </div>`
          : ''
      }
      <textarea class="ftextarea" data-diary-cid="${escapeHtml(d._clientId)}" data-diary-date="${escapeHtml(d.date || '')}" data-dfield="content" style="margin-bottom:6px;">${escapeHtml(d.content || '')}</textarea>
      <div class="form-grid-2">
        <input type="text" class="finput" data-diary-cid="${escapeHtml(d._clientId)}" data-diary-date="${escapeHtml(d.date || '')}" data-dfield="en" value="${escapeHtml(d.en || '')}" placeholder="English" />
        <input type="text" class="finput" data-diary-cid="${escapeHtml(d._clientId)}" data-diary-date="${escapeHtml(d.date || '')}" data-dfield="ja" value="${escapeHtml(d.ja || '')}" placeholder="日本語" />
      </div>
    </div>`;
}

export function renderDiaryView() {
  document.getElementById('crumbLeaf').textContent = 'diary.ts';
  renderNewDiaryThumbs();

  const box = document.getElementById('diaryEditorList');
  if (!box) return;
  const activeEl = document.activeElement;
  const activeCid = activeEl?.dataset?.diaryCid || '';
  const activeField = activeEl?.dataset?.dfield || '';
  const selStart = typeof activeEl?.selectionStart === 'number' ? activeEl.selectionStart : null;
  const selEnd = typeof activeEl?.selectionEnd === 'number' ? activeEl.selectionEnd : null;

  box.innerHTML = state.diaries.map((d) => buildDiaryCardHtml(d)).join('');
  box.querySelectorAll('.ftextarea').forEach((ta) => autoGrow(ta, 46));

  if (activeCid && activeField) {
    const restored = box.querySelector(
      `[data-diary-cid="${CSS.escape(activeCid)}"][data-dfield="${CSS.escape(activeField)}"]`
    );
    if (restored) {
      restored.focus();
      if (selStart !== null && selEnd !== null && typeof restored.setSelectionRange === 'function') {
        restored.setSelectionRange(selStart, selEnd);
      }
    }
  }
}

export function renderPagesView() {
  const fPane = document.getElementById('friendsEditorPane');
  const aPane = document.getElementById('aboutEditorPane');
  if (!fPane || !aPane) return;

  if (state.pagesTab === 'friends') {
    fPane.classList.remove('hidden');
    aPane.classList.add('hidden');
    const f =
      (state.activeFriendClientId &&
        state.friends.find((x) => x._clientId === state.activeFriendClientId)) ||
      state.friends.find((x) => x.id === state.activeFriendId) ||
      state.friends[0];
    if (!f) {
      fPane.innerHTML = '<p style="color:var(--muted);">暂无友链，点击左侧「＋ 新建」添加</p>';
      return;
    }
    state.activeFriendClientId = f._clientId;
    state.activeFriendId = f.id;
    document.getElementById('crumbLeaf').textContent = f.title || 'friends.ts';
    const avSrc = resolveDisplayImageUrl(f.imgurl, 'friend', f.title) || makeFallbackThumbUri('friend', f.title, '');

    fPane.innerHTML = `
      <div class="form-section">
        <div class="friend-hero">
          <img class="friend-avatar-lg" id="friendHeroImg" src="${escapeHtml(avSrc)}" alt="" />
          <div style="flex:1;min-width:0;">
            <div style="font-size:16px;font-weight:650;color:var(--fg);">${escapeHtml(f.title || '新友链')}</div>
            <div style="font-size:12.5px;color:var(--muted);">${escapeHtml(f.desc || '')}</div>
          </div>
          <button type="button" class="btn-mini" data-action="upload-friend-avatar">更换头像</button>
          <button type="button" class="btn-mini danger" data-action="delete-friend">删除</button>
        </div>
        <div class="form-grid-2">
          <div class="fgroup">
            <label class="flabel">名称</label>
            <input type="text" class="finput" data-ffield="title" value="${escapeHtml(f.title || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">站点链接</label>
            <input type="text" class="finput mono" data-ffield="siteurl" value="${escapeHtml(f.siteurl || '')}" />
          </div>
          <div class="fgroup span-2">
            <label class="flabel">头像 URL（修改即刷新上方头像预览）</label>
            <input type="text" class="finput mono" data-ffield="imgurl" value="${escapeHtml(f.imgurl || '')}" />
          </div>
          <div class="fgroup span-2">
            <label class="flabel">简介</label>
            <textarea class="ftextarea" data-ffield="desc">${escapeHtml(f.desc || '')}</textarea>
          </div>
        </div>
      </div>`;

    const avImg = document.getElementById('friendHeroImg');
    if (avImg) {
      avImg.onerror = () => {
        avImg.onerror = null;
        avImg.src = makeFallbackThumbUri('friend', f.title, '');
      };
    }
    fPane.querySelectorAll('.ftextarea').forEach((ta) => autoGrow(ta, 52));
    return;
  }

  fPane.classList.add('hidden');
  aPane.classList.remove('hidden');
  document.getElementById('crumbLeaf').textContent =
    state.aboutLocale === 'zh' ? 'about.md' : `about.${state.aboutLocale}.md`;

  const bodyVal =
    state.aboutLocale === 'zh'
      ? state.about.zh
      : state.about.variants[state.aboutLocale]?.body || '';

  aPane.innerHTML = `
    <div class="form-section">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <h2 style="margin:0;font-size:18px;font-weight:650;">关于</h2>
        <div style="display:flex;align-items:center;gap:10px;">
          <button type="button" class="btn-mini" data-action="translate-about">同步 EN / JA 译文</button>
          <div class="lang-pills">
            <button type="button" class="${state.aboutLocale === 'zh' ? 'on' : ''}" data-action="set-about-loc" data-loc="zh">中文</button>
            <button type="button" class="${state.aboutLocale === 'en' ? 'on' : ''}" data-action="set-about-loc" data-loc="en">EN</button>
            <button type="button" class="${state.aboutLocale === 'ja' ? 'on' : ''}" data-action="set-about-loc" data-loc="ja">JA</button>
          </div>
        </div>
      </div>
      <textarea id="aboutMdTextarea" class="ftextarea" style="min-height:260px;font-size:14.5px;line-height:1.8;">${escapeHtml(bodyVal)}</textarea>
    </div>`;
  autoGrow(document.getElementById('aboutMdTextarea'), 260);
}

export function renderSettingsModal() {
  const modal = document.getElementById('settingsModal');
  if (!modal) return;
  modal.classList.toggle('hidden', !state.settingsOpen);
  if (!state.settingsOpen) return;

  document.querySelectorAll('#settingsSubNav button').forEach((b) => {
    b.classList.toggle('on', b.dataset.stab === state.settingsTab);
  });
  const titles = { site: '主站与发布', llm: '翻译与模型', s3: '图片存储', taxonomy: '分类与标签' };
  document.getElementById('settingsPaneTitle').textContent = titles[state.settingsTab] || '设置';

  const pane = document.getElementById('settingsContentPane');
  const s = state.settings;

  if (state.settingsTab === 'site') {
    pane.innerHTML = `
      <div class="form-section">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:13px;">Mizuki 主站来源</strong>
          <div class="seg">
            <button type="button" class="${s.mizukiSourceMode === 'dir' ? 'on' : ''}" data-action="set-mizuki-src" data-src="dir">本地目录</button>
            <button type="button" class="${s.mizukiSourceMode === 'git' ? 'on' : ''}" data-action="set-mizuki-src" data-src="git">Git 仓库 URL</button>
          </div>
        </div>

        ${
          s.mizukiSourceMode === 'dir'
            ? `<div class="fgroup">
                <label class="flabel">本地目录路径</label>
                <input type="text" class="finput mono" data-sfield="mizukiDir" value="${escapeHtml(s.mizukiDir || '../Mizuki')}" />
              </div>`
            : `<div class="form-grid-2">
                <div class="fgroup span-2">
                  <label class="flabel">Mizuki Git 仓库地址</label>
                  <div style="display:flex;gap:8px;">
                    <input type="text" class="finput mono" data-sfield="mizukiRepoUrl" value="${escapeHtml(s.mizukiRepoUrl || '')}" placeholder="git@github.com:Hebi8/Mizuki.git" />
                    <button type="button" class="btn-mini" data-action="sync-mizuki-repo">拉取 / 同步</button>
                  </div>
                </div>
                <div class="fgroup">
                  <label class="flabel">跟踪分支</label>
                  <input type="text" class="finput mono" data-sfield="mizukiRepoBranch" value="${escapeHtml(s.mizukiRepoBranch || 'master')}" />
                </div>
                <div class="fgroup">
                  <label class="flabel">本地检出路径</label>
                  <input type="text" class="finput mono" data-sfield="mizukiDir" value="${escapeHtml(s.mizukiDir || '../Mizuki')}" />
                </div>
              </div>`
        }

        <div class="header-divider"></div>

        <div class="form-grid-2">
          <div class="fgroup">
            <label class="flabel">本地预览端口</label>
            <input type="number" class="finput mono" data-sfield="previewPort" value="${Number(s.previewPort) || 4321}" />
          </div>
          <div class="fgroup">
            <label class="flabel">预览闲置自动休眠 (分钟)</label>
            <input type="number" class="finput mono" data-sfield="previewIdleMinutes" value="${Number(s.previewIdleMinutes) ?? 15}" />
          </div>
          <div class="fgroup">
            <label class="flabel">Cloudflare Pages 项目</label>
            <input type="text" class="finput mono" data-sfield="pagesProject" value="${escapeHtml(s.pagesProject || 'mizuki')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">部署分支</label>
            <input type="text" class="finput mono" data-sfield="pagesBranch" value="${escapeHtml(s.pagesBranch || 'master')}" />
          </div>
          <div class="fgroup span-2">
            <label class="flabel">外部访问口令</label>
            <input type="password" class="finput mono" data-sfield="studioToken" value="${escapeHtml(s.studioToken || '')}" placeholder="留空仅限本机免密访问" />
          </div>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" data-sfield="gitPushOnPublish" ${s.gitPushOnPublish ? 'checked' : ''} /> 发布后自动推送 Git 归档
          </label>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" data-sfield="runIndexNowOnPublish" ${s.runIndexNowOnPublish ? 'checked' : ''} /> 发布后通知 IndexNow
          </label>
        </div>
      </div>`;
    return;
  }

  if (state.settingsTab === 'llm') {
    const isHttp = s.llmBackend !== 'codex-cli';
    const models = s.detectedModels.length
      ? s.detectedModels
      : DEFAULT_PROVIDER_MODELS[s.llmBackend] || DEFAULT_PROVIDER_MODELS['codex-cli'];
    const defaultModelOpt = `<option value="" ${!s.llmModel ? 'selected' : ''}>默认 (${escapeHtml(models[0] || 'auto')})</option>`;
    const modelOpts =
      defaultModelOpt +
      models
        .map((m) => `<option value="${escapeHtml(m)}" ${s.llmModel === m ? 'selected' : ''}>${escapeHtml(m)}</option>`)
        .join('');
    const langSet = new Set(Array.isArray(s.transLangs) ? s.transLangs : ['en', 'ja']);

    pane.innerHTML = `
      <div class="form-section">
        <div class="form-grid-2">
          <div class="fgroup">
            <label class="flabel">服务提供方</label>
            <select class="fselect" data-sfield="llmBackend">
              <option value="codex-cli" ${s.llmBackend === 'codex-cli' ? 'selected' : ''}>本机 Codex CLI</option>
              <option value="openai-api" ${s.llmBackend === 'openai-api' ? 'selected' : ''}>OpenAI 兼容接口</option>
              <option value="anthropic-api" ${s.llmBackend === 'anthropic-api' ? 'selected' : ''}>Anthropic 接口</option>
              <option value="gemini-api" ${s.llmBackend === 'gemini-api' ? 'selected' : ''}>Gemini 接口</option>
            </select>
          </div>

          <div class="fgroup">
            <label class="flabel">模型选择</label>
            <div style="display:flex;gap:6px;">
              <select class="fselect mono" data-sfield="llmModel" style="flex:1;">${modelOpts}</select>
              <button type="button" class="btn-mini" data-action="probe-models">↻ 探测模型</button>
            </div>
          </div>

          ${
            isHttp
              ? `<div class="fgroup">
                  <label class="flabel">API Base URL</label>
                  <input type="text" class="finput mono" data-sfield="llmApiBase" value="${escapeHtml(s.llmApiBase || '')}" />
                </div>
                <div class="fgroup">
                  <label class="flabel">API Key</label>
                  <div style="display:flex;gap:6px;">
                    <input type="password" class="finput mono" data-sfield="llmApiKey" value="${escapeHtml(s.llmApiKey || '')}" placeholder="sk-..." style="flex:1;" />
                    ${s.llmApiKey || s.providerHasKeys?.[s.llmBackend] ? `<button type="button" class="btn-mini" data-action="clear-provider-key">清空</button>` : ''}
                  </div>
                </div>`
              : ''
          }
        </div>
        ${s.lastProbeStatus ? `<div style="font-size:11.5px;color:var(--ok);">${escapeHtml(s.lastProbeStatus)}</div>` : ''}

        <div class="header-divider"></div>

        <strong style="font-size:13px;">多语言与摘要生成</strong>
        <div style="display:flex;gap:16px;flex-wrap:wrap;">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
            <input type="checkbox" data-trans-lang="en" ${langSet.has('en') ? 'checked' : ''} /> English (en)
          </label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
            <input type="checkbox" data-trans-lang="ja" ${langSet.has('ja') ? 'checked' : ''} /> 日本語 (ja)
          </label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
            <input type="checkbox" data-trans-lang="zh-tw" ${langSet.has('zh-tw') ? 'checked' : ''} /> 繁體中文 (zh-TW)
          </label>
        </div>
        <div class="form-grid-2">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" data-sfield="seoAutoGenerate" ${s.seoAutoGenerate ? 'checked' : ''} /> 空摘要自动提炼生成
          </label>
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;">
            <input type="checkbox" data-sfield="preserveExistingDescriptions" ${s.preserveExistingDescriptions ? 'checked' : ''} /> 重译保留已手改译文摘要
          </label>
          <div class="fgroup span-2">
            <label class="flabel">摘要生成提示词</label>
            <textarea class="ftextarea" data-sfield="seoPrompt">${escapeHtml(s.seoPrompt || '')}</textarea>
          </div>
        </div>
      </div>`;
    pane.querySelectorAll('.ftextarea').forEach((ta) => autoGrow(ta, 56));
    return;
  }

  if (state.settingsTab === 's3') {
    pane.innerHTML = `
      <div class="form-section">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <label style="display:flex;align-items:center;gap:8px;font-weight:600;cursor:pointer;">
            <input type="checkbox" data-sfield="r2Enabled" ${s.r2Enabled ? 'checked' : ''} /> 启用 S3 / R2 去重上传
          </label>
          <button type="button" class="btn-mini" data-action="test-s3-conn">测试连接</button>
        </div>
        <div class="form-grid-2">
          <div class="fgroup span-2">
            <label class="flabel">Endpoint</label>
            <input type="text" class="finput mono" data-sfield="r2Endpoint" value="${escapeHtml(s.r2Endpoint || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">Bucket</label>
            <input type="text" class="finput mono" data-sfield="r2Bucket" value="${escapeHtml(s.r2Bucket || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">路径前缀</label>
            <input type="text" class="finput mono" data-sfield="r2Prefix" value="${escapeHtml(s.r2Prefix || '')}" />
          </div>
          <div class="fgroup span-2">
            <label class="flabel">公开访问域名</label>
            <input type="text" class="finput mono" data-sfield="r2PublicBaseUrl" value="${escapeHtml(s.r2PublicBaseUrl || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">Access Key ID</label>
            <input type="text" class="finput mono" data-sfield="r2AccessKeyId" value="${escapeHtml(s.r2AccessKeyId || '')}" />
          </div>
          <div class="fgroup">
            <label class="flabel">Secret Access Key</label>
            <div style="display:flex;gap:6px;">
              <input type="${state.showSecretKey ? 'text' : 'password'}" class="finput mono" data-sfield="r2SecretAccessKey" value="${escapeHtml(s.r2SecretAccessKey || '')}" />
              <button type="button" class="btn-mini" data-action="toggle-secret-vis">${state.showSecretKey ? '隐藏' : '显示'}</button>
            </div>
          </div>
        </div>
      </div>`;
    return;
  }

  const catRows = Object.entries(state.categories)
    .map(
      ([k, v]) => `
      <tr>
        <td class="mono" style="color:var(--accent);">${escapeHtml(k)}</td>
        <td><input class="tax-cell-inp" data-tax-kind="categories" data-tax-key="${escapeHtml(k)}" data-tax-col="zh" value="${escapeHtml(v.zh)}" /></td>
        <td><input class="tax-cell-inp" data-tax-kind="categories" data-tax-key="${escapeHtml(k)}" data-tax-col="en" value="${escapeHtml(v.en)}" /></td>
        <td><input class="tax-cell-inp" data-tax-kind="categories" data-tax-key="${escapeHtml(k)}" data-tax-col="ja" value="${escapeHtml(v.ja)}" /></td>
        <td><button type="button" class="quiet-link-btn" data-action="del-tax" data-kind="categories" data-key="${escapeHtml(k)}" style="color:var(--bad);">删除</button></td>
      </tr>`
    )
    .join('');

  const tagRows = Object.entries(state.tags)
    .map(
      ([k, v]) => `
      <tr>
        <td class="mono" style="color:var(--accent);">${escapeHtml(k)}</td>
        <td><input class="tax-cell-inp" data-tax-kind="tags" data-tax-key="${escapeHtml(k)}" data-tax-col="zh" value="${escapeHtml(v.zh)}" /></td>
        <td><input class="tax-cell-inp" data-tax-kind="tags" data-tax-key="${escapeHtml(k)}" data-tax-col="en" value="${escapeHtml(v.en)}" /></td>
        <td><input class="tax-cell-inp" data-tax-kind="tags" data-tax-key="${escapeHtml(k)}" data-tax-col="ja" value="${escapeHtml(v.ja)}" /></td>
        <td><button type="button" class="quiet-link-btn" data-action="del-tax" data-kind="tags" data-key="${escapeHtml(k)}" style="color:var(--bad);">删除</button></td>
      </tr>`
    )
    .join('');

  pane.innerHTML = `
    <div class="form-section">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong style="font-size:13px;">分类</strong>
        <div style="display:flex;gap:6px;">
          <input type="text" id="addCatRowInp" class="quiet-input mono" placeholder="key:中文:EN:JA" style="width:190px;" />
          <button type="button" class="btn-mini" data-action="add-tax-row" data-kind="categories">＋ 新增</button>
        </div>
      </div>
      <table class="tax-table">
        <thead><tr><th>标识</th><th>中文</th><th>EN</th><th>JA</th><th></th></tr></thead>
        <tbody>${catRows}</tbody>
      </table>

      <div class="header-divider"></div>

      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong style="font-size:13px;">标签</strong>
        <div style="display:flex;gap:6px;">
          <input type="text" id="addTagRowInp" class="quiet-input mono" placeholder="key:中文:EN:JA" style="width:190px;" />
          <button type="button" class="btn-mini" data-action="add-tax-row" data-kind="tags">＋ 新增</button>
        </div>
      </div>
      <table class="tax-table">
        <thead><tr><th>标识</th><th>中文</th><th>EN</th><th>JA</th><th></th></tr></thead>
        <tbody>${tagRows}</tbody>
      </table>
    </div>`;
}
