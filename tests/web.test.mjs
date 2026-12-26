import assert from 'node:assert/strict';
import test from 'node:test';

import {
  joinDocument,
  joinMarkdownBlocks,
  parseFrontmatterBlock,
  splitDocument,
  splitMarkdownBlocks,
  updateFrontmatterTags,
} from '../web/js/live-editor.js';
import {
  escapeHtml,
  extractNoteTallies,
  renderMarkdown,
  toggleNthBallotBox,
  toggleNthTaskBox,
} from '../web/js/markdown.js';
import { Camera } from '../web/js/camera.js';
import { createDraftWriter } from '../web/js/editor.js';
import { advanceShaderTime, clamp, easeInOut, lookAt, multiply, perspective, project, smoothstep } from '../web/js/math.js';
import { buildAppearValues, buildBrainPositions } from '../web/js/morph.js';
import { diaryFolders, isOverview, OVERVIEW_NOTES } from '../web/js/scale.js';
import { isIOSDevice } from '../web/js/platform.js';
import {
  bookInfo,
  bookShelfItems,
  cleanDisplayPath,
  filterBooks,
  incomingGraphEdges,
  outgoingGraphLinks,
  parseNoteRefs,
  typedNavigation,
} from '../web/js/ui.js';
import {
  documentToRichInput,
  encodeWikiLinks,
  decodeWikiLinks,
  protectMathBlocks,
  restoreMathBlocks,
  richOutputToDocument,
  wikilinkTargetFromHref,
  encodeWikilinkHref,
} from '../web/js/rich-markdown.js';
import {
  buildBookMarkdown,
  updateBookMarkdown,
  bookFormValues,
  cleanPdfTitle,
  slugifyBookTitle,
} from '../web/js/books.js';
import {
  appendCitation,
  citationFor,
  markLabel,
  normalizeMarks,
  pageFromTarget,
  rectsFromClientRects,
  textMark,
  wholePageMark,
} from '../web/js/pdf-marks.js';
import { spatialLayout } from '../web/js/spatial.js';

test('typed navigation resolves, dedupes and skips self or missing targets', () => {
  const nodes = new Map([
    ['Books/Book', { id: 'Books/Book', title: 'Book', folder: 'Books', excerpt: 'A book.' }],
    ['Shelf', { id: 'Shelf', title: 'Shelf', folder: 'Lists' }],
    ['Attention', { id: 'Attention', title: 'Attention', folder: 'Ideas' }],
    ['Study ritual', { id: 'Study ritual', title: 'Study ritual', folder: 'Ideas' }],
  ]);
  const resolve = (ref) => ({
    Shelf: 'Shelf',
    Attention: 'Attention',
    'Study ritual': 'Study ritual',
    Book: 'Books/Book',
  }[ref] || null);
  const items = typedNavigation({
    up: '[[Shelf]]',
    parent: '[[Shelf|Reading]]',
    prev: '[[Attention]]',
    next: '[[Study ritual]]',
    down: '[[Attention]]',
  }, {
    currentId: 'Books/Book',
    resolve,
    getNode: (id) => nodes.get(id),
  });
  assert.deepEqual(items.map((item) => item.id), ['Shelf', 'Attention', 'Study ritual']);
  assert.deepEqual(items.map((item) => item.relation), ['Up', 'Previous', 'Next']);
  const cyclic = typedNavigation(
    { up: '[[Book]]', next: '[[Book]]', previous: '[[Missing]]' },
    { currentId: 'Books/Book', resolve, getNode: (id) => nodes.get(id) },
  );
  assert.deepEqual(cyclic, []);
  assert.deepEqual(parseNoteRefs('[[A|Alias]], [[B#Heading]]'), ['A', 'B']);
});

