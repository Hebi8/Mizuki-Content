import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import {
  buildWysDomFromMarkdown,
  renderInlineToWysHtml,
  serializeInlineNode,
  serializeWysSurfaceElement,
} from '../public/modules/wys-codec.js';
import { createPreviewRouter } from '../public/modules/preview.js';
import { applyServerTaxonomy } from '../public/modules/persistence.js';
import { getBrowserStorage, state } from '../public/modules/state.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STUDIO_ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(STUDIO_ROOT, 'public');
const MODULES_DIR = path.join(PUBLIC_DIR, 'modules');
const REPO_ROOT = path.resolve(STUDIO_ROOT, '..');
const POSTS_DIR = path.join(REPO_ROOT, 'posts');

function decodeHtmlAttr(val) {
  return String(val || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function kebabToCamel(s) {
  return s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function parseTopLevelBlocks(html) {
  const children = [];
  const tagRe = /<\s*(\/)?\s*([a-zA-Z0-9-]+)((?:\s+[^<>]*?)?)(\/?)>/g;
  const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link']);
  let depth = 0;
  let current = null;
  let match;

  while ((match = tagRe.exec(html)) !== null) {
    const isClose = Boolean(match[1]);
    const tag = match[2].toLowerCase();
    const rawAttrs = match[3] || '';
    const isSelfClose = Boolean(match[4]) || VOID_TAGS.has(tag);

    if (depth === 0 && !isClose) {
      const dataset = {};
      const attrRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
      let am;
      while ((am = attrRe.exec(rawAttrs)) !== null) {
        if (am[1].startsWith('data-')) {
          dataset[kebabToCamel(am[1].slice(5))] = decodeHtmlAttr(am[2] ?? '');
        }
      }
      current = {
        tagName: tag.toUpperCase(),
        dataset,
        childNodes: [],
        querySelector: () => null,
        querySelectorAll: () => [],
      };
      if (isSelfClose) {
        children.push(current);
        current = null;
      } else {
        depth = 1;
      }
    } else if (!isClose && !isSelfClose) {
      depth += 1;
    } else if (isClose) {
      depth -= 1;
      if (depth === 0 && current) {
        children.push(current);
        current = null;
      }
    }
  }
  return { children };
}

function stripFrontmatter(raw) {
  const m = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
  return m ? raw.slice(m[0].length) : raw;
}

async function collectMarkdownFiles(dir) {
  const out = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...(await collectMarkdownFiles(full)));
    } else if (ent.isFile() && ent.name.endsWith('.md')) {
      out.push(full);
    }
  }
  return out;
}

test('all studio/public JS files pass node --check and stay <= 1,200 LOC', async () => {
  const modFiles = (await fs.readdir(MODULES_DIR))
    .filter((f) => f.endsWith('.js'))
    .map((f) => path.join(MODULES_DIR, f));
  const allJs = [path.join(PUBLIC_DIR, 'app.js'), ...modFiles];
  assert.ok(allJs.length >= 10, `expected >= 10 ES module files, got ${allJs.length}`);

  for (const filePath of allJs) {
    await execFileAsync(process.execPath, ['--check', filePath]);
    const { stdout } = await execFileAsync('wc', ['-l', filePath]);
    const lines = Number(stdout.trim().split(/\s+/)[0]);
    assert.ok(
      lines <= 1200,
      `${path.relative(STUDIO_ROOT, filePath)} exceeds 1,200 LOC (${lines} lines)`
    );
  }
});

test('WYSIWYG codec round-trips real posts/**/*.md losslessly', async () => {
  const mdFiles = await collectMarkdownFiles(POSTS_DIR);
  assert.ok(mdFiles.length >= 50, `expected real posts corpus, found ${mdFiles.length}`);

  let checked = 0;
  for (const filePath of mdFiles) {
    const raw = await fs.readFile(filePath, 'utf-8');
    const body = stripFrontmatter(raw);
    const html = buildWysDomFromMarkdown(body);
    const surface = parseTopLevelBlocks(html);
    const roundTripped = serializeWysSurfaceElement(surface);
    assert.equal(
      roundTripped,
      body,
      `Round-trip mismatch in ${path.relative(REPO_ROOT, filePath)}`
    );
    checked += 1;
  }
  assert.ok(checked >= 50);
});

