# `studio/` — Local Authoring Workbench & Backend Contracts

Node 22 ESM HTTP server (`studio/server.mjs`), cohesive domain modules (`studio/lib/*.mjs`), and browser workbench (`studio/public/`). Read root [../FOCUS.md](../FOCUS.md) and [../AGENTS.md](../AGENTS.md) first, and open **[../docs/active/studio-architecture.md](../docs/active/studio-architecture.md)** before modifying routes, concurrency locks, or diff logic.

## 1. Mandatory Step-In Specification Routing

| Subsystem Area | Reference |
|---|---|
| `/api/*` endpoint catalog, atomic rollback, `publishExclude` draft lock, Git diff engine, `?preview=1` | [../docs/active/studio-architecture.md](../docs/active/studio-architecture.md) |
| Post frontmatter fields, taxonomy rules, Mizuki directive syntax | [../docs/WRITING_GUIDE.md](../docs/WRITING_GUIDE.md) |

## 2. Canonical Primitives Map (Reuse Before Inventing)

- **HTTP, Auth & Header Validation (`studio/lib/http-helpers.mjs`)**: `sendJson`, `readJsonBody`, `readRawBody`, `verifyStudioToken`, `buildAuthCookieHeader`, `decodeHeaderValue` (throws HTTP `400` on malformed percent-encoding — never swallow decode errors silently), `serveSafeStaticFile`, `ensureUniqueIsoTimestamp`.
- **Pipeline Orchestration (`studio/lib/pipeline-routes.mjs`)**: `handlePipelineRoute` (`/api/pipeline/{prepare,translate-data,build,publish}`) and `applyMediaReplacementsSafely`. All mutating pipeline jobs coordinate through `publishGuard` (`assertNotPublishing`, `tryClaimPublish`, `releasePublish`, `waitForAdmittedMutationsToDrain`).
- **Posts & Variants (`studio/lib/posts.mjs`)**: `withPostMutationLock`, `sanitizeSlugPath`, `normalizePostVariantKey`, `resolveSafePostPath`, `parsePostMarkdown`, `serializePostMarkdown`, `computeTranslatableSourceHash`, `computeRawDocumentRevision`, `listPostGroups`, `getPostGroup`, `savePostSource` (atomic multi-file rollback), `savePostVariant`, `deletePostGroup`. Re-exports taxonomy & About helpers from `taxonomy.mjs` for caller compatibility.
- **Taxonomy & About Specs (`studio/lib/taxonomy.mjs`)**: `loadDynamicTaxonomyModule`, `getAboutDocument`, `saveAboutDocument`, `getTaxonomyRegistry`, `addTaxonomyTerm`, `upsertTaxonomyTerm`, `deleteTaxonomyTerm`.
- **Media & Artworks (`studio/lib/media.mjs`, `studio/lib/artworks.mjs`)**: Image target extraction/rewriting, R2 deduplicated uploads, `data/image-previews.json` manifest locking, gallery artwork CRUD with traversal/symlink guards and full sharp decode verification.
- **Structured Data, Changes & Settings (`studio/lib/structured-data.mjs`, `studio/lib/changes.mjs`, `studio/lib/settings.mjs`)**: Round-trip TypeScript data parsers/renderers (`diary.ts`, `projects.ts`, `friends.ts`), item-level Git pre-publish diff engine (`/api/changes`), `.env` persistence with secret masking and provider-scoped keys.
- **Translation, Jobs & Preview (`studio/lib/translator.mjs`, `studio/lib/jobs.mjs`, `studio/lib/mizuki-runner.mjs`, `studio/lib/config.mjs`)**: Hash-incremental translation (Codex CLI / OpenAI / Anthropic / Gemini), `BackgroundJobManager`, `PreviewServerManager` (single-flight start + port hot-restart), and `loadStudioConfig`.
- **Frontend Workbench (`studio/public/`)**: Static SPA served by `studio/server.mjs` with zero build step (modular split tracked separately from backend Track 1).

## 3. Core Backend Invariants

- **Atomic Publish & Prepare Lock**: `POST /api/pipeline/publish` claims `publishGuard.tryClaimPublish()` synchronously **before** `jobs.enqueue(...)` so concurrent publish calls return `409`. `POST /api/pipeline/prepare` and `/api/pipeline/translate-data` re-check `assertNotPublishing()` before enqueue and inside async task callbacks before file writes.
- **Atomic Multi-File Variant Rollback**: `savePostSource` plans all variant writes in memory and rolls back source + variants on write failure; `publish` rolls back flipped `draft: false` posts on build/deploy failure (IndexNow warnings do not trigger rollback).
- **Strict Header & Path Safety**: Percent-encoded upload headers use `decodeHeaderValue()` (HTTP `400` on malformed encoding). Static/artwork routes reject path traversal and symlinks.
- **`publishExclude` Draft Lock**: Posts with `publishExclude: true` are forced to `draft: true`, omitted from normal frontmatter output when false, and skipped during batch publish.

## 4. Verification & Anti-Cement Testing

- Run `npm --prefix studio test` and `make check-test-health` before committing.
- Domain test suites under `studio/tests/`:
  - `test-helpers.mjs` — shared `createSandboxFixture`, `gitInitCommit`, `waitForJob`, `pickFreePort`.
  - `posts-directives.test.mjs` — config paths, directives, post rollback/deletion, translation freshness, `publishExclude`, `zh-tw` parity.
  - `media-artworks.test.mjs` — media rewriting, manifest concurrency, artwork CRUD/traversal/symlink guards, AVIF/PNG validation, malformed header `400` regression.
  - `settings-changes.test.mjs` — structured data round-trips, `.env` escapes & secret masking, auth, taxonomy delete guard, `/api/changes` diff engine, provider scoping, SEO abort.
  - `server-pipeline.test.mjs` — `PreviewServerManager` concurrency/hot-restart, HTTP API, atomic concurrent `publish`/`prepare` lock, shutdown drain, batch publish rollback.
- Never `readFileSync` scan `studio/lib/` or `studio/public/` source text in tests, and never add `Round*`/`Stage*` test names.