test('book metadata handles progress, pages, tags and missing fields', () => {
  const byTitle = (nodes) => Object.fromEntries(nodes.map((node) => [node.title, bookInfo(node)]));
  const info = byTitle([
    { title: 'Fraction', tags: ['book'], properties: { type: 'book', progress: '0.72', author: 'A' } },
    { title: 'Pages', properties: { type: 'book', pages: '300', current_page: '150', status: 'reading' } },
    { title: 'Done', tags: ['book'], properties: { progress: '38%', status: 'finished' } },
    { title: 'Sparse', properties: { type: 'book' } },
    { title: 'Note', properties: { up: '[[Shelf]]' } },
  ]);
  assert.equal(info.Fraction.progress, 72);
  assert.equal(info.Fraction.status, 'reading');
  assert.equal(info.Pages.progress, 50);
  assert.equal(info.Done.status, 'finished');
  assert.equal(info.Done.progress, 38);
  assert.equal(info.Sparse.progress, null);
  assert.equal(info.Sparse.statusLabel, 'To read');
  assert.equal(info.Note.isBook, false);

  const shelf = bookShelfItems([
    { id: 'a', title: 'Done', tags: ['book'], properties: { status: 'finished' } },
    { id: 'b', title: 'Sparse', properties: { type: 'book', author: 'B' } },
    { id: 'c', title: 'Reading', properties: { type: 'book', progress: '0.4' } },
    { id: 'd', title: 'Other', properties: {} },
  ]);
  assert.deepEqual(shelf.map((book) => book.id), ['c', 'b', 'a']);
  assert.deepEqual(filterBooks(shelf, 'reading').map((book) => book.id), ['c']);
  assert.deepEqual(filterBooks(shelf, 'finished').map((book) => book.id), ['a']);
  assert.equal(filterBooks(shelf, 'all').length, 3);
});

test('draft writer keeps failed content, retries, and writes edits made during a write', async () => {
  let draft = 'first';
  const writes = [];
  let fail = true;
  const flush = createDraftWriter(
    () => draft,
    async (content) => {
      writes.push(content);
      if (fail) {
        fail = false;
        throw new Error('offline');
      }
    },
  );
  await assert.rejects(flush(), /offline/);
  assert.equal(draft, 'first', 'failed write must not clear the draft');
  assert.equal(await flush(), 'first', 'flush resolves to the written content');
  assert.deepEqual(writes, ['first', 'first']);

  draft = 'one';
  const seen = [];
  let release;
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  const flushEdits = createDraftWriter(
    () => draft,
    async (content) => {
      seen.push(content);
      if (seen.length === 1) {
        started();
        await new Promise((resolve) => { release = resolve; });
      }
    },
  );
  const pending = flushEdits();
  const overlap = flushEdits();
  assert.equal(pending, overlap, 'overlapping saves share one write');
  await startedPromise;
  draft = 'two';
  release();
  assert.equal(await pending, 'two');
  assert.deepEqual(seen, ['one', 'two']);
});

test('shader time freezes when motion is off', () => {
  assert.equal(advanceShaderTime(5, 0.25, false), 5);
  assert.equal(advanceShaderTime(5, 0.25, true), 5.25);
});

test('math helpers clamp, interpolate, and project deterministically', () => {
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(15, 0, 10), 10);
  assert.equal(clamp(4, 0, 10), 4);
  assert.equal(smoothstep(0, 1, 0), 0);
  assert.equal(smoothstep(0, 1, 1), 1);
  assert.equal(smoothstep(0, 1, 0.5), 0.5);
  assert.equal(easeInOut(0), 0);
  assert.equal(easeInOut(1), 1);

  const p = perspective(new Float32Array(16), Math.PI / 3, 16 / 9, 0.1, 100);
  const v = lookAt(new Float32Array(16), [0, 0, 3], [0, 0, 0], [0, 1, 0]);
  const vp = multiply(new Float32Array(16), p, v);
  const center = project(vp, 0, 0, 0, 1440, 900);
  assert.ok(center);
  assert.ok(Math.abs(center.x - 720) < 0.01);
  assert.ok(Math.abs(center.y - 450) < 0.01);
  assert.equal(project(vp, 0, 0, 4, 1440, 900), null);
});