test('Fix 1: inline math at end of paragraph does NOT spawn data-wys-tail="1"', () => {
  const htmlInlineMath = buildWysDomFromMarkdown('Hello world $x + 1$');
  assert.ok(!htmlInlineMath.includes('data-wys-tail="1"'));

  const htmlInlineMathWithPeriod = buildWysDomFromMarkdown('Compute $E = mc^2$.');
  assert.ok(!htmlInlineMathWithPeriod.includes('data-wys-tail="1"'));

  assert.ok(buildWysDomFromMarkdown('::github{repo="example/demo"}').includes('data-wys-tail="1"'));
  assert.ok(buildWysDomFromMarkdown('$$\nx^2 + 1\n$$').includes('data-wys-tail="1"'));
  assert.ok(buildWysDomFromMarkdown('```js\nconsole.log(1);\n```').includes('data-wys-tail="1"'));
  assert.ok(buildWysDomFromMarkdown(':::tip\nNote\n:::').includes('data-wys-tail="1"'));
});

test('Fix 3: serializeWysSurfaceElement does not leak trailingWs from earlier blocks', () => {
  const surface = {
    children: [
      { tagName: 'P', dataset: { origMd: 'First', sepBefore: '', trailingWs: '\n\n' }, childNodes: [] },
      { tagName: 'P', dataset: { origMd: 'Second', sepBefore: '\n\n' }, childNodes: [] },
    ],
  };
  assert.equal(serializeWysSurfaceElement(surface), 'First\n\nSecond');

  const surfaceWithTailWs = {
    children: [
      { tagName: 'P', dataset: { origMd: 'First', sepBefore: '' }, childNodes: [] },
      { tagName: 'P', dataset: { origMd: 'Second', sepBefore: '\n\n', trailingWs: '\n' }, childNodes: [] },
    ],
  };
  assert.equal(serializeWysSurfaceElement(surfaceWithTailWs), 'First\n\nSecond\n');
});

