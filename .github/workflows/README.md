# GitHub Workflows

This repository uses local-first publishing from `studio/` (direct `astro build` + `wrangler pages deploy dist`). Git pushes to `master` archive content and trigger lightweight checks only.

## Active Workflows

- **`ci.yml`** (`CI`): Deterministic Node 22 checks on `master` pushes and pull requests (`make check`: `check-privacy`, `check-test-health`, `check-attribution`, `npm --prefix studio ci && npm --prefix studio test`). Zero automatic retries.
  - Docs-only diffs (`docs/**`, root `*.md`, `**/AGENTS.md`, `**/CLAUDE.md`) skip Studio test installation/execution unless `[ci]`, `[test]`, or `[verify]` appears in the commit message.
- **`trigger-build.yml`** (`Trigger Mizuki Deployment (Manual Fallback)`): Manual `workflow_dispatch` fallback that sends a `content-updated` `repository_dispatch` event to `Hebi8/Mizuki` when publishing without a local environment. Requires the `DISPATCH_TOKEN` repository secret.

## Reference Examples

- `trigger-cloudflare.yml.example`, `trigger-netlify.yml.example`, and `trigger-vercel.yml.example` are inactive reference templates retained from upstream Mizuki content-separation docs.
