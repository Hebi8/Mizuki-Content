# Studio v2 Architecture & Contracts

`studio/` is a single-user, local-first Node 22 ESM authoring workbench for `Hebi8/Mizuki-Content`. It stays completely outside `Mizuki`'s 4-folder `sync-content.js` whitelist (`posts/`, `spec/`, `data/`, `images/`).

## 1. Module Boundaries

- **`studio/server.mjs`**: HTTP server factory (`createStudioServer`), auth middleware, static/private media serving, REST routes, and graceful shutdown (`close()` aborts foreground SEO calls, shuts down background jobs, drains admitted mutations, and stops the Astro preview child).
- **`studio/lib/http-helpers.mjs`**: JSON responses, body limits (`8 MiB` JSON, `40 MiB` upload), `STUDIO_TOKEN` verification (Bearer / `X-Studio-Token` / `studio_token` cookie), strict `decodeHeaderValue()` (HTTP `400` on malformed percent-encoding), safe static serving, and unique ISO timestamp helper.
- **`studio/lib/pipeline-routes.mjs`**: `/api/pipeline/{prepare,translate-data,build,publish}` routes coordinated by `publishGuard`, plus `applyMediaReplacementsSafely()`.
- **`studio/lib/posts.mjs`** & **`studio/lib/taxonomy.mjs`**: Post group discovery/CRUD, YAML serialization, revision hashing, `withPostMutationLock`, atomic variant metadata sync with rollback, and dynamic `post-taxonomy.mjs` + `spec/about*.md` CRUD (re-exported from `posts.mjs`).
- **`studio/lib/media.mjs`** & **`studio/lib/artworks.mjs`**: Markdown image target extraction/rewriting, R2 deduplicated uploads, locked `data/image-previews.json` manifest updates, and gallery artwork CRUD with full `sharp` decode validation, SVG rejection, path traversal checks, and symlink rejection.
- **`studio/lib/changes.mjs`**: Item-level Git pre-publish diff engine (`/api/changes`).
- **`studio/lib/structured-data.mjs`**: Round-trip parsers/renderers for `data/diary.ts`, `data/projects.ts`, and `data/friends.ts` with translation preservation and explicit `null` clearing.
- **`studio/lib/settings.mjs`** & **`studio/lib/config.mjs`**: `.env` persistence with symmetric escaping, secret masking (`••••••••`), provider-scoped API keys/base URLs, model probing, S3 connectivity test, and safe Git repo sync.
- **`studio/lib/translator.mjs`**, **`studio/lib/jobs.mjs`**, **`studio/lib/mizuki-runner.mjs`**: Hash-incremental translation (Codex CLI / OpenAI / Anthropic / Gemini with truncation rejection), in-memory job queue, single-flight `PreviewServerManager` with port hot-restart, local build, Cloudflare Pages deploy, IndexNow, and Git archive runners.

## 2. HTTP `/api/*` Endpoint Catalog