test('scale rules distinguish dense daily journals from topic folders', () => {
  assert.equal(isOverview(OVERVIEW_NOTES - 1), false);
  assert.equal(isOverview(OVERVIEW_NOTES), true);

  // Ensure consecutive spaced days spanning > 180 days with median gap <= 3
  const journal = Array.from({ length: 70 }, (_, idx) => {
    const dt = new Date(Date.UTC(2025, 0, 1 + idx * 3));
    return { folder: 'Journal', created: dt.toISOString().slice(0, 10) };
  });
  const sparse = Array.from({ length: 60 }, (_, idx) => {
    const dt = new Date(Date.UTC(2025, 0, 1 + idx * 14));
    return { folder: 'Topic', created: dt.toISOString().slice(0, 10) };
  });
  const diaries = diaryFolders([...journal, ...sparse]);
  assert.equal(diaries.has('Journal'), true);
  assert.equal(diaries.has('Topic'), false);
});

test('markdown escapes unsafe HTML, renders tables/callouts, and resolves escaped wikilinks', () => {
  assert.equal(escapeHtml('<script>"x"&\'y\'</script>'), '&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;');

  const md = [
    '# Heading',
    '',
    'Text with <script>alert(1)</script>, [[Note\\|Alias]], [bad](javascript:alert(1)), and [ok](https://example.com).',
    '',
    '> [!NOTE] Remember',
    '> Keep files local.',
    '',
    '| Name | Score |',
    '| --- | --- |',
    '| [[Alpha\\|First]] | 10 |',
  ].join('\n');

  const html = renderMarkdown(md, (target) => target === 'Note' || target === 'Alpha');
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(html.includes('href="https://example.com"'));
  assert.ok(html.includes('data-target="Note"'));
  assert.ok(html.includes('>Alias<'));
  assert.ok(html.includes('data-target="Alpha"'));
  assert.ok(html.includes('callout'));
  assert.ok(html.includes('<table class="md-table">'));
});

test('task and tally helpers toggle exact indices without touching frontmatter', () => {
  const src = [
    '---',
    'title: "Test ☐"',
    '---',
    '',
    '- [ ] First task',
    '- [x] Second task',
    '',
    '## Scoreboard',
    '',
    '| Player | Points |',
    '| --- | --- |',
    '| [[Alice]] | ☐ ☑ ☐ |',
  ].join('\n');

  const toggledTask = toggleNthTaskBox(src, 0);
  assert.ok(toggledTask.includes('title: "Test ☐"'));
  assert.ok(toggledTask.includes('- [x] First task'));
  assert.ok(toggledTask.includes('- [x] Second task'));

  const toggledPip = toggleNthBallotBox(src, 0);
  assert.ok(toggledPip.includes('title: "Test ☐"'));
  assert.ok(toggledPip.includes('| [[Alice]] | ☑ ☑ ☐ |'));

  const tallies = extractNoteTallies(src, 'score', 'Score');
  assert.equal(tallies.length, 1);
  assert.equal(tallies[0].rows[0].label, 'Alice');
  assert.equal(tallies[0].rows[0].pips.length, 3);
  assert.equal(tallies[0].rows[0].pips[1].checked, true);
});

test('morph layout is deterministic and every note survives reveal animation', () => {
  const sameDay = [
    { id: 'A/1', folder: 'A', x: 0.1, y: 0.2, z: 0.3, created: '2026-11-20' },
    { id: 'A/2', folder: 'A', x: -0.2, y: 0.1, z: 0.4, created: '2026-11-20' },
    { id: 'B/1', folder: 'B', x: 0.4, y: -0.1, z: -0.2, created: '' },
  ];
  const appearSame = buildAppearValues(sameDay);
  for (const value of appearSame) {
    assert.ok(value >= 0 && value < 0.95, `appear value ${value} would hide note at reveal=1`);
  }

  const dated = [
    { id: 'A/1', folder: 'A', x: 0.1, y: 0.2, z: 0.3, created: '2024-01-01' },
    { id: 'A/2', folder: 'A', x: -0.2, y: 0.1, z: 0.4, created: '2026-11-20' },
    { id: 'B/1', folder: 'B', x: 0.4, y: -0.1, z: -0.2, created: '' },
  ];
  const appearDated = buildAppearValues(dated);
  for (const value of appearDated) {
    assert.ok(value >= 0 && value <= 0.9, `appear value ${value} out of safe range`);
  }

  const first = buildBrainPositions(dated, ['A', 'B']);
  const second = buildBrainPositions(dated, ['A', 'B']);
  assert.deepEqual([...first.positions], [...second.positions]);
  assert.ok([...first.positions].every((n) => Number.isFinite(n)));
});

