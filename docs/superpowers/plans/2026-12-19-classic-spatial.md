# Cortex Classic spatial workspace implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the approved Cortex Classic map and writing comps to real vaults.

**Architecture:** Keep Classic's graph, selection, Markdown and camera authoritative. Draw the three new scenes with shared WebGL resources and distinct deterministic layouts. Use the bundled Tiptap editor and existing board paths.

**Tech Stack:** Rust, native browser ES modules, Tiptap 3, WebGL 2, CSS.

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

## Progress review · 2026-12-20

Through `cd33b01`, Classic already had serialized draft writes, the Explore
menu, Notes tabs and inspector, a book shelf with PDF sources, typed links,
Orbits and the original Rho Network. The monograph source arrived in
`a67ea4f`. The single Tiptap page supersedes the earlier editor mode switcher.
Unchecked items still need direct evidence.

A Playwright run on the smoke fixture intercepted a 503 during navigation.
Retry held the next write open while more text was inserted. The third
request contained both edits, the original YAML, the new heading and the
wikilink selected through autocomplete. The binary smoke run covered eight
views, desktop and mobile navigation, settings, static imports and a
simulated Windows release. A separate Playwright check applied bold to a
selection, undid it, changed the H1 and saved it. At a 360px viewport the
long heading fit the 360px canvas without horizontal scrolling.

### 1. Writing

- [x] Reproduce failed save during navigation with the smoke fixture. Assert that the draft survives, retry succeeds and editing during a write preserves newer content.
- [x] Serialize saves, gate draft replacement and expose selection formatting on the single Tiptap page. Keep YAML outside the editor and save the body as Markdown.
- [x] Verify save and selection cases in the browser and run node --test tests/*.test.mjs.

### 2. Shell

- [x] In web/index.html, styles.css, ui.js and main.js group the map selectors under Explore. Keep Notes, Library and Decisions reachable. Preserve mobile navigation.
- [x] Check long titles, sidebar, note preview, keyboard navigation and 360px layout with Playwright.

### 3. Links and collections

- [x] Test cyclic trails, missing book fields, reading progress and book filters in Node.
- [x] Add direct Node coverage for incoming and outgoing graph IDs.
- [x] In web/js/ui.js and the graph/detail paths, derive link counts, previews, typed navigation and a local book shelf alongside Bento. Keep source and exported vaults usable.
- [x] Verify note links in the browser and reading progress and filters in Node.
- [ ] Verify the empty-library fallback in the browser.

### 4. Maps and integration

- [x] Add deterministic layout and reveal tests. Adapt the approved shader and particle treatments to web/js/renderer.js, shaders.js and camera.js. Wire the orbits mode into main.js and preserve local focus.
- [x] Verify desktop and mobile flow, return to Notes and run the Classic smoke suite, repository checks and Rust tests.
- [ ] Verify picking, hidden folders, reduced motion and resource reuse together across map changes.

### 5. Classic workspace follow-up

- [x] Generate desktop, tray, installer and web icons from `assets/icons/new_monograph.svg`.
- [x] Replace the four editor modes and secondary preview editor with a single Tiptap page.
- [x] Group settings into General, Appearance, Atlas, AI access and Updates.
- [x] Give Rho tracks deterministic inclinations, a luminous core and a three-dimensional dust field. Keep picking on the same coordinates.
- [x] Check GitHub for newer stable releases and verify the platform package before saving it in Downloads. Keep Windows installation a separate action.
- [ ] Validate an actual published upgrade on each packaged target, including restart on Windows and the delayed macOS checksum.
