import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';

import { buildLocalVault, extractNoteProperties, markdownTitle, LIMITS } from '../web/js/localvault.js';

/**
 * A stand-in for a browser File. `webkitRelativePath` is what a folder picker
 * sets; `text()` is only called after the size checks, so tests that trip a
 * limit can make it throw and prove nothing was read.
 */
function note(path, body, { size, mtime, text } = {}) {
  return {
    name: path.split('/').pop(),
    webkitRelativePath: path,
    size: size ?? Buffer.byteLength(body, 'utf8'),
    lastModified: mtime ?? Date.UTC(2026, 0, 1),
    text: text ?? (async () => body),
  };
}

function pdfFile(path, bytes, { mtime } = {}) {
  const data = Buffer.from(bytes, 'latin1');
  return {
    name: path.split('/').pop(),
    webkitRelativePath: path,
    size: data.length,
    lastModified: mtime ?? Date.UTC(2026, 0, 1),
    text: async () => {
      throw new Error('PDF bytes must not be read as text');
    },
    arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
  };
}

const indexOf = (graph, title) => {
  const index = graph.nodes.findIndex((node) => node.title === title);
  assert.notEqual(index, -1, `missing node ${title}`);
  return index;
};

test('frontmatter tags are normalised from inline and block lists', async () => {
  const graph = await buildLocalVault([
    note('Notities/Een.md', '---\ntags: [Dagboek, "Test Tag", "#derde"]\n---\n\n# Een\n'),
    note('Notities/Twee.md', '---\ntags:\n  - Project\n  - Diep Werk\n---\n\n# Twee\n'),
  ]);

  const tags = Object.fromEntries(graph.nodes.map((node) => [node.title, node.tags]));
  assert.deepEqual(tags.Een, ['dagboek', 'test-tag', 'derde']);
  assert.deepEqual(tags.Twee, ['project', 'diep-werk']);
});

test('device vaults expose only navigation and book properties', async () => {
  const graph = await buildLocalVault([
    note(
      'Books/Digital Minimalism.md',
      '---\ntype: book\nauthor: Cal Newport\npages: 300\ncurrent_page: 216\nup: "[[Reading list]]"\nnext: [[Slow Productivity]]\nstatus: reading\nprivate: secret\n---\n\n# Digital Minimalism\n',
    ),
    note(
      'Books/Slow Productivity.md',
      '---\ntags: [book]\nprogress: 38%\nstatus: finished\n---\n\n# Slow Productivity\n',
    ),
    note('Reading list.md', '# Reading list\n\n- [[Digital Minimalism]]\n'),
  ]);

  const digital = graph.nodes.find((node) => node.title === 'Digital Minimalism');
  assert.deepEqual(digital.properties, {
    up: '[[Reading list]]',
    next: '[[Slow Productivity]]',
    type: 'book',
    author: 'Cal Newport',
    pages: '300',
    current_page: '216',
    status: 'reading',
  });
  assert.equal('private' in digital.properties, false);
  const slow = graph.nodes.find((node) => node.title === 'Slow Productivity');
  assert.deepEqual(slow.properties, {
    type: 'book',
    progress: '38%',
    status: 'finished',
  });
  assert.deepEqual(extractNoteProperties('---\nup: [[Shelf]]\nprivate: hidden\n---\n# Note'), {
    up: '[[Shelf]]',
  });
});

test('wikilinks resolve by note title and by filename stem', async () => {
  const graph = await buildLocalVault([
    note('Dagboek/2026-01-01.md', '# Nieuw begin\n\nVandaag.\n'),
    note('Inbox.md', '# Inbox\n\nZie [[2026-01-01]].\n'),
    note('Projecten/Alfa.md', '# Alfa\n\nZie [[Nieuw begin]].\n'),
  ]);

  const target = indexOf(graph, 'Nieuw begin');
  assert.equal(graph.edges.length, 2);
  assert.deepEqual(
    graph.edges.map((edge) => edge.target),
    [target, target],
    'title link and stem link must land on the same note',
  );
  assert.equal(indexOf(graph, 'Alfa'), 2, 'sanity: path order is stable');
  assert.equal(graph.nodes[target].folder, 'Dagboek');
});

