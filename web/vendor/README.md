# Vendored browser dependencies

Cortex's UI has no runtime build step. These files are checked in so the app
works offline with a strict `script-src 'self'` policy and no CDN.

| File | Package | Version | License |
| --- | --- | --- | --- |
| `tiptap.bundle.js` | Tiptap (`@tiptap/core`, `starter-kit`, `markdown`, `extension-highlight`, `extension-placeholder`, `extension-table`, `extension-task-list`, `extension-task-item`, `extension-typography`) | 3.35.3 | MIT |
| `pdfjs/pdf.min.mjs`, `pdfjs/pdf.worker.min.mjs`, `pdfjs/standard_fonts/`, `pdfjs/cmaps/` | `pdfjs-dist` (PDF.js) | 6.5.438 | Apache-2.0 (`pdfjs/LICENSE`) |

`tiptap.bundle.js` was built once from a small entry file with esbuild 0.25.x:
`esbuild entry.js --bundle --format=esm --minify --legal-comments=inline`.
It exposes `Editor`, `StarterKit`, `Markdown`, `Highlight`, `TaskList`,
`TaskItem`, `TableKit`, `Placeholder` and `Typography`. Tiptap's transitive
bundled dependencies include ProseMirror, marked, linkifyjs and orderedmap
(MIT). See `THIRD_PARTY_NOTICES.md` for notices.

The Quasar Galaxy look is an original shader inspired by
[0slow0/black-hole-graph](https://github.com/0slow0/black-hole-graph) (MIT).
No upstream source file is copied into the repository.
