# Documentation Index

Navigation for `Hebi8/Mizuki-Content` specifications, authoring guides, and workflow docs.

## Priority & Precedence

1. **[../FOCUS.md](../FOCUS.md)** — Active `Now / Keep / Parked` priorities.
2. **[../AGENTS.md](../AGENTS.md)** & **[../studio/AGENTS.md](../studio/AGENTS.md)** — Repository & Studio contracts.
3. **`docs/active/`** — Current architecture and interface specifications.
4. **Authoring Guides** — Content format and directive references.

## Active Specifications (`docs/active/`)

- **[studio-architecture.md](active/studio-architecture.md)** — Studio v2 HTTP `/api/*` catalog, atomic multi-file/variant rollback, `publishExclude` draft lock, pre-publish Git diff engine (`/api/changes`), and `?preview=1` contract.

## Authoring & Reference Guides

- **[../README.md](../README.md)** — Repository overview, quickstart, and four-step publish flow.
- **[QUICK_REFERENCE.md](QUICK_REFERENCE.md)** — Common content operations cheat sheet.
- **[WRITING_GUIDE.md](WRITING_GUIDE.md)** — Frontmatter schema, Markdown conventions, image management, and Mizuki directives.

## Workflows & CI

- **[../.github/workflows/README.md](../.github/workflows/README.md)** — Deterministic Node 22 CI gate (`ci.yml`) and manual fallback deployment trigger (`trigger-build.yml`).