test('repeated links to one note collapse into a single weighted edge', async () => {
  const graph = await buildLocalVault([
    note(
      'Projecten/Bron.md',
      '# Bron\n\n[[Alfa]] en [[Alfa|de eerste]] en [[Alfa#Kop]].\n\n```\n[[Alfa]] in code telt niet\n```\n',
    ),
    note('Projecten/Alfa.md', '# Alfa\n'),
  ]);

  assert.equal(graph.edges.length, 1, 'a fenced code block must not add a link');
  assert.equal(graph.edges[0].weight, 3);
  assert.equal(graph.edges[0].source, indexOf(graph, 'Bron'));
  assert.equal(graph.edges[0].target, indexOf(graph, 'Alfa'));
});

test('an empty or non-Markdown selection is rejected', async () => {
  await assert.rejects(buildLocalVault([]), /No Markdown notes in that selection/);
  await assert.rejects(buildLocalVault(undefined), /No Markdown notes in that selection/);
  await assert.rejects(
    buildLocalVault([note('Beeld.png', 'x'), note('Leeg.md', '', { size: 0 })]),
    /No Markdown notes in that selection/,
  );
});

test('file and size limits are enforced before any note is read', async () => {
  const tooMany = Array.from({ length: LIMITS.files + 1 }, (_, index) => note(`n/${index}.md`, 'x'));
  await assert.rejects(
    buildLocalVault(tooMany),
    new RegExp(`caps a local vault at ${LIMITS.files}`),
  );

  const unreadable = () => {
    throw new Error('a rejected selection must not be read');
  };
  await assert.rejects(
    buildLocalVault([note('Groot.md', '', { size: LIMITS.bytes + 1, text: unreadable })]),
    /larger than 48 MB/,
  );
});

test('strips picked root vault folder so subfolders become real regions inside unit sphere', async () => {
  const graph = await buildLocalVault([
    note('MyVault/Ideas/Deep Work.md', '---\ntags: [focus]\n---\n\n# Deep Work\n\nSee [[Journal/2026-01-01]] and [[Loose]].\n'),
    note('MyVault/Journal/2026-01-01.md', '# New Year\n\nBack to [[Deep Work]].\n'),
    note('MyVault/Loose.md', '# Loose\n\nTop-level inbox note.\n'),
  ]);

  assert.equal(graph.meta.title, 'MyVault');
  assert.deepEqual(
    graph.meta.folders.map((f) => f.name),
    ['Ideas', 'Inbox', 'Journal'],
  );
  assert.equal(graph.meta.folder_count, 3);

  const deepWork = graph.nodes.find((n) => n.title === 'Deep Work');
  assert.equal(deepWork.id, 'Ideas/Deep Work');
  assert.ok(deepWork.raw.startsWith('---\ntags: [focus]\n---'), 'preserves YAML frontmatter in raw');
  assert.deepEqual(deepWork.links.sort(), ['Journal/2026-01-01', 'Loose']);

  for (const node of graph.nodes) {
    const r = Math.hypot(node.x, node.y, node.z);
    assert.ok(r <= 1.05, `node ${node.id} radius ${r} exceeded camera frustum`);
  }
});

test('peels redundant wrapper folders while keeping real nested folders intact', async () => {
  const graph = await buildLocalVault([
    note('Exports/MainVault/Research/Alpha.md', '# Alpha\n'),
    note('Exports/MainVault/Craft/Beta.md', '# Beta\n\nSee [[Alpha]].\n'),
  ]);

  assert.equal(graph.meta.title, 'MainVault');
  assert.deepEqual(
    graph.meta.folders.map((f) => f.name),
    ['Craft', 'Research'],
  );
});

test('flat single-folder vault groups notes by primary #tag when at least two tags exist', async () => {
  const graph = await buildLocalVault([
    note('FlatVault/One.md', '#One\n\n#alpha\n\nBody one'),
    note('FlatVault/Two.md', '---\ntags: [alpha]\n---\n\n# Two\n'),
    note('FlatVault/Three.md', '---\ntags: [beta]\n---\n\n# Three\n'),
    note('FlatVault/Four.md', 'Body without tag'),
  ]);

  assert.equal(graph.meta.title, 'FlatVault');
  assert.ok(graph.meta.folder_count >= 2, 'expected flat vault to split into >= 2 regions by primary tag');
  assert.deepEqual(
    graph.meta.folders.map((f) => f.name),
    ['#alpha', '#beta', 'Untagged'],
  );
});

