# Third-party notices

## Tabler Icons

The UI uses SVG paths from [Tabler Icons](https://tabler.io/icons), copied
inline into `web/index.html` as a sprite. Tabler Icons is MIT licensed.

Copyright (c) 2020-2026 Paweł Kuna

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Tiptap and bundled editor libraries

`web/vendor/tiptap.bundle.js` bundles Tiptap 3.35.3 and its official
Markdown extension, together with ProseMirror, `marked` and `linkifyjs`.
These projects are MIT licensed.

Copyright (c) 2020-2025 Tiptap GmbH and contributors
Copyright (c) 2015-2025 Marijn Haverbeke and ProseMirror contributors
Copyright (c) 2018-2024 Christopher Jeffrey and marked contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## PDF.js

`web/vendor/pdfjs/` contains PDF.js 6.5.438 from `pdfjs-dist`, including its
standard fonts and character maps.

Copyright 2012 Mozilla Foundation. Licensed under the Apache License,
Version 2.0. The full license text is in `web/vendor/pdfjs/LICENSE`.

## Shaders engine

The landing page in `site/` renders its WebGPU hero with the `shaders` engine
(version 5.1.2, Copyright 2026 Shader Effects Inc., MIT licensed), bundled into
`site/vendor/shaders.bundle.js`. The full license text is in
`site/vendor/shaders.LICENSE`. The repository also keeps the official Shaders
agent skill in `.agents/skills/shaders/`; its source commit and license are
recorded in `SOURCE.md` and `LICENSE` in that folder.

## Quasar look inspiration

The Quasar Galaxy look in `web/js/scene-shaders.js` is original code inspired
by the core-and-twin-jets design of
[0slow0/black-hole-graph](https://github.com/0slow0/black-hole-graph), which is
MIT licensed. No source file from that project is copied into Cortex.