test('splitDocument and joinDocument perform lossless round-trip across document shapes and line endings', () => {
  const cases = [
    {
      name: 'frontmatter + H1 + body (LF)',
      raw: '---\ntitle: Deep Work\ntags: [focus, craft]\n---\n\n# Deep Work\n\nBody paragraph.\n',
      hasFm: true,
      titleText: 'Deep Work',
      body: '\nBody paragraph.\n',
    },
    {
      name: 'frontmatter + H1 + body (CRLF)',
      raw: '---\r\ntitle: Deep Work\r\ntags: [focus]\r\n---\r\n\r\n# Deep Work\r\n\r\nLine one.\r\nLine two.',
      hasFm: true,
      titleText: 'Deep Work',
      body: '\r\nLine one.\r\nLine two.',
    },
    {
      name: 'frontmatter without H1 (starts with H2)',
      raw: '---\nstatus: open\n---\n\n## Section\n\nDetails here.\n',
      hasFm: true,
      titleText: '',
      body: '\n## Section\n\nDetails here.\n',
    },
    {
      name: 'without frontmatter, with H1',
      raw: '# Standalone Note\n\nJust markdown.\n',
      hasFm: false,
      titleText: 'Standalone Note',
      body: '\nJust markdown.\n',
    },
    {
      name: 'without frontmatter and without H1',
      raw: 'Plain opening paragraph.\n\n- item 1\n- item 2',
      hasFm: false,
      titleText: '',
      body: 'Plain opening paragraph.\n\n- item 1\n- item 2',
    },
    {
      name: 'BOM + ... frontmatter terminator + no trailing newline',
      raw: '\uFEFF---\ntype: idea\n...\n# Title Only',
      hasFm: true,
      titleText: 'Title Only',
      body: '',
    },
    {
      name: 'empty document',
      raw: '',
      hasFm: false,
      titleText: '',
      body: '',
    },
  ];

  for (const tc of cases) {
    const split = splitDocument(tc.raw);
    assert.equal(Boolean(split.frontmatter), tc.hasFm, `${tc.name}: frontmatter presence`);
    assert.equal(split.titleText, tc.titleText, `${tc.name}: titleText`);
    assert.equal(split.body, tc.body, `${tc.name}: body`);
    assert.equal(joinDocument(split), tc.raw, `${tc.name}: lossless joinDocument`);
  }

  assert.equal(
    joinDocument({ frontmatter: '---\na: 1\n---', titleLine: '# Title', body: 'Hello' }),
    '---\na: 1\n---\n# Title\nHello',
  );
});