test('Empty paragraph inserted above block 0 keeps Markdown byte-identical until typed into', () => {
  const cardMd = '::github{repo="example/demo"}';
  const parsed = parseTopLevelBlocks(buildWysDomFromMarkdown(cardMd));
  const emptyAbove = {
    tagName: 'P',
    dataset: { wysEdited: '1' },
    childNodes: [],
    querySelector: () => null,
    querySelectorAll: () => [],
  };

  // While the leading paragraph is still empty, serialization omits it and MUST NOT prepend \n\n
  assert.equal(
    serializeWysSurfaceElement({ children: [emptyAbove, ...parsed.children] }),
    cardMd
  );

  // Once the user types into the leading paragraph, the displaced block receives \n\n cleanly
  const typedAbove = {
    tagName: 'P',
    dataset: { wysEdited: '1' },
    childNodes: [{ nodeType: 3, nodeValue: 'Intro' }],
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  assert.equal(
    serializeWysSurfaceElement({ children: [typedAbove, ...parsed.children] }),
    `Intro\n\n${cardMd}`
  );
});

test('Fix 4: empty heading parses as editable h1 and round-trips cleanly', () => {
  const html = buildWysDomFromMarkdown('# ');
  assert.match(html, /^<h1\b[^>]*\bcontenteditable="true"/);
  const roundTripped = serializeWysSurfaceElement(parseTopLevelBlocks(html));
  assert.equal(roundTripped, '# ');
});

test('?preview=1 router honors real workbench change records, publish payloads, and mutation contracts', async () => {
  const api = createPreviewRouter();

  const auth = await api('/api/auth/check');
  assert.equal(auth.ok, true);
  assert.equal(auth.previewMode, true);

  const statusRes = await api('/api/status');
  assert.equal(statusRes.ok, true);
  assert.ok(statusRes.taxonomy?.categories?.engineering?.labels?.zh_CN);
  assert.equal(typeof statusRes.preview?.running, 'boolean');

  applyServerTaxonomy(statusRes.taxonomy);
  assert.ok(state.categories.engineering);
  assert.ok(state.tags.markdown);

  // 1. Taxonomy upsert & delete (matches events-click.js & widgets.js)
  const upTax = await api('/api/taxonomy/upsert', {
    json: { kind: 'tags', key: 'orbit-flow', zh_CN: '轨道治理', en: 'Orbit Flow', ja: 'オービット' },
  });
  applyServerTaxonomy(upTax.taxonomy);
  assert.equal(state.tags['orbit-flow']?.zh, '轨道治理');
  assert.ok(state.categories.engineering, 'taxonomy upsert must preserve existing categories');

  const delTax = await api('/api/taxonomy/delete', {
    json: { kind: 'tags', key: 'orbit-flow' },
  });
  applyServerTaxonomy(delTax.taxonomy);
  assert.equal(state.tags['orbit-flow'], undefined);
  assert.ok(state.tags.markdown, 'taxonomy delete must preserve remaining tags');

  // 2. Post save + real /api/post/variant save (matches persistence.js:310-324)
  const saved = await api('/api/post', {
    json: {
      slug: 'sandbox-test-post',
      frontmatter: {
        title: 'Sandbox Test Post',
        draft: false,
        publishExclude: false,
      },
      body: '# Hello Preview',
    },
  });
  assert.equal(saved.ok, true);
  assert.ok(saved.post.revision);

  const varRes = await api('/api/post/variant', {
    json: {
      slug: 'sandbox-test-post',
      lang: 'en',
      title: 'Sandbox Test Post (EN)',
      description: 'English summary',
      body: '# Hello Preview in English',
      expectedVariantRevision: '',
    },
  });
  assert.ok(varRes.post, '/api/post/variant must return { post }');
  assert.equal(varRes.post.variants.en.frontmatter.title, 'Sandbox Test Post (EN)');
  assert.equal(varRes.post.variants.en.body, '# Hello Preview in English');
  assert.equal(varRes.post.variants.en.exists, true);

  // 3. Artwork upload, update, replace, and delete (matches persistence.js:519 & events-click.js:376,489,893)
  const artInit = await api('/api/artworks');
  assert.equal(artInit.artworks.length, 1);
  assert.ok(artInit.artworks[0].previewUrl);

  const artUp = await api('/api/artworks/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'image/png',
      'X-Filename': encodeURIComponent('night-sketch.png'),
      'X-Published-At': '2026-12-28',
    },
    body: 'binary-stub',
  });
  assert.equal(artUp.artwork.file, 'night-sketch.png');
  assert.equal(artUp.artworks.length, 2);

  const artUpdated = await api('/api/artworks/update', {
    json: {
      file: 'night-sketch.png',
      nextFile: '2026-12-28-night-sketch.png',
      title: 'Night Sketch',
      alt: 'Night Sketch Alt',
      publishedAt: '2026-12-28',
      description: 'Updated description',
      hidden: true,
    },
  });
  assert.equal(artUpdated.artwork.file, '2026-12-28-night-sketch.png');
  assert.equal(artUpdated.artwork.title, 'Night Sketch');
  assert.equal(artUpdated.artworks.length, 2);
  assert.equal(artUpdated.artworks.some((a) => a.file === 'update.md'), false);

  const artDeleted = await api('/api/artworks/delete', {
    json: { file: '2026-12-28-night-sketch.png' },
  });
  assert.equal(artDeleted.artworks.length, 1);

  // 4. About & Media upload contracts (matches workspace.js:43, persistence.js:689, api.js:121)
  const aboutGet = await api('/api/about');
  assert.ok(aboutGet.about.body.includes('About'));
  const aboutSaved = await api('/api/about', {
    json: {
      body: '# Updated About ZH',
      variants: { en: '# Updated About EN', ja: '' },
    },
  });
  assert.equal(aboutSaved.about.body, '# Updated About ZH');
  assert.equal(aboutSaved.about.variants.en.body, '# Updated About EN');

  const mediaUp = await api('/api/media/upload', {
    method: 'POST',
    headers: { 'X-Filename': 'diagram.png', 'X-Scope': 'posts' },
    body: 'img',
  });
  assert.ok(mediaUp.asset?.url?.startsWith('data:image/svg+xml'));

  // 5. Changes report & real client confirm-publish payload (matches views-posts.js:564 & events-click.js:135-146)
  const changesRes = await api('/api/changes');
  const unlockedDraftChange = changesRes.changes.find((c) => c.slug === 'field-notes-draft');
  const lockedDraftChange = changesRes.changes.find((c) => c.slug === 'private-scratchpad-locked');
  assert.ok(unlockedDraftChange);
  assert.equal(unlockedDraftChange.key, 'post:field-notes-draft');
  assert.equal(unlockedDraftChange.isDraft, true);
  assert.equal(unlockedDraftChange.publishExclude, false);
  assert.ok(Array.isArray(unlockedDraftChange.diffLines));

  assert.ok(lockedDraftChange);
  assert.equal(lockedDraftChange.isDraft, true);
  assert.equal(lockedDraftChange.publishExclude, true);

  // Exact selection logic from events-click.js:135-143
  const selectedDraftSlugs = changesRes.changes
    .filter((c) => c.kind === 'post' && c.status !== 'deleted' && c.isDraft && !c.publishExclude)
    .map((c) => c.slug);
  assert.deepEqual(selectedDraftSlugs, ['field-notes-draft']);

  const pubRes = await api('/api/pipeline/publish', {
    json: {
      slugs: [...selectedDraftSlugs, 'private-scratchpad-locked'],
      flipDrafts: selectedDraftSlugs.length > 0,
    },
  });
  assert.ok(pubRes.job?.id, '/api/pipeline/publish must return { job } for watchBackgroundJob');
  const polledJob = await api(`/api/jobs/${encodeURIComponent(pubRes.job.id)}`);
  assert.equal(polledJob.job.status, 'succeeded');

  const unlockedAfter = await api('/api/post?slug=field-notes-draft');
  assert.equal(unlockedAfter.post.frontmatter.draft, false, 'selected unlocked draft must flip to published');

  const lockedAfter = await api('/api/post?slug=private-scratchpad-locked');
  assert.equal(lockedAfter.post.frontmatter.draft, true, 'publishExclude: true draft must stay draft');
  assert.equal(lockedAfter.post.frontmatter.publishExclude, true);

  const delRes = await api('/api/post?slug=sandbox-test-post', { method: 'DELETE' });
  assert.equal(delRes.ok, true);
  await assert.rejects(() => api('/api/post?slug=sandbox-test-post'));
});

