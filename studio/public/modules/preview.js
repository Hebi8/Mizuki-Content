/**
 * Offline sanitized ?preview=1 in-memory backend router.
 * Zero network calls, zero disk/.env writes, zero personal data.
 * Wire contracts match studio/server.mjs & studio/public/modules/*.js.
 */

export function isPreviewMode() {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('preview') === '1';
  } catch {
    return false;
  }
}

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function getHeader(headers, name, fallback = '') {
  if (!headers || typeof headers !== 'object') return fallback;
  const low = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === low && v !== undefined && v !== null) {
      try {
        return decodeURIComponent(String(v));
      } catch {
        return String(v);
      }
    }
  }
  return fallback;
}

function makeThumbSvg(label, bg = '#27272a', fg = '#e4e4e7') {
  const safe = String(label || 'Preview')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
    <rect width="640" height="360" fill="${bg}"/>
    <rect x="24" y="24" width="592" height="312" rx="12" fill="none" stroke="${fg}" stroke-opacity="0.2"/>
    <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="${fg}" font-family="system-ui,sans-serif" font-size="22" opacity="0.85">${safe}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function buildPreviewPaths(slug, permalink = '') {
  const cleanPerm = String(permalink || '').replace(/^\/+|\/+$/g, '');
  return {
    cn: cleanPerm ? `/${cleanPerm}/` : `/posts/${slug}/`,
    en: `/en/posts/${slug}/`,
    jp: `/jp/posts/${slug}/`,
  };
}

function createInitialPreviewStore() {
  const samplePosts = [
    {
      slug: 'architecture-notes',
      relativePath: 'architecture-notes.md',
      revision: 'rev-arch-1',
      previewPaths: buildPreviewPaths('architecture-notes'),
      frontmatter: {
        title: 'Zero-Bundler Workbench Architecture',
        description: 'How native ES modules and lossless Markdown round-tripping keep authoring calm and deterministic.',
        published: '2026-12-10',
        updated: '2026-12-20',
        category: 'engineering',
        tags: ['architecture', 'markdown', 'frontend'],
        draft: false,
        publishExclude: false,
        image: makeThumbSvg('Architecture Notes', '#1f2937', '#e5e7eb'),
      },
      body: [
        '# Overview',
        '',
        'A local authoring workbench stays reliable when the **source Markdown** remains the single truth and the editor preserves untouched blocks byte-for-byte.',
        '',
        '## Inline Math & Display Formula',
        '',
        'Notice that inline math like $E = mc^2$ or $x_{i+1} = x_i + \\Delta t$ stays inside the paragraph without spawning a trailing blank block.',
        '',
        '$$',
        '\\mathcal{L}(\\theta) = \\sum_{i=1}^{N} \\log p(y_i \\mid x_i; \\theta)',
        '$$',
        '',
        ':::tip[Round-trip Invariant]',
        'Untouched blocks preserve exact separators and trailing whitespace during serialization.',
        ':::',
        '',
        '::github{repo="example/workbench-demo"}',
      ].join('\n'),
      variants: {
        en: {
          lang: 'en',
          locale: 'en',
          exists: true,
          status: 'synced',
          relativePath: 'en/architecture-notes.md',
          revision: 'rev-arch-en-1',
          frontmatter: {
            title: 'Zero-Bundler Workbench Architecture',
            description: 'How native ES modules and lossless Markdown round-tripping keep authoring calm and deterministic.',
            tags: ['architecture', 'markdown', 'frontend'],
            category: 'engineering',
          },
          body: [
            '# Overview',
            '',
            'A local authoring workbench stays reliable when the **source Markdown** remains the single truth.',
            '',
            'Inline example: $a^2 + b^2 = c^2$.',
          ].join('\n'),
          stale: false,
          sourceHash: 'hash-arch-zh-1',
          updatedAt: '2026-12-20T09:00:00Z',
        },
        ja: {
          lang: 'ja',
          locale: 'ja',
          exists: false,
          status: 'missing',
          relativePath: 'ja/architecture-notes.md',
          revision: 'missing',
          frontmatter: {
            title: '',
            description: '',
            tags: ['architecture', 'markdown', 'frontend'],
            category: 'engineering',
          },
          body: '',
          stale: false,
          sourceHash: '',
          updatedAt: '',
        },
      },
      sourceHash: 'hash-arch-zh-1',
    },
    {
      slug: 'embed-directives-guide',
      relativePath: 'embed-directives-guide.md',
      revision: 'rev-embed-1',
      previewPaths: buildPreviewPaths('embed-directives-guide'),
      frontmatter: {
        title: 'Embed Directives & Rich Blocks',
        description: 'Previewing X, Telegram, GitHub cards, and admonitions inside the editor canvas.',
        published: '2026-12-15',
        updated: '',
        category: 'guide',
        tags: ['directives', 'wysiwyg'],
        draft: false,
        publishExclude: false,
        image: '',
      },
      body: [
        '# Rich Embeds',
        '',
        'Click any card below to inspect or edit its directive attributes.',
        '',
        '::x{url="https://x.com/example/status/1000000000000000001"}',
        '',
        '::tg{url="https://t.me/example_channel/42"}',
        '',
        '::github{repo="example/sample-repo"}',
        '',
        ':::note[Editing Tip]',
        'Press Backspace at the start of a heading or blockquote to unwrap it cleanly into a paragraph.',
        ':::',
      ].join('\n'),
      variants: {},
      sourceHash: 'hash-embed-zh-1',
    },
    {
      slug: 'field-notes-draft',
      relativePath: 'field-notes-draft.md',
      revision: 'rev-draft-1',
      previewPaths: buildPreviewPaths('field-notes-draft'),
      frontmatter: {
        title: 'Field Notes on Caret Navigation',
        description: 'An unpublished working draft ready for review and publishing.',
        published: '2026-12-24',
        updated: '',
        category: 'notes',
        tags: ['draft', 'editing'],
        draft: true,
        publishExclude: false,
        image: '',
      },
      body: [
        '# Working Draft',
        '',
        '> This draft is unlocked (`publishExclude: false`) so it can be toggled in the publish review modal.',
        '',
        '- Arrow navigation crosses block boundaries',
        '- Lone `<br>` placeholders stay clean',
      ].join('\n'),
      variants: {},
      sourceHash: 'hash-draft-zh-1',
    },
    {
      slug: 'private-scratchpad-locked',
      relativePath: 'private-scratchpad-locked.md',
      revision: 'rev-locked-1',
      previewPaths: buildPreviewPaths('private-scratchpad-locked'),
      frontmatter: {
        title: 'Locked Scratchpad (Do Not Publish)',
        description: 'Excluded from publishing by publishExclude: true.',
        published: '2026-12-27',
        updated: '',
        category: 'notes',
        tags: ['scratchpad'],
        draft: true,
        publishExclude: true,
        image: '',
      },
      body: [
        '# Internal Scratchpad',
        '',
        'This post has `publishExclude: true` and must never be included in a publish batch.',
      ].join('\n'),
      variants: {},
      sourceHash: 'hash-locked-zh-1',
    },
  ];

  const postsMap = new Map(samplePosts.map((p) => [p.slug, p]));
  const baselineSnapshots = new Map(
    samplePosts.map((p) => [
      p.slug,
      {
        title: p.frontmatter.title,
        body: p.body,
        draft: Boolean(p.frontmatter.draft),
        publishExclude: Boolean(p.frontmatter.publishExclude),
      },
    ])
  );

  return {
    posts: postsMap,
    baselineSnapshots,
    projects: [
      {
        id: 'sample-workbench',
        title: 'Sample Workbench',
        description: 'Zero-bundler static authoring interface demo.',
        category: 'web',
        techStack: ['JavaScript', 'CSS', 'Node.js'],
        status: 'in-progress',
        startDate: '2026-10-01',
        sourceCode: 'https://github.com/example/workbench',
        liveDemo: 'https://example.com/workbench',
        featured: true,
        image: makeThumbSvg('Sample Workbench', '#1e293b', '#e2e8f0'),
      },
      {
        id: 'sample-renderer',
        title: 'Sample Renderer',
        description: 'Deterministic Markdown & KaTeX preview pipeline.',
        category: 'tool',
        techStack: ['TypeScript', 'KaTeX'],
        status: 'planned',
        startDate: '2026-11-15',
        sourceCode: '',
        liveDemo: '',
        featured: false,
        image: '',
      },
    ],
    diary: [
      {
        id: 1,
        date: '2026-12-27T10:00:00Z',
        content: 'Preview mode runs completely offline with sanitized sample data.',
        images: [],
      },
      {
        id: 2,
        date: '2026-12-25T16:30:00Z',
        content: 'Tested inline math round-tripping across headings and list items.',
        images: [],
      },
    ],
    friends: [
      {
        id: 1,
        title: 'Example Docs',
        desc: 'Reference documentation site.',
        siteurl: 'https://example.com/docs',
        imgurl: makeThumbSvg('Docs', '#334155', '#f1f5f9'),
        tags: ['Docs'],
        enabled: true,
      },
    ],
    artworks: [
      {
        file: '2026-12-01-grid-study.jpg',
        title: 'Grid Study 01',
        alt: 'Grid Study 01',
        publishedAt: '2026-12-01',
        description: 'Minimal monochrome layout exploration.',
        hidden: false,
        previewUrl: makeThumbSvg('Grid Study 01', '#18181b', '#a1a1aa'),
      },
    ],
    about: {
      body: '# About\n\nThis is a sanitized preview workspace demonstrating **Mizuki Studio** with zero backend dependencies.',
      revision: 'rev-about-zh-1',
      variants: {
        en: {
          lang: 'en',
          exists: true,
          body: '# About\n\nThis is a sanitized preview workspace demonstrating **Mizuki Studio**.',
          revision: 'rev-about-en-1',
        },
        ja: {
          lang: 'ja',
          exists: false,
          body: '',
          revision: 'missing',
        },
      },
    },
    taxonomy: {
      categories: {
        engineering: { labels: { zh_CN: '工程', en: 'Engineering', ja: 'エンジニアリング' }, aliases: ['eng'] },
        guide: { labels: { zh_CN: '指南', en: 'Guide', ja: 'ガイド' }, aliases: [] },
        notes: { labels: { zh_CN: '随笔', en: 'Notes', ja: 'ノート' }, aliases: ['note'] },
      },
      tags: {
        architecture: { labels: { zh_CN: '架构', en: 'architecture', ja: 'architecture' }, aliases: [] },
        markdown: { labels: { zh_CN: 'Markdown', en: 'markdown', ja: 'markdown' }, aliases: [] },
        frontend: { labels: { zh_CN: '前端', en: 'frontend', ja: 'frontend' }, aliases: [] },
        directives: { labels: { zh_CN: '卡片指令', en: 'directives', ja: 'directives' }, aliases: [] },
        wysiwyg: { labels: { zh_CN: '所见即所得', en: 'wysiwyg', ja: 'wysiwyg' }, aliases: [] },
        draft: { labels: { zh_CN: '草稿', en: 'draft', ja: 'draft' }, aliases: [] },
        editing: { labels: { zh_CN: '编辑', en: 'editing', ja: 'editing' }, aliases: [] },
        scratchpad: { labels: { zh_CN: '暂存', en: 'scratchpad', ja: 'scratchpad' }, aliases: [] },
      },
    },
    settings: {
      defaultLocale: 'zh_CN',
      enabledLocales: ['zh_CN', 'en'],
      transLangs: ['en', 'ja'],
      llmBackend: 'openai-api',
      llmModel: 'gpt-4o-mini',
      llmApiBase: 'https://api.openai.com/v1',
      providerHasKeys: {},
      previewPort: 4321,
      studioToken: '',
      r2Enabled: false,
      r2Bucket: 'preview-r2-bucket',
    },
    preview: {
      running: false,
      url: '',
      port: 4321,
      logs: [],
    },
    dirtyMeta: false,
    jobs: new Map(),
    jobSeq: 1,
    revSeq: 2,
    publishedCount: 0,
  };
}

function summarizePost(p) {
  const fm = p.frontmatter || {};
  const translationStatus = {};
  for (const [loc, v] of Object.entries(p.variants || {})) {
    if (!v || v.exists === false) {
      translationStatus[loc] = 'missing';
    } else if (v.stale || v.status === 'stale') {
      translationStatus[loc] = 'stale';
    } else {
      translationStatus[loc] = 'synced';
    }
  }
  return {
    slug: p.slug,
    relativePath: p.relativePath || `${p.slug}.md`,
    title: fm.title || p.slug,
    description: fm.description || '',
    permalink: fm.permalink || '',
    published: fm.published || '2026-12-01',
    updated: fm.updated || '',
    category: fm.category || '',
    tags: Array.isArray(fm.tags) ? [...fm.tags] : [],
    draft: Boolean(fm.draft),
    publishExclude: Boolean(fm.publishExclude),
    pinned: Boolean(fm.pinned),
    encrypted: Boolean(fm.encrypted),
    image: fm.image || '',
    wordCount: String(p.body || '').trim().split(/\s+/).filter(Boolean).length,
    sourceHash: p.sourceHash || 'preview-hash',
    translationStatus,
    previewPaths: p.previewPaths || buildPreviewPaths(p.slug, fm.permalink),
  };
}

function computeChangesPayload(store) {
  const changes = [];
  let added = 0;
  let modified = 0;
  const deleted = 0;

  for (const p of store.posts.values()) {
    const fm = p.frontmatter || {};
    const base = store.baselineSnapshots.get(p.slug);
    const isDraft = Boolean(fm.draft);
    const publishExclude = Boolean(fm.publishExclude);
    const isModified =
      !base ||
      base.title !== fm.title ||
      base.body !== p.body ||
      base.draft !== isDraft ||
      base.publishExclude !== publishExclude;

    if (isModified || isDraft) {
      const status = !base ? 'added' : 'modified';
      if (status === 'added') added += 1;
      else modified += 1;
      const relPath = `posts/${p.relativePath || `${p.slug}.md`}`;
      const diffLines = !base
        ? [{ type: 'add', text: `+ ${fm.title || p.slug}` }]
        : isModified
          ? [
              { type: 'del', text: `- ${base.title}` },
              { type: 'add', text: `+ ${fm.title || p.slug}` },
            ]
          : [
              {
                type: 'ctx',
                text: publishExclude
                  ? '草稿已锁定不发 (publishExclude: true)'
                  : '待发布草稿',
              },
            ];
      changes.push({
        key: `post:${p.slug}`,
        id: `post:${p.slug}`,
        kind: 'post',
        kindLabel: '文章',
        slug: p.slug,
        title: fm.title || p.slug,
        status,
        path: relPath,
        file: relPath,
        thumb: fm.image || '',
        isDraft,
        draft: isDraft,
        wasDraftInHead: base ? Boolean(base.draft) : isDraft,
        publishExclude,
        summary: publishExclude ? '锁定不发' : isDraft ? '草稿' : status === 'added' ? '新增文章' : '正文或属性更新',
        diffLines,
        previewMarkdown: p.body || '',
        jump: { section: 'posts', id: p.slug, locale: 'zh' },
      });
    }
  }

  if (store.dirtyMeta) {
    modified += 1;
    changes.push({
      key: 'data:collections',
      id: 'data:collections',
      kind: 'projects',
      kindLabel: '集合与配置',
      slug: 'collections',
      title: 'Collections & Taxonomy',
      status: 'modified',
      path: 'data/',
      file: 'data/',
      thumb: '',
      isDraft: false,
      draft: false,
      wasDraftInHead: false,
      publishExclude: false,
      summary: '离线预览内存修改',
      diffLines: [{ type: 'add', text: '+ [preview] Updated collection or taxonomy state' }],
      previewMarkdown: '',
      jump: { section: 'create', sub: 'projects' },
    });
  }

  return {
    changes,
    counts: { all: changes.length, added, modified, deleted },
  };
}

function parseRequestBody(options = {}) {
  if (options.json !== undefined && options.json !== null) {
    return typeof options.json === 'object' ? clone(options.json) : {};
  }
  if (typeof options.body === 'string' && options.body.trim()) {
    try {
      return JSON.parse(options.body);
    } catch {
      return {};
    }
  }
  if (options.body && typeof options.body === 'object') {
    return options.body;
  }
  return {};
}

function normalizeTaxPayloadEntry(existing, body, cleanKey) {
  const aliases = Array.isArray(body.aliases)
    ? body.aliases.map((s) => String(s).trim()).filter(Boolean)
    : typeof body.aliases === 'string'
      ? body.aliases.split(/[,，]+/).map((s) => s.trim()).filter(Boolean)
      : existing?.aliases || [];
  const incomingLabels = body.labels || body.value?.labels || body.item?.labels || {};
  const zh = String(body.zh_CN ?? incomingLabels.zh_CN ?? existing?.labels?.zh_CN ?? cleanKey).trim() || cleanKey;
  const en = String(body.en ?? incomingLabels.en ?? existing?.labels?.en ?? cleanKey).trim() || cleanKey;
  const ja = String(body.ja ?? incomingLabels.ja ?? existing?.labels?.ja ?? zh).trim() || zh;
  return {
    labels: { zh_CN: zh, en, ja },
    aliases,
  };
}

function createPreviewJob(store, type, title, logs = [], result = {}) {
  const jobId = `preview-job-${store.jobSeq++}`;
  const job = {
    id: jobId,
    type,
    title,
    status: 'succeeded',
    progress: 100,
    logs,
    result,
  };
  store.jobs.set(jobId, job);
  return job;
}

export function createPreviewRouter(initialStore = null) {
  const store = initialStore || createInitialPreviewStore();

  return async function handlePreviewRequest(urlPath, options = {}) {
    const inferredMethod =
      options.json !== undefined || options.body !== undefined ? 'POST' : 'GET';
    const method = String(options.method || inferredMethod).toUpperCase();
    const parsedUrl = new URL(urlPath, 'http://preview.local');
    const pathname = parsedUrl.pathname;
    const body = parseRequestBody(options);

    if (pathname === '/api/auth/check' && method === 'GET') {
      return { ok: true, authenticated: true, authRequired: false, previewMode: true };
    }

    if (pathname === '/api/status' && method === 'GET') {
      const { counts } = computeChangesPayload(store);
      return {
        ok: true,
        previewMode: true,
        repoName: 'mizuki-preview-sandbox',
        branch: 'preview',
        postCount: store.posts.size,
        pendingChangeCount: counts.all,
        taxonomy: clone(store.taxonomy),
        preview: clone(store.preview),
        jobs: Array.from(store.jobs.values()).slice(-15),
        lastPublishedCount: store.publishedCount,
      };
    }

    if (pathname === '/api/posts' && method === 'GET') {
      return { ok: true, posts: Array.from(store.posts.values()).map(summarizePost) };
    }

    if (pathname === '/api/post' && method === 'GET') {
      const slug = parsedUrl.searchParams.get('slug') || '';
      const post = store.posts.get(slug);
      if (!post) {
        const err = new Error(`Post not found: ${slug}`);
        err.statusCode = 404;
        throw err;
      }
      return { ok: true, post: clone(post) };
    }

    if (pathname === '/api/post' && method === 'POST') {
      const targetSlug = String(body.slug || body.newSlug || '').trim();
      if (!targetSlug) {
        const err = new Error('Missing slug');
        err.statusCode = 400;
        throw err;
      }
      const prevSlug = String(body.prevSlug || '').trim();
      const existing = store.posts.get(prevSlug || targetSlug) || {
        slug: targetSlug,
        relativePath: `${targetSlug}.md`,
        revision: `rev-${store.revSeq++}`,
        previewPaths: buildPreviewPaths(targetSlug),
        frontmatter: {
          title: targetSlug,
          description: '',
          published: '2026-12-28',
          updated: '',
          category: 'notes',
          tags: [],
          draft: true,
          publishExclude: false,
          image: '',
        },
        body: '',
        variants: {},
        sourceHash: 'preview-hash-new',
      };
      const incomingFm = body.frontmatter || {};
      const nextFm = {
        ...existing.frontmatter,
        ...clone(incomingFm),
        title: incomingFm.title ?? body.title ?? existing.frontmatter.title,
        description: incomingFm.description ?? body.description ?? existing.frontmatter.description,
        category: incomingFm.category ?? body.category ?? existing.frontmatter.category,
        tags: incomingFm.tags ?? body.tags ?? existing.frontmatter.tags,
        draft: incomingFm.draft ?? body.draft ?? existing.frontmatter.draft,
        publishExclude: incomingFm.publishExclude ?? body.publishExclude ?? existing.frontmatter.publishExclude,
        image: incomingFm.image ?? body.image ?? existing.frontmatter.image,
      };
      const updated = {
        ...existing,
        slug: targetSlug,
        relativePath: `${targetSlug}.md`,
        revision: `rev-${store.revSeq++}`,
        previewPaths: buildPreviewPaths(targetSlug, nextFm.permalink),
        frontmatter: nextFm,
        body: body.body !== undefined ? String(body.body) : existing.body,
        variants: body.variants !== undefined ? clone(body.variants) : clone(existing.variants || {}),
        sourceHash: `preview-hash-${store.revSeq}`,
      };
      if (prevSlug && prevSlug !== targetSlug) {
        store.posts.delete(prevSlug);
      }
      store.posts.set(targetSlug, updated);
      return { ok: true, post: clone(updated), summary: summarizePost(updated) };
    }

    if (pathname === '/api/post/variant' && method === 'POST') {
      const slug = String(body.slug || '').trim();
      const rawLang = String(body.lang || '').trim().toLowerCase().replace(/_/g, '-');
      const lang = rawLang === 'jp' || rawLang === 'ja-jp' ? 'ja' : rawLang === 'zh-tw' || rawLang === 'tw' ? 'zh-tw' : rawLang || 'en';
      const post = store.posts.get(slug);
      if (!post) {
        const err = new Error(`Post not found: ${slug}`);
        err.statusCode = 404;
        throw err;
      }
      if (!post.variants) post.variants = {};
      const prevVar = post.variants[lang] || {};
      post.variants[lang] = {
        ...clone(prevVar),
        lang,
        locale: lang,
        exists: true,
        status: 'synced',
        stale: false,
        relativePath: `${lang}/${slug}.md`,
        revision: `rev-${slug}-${lang}-${store.revSeq++}`,
        frontmatter: {
          ...(prevVar.frontmatter ? clone(prevVar.frontmatter) : {}),
          title: body.title !== undefined ? String(body.title) : prevVar.frontmatter?.title || post.frontmatter.title,
          description:
            body.description !== undefined
              ? String(body.description)
              : prevVar.frontmatter?.description || post.frontmatter.description,
          category: post.frontmatter.category,
          tags: Array.isArray(post.frontmatter.tags) ? [...post.frontmatter.tags] : [],
        },
        body: body.body !== undefined ? String(body.body) : prevVar.body || '',
        sourceHash: post.sourceHash || '',
        updatedAt: '2026-12-28T10:00:00Z',
      };
      return { ok: true, post: clone(post) };
    }

    if (pathname === '/api/post/generate-seo' && method === 'POST') {
      const rawText = String(body.body || body.title || '')
        .replace(/[#>*`[\]()!_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const maxChars = Number(body.maxChars) || 120;
      const description = (rawText || 'Offline preview summary.').slice(0, maxChars);
      return { ok: true, description };
    }

    if (pathname === '/api/post' && method === 'DELETE') {
      const slug = parsedUrl.searchParams.get('slug') || body.slug || '';
      store.posts.delete(slug);
      store.baselineSnapshots.delete(slug);
      return { ok: true, deleted: slug };
    }

    if (pathname === '/api/data/projects') {
      if (method === 'GET') return { ok: true, kind: 'projects', items: clone(store.projects) };
      if (method === 'POST') {
        store.projects = Array.isArray(body.items) ? clone(body.items) : store.projects;
        store.dirtyMeta = true;
        return { ok: true, kind: 'projects', items: clone(store.projects) };
      }
    }

    if (pathname === '/api/data/diary') {
      if (method === 'GET') return { ok: true, kind: 'diary', items: clone(store.diary) };
      if (method === 'POST') {
        store.diary = Array.isArray(body.items) ? clone(body.items) : store.diary;
        store.dirtyMeta = true;
        return { ok: true, kind: 'diary', items: clone(store.diary) };
      }
    }

    if (pathname === '/api/diary/quick' && method === 'POST') {
      const content = String(body.content || '').trim();
      if (!content) {
        const err = new Error('Diary 内容不能为空');
        err.statusCode = 400;
        throw err;
      }
      const nextId = Math.max(0, ...store.diary.map((d) => Number(d.id) || 0)) + 1;
      const entry = {
        id: nextId,
        date: body.date || `2026-12-28T10:00:${String(store.revSeq++ % 60).padStart(2, '0')}Z`,
        content,
        images: Array.isArray(body.images) ? clone(body.images) : [],
      };
      store.diary.unshift(entry);
      store.dirtyMeta = true;
      return { ok: true, items: clone(store.diary), job: null };
    }

    if (pathname === '/api/diary/delete' && method === 'POST') {
      const targetDate = String(body.date || '').trim();
      const targetContent = String(body.content || '').trim();
      let removed = false;
      store.diary = store.diary.filter((item) => {
        if (removed) return true;
        const dateMatch = targetDate ? String(item.date || '') === targetDate : true;
        const contentMatch = targetContent ? String(item.content || '').trim() === targetContent : true;
        if (dateMatch && contentMatch) {
          removed = true;
          return false;
        }
        return true;
      });
      store.dirtyMeta = true;
      return { ok: true, items: clone(store.diary) };
    }

    if (pathname === '/api/data/friends') {
      if (method === 'GET') return { ok: true, kind: 'friends', items: clone(store.friends) };
      if (method === 'POST') {
        store.friends = Array.isArray(body.items) ? clone(body.items) : store.friends;
        store.dirtyMeta = true;
        return { ok: true, kind: 'friends', items: clone(store.friends) };
      }
    }

    if (pathname === '/api/artworks' && method === 'GET') {
      return { ok: true, artworks: clone(store.artworks) };
    }

    if (pathname === '/api/artworks/upload' && method === 'POST') {
      const rawName = getHeader(options.headers, 'x-filename', body.filename || 'sample-artwork.jpg');
      const cleanName = String(rawName).replace(/[^a-zA-Z0-9._-]+/g, '-');
      const publishedAt = getHeader(options.headers, 'x-published-at', body.publishedAt || '2026-12-28');
      const title =
        getHeader(options.headers, 'x-artwork-title', body.title || '') ||
        cleanName.replace(/\.[^.]+$/, '');
      const file = store.artworks.some((a) => a.file === cleanName)
        ? `${publishedAt}-${store.revSeq++}-${cleanName}`
        : cleanName;
      const art = {
        file,
        title,
        alt: title,
        publishedAt,
        description: '',
        hidden: false,
        previewUrl: makeThumbSvg(title, '#18181b', '#e4e4e7'),
      };
      store.artworks.unshift(art);
      store.dirtyMeta = true;
      return { ok: true, artwork: clone(art), artworks: clone(store.artworks) };
    }

    if (pathname === '/api/artworks/replace' && method === 'POST') {
      const targetFile = getHeader(options.headers, 'x-target-file', body.targetFile || '');
      const rawName = getHeader(options.headers, 'x-filename', body.filename || targetFile || 'replaced.jpg');
      const idx = store.artworks.findIndex((a) => a.file === targetFile);
      if (idx < 0) {
        const err = new Error(`Artwork not found: ${targetFile}`);
        err.statusCode = 404;
        throw err;
      }
      const extMatch = String(rawName).match(/\.[a-zA-Z0-9]+$/);
      const nextExt = extMatch ? extMatch[0].toLowerCase() : '.jpg';
      const nextFile = targetFile.replace(/\.[a-zA-Z0-9]+$/, '') + nextExt;
      const updated = {
        ...store.artworks[idx],
        file: nextFile,
        previewUrl: makeThumbSvg(store.artworks[idx].title || nextFile, '#1e293b', '#f8fafc'),
      };
      store.artworks[idx] = updated;
      store.dirtyMeta = true;
      return { ok: true, artwork: clone(updated), artworks: clone(store.artworks) };
    }

    if (pathname === '/api/artworks/update' && method === 'POST') {
      const origFile = String(body.file || '').trim();
      const idx = store.artworks.findIndex((a) => a.file === origFile);
      if (idx < 0) {
        const err = new Error(`Artwork not found: ${origFile}`);
        err.statusCode = 404;
        throw err;
      }
      const cur = store.artworks[idx];
      const requestedNext = String(body.nextFile || '').trim();
      const finalFile = requestedNext || origFile;
      if (finalFile !== origFile && store.artworks.some((a, i) => i !== idx && a.file === finalFile)) {
        const err = new Error(`Artwork filename already exists: ${finalFile}`);
        err.statusCode = 409;
        throw err;
      }
      const updated = {
        ...cur,
        file: finalFile,
        title: body.title !== undefined ? String(body.title) : cur.title,
        alt: body.alt !== undefined ? String(body.alt) : cur.alt,
        publishedAt: body.publishedAt !== undefined ? String(body.publishedAt) : cur.publishedAt,
        description: body.description !== undefined ? String(body.description) : cur.description,
        hidden: body.hidden !== undefined ? Boolean(body.hidden) : Boolean(cur.hidden),
      };
      store.artworks[idx] = updated;
      store.dirtyMeta = true;
      return { ok: true, artwork: clone(updated), artworks: clone(store.artworks) };
    }

    if (pathname === '/api/artworks/delete' && method === 'POST') {
      const targetFile = String(body.file || '').trim();
      store.artworks = store.artworks.filter((a) => a.file !== targetFile);
      store.dirtyMeta = true;
      return { ok: true, deleted: targetFile, artworks: clone(store.artworks) };
    }

    if (pathname === '/api/about') {
      if (method === 'GET') return { ok: true, about: clone(store.about) };
      if (method === 'POST') {
        const nextBody = body.body !== undefined ? String(body.body) : store.about.body;
        const nextVariants = clone(store.about.variants || {});
        if (body.variants && typeof body.variants === 'object') {
          for (const loc of ['en', 'ja']) {
            if (body.variants[loc] !== undefined) {
              const vText =
                typeof body.variants[loc] === 'string'
                  ? body.variants[loc]
                  : String(body.variants[loc]?.body ?? '');
              nextVariants[loc] = {
                lang: loc,
                exists: Boolean(vText.trim()),
                body: vText,
                revision: vText.trim() ? `rev-about-${loc}-${store.revSeq++}` : 'missing',
              };
            }
          }
        }
        store.about = {
          body: nextBody,
          revision: `rev-about-zh-${store.revSeq++}`,
          variants: nextVariants,
        };
        store.dirtyMeta = true;
        return { ok: true, about: clone(store.about) };
      }
    }

    if (pathname === '/api/taxonomy' || pathname === '/api/taxonomy/upsert') {
      if (method === 'GET') return { ok: true, taxonomy: clone(store.taxonomy) };
      if (method === 'POST') {
        if (body.taxonomy && typeof body.taxonomy === 'object') {
          store.taxonomy = clone(body.taxonomy);
        } else {
          const bucket = body.kind === 'categories' ? 'categories' : 'tags';
          const prevKey = String(body.prevKey || '').trim();
          const key = String(body.key || '').trim();
          if (!key) {
            const err = new Error('Taxonomy key cannot be empty');
            err.statusCode = 400;
            throw err;
          }
          const existing = store.taxonomy[bucket][prevKey || key];
          if (prevKey && prevKey !== key) {
            delete store.taxonomy[bucket][prevKey];
            for (const p of store.posts.values()) {
              if (bucket === 'categories' && p.frontmatter.category === prevKey) {
                p.frontmatter.category = key;
              } else if (bucket === 'tags' && Array.isArray(p.frontmatter.tags)) {
                p.frontmatter.tags = p.frontmatter.tags.map((t) => (t === prevKey ? key : t));
              }
            }
          }
          store.taxonomy[bucket][key] = normalizeTaxPayloadEntry(existing, body, key);
        }
        store.dirtyMeta = true;
        return { ok: true, taxonomy: clone(store.taxonomy) };
      }
    }

    if (pathname === '/api/taxonomy/delete' && method === 'POST') {
      const bucket = body.kind === 'categories' ? 'categories' : 'tags';
      const key = String(body.key || '').trim();
      delete store.taxonomy[bucket][key];
      store.dirtyMeta = true;
      return { ok: true, taxonomy: clone(store.taxonomy) };
    }

    if (pathname === '/api/settings') {
      if (method === 'GET') return { ok: true, settings: clone(store.settings) };
      if (method === 'POST') {
        const next = clone(body);
        delete next.providerKeyDrafts;
        delete next.clearProviderKeys;
        store.settings = { ...store.settings, ...next };
        return { ok: true, settings: clone(store.settings), preview: clone(store.preview) };
      }
    }
    if (pathname === '/api/settings/probe-models') {
      return {
        ok: true,
        models: ['gpt-4o-mini', 'gpt-4.1-mini', 'claude-sonnet-4'],
        message: '离线预览模式：使用模拟模型列表',
      };
    }
    if (pathname === '/api/settings/test-s3' && method === 'POST') {
      return {
        ok: true,
        previewMode: true,
        bucket: body.r2Bucket || store.settings.r2Bucket || 'preview-r2-bucket',
      };
    }
    if (pathname === '/api/settings/sync-repo' && method === 'POST') {
      const job = createPreviewJob(store, 'sync-mizuki-repo', '同步主站仓库 (离线预览模拟)', [
        '[preview] Simulated repository sync completed.',
      ]);
      return { ok: true, job, previewMode: true };
    }
    if (pathname.startsWith('/api/settings/')) {
      return { ok: true, previewMode: true, message: 'Offline preview mode: simulated settings action succeeded.' };
    }

    if (pathname === '/api/changes' && method === 'GET') {
      return { ok: true, previewMode: true, ...computeChangesPayload(store) };
    }

    if (pathname === '/api/pipeline/prepare' && method === 'POST') {
      const job = createPreviewJob(store, 'prepare', 'AI 预处理与翻译 (预览模拟)', [
        '[preview] Prepared in memory.',
      ]);
      return { ok: true, job, previewMode: true };
    }

    if (pathname === '/api/pipeline/translate-data' && method === 'POST') {
      const targets = Array.isArray(body.targets) ? body.targets.join(', ') : 'collections';
      const job = createPreviewJob(store, 'translate-data', `翻译集合 (${targets})`, [
        `[preview] Translated ${targets} in memory.`,
      ]);
      return { ok: true, job, previewMode: true };
    }

    if (pathname === '/api/pipeline/publish' && method === 'POST') {
      // Support real workbench payload { slugs, slug, flipDrafts } as well as legacy { selectedSlugs, draftDecisions }
      const hasRealClientPayload =
        Array.isArray(body.slugs) || typeof body.slug === 'string' || typeof body.flipDrafts === 'boolean';
      const flipSlugSet = new Set(
        [
          ...(Array.isArray(body.slugs) ? body.slugs : []),
          ...(body.slug ? [String(body.slug)] : []),
        ]
          .map((s) => String(s).trim())
          .filter(Boolean)
      );
      const flipDrafts = Boolean(body.flipDrafts);
      const draftDecisions = body.draftDecisions || body.publishDecisions || {};
      const selectedSlugs = Array.isArray(body.selectedSlugs) ? body.selectedSlugs : null;

      const publishedSlugs = [];
      const flippedSlugs = [];
      const skippedLockedSlugs = [];

      for (const p of store.posts.values()) {
        const fm = p.frontmatter || {};
        if (fm.publishExclude) {
          skippedLockedSlugs.push(p.slug);
          continue;
        }
        if (hasRealClientPayload) {
          if (fm.draft) {
            if (flipDrafts && flipSlugSet.has(p.slug)) {
              fm.draft = false;
              flippedSlugs.push(p.slug);
            } else {
              // Unselected drafts stay draft: true and remain visible as drafts
              store.baselineSnapshots.set(p.slug, {
                title: fm.title,
                body: p.body,
                draft: true,
                publishExclude: false,
              });
              continue;
            }
          }
        } else {
          if (selectedSlugs && !selectedSlugs.includes(p.slug)) continue;
          if (fm.draft && draftDecisions[p.slug] === 'keep-draft') continue;
          if (fm.draft && draftDecisions[p.slug] === 'publish') {
            fm.draft = false;
            flippedSlugs.push(p.slug);
          }
        }
        store.baselineSnapshots.set(p.slug, {
          title: fm.title,
          body: p.body,
          draft: Boolean(fm.draft),
          publishExclude: Boolean(fm.publishExclude),
        });
        publishedSlugs.push(p.slug);
      }

      store.dirtyMeta = false;
      store.publishedCount += publishedSlugs.length;
      const job = createPreviewJob(
        store,
        'publish',
        '构建并发布整站 (离线预览模拟)',
        [
          `[preview] Published ${publishedSlugs.length} post(s); flipped ${flippedSlugs.length} draft(s); skipped ${skippedLockedSlugs.length} locked draft(s).`,
        ],
        {
          publishedSlugs,
          flippedSlugs,
          skippedExcludedSlugs: skippedLockedSlugs,
        }
      );

      return {
        ok: true,
        previewMode: true,
        job,
        publishedSlugs,
        flippedSlugs,
        skippedLockedSlugs,
        skippedExcludedSlugs: skippedLockedSlugs,
        message: `Preview publish simulated (${publishedSlugs.length} published, ${skippedLockedSlugs.length} locked skipped).`,
      };
    }

    if (pathname === '/api/preview/start' && method === 'POST') {
      store.preview = {
        ...store.preview,
        running: true,
        url: 'http://preview.local/sandbox',
      };
      return { ok: true, preview: clone(store.preview) };
    }

    if (pathname === '/api/preview/stop' && method === 'POST') {
      store.preview = {
        ...store.preview,
        running: false,
        url: '',
      };
      return { ok: true, preview: clone(store.preview) };
    }

    if (pathname === '/api/media/upload' && method === 'POST') {
      const rawName = getHeader(options.headers, 'x-filename', body.fileName || body.name || 'sample-image.svg');
      const scope = getHeader(options.headers, 'x-scope', body.scope || 'posts');
      const svgUrl = makeThumbSvg(`${scope}: ${rawName}`, '#0f172a', '#cbd5e1');
      return {
        ok: true,
        previewMode: true,
        url: svgUrl,
        fileName: rawName,
        asset: {
          url: svgUrl,
          publicUrl: svgUrl,
          localUrl: svgUrl,
          fileName: rawName,
          scope,
        },
      };
    }

    if (pathname === '/api/jobs' && method === 'GET') {
      return { ok: true, jobs: Array.from(store.jobs.values()).slice(-20) };
    }

    if (pathname.startsWith('/api/jobs/')) {
      const jobId = decodeURIComponent(pathname.slice('/api/jobs/'.length));
      const job = store.jobs.get(jobId) || {
        id: jobId,
        title: 'Preview Job',
        status: 'succeeded',
        progress: 100,
        logs: [],
      };
      return { ok: true, job };
    }

    return { ok: true, previewMode: true, path: pathname };
  };
}

const defaultPreviewRouter = createPreviewRouter();

export async function handlePreviewFetch(urlPath, options = {}) {
  return defaultPreviewRouter(urlPath, options);
}
