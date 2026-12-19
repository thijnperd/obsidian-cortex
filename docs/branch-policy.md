# Branch policy

Cortex ships two product lines from one repository. They share the Markdown
vault format and the release feeds, not a deploy target.

| | `main` | `ai-notebook` |
| --- | --- | --- |
| Product | Cortex classic (3.0.1) — Rust binary + `web/` studio, six views | AI Notebook / Astrocortex desktop workspace (Electron + React in `src/`, `electron/`) |
| GitHub Pages | **Owner.** Publishes `/` from `site/` and the classic demo at `/demo/` | Never deploys |
| Rolling release | `latest-2` on every push to `main` (tag name kept for existing download links) | None; semantic tags only |
| Workflow trigger | `ci.yml` on push to `main` and pull requests | Never triggers `ci.yml`; branch pushes run nothing |

## Rules

1. **`main` stays classic.** The classic app lives in `crates/`, `web/`,
   `site/`, `tests/`, `tools/` and `installer/`. Do not add the Electron/React
   workspace, its screenshots, or its package manifest back to `main`.
2. **The AI Notebook lives on `ai-notebook`.** That branch carries the separate
   desktop workspace and its own build. It is a product line, not part of the
   classic project, and its source is kept out of the rolling classic download.
3. **Only `main` may update the Pages site or `latest-2`.** The Pages job
   assembles `site/`, copies the classic screenshots and exports the classic
   demo into one artifact.
4. **The notebook branch never deploys.** `ci.yml` and `release.yml` run on
   `main` only, so pushing `ai-notebook` cannot touch the public site or
   `latest-2`.
5. **`latest` is frozen.** It is the old moving tag and contains historical
   installers. Do not update or delete it; use `latest-2` for rolling classic
   builds and semantic version tags for releases.
6. **Semantic releases own the GitHub "Latest" badge.** Rolling builds set
   `make_latest: false`, so a push to `main` cannot demote the newest versioned
   release.
