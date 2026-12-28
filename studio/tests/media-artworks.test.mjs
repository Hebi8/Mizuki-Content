import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';

import {
  extractMarkdownImageTargets,
  readImagePreviewsManifest,
  rewriteMarkdownImageTargets,
  uploadMediaBuffer,
  upsertImagePreviewManifestEntry,
} from '../lib/media.mjs';
import { createStudioServer } from '../server.mjs';
import { createSandboxFixture } from './test-helpers.mjs';

test('handles # and apostrophes in filenames, nested bracket alt, inline code, escaped images, and data-src vs src', async () => {
  const fx = await createSandboxFixture();
  try {
    const manifestPath = path.join(fx.contentDir, 'data', 'image-previews.json');
    await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        upsertImagePreviewManifestEntry(manifestPath, `https://r2.dreaife.tokyo/img-${idx}.webp`, {
          src: `https://r2.dreaife.tokyo/previews/${idx}.jpg`,
          width: 800,
          height: 600,
        })
      )
    );
    const manifest = await readImagePreviewsManifest(manifestPath);
    assert.equal(Object.keys(manifest).length, 8);

    const pngBuf = await sharp({
      create: { width: 12, height: 12, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();
    const hashFileAsset = await uploadMediaBuffer(fx.config, {
      buffer: pngBuf,
      filename: "Tim's screenshot.1#abc.png",
      mimeType: 'image/png',
    });
    assert.match(hashFileAsset.url, /\.png$/);

    const md = [
      'Real local target: ![shot[1]](/images/posts/test.png "title")',
      'Escaped alt brackets: ![shot\\[2\\]](/images/posts/image(1).png)',
      'Inline code ignored: `![code](/images/posts/test.png)`',
      'Escaped bang ignored: \\![escaped](/images/posts/test.png)',
      'Unrelated remote URL: ![remote](https://other.example/images/posts/test.png)',
      '```markdown',
      '![fenced](/images/posts/test.png)',
      '```',
      `<img data-src="/images/posts/test.png" src="${hashFileAsset.url}" alt="html" />`,
    ].join('\n');

    const extracted = extractMarkdownImageTargets(md);
    assert.deepEqual(extracted, [
      '/images/posts/test.png',
      '/images/posts/image(1).png',
      'https://other.example/images/posts/test.png',
      hashFileAsset.url,
    ]);

    const replacements = new Map([
      ['/images/posts/test.png', 'https://r2.dreaife.tokyo/promoted-test.webp'],
      ['/images/posts/image(1).png', 'https://r2.dreaife.tokyo/promoted-paren.webp'],
      [hashFileAsset.url, 'https://r2.dreaife.tokyo/promoted-html.webp'],
    ]);
    const rewritten = rewriteMarkdownImageTargets(md, replacements);
    assert.ok(rewritten.includes('![shot[1]](https://r2.dreaife.tokyo/promoted-test.webp "title")'));
    assert.ok(rewritten.includes('![shot\\[2\\]](https://r2.dreaife.tokyo/promoted-paren.webp)'));
    assert.ok(rewritten.includes('`![code](/images/posts/test.png)`'));
    assert.ok(rewritten.includes('\\![escaped](/images/posts/test.png)'));
    assert.ok(rewritten.includes('![remote](https://other.example/images/posts/test.png)'));
    assert.ok(
      rewritten.includes(
        '<img data-src="/images/posts/test.png" src="https://r2.dreaife.tokyo/promoted-html.webp" alt="html" />'
      )
    );
  } finally {
    await fx.cleanup();
  }
});

test('manages Mizuki gallery artworks CRUD, gallery.json manifest sync, and blocks path traversal & symlinks', async () => {
  const fx = await createSandboxFixture();
  const app = createStudioServer(fx.config);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  try {
    const samplePng = await sharp({
      create: { width: 24, height: 16, channels: 3, background: { r: 60, g: 110, b: 180 } },
    })
      .png()
      .toBuffer();

    const upRes = await fetch(`${base}/api/artworks/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Filename': encodeURIComponent('corona study.png'),
        'X-Artwork-Title': encodeURIComponent('Corona Study'),
        'X-Published-At': '2026-09-08',
      },
      body: samplePng,
    });
    assert.equal(upRes.status, 200);
    const upJson = await upRes.json();
    assert.equal(upJson.artwork.file, '2026-09-08-corona-study.png');
    assert.equal(upJson.artwork.title, 'Corona Study');
    assert.equal(upJson.artwork.publishedAt, '2026-09-08');

    const mediaRes = await fetch(`${base}${upJson.artwork.previewUrl}`);
    assert.equal(mediaRes.status, 200);
    assert.equal(mediaRes.headers.get('content-type'), 'image/png');

    const travRes = await fetch(`${base}/artworks-media/..%2F..%2Fastro.config.mjs`);
    assert.ok(travRes.status === 400 || travRes.status === 403);

    const symTarget = path.join(fx.siteDir, 'astro.config.mjs');
    const symPath = path.join(fx.siteDir, 'public', 'images', 'artworks', '2026-09-09-evil.png');
    await fs.symlink(symTarget, symPath);
    const listAfterSym = await (await fetch(`${base}/api/artworks`)).json();
    assert.equal(
      listAfterSym.artworks.some((a) => a.file.includes('evil')),
      false
    );
    const symMediaRes = await fetch(`${base}/artworks-media/2026-09-09-evil.png`);
    assert.equal(symMediaRes.status, 400);
    await fs.unlink(symPath);

    const updRes = await fetch(`${base}/api/artworks/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file: '2026-09-08-corona-study.png',
        nextFile: '2026-09-10-corona-final.png',
        title: 'Corona Final',
        publishedAt: '2026-09-10',
        description: '光影定稿',
        hidden: true,
      }),
    });
    assert.equal(updRes.status, 200);
    const updJson = await updRes.json();
    assert.equal(updJson.artwork.file, '2026-09-10-corona-final.png');
    assert.equal(updJson.artwork.hidden, true);

    const manifestRaw = JSON.parse(
      await fs.readFile(
        path.join(fx.siteDir, 'public', 'images', 'artworks', 'gallery.json'),
        'utf8'
      )
    );
    assert.deepEqual(
      manifestRaw.artworks.map((a) => a.file),
      ['2026-09-10-corona-final.png']
    );

    const delRes = await fetch(`${base}/api/artworks/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: '2026-09-10-corona-final.png' }),
    });
    assert.equal(delRes.status, 200);
    const afterDel = await delRes.json();
    assert.equal(afterDel.artworks.length, 0);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});

test('enforces transactional artwork replacement, rejects thumbs/ rename, SVG uploads, and truncated PNG decode', async () => {
  const fx = await createSandboxFixture();
  const app = createStudioServer(fx.config);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const artDir = path.join(fx.siteDir, 'public', 'images', 'artworks');

  try {
    const pngA = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 80, b: 140 } },
    })
      .png()
      .toBuffer();
    const pngB = await sharp({
      create: { width: 20, height: 20, channels: 3, background: { r: 180, g: 90, b: 50 } },
    })
      .png()
      .toBuffer();

    const upA = await (
      await fetch(`${base}/api/artworks/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'image/png',
          'X-Filename': 'art-a.png',
          'X-Artwork-Title': 'Art A',
          'X-Published-At': '2026-10-01',
        },
        body: pngA,
      })
    ).json();
    const artFileA = upA.artwork.file;

    // Reject renaming artwork into excluded thumbs/ directory
    const badRename = await fetch(`${base}/api/artworks/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file: artFileA, nextFile: 'thumbs/2026-10-01-art-a.png' }),
    });
    assert.equal(badRename.status, 400);

    // Rich metadata survives replaceArtworkFile
    await fetch(`${base}/api/artworks/update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file: artFileA,
        title: 'Art A Curated',
        alt: 'Custom Alt Text',
        description: 'Preserved description across image replacement',
        hidden: true,
        publishedAt: '2026-10-01',
      }),
    });
    const repRes = await fetch(`${base}/api/artworks/replace`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Target-File': encodeURIComponent(artFileA),
        'X-Filename': 'art-a-v2.png',
      },
      body: pngB,
    });
    assert.equal(repRes.status, 200);
    const repArt = (await repRes.json()).artwork;
    assert.equal(repArt.hidden, true);
    assert.equal(repArt.alt, 'Custom Alt Text');
    assert.equal(repArt.description, 'Preserved description across image replacement');

    // SVG upload/replace is rejected with 400 without corrupting existing PNG
    const svgBuf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');
    const svgRep = await fetch(`${base}/api/artworks/replace`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/svg+xml',
        'X-Target-File': encodeURIComponent(repArt.file),
        'X-Filename': 'vector.svg',
      },
      body: svgBuf,
    });
    assert.equal(svgRep.status, 400);
    assert.deepEqual(await fs.readFile(path.join(artDir, repArt.file)), pngB);

    // Valid AVIF upload succeeds (.avif), while truncated PNG fails full decode (400) without removing original
    const avifBuf = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 60, g: 120, b: 200 } },
    })
      .avif({ quality: 65 })
      .toBuffer();
    const avifUpRes = await fetch(`${base}/api/artworks/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/avif',
        'X-Filename': 'skyline.avif',
        'X-Published-At': '2026-05-01',
      },
      body: avifBuf,
    });
    assert.equal(avifUpRes.status, 200);
    const avifArt = (await avifUpRes.json()).artwork;
    assert.match(avifArt.file, /\.avif$/);

    const validPng = await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 10, g: 90, b: 40, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const truncatedPng = validPng.subarray(0, Math.max(33, validPng.length - 18));
    const badPngRep = await fetch(`${base}/api/artworks/replace`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Target-File': encodeURIComponent(avifArt.file),
        'X-Filename': 'corrupt.png',
      },
      body: truncatedPng,
    });
    assert.equal(badPngRep.status, 400);
    assert.deepEqual(await fs.readFile(path.join(artDir, avifArt.file)), avifBuf);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});

test('rejects malformed percent-encoded upload headers with HTTP 400', async () => {
  const fx = await createSandboxFixture();
  const app = createStudioServer(fx.config);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const validPng = await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } },
  })
    .png()
    .toBuffer();

  try {
    const badTitle = await fetch(`${base}/api/artworks/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Filename': 'valid.png',
        'X-Artwork-Title': '%E0%A4%A',
      },
      body: validPng,
    });
    assert.equal(badTitle.status, 400);
    assert.match((await badTitle.json()).error, /x-artwork-title/i);

    const badTarget = await fetch(`${base}/api/artworks/replace`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Target-File': '%ZZ',
        'X-Filename': 'valid.png',
      },
      body: validPng,
    });
    assert.equal(badTarget.status, 400);
    assert.match((await badTarget.json()).error, /x-target-file/i);

    const badMediaFilename = await fetch(`${base}/api/media/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-Filename': '%E0%A4%A',
      },
      body: validPng,
    });
    assert.equal(badMediaFilename.status, 400);
    assert.match((await badMediaFilename.json()).error, /x-filename/i);
  } finally {
    await app.close();
    await fx.cleanup();
  }
});
