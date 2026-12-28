import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

import {
  buildWysDomFromMarkdown,
  serializeWysSurfaceElement,
} from '../public/modules/wys-codec.js';
import { createPreviewRouter } from '../public/modules/preview.js';
import { applyServerTaxonomy } from '../public/modules/persistence.js';
import { state } from '../public/modules/state.js';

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

test('Review Fix 3: inserting a paragraph above block 0 never concatenates without blank line', () => {
  const displacedHeading = {
    tagName: 'H1',
    dataset: { origMd: '# Title', sepBefore: '' },
    childNodes: [],
  };
  const newIntro = {
    tagName: 'P',
    dataset: { wysEdited: '1' },
    childNodes: [{ nodeType: 3, nodeValue: 'Intro' }],
  };
  assert.equal(
    serializeWysSurfaceElement({ children: [newIntro, displacedHeading] }),
    'Intro\n\n# Title'
  );
});

test('Fix 4: empty heading parses as editable h1 and round-trips cleanly', () => {
  const html = buildWysDomFromMarkdown('# ');
  assert.match(html, /^<h1\b[^>]*\bcontenteditable="true"/);
  const roundTripped = serializeWysSurfaceElement(parseTopLevelBlocks(html));
  assert.equal(roundTripped, '# ');
});

test('?preview=1 mock router matches server contracts, options.json, and publishExclude: true', async () => {
  const api = createPreviewRouter();

  const auth = await api('/api/auth/check');
  assert.equal(auth.ok, true);
  assert.equal(auth.previewMode, true);

  const statusRes = await api('/api/status');
  assert.equal(statusRes.ok, true);
  assert.ok(statusRes.taxonomy?.categories?.engineering?.labels?.zh_CN);
  assert.equal(typeof statusRes.preview?.running, 'boolean');

  // Verify applyServerTaxonomy accepts statusRes.taxonomy cleanly
  applyServerTaxonomy(statusRes.taxonomy);
  assert.ok(state.categories.engineering);
  assert.ok(state.tags.markdown);

  const postsRes = await api('/api/posts');
  assert.ok(postsRes.posts.some((p) => p.slug === 'private-scratchpad-locked' && p.publishExclude));

  const artRes = await api('/api/artworks');
  assert.ok(artRes.artworks[0]?.file);

  const friendsRes = await api('/api/data/friends');
  assert.equal(typeof friendsRes.items[0]?.id, 'number');

  // apiFetch-style { json: ... } infers POST automatically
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
  assert.equal(saved.post.frontmatter.title, 'Sandbox Test Post');

  const fetched = await api('/api/post?slug=sandbox-test-post');
  assert.equal(fetched.post.frontmatter.title, 'Sandbox Test Post');

  const changesRes = await api('/api/changes');
  assert.ok(changesRes.changes.some((c) => c.slug === 'sandbox-test-post'));
  assert.equal(typeof changesRes.counts?.all, 'number');
  assert.equal(changesRes.counts.all, changesRes.changes.length);

  // Prepare job reports status: 'succeeded' with title & logs
  const prepRes = await api('/api/pipeline/prepare', { json: { slugs: ['sandbox-test-post'] } });
  assert.equal(prepRes.job.status, 'succeeded');
  assert.ok(prepRes.job.title);
  assert.ok(Array.isArray(prepRes.job.logs));

  // Publish must skip locked draft (publishExclude: true)
  const pubRes = await api('/api/pipeline/publish', {
    json: {
      selectedSlugs: ['sandbox-test-post', 'private-scratchpad-locked', 'field-notes-draft'],
      draftDecisions: {
        'private-scratchpad-locked': 'publish',
        'field-notes-draft': 'publish',
      },
    },
  });
  assert.ok(pubRes.publishedSlugs.includes('sandbox-test-post'));
  assert.ok(pubRes.publishedSlugs.includes('field-notes-draft'));
  assert.ok(!pubRes.publishedSlugs.includes('private-scratchpad-locked'));
  assert.ok(pubRes.skippedLockedSlugs.includes('private-scratchpad-locked'));

  const lockedAfter = await api('/api/post?slug=private-scratchpad-locked');
  assert.equal(lockedAfter.post.frontmatter.draft, true);
  assert.equal(lockedAfter.post.frontmatter.publishExclude, true);

  // Preview server start/stop returns { preview: { running, url } }
  const startRes = await api('/api/preview/start', { method: 'POST' });
  assert.equal(startRes.preview.running, true);
  const stopRes = await api('/api/preview/stop', { method: 'POST' });
  assert.equal(stopRes.preview.running, false);

  const probeRes = await api('/api/settings/probe-models', { json: { llmBackend: 'openai-api' } });
  assert.ok(Array.isArray(probeRes.models) && probeRes.models.length > 0);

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