test('builds Decisions cards, resolves frontmatter aliases, and strips escaped pipes in wikilinks', async () => {
  const graph = await buildLocalVault([
    note(
      'MyVault/Sources/Attention.md',
      '---\naliases: [Deep Focus]\n---\n\n# Attention Study\n\nFocus lasts longer without switches.\n',
    ),
    note(
      'MyVault/Sources/Prior.md',
      '---\ntype: research\nstatus: accepted\ncreated: 2026-08-01\n---\n\n# Prior Brief\n\n[[Attention Study]]\n',
    ),
    note(
      'MyVault/Decisions/Protect Mornings.md',
      '---\ntype: idea\nstatus: refining\ncreated: 2026-10-10\nconfidence: 0.85\nreview_on: 2026-12-01\nsupersedes: Prior Brief\n---\n\n# Protect Mornings\n\nSee [[Deep Focus\\|study]] and [[Missing Note]].\n',
    ),
  ]);

  assert.equal(graph.structures.total, 2);
  assert.equal(graph.structures.open, 1);
  const idea = graph.structures.cards[0];
  assert.equal(idea.title, 'Protect Mornings');
  assert.equal(idea.kind, 'idea');
  assert.equal(idea.status, 'refining');
  assert.equal(idea.confidence, 85);
  assert.equal(idea.review_on, '2026-12-01');
  assert.equal(idea.supersedes?.title, 'Prior Brief');
  assert.equal(idea.sources, 1);
  assert.equal(idea.missing, 1);
  assert.equal(idea.evidence[0]?.id, 'Sources/Attention');
});

