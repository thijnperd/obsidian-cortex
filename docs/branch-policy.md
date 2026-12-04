# Branch policy

Cortex ships two product lines from one repository. They share no deploy target.

| | `main` | `obsidian-cortex-ai-notebook` |
| --- | --- | --- |
| Product | Cortex 2.x — classic | Cortex 3.x / AI Notebook |
| Version tags | `v2.*` | `v3.*` and later |
| GitHub Pages | **Owner.** Publishes `/` (2.x) and `/notebook/` (3.x) in one artifact | Never deploys |
| Rolling release | `latest-2` (2.x) | None; version tags only |
| Workflow trigger | `ci.yml` on push to `main` | `ci.yml` on `main` pushes and PRs only; a branch push runs nothing, so it cannot deploy |
| Release workflow | Rolling `latest-2` on push; `v2.*` on tags | `v3.*` on tags only; no rolling job |

## Rules

1. **Only `main` may update the Pages site or `latest-2`.** Both are owned by the
   2.x line.
2. **The Pages job publishes both demos.** It checks out `main` into `classic/`
   and `obsidian-cortex-ai-notebook` into `notebook/`, exports both, and deploys
   one artifact (`dist/demo` and `dist/notebook`). A push to either line cannot
   remove the other's demo, because every deploy rebuilds both.
3. **The notebook branch never deploys.** Its workflow has no Pages job and no
   rolling-release job; its release workflow only runs for `v3.*` tags. Pushing
   the branch cannot touch the public site or `latest-2`.
4. **`latest` is frozen.** It is the old moving tag and contains historical
   installers. Do not update or delete it; use `latest-2` for rolling 2.x builds
   and the semantic version tags for releases.
5. **Version tags stay on their line.** Write `v2.*` tags from `main` and `v3.*`
   tags from the notebook branch. A tag built from the wrong branch publishes
   the wrong payload under that version.
6. **Semantic releases own the GitHub "Latest" badge.** Rolling builds set
   `make_latest: false`, so a 2.x push cannot demote the newest v3 release.

## Why the split exists

`main` is the stable 2.x app: six views, no database, MCP over stdio. The
`obsidian-cortex-ai-notebook` branch carries the 3.x workspace (Universe/Brain,
Today, Calendar, AI Hub, mail and the Electron source). They share the Markdown
vault format, not a build.

The Electron app is source-only today. CI typechecks it, runs its Vitest suites
and builds both bundles, but it does not package or sign an installer. The
`v3.*` release assets are still the Rust Cortex binary. Until a packaged
Electron build exists, the notebook channel is a product line and a version,
not a second installer.
