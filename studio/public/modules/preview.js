/**
 * Offline sanitized ?preview=1 in-memory backend router.
 * Zero network calls, zero disk/.env writes, zero personal data.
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

function createInitialPreviewStore() {
  const samplePosts = [
    {
      slug: 'architecture-notes',
      title: 'Zero-Bundler Workbench Architecture',
      description: 'How native ES modules and lossless Markdown round-tripping keep authoring calm and deterministic.',
      published: '2026-12-10',
      updated: '2026-12-20',
      category: 'engineering',
      tags: ['architecture', 'markdown', 'frontend'],
      draft: false,
      publishExclude: false,
      image: makeThumbSvg('Architecture Notes', '#1f2937', '#e5e7eb'),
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
          title: 'Zero-Bundler Workbench Architecture',
          description: 'How native ES modules and lossless Markdown round-tripping keep authoring calm and deterministic.',
          tags: ['architecture', 'markdown', 'frontend'],
          category: 'engineering',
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
      },
      sourceHash: 'hash-arch-zh-1',
    },
    {
      slug: 'embed-directives-guide',
      title: 'Embed Directives & Rich Blocks',
      description: 'Previewing X, Telegram, GitHub cards, and admonitions inside the editor canvas.',
      published: '2026-12-15',
      updated: '',
      category: 'guide',
      tags: ['directives', 'wysiwyg'],
      draft: false,
      publishExclude: false,
      image: '',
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
      title: 'Field Notes on Caret Navigation',
      description: 'An unpublished working draft ready for review and publishing.',
      published: '2026-12-24',
      updated: '',
      category: 'notes',
      tags: ['draft', 'editing'],
      draft: true,
      publishExclude: false,
      image: '',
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
      title: 'Locked Scratchpad (Do Not Publish)',
      description: 'Excluded from publishing by publishExclude: true.',
      published: '2026-12-27',
      updated: '',
      category: 'notes',
      tags: ['scratchpad'],
      draft: true,
      publishExclude: true,
      image: '',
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
    samplePosts.map((p) => [p.slug, { title: p.title, body: p.body, draft: p.draft, publishExclude: p.publishExclude }])
  );

  return {
    posts: postsMap,
    baselineSnapshots,
    projects: [
      {
        id: 'sample-workbench',
        title: 'Sample Workbench',
        description: 'Zero-bundler static authoring interface demo.',
        url: 'https://example.com/workbench',
        repo: 'https://github.com/example/workbench',
        techStack: ['JavaScript', 'CSS', 'Node.js'],
        status: 'active',
        featured: true,
        cover: makeThumbSvg('Sample Workbench', '#1e293b', '#e2e8f0'),
      },
      {
        id: 'sample-renderer',
        title: 'Sample Renderer',
        description: 'Deterministic Markdown & KaTeX preview pipeline.',
        url: 'https://example.com/renderer',
        repo: '',
        techStack: ['TypeScript', 'KaTeX'],
        status: 'planned',
        featured: false,
        cover: '',
      },
    ],
    diary: [
      {
        id: 'diary-1',
        date: '2026-12-27T10:00:00Z',
        content: 'Preview mode runs completely offline with sanitized sample data.',
        images: [],
        mood: 'calm',
      },
      {
        id: 'diary-2',
        date: '2026-12-25T16:30:00Z',
        content: 'Tested inline math round-tripping across headings and list items.',
        images: [],
        mood: 'focused',
      },
    ],
    friends: [
      {
        title: 'Example Docs',
        desc: 'Reference documentation site.',
        siteurl: 'https://example.com/docs',
        imgurl: makeThumbSvg('Docs', '#334155', '#f1f5f9'),
        tags: ['Docs'],
      },
    ],
    artworks: [
      {
        slug: 'grid-study-01',
        title: 'Grid Study 01',
        date: '2026-12-01',
        description: 'Minimal monochrome layout exploration.',
        image: makeThumbSvg('Grid Study 01', '#18181b', '#a1a1aa'),
        tags: ['layout', 'study'],
        draft: false,
      },
    ],
    about: {
      content: '# About\n\nThis is a sanitized preview workspace demonstrating **Mizuki Studio** with zero backend dependencies.',
      variants: {
        en: {
          content: '# About\n\nThis is a sanitized preview workspace demonstrating **Mizuki Studio**.',
          stale: false,
        },
      },
    },
    taxonomy: {
      categories: [
        { key: 'engineering', label: 'Engineering', aliases: ['eng'] },
        { key: 'guide', label: 'Guide', aliases: [] },
        { key: 'notes', label: 'Notes', aliases: ['note'] },
      ],
      tags: [
        { key: 'architecture', label: 'architecture' },
        { key: 'markdown', label: 'markdown' },
        { key: 'frontend', label: 'frontend' },
        { key: 'directives', label: 'directives' },
        { key: 'wysiwyg', label: 'wysiwyg' },
        { key: 'draft', label: 'draft' },
        { key: 'editing', label: 'editing' },
        { key: 'scratchpad', label: 'scratchpad' },
      ],
    },
    settings: {
      defaultLocale: 'zh_CN',
      enabledLocales: ['zh_CN', 'en'],
      llmProvider: 'openai',
      llmModel: 'gpt-4o-mini',
      llmApiBase: 'https://api.openai.com/v1',
      llmConfigured: false,
      providers: {},
      theme: 'dark',
    },
    previewRunning: false,
    previewUrl: '',
    dirtyMeta: false,
    jobs: new Map(),
    jobSeq: 1,
    publishedCount: 0,
  };
}

function summarizePost(p) {
  return {
    slug: p.slug,
    title: p.title,
    description: p.description || '',
    published: p.published || '2026-12-01',
    updated: p.updated || '',
    category: p.category || '',
    tags: Array.isArray(p.tags) ? [...p.tags] : [],
    draft: Boolean(p.draft),
    publishExclude: Boolean(p.publishExclude),
    image: p.image || '',
    wordCount: String(p.body || '').trim().split(/\s+/).filter(Boolean).length,
    sourceHash: p.sourceHash || 'preview-hash',
    localeStatuses: Object.fromEntries(
      Object.entries(p.variants || {}).map(([loc, v]) => [
        loc,
        { exists: true, stale: Boolean(v?.stale), updatedAt: v?.updatedAt || '' },
      ])
    ),
  };
}

function computeChanges(store) {
  const changes = [];
  for (const p of store.posts.values()) {
    const base = store.baselineSnapshots.get(p.slug);
    const isModified =
      !base || base.title !== p.title || base.body !== p.body || base.draft !== p.draft || base.publishExclude !== p.publishExclude;
    if (isModified) {
      changes.push({
        id: `post:${p.slug}`,
        kind: 'post',
        slug: p.slug,
        title: p.title,
        status: base ? 'modified' : 'added',
        file: `posts/${p.slug}/index.md`,
        draft: Boolean(p.draft),
        publishExclude: Boolean(p.publishExclude),
        diff: base
          ? `--- a/posts/${p.slug}/index.md\n+++ b/posts/${p.slug}/index.md\n@@ -1 +1 @@\n- ${base.title}\n+ ${p.title}`
          : `+++ b/posts/${p.slug}/index.md\n+ ${p.title}`,
      });
    } else if (p.draft) {
      changes.push({
        id: `post:${p.slug}`,
        kind: 'post',
        slug: p.slug,
        title: p.title,
        status: 'draft',
        file: `posts/${p.slug}/index.md`,
        draft: true,
        publishExclude: Boolean(p.publishExclude),
        diff: p.publishExclude ? '# Excluded from publishing (publishExclude: true)' : '# Ready to publish',
      });
    }
  }
  if (store.dirtyMeta) {
    changes.push({
      id: 'meta:collections',
      kind: 'data',
      slug: 'collections',
      title: 'Collections & Settings',
      status: 'modified',
      file: 'data/collections.json',
      draft: false,
      publishExclude: false,
      diff: '@@ in-memory preview update @@',
    });
  }
  return changes;
}

export function createPreviewRouter(initialStore = null) {
  const store = initialStore || createInitialPreviewStore();

  return async function handlePreviewRequest(urlPath, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const parsedUrl = new URL(urlPath, 'http://preview.local');
    const pathname = parsedUrl.pathname;
    let body = {};
    if (typeof options.body === 'string' && options.body.trim()) {
      try {
        body = JSON.parse(options.body);
      } catch {
        body = {};
      }
    } else if (options.body && typeof options.body === 'object') {
      body = options.body;
    }

    if (pathname === '/api/auth/check' && method === 'GET') {
      return { ok: true, authenticated: true, authRequired: false, previewMode: true };
    }

    if (pathname === '/api/status' && method === 'GET') {
      const changes = computeChanges(store);
      return {
        ok: true,
        previewMode: true,
        repoName: 'mizuki-preview-sandbox',
        branch: 'preview',
        postCount: store.posts.size,
        pendingChangeCount: changes.length,
        previewRunning: store.previewRunning,
        previewUrl: store.previewUrl,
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
        err.status = 404;
        throw err;
      }
      return { ok: true, post: clone(post) };
    }

    if (pathname === '/api/post' && method === 'POST') {
      const targetSlug = String(body.slug || body.newSlug || '').trim();
      if (!targetSlug) {
        const err = new Error('Missing slug');
        err.status = 400;
        throw err;
      }
      const prevSlug = String(body.prevSlug || '').trim();
      const existing = store.posts.get(prevSlug || targetSlug) || {
        slug: targetSlug,
        title: targetSlug,
        description: '',
        published: '2026-12-28',
        updated: '',
        category: 'notes',
        tags: [],
        draft: true,
        publishExclude: false,
        image: '',
        body: '',
        variants: {},
        sourceHash: 'preview-hash-new',
      };
      const updated = {
        ...existing,
        ...clone(body),
        slug: targetSlug,
        sourceHash: `preview-hash-${Date.now()}`,
      };
      delete updated.prevSlug;
      if (prevSlug && prevSlug !== targetSlug) {
        store.posts.delete(prevSlug);
      }
      store.posts.set(targetSlug, updated);
      return { ok: true, post: clone(updated), summary: summarizePost(updated) };
    }

    if (pathname === '/api/post' && method === 'DELETE') {
      const slug = parsedUrl.searchParams.get('slug') || body.slug || '';
      store.posts.delete(slug);
      store.baselineSnapshots.delete(slug);
      return { ok: true, deleted: slug };
    }

    if (pathname === '/api/data/projects') {
      if (method === 'GET') return { ok: true, items: clone(store.projects) };
      if (method === 'POST') {
        store.projects = Array.isArray(body.items) ? clone(body.items) : store.projects;
        store.dirtyMeta = true;
        return { ok: true, items: clone(store.projects) };
      }
    }

    if (pathname === '/api/data/diary') {
      if (method === 'GET') return { ok: true, items: clone(store.diary) };
      if (method === 'POST') {
        store.diary = Array.isArray(body.items) ? clone(body.items) : store.diary;
        store.dirtyMeta = true;
        return { ok: true, items: clone(store.diary) };
      }
    }

    if (pathname === '/api/data/friends') {
      if (method === 'GET') return { ok: true, items: clone(store.friends) };
      if (method === 'POST') {
        store.friends = Array.isArray(body.items) ? clone(body.items) : store.friends;
        store.dirtyMeta = true;
        return { ok: true, items: clone(store.friends) };
      }
    }

    if (pathname === '/api/artworks' && method === 'GET') {
      return { ok: true, artworks: clone(store.artworks) };
    }
    if (pathname === '/api/artworks' && method === 'POST') {
      const art = clone(body.artwork || body);
      const slug = String(art.slug || `artwork-${Date.now()}`);
      art.slug = slug;
      const idx = store.artworks.findIndex((a) => a.slug === slug);
      if (idx >= 0) store.artworks[idx] = art;
      else store.artworks.unshift(art);
      store.dirtyMeta = true;
      return { ok: true, artwork: clone(art) };
    }
    if (pathname.startsWith('/api/artworks/')) {
      const slug = decodeURIComponent(pathname.slice('/api/artworks/'.length));
      if (method === 'GET') {
        const found = store.artworks.find((a) => a.slug === slug);
        if (!found) {
          const err = new Error(`Artwork not found: ${slug}`);
          err.status = 404;
          throw err;
        }
        return { ok: true, artwork: clone(found) };
      }
      if (method === 'POST') {
        const art = { ...clone(body.artwork || body), slug };
        const idx = store.artworks.findIndex((a) => a.slug === slug);
        if (idx >= 0) store.artworks[idx] = art;
        else store.artworks.unshift(art);
        store.dirtyMeta = true;
        return { ok: true, artwork: clone(art) };
      }
      if (method === 'DELETE') {
        store.artworks = store.artworks.filter((a) => a.slug !== slug);
        store.dirtyMeta = true;
        return { ok: true, deleted: slug };
      }
    }

    if (pathname === '/api/about') {
      if (method === 'GET') return { ok: true, about: clone(store.about) };
      if (method === 'POST') {
        store.about = { ...store.about, ...clone(body) };
        store.dirtyMeta = true;
        return { ok: true, about: clone(store.about) };
      }
    }

    if (pathname === '/api/taxonomy') {
      if (method === 'GET') return { ok: true, taxonomy: clone(store.taxonomy) };
      if (method === 'POST') {
        const kind = body.kind === 'categories' ? 'categories' : body.kind === 'tags' ? 'tags' : '';
        if (kind && body.item?.key) {
          const list = store.taxonomy[kind];
          const idx = list.findIndex((x) => x.key === body.item.key);
          if (idx >= 0) list[idx] = { ...list[idx], ...clone(body.item) };
          else list.push(clone(body.item));
        } else if (body.taxonomy) {
          store.taxonomy = clone(body.taxonomy);
        }
        store.dirtyMeta = true;
        return { ok: true, taxonomy: clone(store.taxonomy) };
      }
    }

    if (pathname === '/api/settings') {
      if (method === 'GET') return { ok: true, settings: clone(store.settings) };
      if (method === 'POST') {
        store.settings = { ...store.settings, ...clone(body) };
        return { ok: true, settings: clone(store.settings) };
      }
    }
    if (pathname.startsWith('/api/settings/')) {
      return { ok: true, previewMode: true, message: 'Offline preview mode: simulated settings action succeeded.' };
    }

    if (pathname === '/api/changes' && method === 'GET') {
      const changes = computeChanges(store);
      return { ok: true, changes, previewMode: true };
    }

    if (pathname === '/api/pipeline/prepare' && method === 'POST') {
      const jobId = `preview-job-${store.jobSeq++}`;
      const job = { id: jobId, type: 'prepare', status: 'completed', progress: 100, logs: ['[preview] Prepared in memory.'] };
      store.jobs.set(jobId, job);
      return { ok: true, job, previewMode: true };
    }

    if (pathname === '/api/pipeline/publish' && method === 'POST') {
      const draftDecisions = body.draftDecisions || body.publishDecisions || {};
      const selectedSlugs = Array.isArray(body.selectedSlugs) ? body.selectedSlugs : null;
      const publishedSlugs = [];
      const skippedLockedSlugs = [];

      for (const p of store.posts.values()) {
        if (p.publishExclude) {
          skippedLockedSlugs.push(p.slug);
          continue;
        }
        if (selectedSlugs && !selectedSlugs.includes(p.slug)) continue;
        if (p.draft && draftDecisions[p.slug] === 'keep-draft') continue;
        if (p.draft && draftDecisions[p.slug] === 'publish') {
          p.draft = false;
        }
        store.baselineSnapshots.set(p.slug, {
          title: p.title,
          body: p.body,
          draft: p.draft,
          publishExclude: p.publishExclude,
        });
        publishedSlugs.push(p.slug);
      }
      store.dirtyMeta = false;
      store.publishedCount += publishedSlugs.length;
      return {
        ok: true,
        previewMode: true,
        publishedSlugs,
        skippedLockedSlugs,
        message: `Preview publish simulated (${publishedSlugs.length} published, ${skippedLockedSlugs.length} locked skipped).`,
      };
    }

    if (pathname === '/api/preview/start' && method === 'POST') {
      store.previewRunning = true;
      store.previewUrl = 'http://preview.local/sandbox';
      return { ok: true, previewRunning: true, previewUrl: store.previewUrl };
    }

    if (pathname === '/api/preview/stop' && method === 'POST') {
      store.previewRunning = false;
      store.previewUrl = '';
      return { ok: true, previewRunning: false, previewUrl: '' };
    }

    if (pathname === '/api/media/upload' && method === 'POST') {
      const name = String(body.fileName || body.name || 'sample-image.svg');
      return {
        ok: true,
        previewMode: true,
        url: makeThumbSvg(name, '#0f172a', '#cbd5e1'),
        fileName: name,
      };
    }

    if (pathname.startsWith('/api/jobs/')) {
      const jobId = decodeURIComponent(pathname.slice('/api/jobs/'.length));
      const job = store.jobs.get(jobId) || { id: jobId, status: 'completed', progress: 100, logs: [] };
      return { ok: true, job };
    }

    return { ok: true, previewMode: true, path: pathname };
  };
}

const defaultPreviewRouter = createPreviewRouter();

export async function handlePreviewFetch(urlPath, options = {}) {
  return defaultPreviewRouter(urlPath, options);
}