function buildSyntheticZip(entries) {
  const localChunks = [];
  const cdChunks = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.path, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '', 'utf8');
    const method = entry.method ?? 8;
    const compBuf = method === 8 ? deflateRawSync(rawBuf) : rawBuf;
    const dataDescriptor = Boolean(entry.dataDescriptor);
    let flags = 0x0800;
    if (dataDescriptor) flags |= 0x0008;
    if (entry.encrypted) flags |= 0x0001;

    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt32LE(dataDescriptor ? 0 : compBuf.length, 18);
    lfh.writeUInt32LE(dataDescriptor ? 0 : rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(lfh, 30);

    const dd = dataDescriptor ? Buffer.alloc(16) : Buffer.alloc(0);
    if (dataDescriptor) {
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(compBuf.length, 8);
      dd.writeUInt32LE(rawBuf.length, 12);
    }

    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(flags, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt32LE(compBuf.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt32LE(offset, 42);
    nameBuf.copy(cdh, 46);

    localChunks.push(lfh, compBuf, dd);
    cdChunks.push(cdh);
    offset += lfh.length + compBuf.length + dd.length;
  }

  const cdBuf = Buffer.concat(cdChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

function zipBlob(name, buffer) {
  return {
    name,
    type: 'application/zip',
    size: buffer.length,
    arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
  };
}

test('imports iOS-style deflated .zip vaults with data descriptors and ignores __MACOSX / dotfiles', async () => {
  const buf = buildSyntheticZip([
    { path: '__MACOSX/MyVault/._Alpha.md', data: 'resource fork', dataDescriptor: true },
    { path: 'MyVault/.obsidian/workspace.json', data: '{"active": "x"}', dataDescriptor: true },
    { path: 'MyVault/assets/photo.png', data: Buffer.from([137, 80, 78, 71]), dataDescriptor: true },
    { path: '../evil.md', data: '# Should Be Skipped', dataDescriptor: true },
    { path: 'MyVault/Ideas/Alpha.md', data: '# Alpha\n\nLinks to [[Beta]].\n', dataDescriptor: true },
    { path: 'MyVault/Craft/Beta.md', data: '# Beta\n\nLinks back to [[Alpha]].\n', dataDescriptor: true },
    {
      path: 'MyVault/Decisions/Brief.md',
      data: '---\ntype: research\nstatus: open\nconfidence: 0.8\n---\n\n# Brief\n\n- [[Alpha]]\n',
      dataDescriptor: true,
    },
  ]);

  const graph = await buildLocalVault([zipBlob('MyVault.zip', buf)]);
  assert.equal(graph.meta.title, 'MyVault');
  assert.deepEqual(
    graph.meta.folders.map((f) => f.name),
    ['Craft', 'Decisions', 'Ideas'],
  );
  assert.equal(graph.meta.note_count, 3);
  assert.equal(graph.structures.total, 1);
});

test('uses stored (method 0) zip stem as title fallback and enforces zip security & byte limits', async () => {
  const flatBuf = buildSyntheticZip([
    { path: 'Ideas/One.md', data: '# One\n\nFirst.', method: 0 },
    { path: 'Craft/Two.md', data: '# Two\n\nSecond.', method: 0 },
  ]);
  const graph = await buildLocalVault([zipBlob('NotesArchive.zip', flatBuf)]);
  assert.equal(graph.meta.title, 'NotesArchive');
  assert.deepEqual(
    graph.meta.folders.map((f) => f.name),
    ['Craft', 'Ideas'],
  );

  const encryptedBuf = buildSyntheticZip([
    { path: 'Secret.md', data: 'secret', method: 0, encrypted: true },
  ]);
  await assert.rejects(
    buildLocalVault([zipBlob('Locked.zip', encryptedBuf)]),
    /Encrypted \.zip vaults are not supported/,
  );

  const oversizedBuf = buildSyntheticZip([
    { path: 'Big.md', data: Buffer.alloc(LIMITS.bytes + 1024, 'a'), method: 8 },
  ]);
  await assert.rejects(
    buildLocalVault([zipBlob('Huge.zip', oversizedBuf)]),
    /larger than 48 MB/,
  );
});


test('PDF sources are indexed as notes and resolve from page citations', async () => {
  const graph = await buildLocalVault([
    note('Notes/Reading.md', '# Reading\n\nSee [[Some Paper.pdf#page=2]] and [[Other Book#page=3]].\n'),
    pdfFile('Books/Some Paper.pdf', '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'),
    pdfFile('Library/Other Book.PDF', '%PDF-1.7\n'),
  ]);

  const paper = graph.nodes.find((node) => node.id === 'Books/Some Paper.pdf');
  assert.ok(paper, 'PDF note must be indexed with its .pdf id');
  assert.equal(paper.kind, 'pdf');
  assert.equal(paper.folder, 'Books');
  assert.equal(paper.title, 'Some Paper');
  assert.equal(paper.excerpt, 'PDF source');
  assert.deepEqual(paper.properties, { type: 'pdf' });
  const other = graph.nodes.find((node) => node.id === 'Library/Other Book.PDF');
  assert.equal(other.kind, 'pdf');
  assert.equal(other.title, 'Other Book');
  assert.equal(graph.edges.length, 2, 'page citations resolve to both PDF notes');
  const targets = new Set(graph.edges.map((edge) => graph.nodes[edge.target].id));
  assert.deepEqual([...targets].sort(), ['Books/Some Paper.pdf', 'Library/Other Book.PDF']);
  assert.equal(graph.structures.total, 0, 'PDF sources are not Decisions cards');
  assert.deepEqual(graph.meta.folders.map((folder) => folder.name), ['Books', 'Library', 'Notes']);
});

test('PDF-only selections are accepted, and invalid PDFs are rejected', async () => {
  const graph = await buildLocalVault([pdfFile('Books/Paper.pdf', '%PDF-1.5\n')]);
  assert.equal(graph.nodes.length, 1);
  assert.equal(graph.nodes[0].kind, 'pdf');
  await assert.rejects(
    buildLocalVault([pdfFile('Books/NotPdf.pdf', 'hello')]),
    /not a PDF/,
  );
});

test('edited page headings respect YAML titles and file-name fallbacks', () => {
  assert.equal(markdownTitle('---\r\ntitle: "Custom"\r\n---\r\n# Edited\r\n', 'File'), 'Custom');
  assert.equal(markdownTitle('# Edited\n\nBody', 'File'), 'Edited');
  assert.equal(markdownTitle('Body', 'File'), 'File');
});