test('apiFetch routes ?preview=1 in memory and never touches real localStorage token', async () => {
  const prevWindow = globalThis.window;
  const prevLocalStorage = globalThis.localStorage;
  const prevFetch = globalThis.fetch;
  const prevDocument = globalThis.document;

  const lsWrites = [];
  globalThis.window = { location: { search: '?preview=1' } };
  globalThis.localStorage = {
    getItem: () => 'real-token-must-not-be-used',
    setItem: (k, v) => lsWrites.push({ op: 'set', k, v }),
    removeItem: (k) => lsWrites.push({ op: 'remove', k }),
  };
  globalThis.fetch = async () => {
    throw new Error('Network fetch MUST NOT be called in ?preview=1 mode');
  };
  globalThis.document = {
    documentElement: { setAttribute: () => {} },
    getElementById: () => null,
    querySelectorAll: () => [],
  };

  try {
    const { apiFetch } = await import('../public/modules/api.js');
    const status = await apiFetch('/api/status');
    assert.equal(status.previewMode, true);

    const { flushSettingsSave } = await import('../public/modules/persistence.js');
    state.settings.studioToken = 'preview-only-token';
    await flushSettingsSave();
    assert.equal(
      lsWrites.some((w) => w.k === 'mizuki_studio_token'),
      false,
      'preview mode must never write mizuki_studio_token to localStorage'
    );
  } finally {
    globalThis.window = prevWindow;
    globalThis.localStorage = prevLocalStorage;
    globalThis.fetch = prevFetch;
    globalThis.document = prevDocument;
  }
});