| Method & Path | Purpose |
|---|---|
| `GET /api/auth/check` | Check auth status; sets `HttpOnly; SameSite=Strict` cookie when authenticated. |
| `GET /api/status` | Studio config summary, R2/translation/deploy status, preview status, directive catalog, taxonomy, recent jobs. |
| `GET /api/changes` | Item-level Git pre-publish diff report (`post:*`, `diary:*`, `project:*`, `artwork:*`). |
| `GET, POST /api/settings` | Read masked settings or persist `.env` updates (hot-restarts preview on launch config change). |
| `POST /api/settings/probe-models` | Probe available models for selected LLM backend without leaking other providers' keys. |
| `POST /api/settings/test-s3` | Verify S3/R2 connectivity. |
| `POST /api/settings/sync-repo` | Enqueue safe Git sync for `Mizuki` repository (rejects option-injection URLs). |
| `GET /api/posts`, `GET, POST, DELETE /api/post` | List, read, atomically save (with `expectedRevision` / `createOnly`), or delete post groups + variants. |
| `POST /api/post/variant` | Save a single locale variant with `STALE_TRANSLATION` and `VARIANT_REVISION_CONFLICT` checks. |
| `POST /api/post/generate-seo` | Foreground SEO description generation; aborts immediately on premature client disconnect. |
| `POST /api/directives/analyze`, `/apply` | Analyze Markdown for Mizuki directives and apply upgrade suggestions (ignores code fences). |
| `POST /api/taxonomy`, `/upsert`, `/delete` | Manage `data/post-taxonomy.mjs`; blocks deleting terms referenced by existing posts (`409`). |
| `GET /api/artworks`, `POST /api/artworks/{upload,replace,update,delete}` | Gallery artwork management synced with `gallery.json` (validates percent-encoded headers with `400`). |
| `POST /api/media/upload` | Upload/optimize pasted image (R2 or local fallback); rejects malformed `x-filename` (`400`). |
| `GET, POST /api/about` | Read/save `spec/about.md` and locale variants with revision conflict guards. |
| `GET, POST /api/data/{diary,projects,friends}` | Read/write structured TypeScript collections. |
| `POST /api/diary/quick`, `/delete` | Prepend (with unique ISO timestamp) or delete a single diary entry; optional auto-translate job. |
| `POST /api/preview/{start,stop,link}` | Start/stop local Astro preview or refresh content symlinks. |
| `POST /api/pipeline/prepare` | Sync media, optionally generate SEO summary, and translate post (guarded against active publish). |
| `POST /api/pipeline/translate-data` | Incremental translation for `diary`, `projects`, and `about` (guarded against active publish). |
| `POST /api/pipeline/build` | Local Astro static build verification job. |
| `POST /api/pipeline/publish` | Atomically locked publish pipeline: flip drafts → build → deploy → IndexNow (non-fatal) → Git archive. |
| `GET /api/jobs`, `GET /api/jobs/:id` | List or poll background jobs. |
| `GET /images/*`, `GET /artworks-media/*` | Authenticated private media preview routes with path traversal and symlink rejection. |

## 3. Reliability & Safety Contracts

### Atomic Multi-File & Variant Rollback
- `savePostSource()` serializes the source document and every existing language variant in memory first (even if `TRANSLATION_LANGS` restricts active languages), writes sequentially while recording rollback closures, and restores previous file contents in reverse order if any write fails.
- `POST /api/pipeline/publish` records each flipped post's `previousUpdatedDate` and `publishedSnapshotRevision`. If `buildRunner` or `deployRunner` throws (or server shuts down mid-build), flipped posts are rolled back to `draft: true`. Post-deploy `IndexNow` failures log warnings without rolling back the published site.

### Publish / Prepare Concurrency Guard (`publishGuard`)
- `POST /api/pipeline/publish` invokes `tryClaimPublish(jobTitle)` synchronously **before** `jobs.enqueue(...)`, rejecting concurrent publish requests with HTTP `409` (`PUBLISH_IN_PROGRESS`).
- Once claimed, all mutating endpoints (`withMutationSlot`) and `POST /api/pipeline/prepare` / `/api/pipeline/translate-data` return `409`. Queued `prepare`/`translate-data` jobs also re-check `assertNotPublishing()` inside their async callbacks before writing files.
- `publish` waits for already-admitted in-flight mutations (`waitForAdmittedMutationsToDrain()`) before reading files to build.

### `publishExclude` Draft Lock
- Any post with `publishExclude: true` is forced to `draft: true` on save even if `draft: false` is supplied.
- Normal posts omit the `publishExclude` YAML key to keep frontmatter clean.
- Batch publish skips slugs where `publishExclude: true` and returns them in `job.result.skippedExcludedSlugs`.

### Pre-Publish Git Diff Engine (`/api/changes`)
- Uses Git status including `--untracked-files=all` so nested draft slugs (`guides/foo`) are detected.
- Compares working tree against `HEAD` to surface:
  - Per-item `added` / `modified` / `deleted` records (`post:*`, `diary:*`, `project:*`, `artwork:*`).
  - Change-centered hunks (`buildLineDiff`) so EOF edits are never truncated by leading context.
  - Simultaneous source + variant hunks, with `jump.locale` set when only a variant changed (including `zh-tw` normalization).
  - `wasDraftInHead` and `publishExclude` flags on posts.
  - Clean committed drafts produce `0` spurious changes.

### Preview Contract (`?preview=1`)
- The Studio workbench supports isolated offline/preview rendering when opened with `?preview=1` alongside live local Astro preview embedding (`astro dev` serves `draft: true` posts immediately). Live preview startup is single-flight and hot-restarts cleanly when `previewPort` or launch settings change.
