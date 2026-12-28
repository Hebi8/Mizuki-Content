# Hebi8/Mizuki-Content

Content source-of-truth repository for the `Hebi8/Mizuki` Astro blog (`dreaife.tokyo`, default branch `master`), bundled with the local-first **`studio/`** authoring workbench (Node 22 ESM, zero build step, optional R2 media + LLM translation + local Astro preview + Cloudflare Pages direct `dist` publish).

Read **[FOCUS.md](FOCUS.md)** first for current priorities (`Now / Keep / Parked`), and check **[docs/README.md](docs/README.md)** before changing Studio contracts, content schemas, or workflows.

## Domain Guidance (Read When Working in That Area)

- **Studio Workbench (`studio/`)**: Read **[studio/AGENTS.md](studio/AGENTS.md)** (`studio/server.mjs` routes, `studio/lib/*.mjs` canonical primitives, `publishGuard` concurrency lock, `studio/public/` workbench UI, and anti-cement testing).
- **Content Authoring (`posts/`, `spec/`, `data/`, `images/`)**: Read **[docs/WRITING_GUIDE.md](docs/WRITING_GUIDE.md)** and **[docs/QUICK_REFERENCE.md](docs/QUICK_REFERENCE.md)** (frontmatter schema, taxonomy keys, Mizuki directives, image guidelines).
- **Studio Architecture & API Contracts**: Read **[docs/active/studio-architecture.md](docs/active/studio-architecture.md)** (`/api/*` routes, atomic file/variant rollback, `publishExclude` draft lock, pre-publish Git diff engine, and `?preview=1` contract).

## Commands

```sh
make check              # runs check-privacy, check-test-health, check-attribution, and studio tests
make test               # npm --prefix studio test (Node built-in test runner)
make check-privacy      # REQUIRED before commit; scans index blobs & untracked files
make check-test-health  # REQUIRED before commit; enforces LOC ceilings, test naming & anti-cement gates
make check-attribution  # checks BASE..TIP (default origin/master..HEAD) for clean human git attribution
npm --prefix studio start  # launch local Studio workbench on http://127.0.0.1:4322
```

## Global Rules (Engineering, CI & Privacy)

- **4-Folder Content Seam**: `Mizuki`'s `scripts/sync-content.js` only reads `posts/`, `spec/`, `data/`, and `images/`. Never leak `studio/` runtime state, `.env`, or governance scripts into the site build.
- **Branch & Attribution Hygiene**: Keep default branch `master`. Never push, tag, or deploy production without explicit user instruction. Every commit MUST pass `make check-attribution` with zero AI assistant authorship or `Co-authored-by` trailers.
- **Privacy & Environment Decoupling**: Keep repository docs and code free of personal hostnames, private overlay IPs or domains, local absolute home paths, secrets, or runtime state (`studio/.env`, `studio/.state/`). Use generic placeholders (e.g., `127.0.0.1`, SSH port forwarding) in docs and pass `make check-privacy`.
- **File-Size & Anti-Cement Test Discipline**: Keep every production `.mjs`/`.js` file `<= 1,200` LOC (except temporary ratchet ceilings tracked in `scripts/check-test-health.sh` during active splits) and every test file `<= 1,500` LOC. Name test files and cases after observable behavior (zero `Round*`/`Stage*` fragments) and never `readFileSync` scan application source files (`studio/lib/` or `studio/public/`) in tests.
- **CI & Docs-Only Fast Path**: `.github/workflows/ci.yml` runs deterministically on Node 22 with zero automatic retries. Docs-only commits (`docs/`, root `*.md`, `**/AGENTS.md`, `**/CLAUDE.md`) skip test execution unless `[ci]`, `[test]`, or `[verify]` appears in the commit message. See [.github/workflows/README.md](.github/workflows/README.md).