function parseHtmlTree(html) {
  const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link']);
  const root = {
    nodeType: 1,
    tagName: 'DIV',
    dataset: {},
    attrs: {},
    childNodes: [],
    get children() {
      return this.childNodes.filter((n) => n.nodeType === 1);
    },
    get textContent() {
      return this.childNodes.map((n) => (n.nodeType === 3 ? n.nodeValue : n.textContent)).join('');
    },
    getAttribute(name) {
      return this.attrs[name] ?? null;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const stack = [root];
  const tokenRe = /<\s*(\/)?\s*([a-zA-Z0-9-]+)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g;
  let match;

  while ((match = tokenRe.exec(html)) !== null) {
    const parent = stack[stack.length - 1];
    if (match[5] !== undefined) {
      parent.childNodes.push({ nodeType: 3, nodeValue: decodeHtmlAttr(match[5]) });
      continue;
    }
    const isClose = Boolean(match[1]);
    const tag = match[2].toLowerCase();
    const rawAttrs = match[3] || '';
    const isSelfClose = Boolean(match[4]) || VOID_TAGS.has(tag);

    if (isClose) {
      if (stack.length > 1) stack.pop();
      continue;
    }

    const dataset = {};
    const attrs = {};
    const attrRe = /([a-zA-Z0-9_-]+)(?:="([^"]*)")?/g;
    let am;
    while ((am = attrRe.exec(rawAttrs)) !== null) {
      const val = decodeHtmlAttr(am[2] ?? '');
      attrs[am[1]] = val;
      if (am[1].startsWith('data-')) {
        dataset[kebabToCamel(am[1].slice(5))] = val;
      }
    }
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      dataset,
      attrs,
      childNodes: [],
      get children() {
        return this.childNodes.filter((n) => n.nodeType === 1);
      },
      get textContent() {
        return this.childNodes.map((n) => (n.nodeType === 3 ? n.nodeValue : n.textContent)).join('');
      },
      getAttribute(name) {
        return this.attrs[name] ?? null;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    parent.childNodes.push(node);
    if (!isSelfClose) {
      stack.push(node);
    }
  }
  return root;
}

test('WYSIWYG link inline nodes preserve math, code, and emphasis across edited paragraph round-trips', () => {
  const cases = [
    '[$x^2$](https://example.org)',
    '[`a`](https://example.org)',
    '[**bold** *em* ~~del~~](https://example.org)',
    'Read [See **bold**, *em*, ~~del~~, `fn()`, and $E = mc^2$](https://example.org/a_b*c) plus [$x^2$](https://example.org/math) and [`a`](https://example.org/code).',
  ];

  for (const md of cases) {
    const inlineHtml = renderInlineToWysHtml(md);
    const inlineRoot = parseHtmlTree(inlineHtml);
    assert.equal(serializeInlineNode(inlineRoot), md);

    const surfaceHtml = buildWysDomFromMarkdown(md);
    const surface = parseHtmlTree(surfaceHtml);
    assert.equal(surface.children.length, 1);
    surface.children[0].dataset.wysEdited = '1';
    assert.equal(serializeWysSurfaceElement(surface), md);
  }

  const formattedLinkHtml = renderInlineToWysHtml('[**bold** ~~del~~ *em*](https://example.org)');
  assert.match(formattedLinkHtml, /<a\b[^>]*data-wys-node="link"[^>]*><strong>bold<\/strong> <del>del<\/del> <em>em<\/em><\/a>/);
});

test('getBrowserStorage guards Node 22.4+/25 environments without window or functional Storage methods', () => {
  const prevWindow = globalThis.window;
  const prevLocalStorage = globalThis.localStorage;
  try {
    globalThis.window = undefined;
    assert.equal(getBrowserStorage(), null);

    globalThis.window = {};
    globalThis.localStorage = {};
    assert.equal(getBrowserStorage(), null);

    const validStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    globalThis.localStorage = validStorage;
    assert.equal(getBrowserStorage(), validStorage);
  } finally {
    globalThis.window = prevWindow;
    globalThis.localStorage = prevLocalStorage;
  }
});

test('offline ?preview=1 preview step marks simulated preview ready without opening localhost', async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevFetch = globalThis.fetch;

  let clickHandler = null;
  let openedUrl = null;
  const fakeButton = {
    dataset: { action: 'run-step', step: 'preview' },
    closest(sel) {
      return sel.includes('button') || sel.includes('data-action') ? this : null;
    },
  };
  globalThis.window = {
    location: { search: '?preview=1', protocol: 'http:', hostname: '127.0.0.1' },
    open(url) {
      openedUrl = url;
    },
  };
  globalThis.document = {
    documentElement: { setAttribute: () => {} },
    getElementById: () => null,
    querySelectorAll: () => [],
    addEventListener(type, fn) {
      if (type === 'click') clickHandler = fn;
    },
  };
  globalThis.fetch = async () => {
    throw new Error('Network fetch MUST NOT be called in ?preview=1 mode');
  };

  try {
    await import('../public/modules/events-click.js');
    assert.equal(typeof clickHandler, 'function');
    state.logs = [];
    state.previewStatus = { running: false, port: 4321 };
    await clickHandler({ target: fakeButton, preventDefault() {} });
    assert.equal(openedUrl, null, 'window.open must not be called in ?preview=1 mode');
    assert.equal(state.previewStatus.running, true);
    assert.ok(
      state.logs.some((line) => line.includes('离线预览模式已模拟就绪（未连接本地 Astro 端口）')),
      'expected offline preview log message'
    );
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.fetch = prevFetch;
  }
});
