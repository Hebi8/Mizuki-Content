# Mizuki-Content · Active Focus & Priority Steering

Content source-of-truth repository (`Hebi8/Mizuki-Content`, default branch `master`) paired with the local-first **`studio/` v2 authoring workbench** for `Hebi8/Mizuki` (Astro static site published to `dreaife.tokyo`).

## `Now` — Studio v2 Lossless Local Authoring Workbench (Primary Focus)

- **Lossless local authoring (`studio/`)**: Edit multilingual posts (`.md`, `.en.md`, `.ja.md`, `.zh-tw.md`), `About` specs, gallery artworks, and structured data (`diary.ts`, `projects.ts`, `friends.ts`, `post-taxonomy.mjs`) with atomic multi-file variant rollback and `publishExclude` draft locking.
- **Media & incremental LLM translation**: Deduplicate and upload images to Cloudflare R2 (updating `data/image-previews.json`, falling back locally to `images/` when R2 is disabled), and run source-hash incremental translation via Codex CLI or OpenAI/Anthropic/Gemini HTTP backends while preserving manual SEO descriptions and inline locale edits.
- **Local Astro preview → Cloudflare Pages direct publish + Git archive**: Preview live `CN`/`EN`/`JP` renders via local `astro dev`, validate changes through the item-level Git diff engine (`/api/changes`), build `dist` locally, deploy directly via `wrangler pages deploy dist`, and archive content changes to GitHub without triggering redundant remote site builds.

## `Keep` — Preserved Seams (Maintain, Do Not Over-Engineer)

- **4-folder `sync-content.js` whitelist seam**: Only `posts/`, `spec/`, `data/`, and `images/` are synced into `Mizuki`. Keep `studio/`, `docs/`, `scripts/`, and governance files strictly outside that seam so the workbench has zero build intrusion on the Astro site.
- **Single-user local server simplicity**: Keep `studio/server.mjs` lightweight with zero database, optional `STUDIO_TOKEN` auth (Bearer / header / HttpOnly cookie), and cohesive pure-JS/ESM modules under `studio/lib/` (`<= 1,200` LOC each) without introducing multi-tenant auth or heavy runtime frameworks.
- **Manual fallback trigger**: Keep `.github/workflows/trigger-build.yml` (`workflow_dispatch`) as an emergency manual fallback when publishing without a local environment.

## `Parked` — Frozen / Retired Reserves

- **Retired Notion sync pipelines**: Legacy Notion import scripts and automated remote sync workflows are retired; `.github/notion-data-translation-cache.json` remains frozen as read-only historical translation seed data.
- **Heavy remote self-hosted CI site builds**: Do not re-introduce automatic remote Astro builds on every `master` content push; CI runs fast deterministic checks (`make check`) only.

## How to Pivot & Precedence

To shift focus later, update `Now / Keep / Parked` here and move specs under `docs/active/` accordingly.
**Conflict precedence**: `FOCUS.md` → root & domain `AGENTS.md` → `docs/active/` → `docs/README.md` guides.
