# Cortex Classic spatial workspace implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the approved Cortex Classic map and writing comps to real vaults.

**Architecture:** Keep Classic's graph, selection, Markdown and camera authoritative. Draw the three new scenes with shared WebGL resources and distinct deterministic layouts. Use the existing editor and board paths.

**Tech Stack:** Rust, native browser ES modules, WebGL 2, CSS.

**Spec:** Approved Cortex Classic workspace and Brain, Galaxy and Orbits comps in this conversation. See AGENTS.md for runtime constraints.

## Global Constraints

- Preserve local operation, read-only exports, permissions, shortcuts, typography tokens and deterministic positions. No bundler or runtime network dependencies.
- Adapt compatible upstream code with attribution. Keep restricted code out of the distribution.

## Review Focus

- Failed and overlapping saves must keep the latest draft.
- All graph notes must remain pickable after switching scenes.
- A long note title and small viewport must leave controls reachable.
- Circular relationships must not duplicate or loop.
- Documents without media properties must retain their folder view.

---

### 1. Writing

- [ ] Reproduce failed save during navigation with the smoke fixture. Assert that the draft survives, retry succeeds and editing during a write preserves newer content.
- [ ] In web/js/main.js, editor.js and live-editor.js, serialize saves, gate draft replacement and expose selection formatting without rewriting raw Markdown.
- [ ] Verify save and selection cases in the browser and run node --test tests/*.test.mjs.

### 2. Shell

- [ ] In web/index.html, styles.css, ui.js and main.js group the map selectors under Explore. Keep Notes, Library and Decisions reachable. Preserve mobile navigation.
- [ ] Check long titles, sidebar, note preview, keyboard navigation and 360px layout with Playwright.

### 3. Links and collections

- [ ] Test incoming and outgoing IDs, cyclic trails and missing book fields in Node.
- [ ] In web/js/ui.js and the graph/detail paths, derive link counts, previews, typed navigation and a local book shelf alongside Bento. Keep source and exported vaults usable.
- [ ] Verify note links, progress, filters and the empty-library fallback.

### 4. Maps and integration

- [ ] Add deterministic layout and reveal tests. Adapt the approved shader and particle treatments to web/js/renderer.js, shaders.js and camera.js. Wire the orbits mode into main.js and preserve local focus.
- [ ] Verify desktop and mobile flow, Notes return, picking, hidden folders, reduced motion and resource reuse. Run the Classic smoke suite, repository checks and available Rust tests.