test('parseFrontmatterBlock and updateFrontmatterTags preserve keys and handle add/update/remove', () => {
  const fmBlockList = [
    '---',
    'title: "Quoted: Value"',
    '# YAML comment',
    'tags:',
    '  - alpha',
    '  - "beta, gamma"',
    'confidence: 0.85',
    'empty_key:',
    '---',
    '',
  ].join('\n');

  const parsed = parseFrontmatterBlock(fmBlockList);
  assert.deepEqual(parsed, [
    { key: 'title', value: 'Quoted: Value', isList: false, items: [] },
    { key: 'tags', value: 'alpha, beta, gamma', isList: true, items: ['alpha', 'beta, gamma'] },
    { key: 'confidence', value: '0.85', isList: false, items: [] },
    { key: 'empty_key', value: '', isList: false, items: [] },
  ]);

  assert.deepEqual(parseFrontmatterBlock(''), []);
  assert.deepEqual(parseFrontmatterBlock('not frontmatter'), []);

  // Update existing block-list tags while preserving other keys and comments
  const updated = updateFrontmatterTags(fmBlockList, ['#Focus', 'focus', 'two words']);
  assert.ok(updated.includes('title: "Quoted: Value"'));
  assert.ok(updated.includes('# YAML comment'));
  assert.ok(updated.includes('confidence: 0.85'));
  assert.ok(updated.includes('empty_key:'));
  assert.ok(updated.includes('tags: [Focus, "two words"]'));
  assert.ok(!updated.includes('  - alpha'));

  // Remove tags cleanly when other keys exist
  const removedWithOthers = updateFrontmatterTags(updated, []);
  assert.ok(!/tags\s*:/i.test(removedWithOthers));
  assert.ok(removedWithOthers.includes('title: "Quoted: Value"'));
  assert.ok(removedWithOthers.includes('confidence: 0.85'));

  // Add tags when absent in existing CRLF frontmatter
  const noTagsCrlf = '---\r\ndate: 2026-11-22\r\nstatus: open\r\n---\r\n';
  const addedToExisting = updateFrontmatterTags(noTagsCrlf, ['craft', 'notes']);
  assert.equal(
    addedToExisting,
    '---\r\ndate: 2026-11-22\r\nstatus: open\r\ntags: [craft, notes]\r\n---\r\n',
  );

  // Add tags when frontmatter is absent, then remove all tags cleanly -> ''
  const createdFm = updateFrontmatterTags('', ['solo']);
  assert.equal(createdFm, '---\ntags: [solo]\n---\n');
  assert.equal(updateFrontmatterTags(createdFm, []), '');
});

test('splitMarkdownBlocks and joinMarkdownBlocks round-trip all block kinds losslessly', () => {
  const richBody = [
    '## Architecture Notes',
    '',
    'Opening paragraph with [[Deep Work]] and **bold** text.',
    'Continued on the next line.',
    '',
    '```js',
    'const x = 1;',
    '// ~~~ not a closing fence',
    '```',
    '',
    '~~~markdown',
    '# Heading inside tilde fence',
    '~~~',
    '',
    '$$',
    'E = mc^2',
    '$$',
    '',
    '$$a^2 + b^2 = c^2$$',
    '',
    '> [!NOTE] Local-first',
    '> Keep plain Markdown on disk.',
    '',
    '> Regular blockquote line.',
    '> Second quote line.',
    '',
    '| Name | Status |',
    '| --- | --- |',
    '| Cortex | Ready |',
    '',
    '- [ ] First task',
    '- [x] Completed task',
    '  - Nested bullet',
    '1. Ordered item',
    '',
    '---',
    '',
    'Final paragraph without trailing newline',
  ].join('\n');

  const blocks = splitMarkdownBlocks(richBody);
  assert.equal(joinMarkdownBlocks(blocks), richBody);

  const kinds = blocks.map((b) => b.kind);
  assert.deepEqual(kinds, [
    'heading',
    'paragraph',
    'code',
    'code',
    'math',
    'math',
    'callout',
    'quote',
    'table',
    'list',
    'hr',
    'paragraph',
  ]);

  // CRLF round-trip
  const crlfBody = richBody.replace(/\n/g, '\r\n');
  const crlfBlocks = splitMarkdownBlocks(crlfBody);
  assert.deepEqual(crlfBlocks.map((b) => b.kind), kinds);
  assert.equal(joinMarkdownBlocks(crlfBlocks), crlfBody);

  // Adjacent blocks without blank lines & whitespace edge cases
  const edgeCases = [
    '',
    '   \n\n  ',
    '\n\n# Leading Blank Lines\nParagraph immediately after\n> Quote immediately after\n***\n- list item\n```py\nprint(1)\n```\n| A | B |\n| - | - |\n| 1 | 2 |\n',
    'Unclosed ``` fence\nstill code',
  ];
  for (const sample of edgeCases) {
    assert.equal(joinMarkdownBlocks(splitMarkdownBlocks(sample)), sample);
  }
  assert.deepEqual(splitMarkdownBlocks(''), []);
  assert.equal(joinMarkdownBlocks([]), '');
  assert.equal(joinMarkdownBlocks(null), '');
});

test('cleanDisplayPath strips Windows verbatim prefixes cleanly', () => {
  assert.equal(cleanDisplayPath('\\\\?\\C:\\Users\\Thijn\\vault'), 'C:\\Users\\Thijn\\vault');
  assert.equal(cleanDisplayPath('\\\\?\\UNC\\server\\share\\vault'), '\\\\server\\share\\vault');
  assert.equal(cleanDisplayPath('/home/user/vault'), '/home/user/vault');
  assert.equal(cleanDisplayPath(''), '');
  assert.equal(cleanDisplayPath(null), '');
});

test('isIOSDevice identifies iPhone, iPad, and iPadOS desktop-mode Safari while excluding Macs', () => {
  assert.equal(
    isIOSDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5 }),
    true,
  );
  assert.equal(
    isIOSDevice({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X)', maxTouchPoints: 5 }),
    true,
  );
  assert.equal(
    isIOSDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 }),
    true,
  );
  assert.equal(
    isIOSDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 }),
    false,
  );
  assert.equal(
    isIOSDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 0 }),
    false,
  );
});


test('rich Markdown helpers round-trip wikilinks, embeds, code and math blocks', () => {
  const raw = '---\ntype: note\ntags: [a]\n---\n# Test\n\nLink [[Other Note|other]] and embed ![[diagram.png]] and `[[code]]`.\n\n$$\na^2 + b^2 = c^2\n$$\n';
  const { parts, editorMarkdown } = documentToRichInput(raw);
  assert.equal(parts.titleText, 'Test');
  assert.match(editorMarkdown, /^# Test/);
  assert.equal(richOutputToDocument(raw, editorMarkdown.replace('# Test', '# Revised')), raw.replace('# Test', '# Revised'));
  assert.match(editorMarkdown, /\[other\]\(wikilink:/);
  assert.match(editorMarkdown, /\[diagram\.png\]\(wikilink-embed:/);
  assert.match(editorMarkdown, /`\[\[code\]\]`/);
  assert.match(editorMarkdown, /```cortex-math/);
  assert.equal(restoreMathBlocks(protectMathBlocks(parts.body)), parts.body);
  assert.equal(richOutputToDocument(raw, editorMarkdown), raw);
  const href = editorMarkdown.match(/\((wikilink:[A-Za-z0-9_-]+)\)/)[1];
  assert.deepEqual(wikilinkTargetFromHref(href), { target: 'Other Note', embed: false });
  assert.equal(decodeWikiLinks('See [A](wikilink:' + encodeWikilinkHref('A', false).split(':')[1] + ').'), 'See [[A]].');
  assert.equal(decodeWikiLinks(encodeWikiLinks('x [[B]] y')), 'x [[B]] y');
  // Editing the body keeps the original frontmatter and H1.
  const edited = richOutputToDocument(raw, editorMarkdown.replace('c^2', 'c^3'));
  assert.ok(edited.startsWith('---\ntype: note\ntags: [a]\n---\n# Test\n'));
  assert.match(edited, /c\^3/);
});

test('book helpers build and update Markdown frontmatter without touching the body', () => {
  const created = buildBookMarkdown({ title: 'The Book: A Test', author: 'Ada', status: 'reading', pages: '300', currentPage: '75' }, { created: '2026-12-19' });
  assert.match(created, /^---\ntype: book\n/);
  assert.match(created, /title: "The Book: A Test"/);
  assert.match(created, /author: Ada/);
  assert.match(created, /status: reading/);
  assert.match(created, /pages: 300/);
  assert.match(created, /current_page: 75/);
  assert.match(created, /progress: 25%/);
  assert.match(created, /\n# The Book: A Test\n\n## Reading notes\n$/);
  assert.equal(slugifyBookTitle('Über Notes & More!'), 'uber-notes-more');

  const existing = '---\ntype: book\ntitle: Old\nauthor: Ada\nstatus: reading\npages: 300\ncreated: 2025-01-01\nprivate: keep\n---\n# Old\n\nBody with [[Link]] stays.\n';
  const updated = updateBookMarkdown(existing, { title: 'New', author: 'Grace', status: 'finished', pages: '400', currentPage: '400', progress: '100%' });
  assert.match(updated, /title: New/);
  assert.match(updated, /author: Grace/);
  assert.match(updated, /status: finished/);
  assert.match(updated, /pages: 400/);
  assert.match(updated, /current_page: 400/);
  assert.match(updated, /progress: 100%/);
  assert.match(updated, /created: 2025-01-01/);
  assert.match(updated, /private: keep/);
  assert.ok(updated.endsWith('# Old\n\nBody with [[Link]] stays.\n'));

  const imported = updateBookMarkdown('# Imported\n\nSome text.\n', { title: 'Imported', status: 'to-read' });
  assert.match(imported, /^---\ntype: book\n/);
  assert.match(imported, /\n# Imported\n\nSome text\.\n$/);
  assert.equal((imported.match(/^# Imported$/gm) || []).length, 1);
  assert.deepEqual(bookFormValues({ title: 'T', properties: { author: 'A', status: 'finished', pages: '10', current_page: '5', progress: '50%' } }), {
    title: 'T', author: 'A', status: 'finished', pages: '10', currentPage: '5', progress: '50%',
  });
  assert.equal(cleanPdfTitle('../Books/My: Paper?.pdf'), 'My Paper');
});

test('PDF sources appear on the book shelf and stay out of reading filters', () => {
  const nodes = [
    { id: 'Books/Paper.pdf', title: 'Paper', folder: 'Books', kind: 'pdf', properties: { type: 'pdf' } },
    { id: 'Books/Dune', title: 'Dune', folder: 'Books', tags: ['book'], properties: { type: 'book', status: 'reading', progress: '40%' } },
  ];
  const books = bookShelfItems(nodes);
  assert.equal(books.length, 2);
  const pdf = books.find((book) => book.id === 'Books/Paper.pdf');
  assert.equal(pdf.isPdf, true);
  assert.equal(pdf.status, 'pdf');
  assert.equal(filterBooks(books, 'all').length, 2);
  assert.deepEqual(filterBooks(books, 'reading').map((book) => book.title), ['Dune']);
  assert.deepEqual(filterBooks(books, 'pdf').map((book) => book.title), ['Paper']);
});

test('PDF mark helpers normalise, cite and append idempotently', () => {
  const pageRect = { left: 100, top: 50, width: 200, height: 400 };
  const rects = rectsFromClientRects([{ left: 120, top: 90, width: 80, height: 12 }, { left: 90, top: 40, width: 300, height: 500 }], pageRect);
  assert.deepEqual(rects[0], { x: 0.1, y: 0.1, w: 0.4, h: 0.03 });
  assert.deepEqual(rects[1], { x: 0, y: 0, w: 1, h: 1 });
  const passage = textMark(2, '  A useful quote.  ', rects, []);
  const whole = wholePageMark(2, [passage]);
  assert.notEqual(passage.id, whole.id);
  const marks = normalizeMarks([passage, whole, { id: 'bad', page: 0 }, { id: 'empty', page: 1, rects: [] }, { ...passage, quote: 'duplicate id' }]);
  assert.equal(marks.length, 2);
  assert.equal(markLabel(whole), 'Page 2');
  assert.equal(citationFor('Books/Some Paper.pdf', 4), '[[Books/Some Paper.pdf#page=4|Some Paper, p. 4]]');
  assert.equal(pageFromTarget('Some Paper.pdf#page=4'), 4);
  assert.equal(pageFromTarget('No anchor'), null);
  const empty = appendCitation('# Note\n', citationFor('Books/Some Paper.pdf', 4));
  assert.equal(empty.added, true);
  assert.match(empty.markdown, /# Note\n\n\[\[Books\/Some Paper\.pdf#page=4\|Some Paper, p\. 4\]\]\n$/);
  const again = appendCitation(empty.markdown, citationFor('Books/Some Paper.pdf', 4));
  assert.equal(again.added, false);
  assert.equal(again.markdown, empty.markdown);
});

test('graph link helpers resolve incoming and outgoing note ids without duplicates or cycles', () => {
  const graph = {
    nodes: [
      { id: 'A', title: 'Alpha', folder: 'Inbox' },
      { id: 'B', title: 'Beta', folder: 'Notes' },
      { id: 'C', title: 'Gamma', folder: 'Notes' },
    ],
    edges: [
      { source: 0, target: 1, weight: 2 },
      { source: 0, target: 1, weight: 1 },
      { source: 0, target: 0, weight: 1 },
      { source: 0, target: 2, weight: 1 },
      { source: 2, target: 0, weight: 3 },
      { source: 1, target: 9, weight: 1 },
    ],
  };
  assert.deepEqual(outgoingGraphLinks(graph, 'A').map((item) => item.id), ['B', 'C']);
  assert.deepEqual(outgoingGraphLinks(graph, 'B'), []);
  assert.deepEqual(outgoingGraphLinks(graph, 'missing'), []);
  assert.deepEqual(outgoingGraphLinks(null, 'A'), []);
  const incoming = incomingGraphEdges(graph);
  assert.deepEqual(incoming.get(1).map((edge) => edge.source), [0, 0]);
  assert.deepEqual(incoming.get(0).map((edge) => edge.source), [0, 2]);
  assert.deepEqual(incoming.get(9).map((edge) => edge.source), [1]);
  assert.deepEqual(incoming.get(2).map((edge) => edge.source), [0]);
  const many = {
    nodes: [{ id: 'root' }, ...Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, title: `N${i}`, folder: 'Notes' }))],
    edges: Array.from({ length: 30 }, (_, i) => ({ source: 0, target: i + 1, weight: 1 })),
  };
  assert.equal(outgoingGraphLinks(many, 'root').length, 24);
});

test('Rho Galaxy layout is deterministic, bounded and gives each folder its own ring', () => {
  const nodes = [
    { id: 'A/one', folder: 'A' }, { id: 'A/two', folder: 'A' },
    { id: 'B/three', folder: 'B' }, { id: 'B/four', folder: 'B' },
    { id: 'C/five', folder: 'C' },
  ];
  const first = spatialLayout(nodes, 'rho');
  const second = spatialLayout(nodes, 'rho');
  assert.deepEqual([...first], [...second]);
  const radii = (indices) => indices.map((i) => Math.hypot(first[i * 3], first[i * 3 + 1], first[i * 3 + 2]));
  for (const value of first) assert.ok(Number.isFinite(value));
  for (let i = 0; i < first.length; i += 3) assert.ok(Math.hypot(first[i], first[i + 1], first[i + 2]) <= 1.001);
  const ringA = radii([0, 1]);
  const ringB = radii([2, 3]);
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  assert.ok(mean(ringA) < mean(ringB), 'sorted folders get progressively larger rings');
  assert.ok(Math.abs(mean(radii([4])) - mean(ringA)) > 0.1);
});

test('reading holds the camera steady and reduced motion settles focus immediately', () => {
  const camera = new Camera();
  camera.orbit(30, 40);
  const yaw = camera.yaw;
  camera.update(1 / 60, { reading: true });
  assert.equal(camera.yaw, yaw);
  camera.focusOn([1, 2, 3], 0.9);
  camera.update(1 / 60, { reducedMotion: true });
  assert.deepEqual(camera.target, [1, 2, 3]);
  assert.equal(camera.distance, 0.9);
  assert.equal(camera.yaw, yaw);
});

test('reader links are keyboard targets and keep the original PDF page and alias', () => {
  const html = renderMarkdown('[[Note]] [[Books/Field Guide.pdf#page=2|See page two]]');
  assert.match(html, /<a href="#" class="wikilink" data-target="Note">Note<\/a>/);
  assert.match(html, /<a href="#" class="wikilink wikilink-file" data-target="Books\/Field Guide.pdf#page=2"[^>]*>See page two<\/a>/);
});
