import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';
import chokidar, { type FSWatcher } from 'chokidar';
import type {
  VaultEdge,
  VaultFolderInfo,
  VaultNoteDetail,
  VaultNoteSummary,
  VaultSnapshot,
} from '../../src/types/ipc';

const IGNORED_DIRS = new Set(['.obsidian', '.trash', '.git', 'node_modules', 'dist', 'target']);

export const FOLDER_PALETTE: string[] = [
  '#38BDF8', // Sky
  '#A78BFA', // Violet
  '#34D399', // Emerald
  '#FBBF24', // Amber
  '#FB7185', // Rose
  '#60A5FA', // Blue
  '#F472B6', // Pink
  '#2DD4BF', // Teal
  '#F97316', // Orange
  '#818CF8', // Indigo
  '#A3E635', // Lime
  '#E879F9', // Fuchsia
];

export function fnv1aHash(input: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= BigInt(input.charCodeAt(i) & 0xff);
    hash = (hash * prime) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

export function deterministicColorForFolder(folder: string): string {
  if (folder === 'Root' || folder === 'Inbox') return '#94A3B8';
  let h = 2166136261;
  for (let i = 0; i < folder.length; i += 1) {
    h ^= folder.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const idx = Math.abs(h) % FOLDER_PALETTE.length;
  return FOLDER_PALETTE[idx] ?? '#38BDF8';
}

export function extractWikilinks(markdown: string): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  const re = /\[\[([^[\]\n]+)\]\]/g;
  for (const match of markdown.matchAll(re)) {
    const raw = (match[1] ?? '').split('|')[0]?.split('#')[0]?.trim();
    if (raw && !seen.has(raw)) {
      seen.add(raw);
      results.push(raw);
    }
  }
  return results;
}

export function extractTags(markdown: string, frontmatter: Record<string, unknown>): string[] {
  const seen = new Set<string>();
  const fmTags = frontmatter.tags;
  if (Array.isArray(fmTags)) {
    for (const t of fmTags) {
      if (typeof t === 'string' && t.trim()) seen.add(t.replace(/^#/, '').trim());
    }
  } else if (typeof fmTags === 'string') {
    for (const t of fmTags.split(/[,\s]+/)) {
      if (t.trim()) seen.add(t.replace(/^#/, '').trim());
    }
  }

  // Strip fenced code blocks before scanning inline #tags
  const stripped = markdown.replace(/```[\s\S]*?```/g, '');
  const re = /(?:^|\s)#([A-Za-z][A-Za-z0-9_/-]{1,48})/g;
  for (const match of stripped.matchAll(re)) {
    const tag = match[1]?.trim();
    if (tag) seen.add(tag);
  }
  return Array.from(seen);
}

export function extractHeadings(markdown: string): string[] {
  const headings: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^#{1,6}\s+(.+)$/.exec(line.trim());
    if (m?.[1]) headings.push(m[1].trim());
  }
  return headings;
}

export function buildExcerpt(body: string): string {
  const clean = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#+\s+/gm, '')
    .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/[*_`>#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.slice(0, 180);
}

export function countWords(body: string): number {
  const trimmed = body.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function normalizeNoteId(relPath: string): string {
  return relPath.replace(/\\/g, '/').replace(/\.md$/i, '');
}

export function folderOfNoteId(noteId: string): string {
  const slash = noteId.indexOf('/');
  if (slash === -1) return 'Root';
  return noteId.slice(0, slash);
}

export class VaultEngine {
  private vaultRoot: string | null = null;
  private watcher: FSWatcher | null = null;
  private notesById = new Map<string, VaultNoteDetail>();
  private edges: VaultEdge[] = [];
  private pinnedIds = new Set<string>();
  private hasSqliteVec = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  public setHasSqliteVec(value: boolean): void {
    this.hasSqliteVec = value;
  }

  public setPinnedIds(ids: string[]): void {
    this.pinnedIds = new Set(ids);
    for (const note of this.notesById.values()) {
      note.pinned = this.pinnedIds.has(note.id);
    }
  }

  public getVaultRoot(): string | null {
    return this.vaultRoot;
  }

  public resolveNoteFilePath(noteId: string): string {
    if (!this.vaultRoot) {
      throw new Error('No vault is currently open.');
    }
    const sanitized = noteId.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!sanitized || sanitized.includes('..') || sanitized.includes('\0')) {
      throw new Error(`Invalid note path: ${noteId}`);
    }
    const rel = sanitized.endsWith('.md') ? sanitized : `${sanitized}.md`;
    const resolvedRoot = path.resolve(this.vaultRoot);
    const candidate = path.resolve(resolvedRoot, rel);
    const relative = path.relative(resolvedRoot, candidate);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`Path escapes vault root: ${noteId}`);
    }
    return candidate;
  }

  public openVault(vaultPath: string): VaultSnapshot {
    const resolved = path.resolve(vaultPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`Vault directory does not exist: ${vaultPath}`);
    }
    this.vaultRoot = resolved;
    this.notesById.clear();

    const files = this.walkMarkdownFiles(resolved, resolved);
    for (const absFile of files) {
      const parsed = this.parseFile(resolved, absFile);
      if (parsed) {
        this.notesById.set(parsed.id, parsed);
      }
    }

    this.recomputeLinks();
    return this.getSnapshot()!;
  }

  private walkMarkdownFiles(root: string, current: string, out: string[] = []): string[] {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return out;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') && IGNORED_DIRS.has(entry.name)) continue;
      if (IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        this.walkMarkdownFiles(root, full, out);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        out.push(full);
      }
    }
    return out;
  }

  private parseFile(root: string, absFile: string): VaultNoteDetail | null {
    try {
      const stat = fs.statSync(absFile);
      if (stat.size > 2 * 1024 * 1024) return null;
      const content = fs.readFileSync(absFile, 'utf8');
      const rel = path.relative(root, absFile);
      const id = normalizeNoteId(rel);
      const folder = folderOfNoteId(id);
      const fileStem = path.basename(absFile, '.md');

      let frontmatter: Record<string, unknown> = {};
      let rawBody = content;
      try {
        const parsed = matter(content);
        frontmatter = (parsed.data ?? {}) as Record<string, unknown>;
        rawBody = parsed.content;
      } catch {
        frontmatter = {};
        rawBody = content;
      }

      const headings = extractHeadings(rawBody);
      const fmTitle = typeof frontmatter.title === 'string' ? frontmatter.title.trim() : '';
      const h1 = headings[0] ?? '';
      const title = fmTitle || h1 || fileStem;
      const wikilinks = extractWikilinks(rawBody);
      const tags = extractTags(rawBody, frontmatter);
      const excerpt = buildExcerpt(rawBody);
      const wordCount = countWords(rawBody);

      return {
        id,
        title,
        folder,
        tags,
        wikilinks,
        headings,
        excerpt,
        wordCount,
        createdAt: Math.round(stat.birthtimeMs || stat.ctimeMs),
        modifiedAt: Math.round(stat.mtimeMs),
        hash: fnv1aHash(content),
        pinned: this.pinnedIds.has(id),
        frontmatter,
        content,
        rawBody,
        backlinks: [],
      };
    } catch {
      return null;
    }
  }

  private recomputeLinks(): void {
    const lookup = new Map<string, string>();
    for (const note of this.notesById.values()) {
      lookup.set(note.id.toLowerCase(), note.id);
      const baseName = path.basename(note.id).toLowerCase();
      if (!lookup.has(baseName)) lookup.set(baseName, note.id);
      const titleLower = note.title.toLowerCase();
      if (!lookup.has(titleLower)) lookup.set(titleLower, note.id);
      const aliases = note.frontmatter.aliases;
      if (Array.isArray(aliases)) {
        for (const alias of aliases) {
          if (typeof alias === 'string' && alias.trim()) {
            lookup.set(alias.trim().toLowerCase(), note.id);
          }
        }
      }
      note.backlinks = [];
    }

    const edgeMap = new Map<string, VaultEdge>();
    for (const note of this.notesById.values()) {
      for (const rawTarget of note.wikilinks) {
        const targetId =
          lookup.get(rawTarget.toLowerCase()) ??
          lookup.get(path.basename(rawTarget).toLowerCase());
        if (!targetId || targetId === note.id) continue;
        const key = `${note.id}-->${targetId}`;
        const existing = edgeMap.get(key);
        if (existing) {
          existing.weight += 1;
        } else {
          edgeMap.set(key, { source: note.id, target: targetId, weight: 1 });
        }
        const targetNote = this.notesById.get(targetId);
        if (targetNote && !targetNote.backlinks.includes(note.id)) {
          targetNote.backlinks.push(note.id);
        }
      }
    }
    this.edges = Array.from(edgeMap.values());
  }

  public getSnapshot(): VaultSnapshot | null {
    if (!this.vaultRoot) return null;
    const notes: VaultNoteSummary[] = [];
    const folderCounts = new Map<string, number>();
    let totalWords = 0;

    for (const detail of this.notesById.values()) {
      totalWords += detail.wordCount;
      folderCounts.set(detail.folder, (folderCounts.get(detail.folder) ?? 0) + 1);
      notes.push({
        id: detail.id,
        title: detail.title,
        folder: detail.folder,
        tags: detail.tags,
        wikilinks: detail.wikilinks,
        headings: detail.headings,
        excerpt: detail.excerpt,
        wordCount: detail.wordCount,
        createdAt: detail.createdAt,
        modifiedAt: detail.modifiedAt,
        hash: detail.hash,
        pinned: this.pinnedIds.has(detail.id),
        frontmatter: detail.frontmatter,
      });
    }

    notes.sort((a, b) => b.modifiedAt - a.modifiedAt);

    const folders: VaultFolderInfo[] = Array.from(folderCounts.entries())
      .map(([name, count]) => ({
        name,
        count,
        color: deterministicColorForFolder(name),
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    return {
      vaultPath: this.vaultRoot,
      vaultName: path.basename(this.vaultRoot) || 'Vault',
      notes,
      edges: this.edges,
      folders,
      pinnedIds: Array.from(this.pinnedIds),
      totalWords,
      hasSqliteVec: this.hasSqliteVec,
    };
  }

  public getAllNoteDetails(): VaultNoteDetail[] {
    return Array.from(this.notesById.values());
  }

  public readNote(noteId: string): VaultNoteDetail {
    const cached = this.notesById.get(noteId);
    if (cached) return cached;
    if (!this.vaultRoot) throw new Error('No vault open');
    const abs = this.resolveNoteFilePath(noteId);
    const parsed = this.parseFile(this.vaultRoot, abs);
    if (!parsed) throw new Error(`Note not found: ${noteId}`);
    this.notesById.set(parsed.id, parsed);
    return parsed;
  }

  public writeNote(noteId: string, content: string): VaultNoteDetail {
    if (!this.vaultRoot) throw new Error('No vault open');
    const targetPath = this.resolveNoteFilePath(noteId);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });

    const normalized = content.replace(/\r\n/g, '\n');
    const finalContent = normalized.endsWith('\n') ? normalized : `${normalized}\n`;
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, finalContent, 'utf8');
    fs.renameSync(tmpPath, targetPath);

    const parsed = this.parseFile(this.vaultRoot, targetPath);
    if (!parsed) throw new Error(`Failed to re-read saved note: ${noteId}`);
    this.notesById.set(parsed.id, parsed);
    this.recomputeLinks();
    return this.notesById.get(parsed.id)!;
  }

  public createNote(
    folder: string,
    title: string,
    body?: string,
    frontmatter?: Record<string, unknown>,
  ): VaultNoteDetail {
    if (!this.vaultRoot) throw new Error('No vault open');
    const safeTitle = title.replace(/[<>:"/\\|?*]+/g, '-').trim() || 'Untitled';
    const safeFolder = folder.trim() && folder !== 'Root' ? folder.replace(/[<>:"|?*]+/g, '-').trim() : '';
    const noteId = safeFolder ? `${safeFolder}/${safeTitle}` : safeTitle;
    const targetPath = this.resolveNoteFilePath(noteId);

    if (fs.existsSync(targetPath)) {
      return this.readNote(noteId);
    }

    const fm: Record<string, unknown> = {
      created: new Date().toISOString().slice(0, 10),
      ...(frontmatter ?? {}),
    };
    const bodyContent = body ?? `# ${safeTitle}\n\n`;
    const full = matter.stringify(bodyContent, fm);
    return this.writeNote(noteId, full);
  }

  public moveNote(noteId: string, targetFolder: string): VaultNoteDetail {
    if (!this.vaultRoot) throw new Error('No vault open');
    const oldPath = this.resolveNoteFilePath(noteId);
    if (!fs.existsSync(oldPath)) throw new Error(`Note not found: ${noteId}`);
    const baseName = path.basename(noteId);
    const cleanFolder = targetFolder.trim() && targetFolder !== 'Root' ? targetFolder.trim() : '';
    const newId = cleanFolder ? `${cleanFolder}/${baseName}` : baseName;
    const newPath = this.resolveNoteFilePath(newId);
    fs.mkdirSync(path.dirname(newPath), { recursive: true });
    fs.renameSync(oldPath, newPath);
    this.notesById.delete(noteId);
    const parsed = this.parseFile(this.vaultRoot, newPath);
    if (!parsed) throw new Error(`Failed to read moved note: ${newId}`);
    this.notesById.set(parsed.id, parsed);
    this.recomputeLinks();
    return parsed;
  }

  public startWatcher(onSnapshotUpdate: (snapshot: VaultSnapshot) => void): void {
    this.stopWatcher();
    if (!this.vaultRoot) return;
    const root = this.vaultRoot;

    this.watcher = chokidar.watch(root, {
      ignoreInitial: true,
      ignored: (p: string) => {
        const norm = p.replace(/\\/g, '/');
        return (
          norm.includes('/.obsidian') ||
          norm.includes('/.trash') ||
          norm.includes('/.git') ||
          norm.includes('/node_modules')
        );
      },
      awaitWriteFinish: {
        stabilityThreshold: 150,
        pollInterval: 50,
      },
    });

    const handleChange = (absPath: string, removed: boolean) => {
      if (!absPath.toLowerCase().endsWith('.md')) return;
      const rel = path.relative(root, absPath);
      const id = normalizeNoteId(rel);
      if (removed) {
        this.notesById.delete(id);
      } else {
        const parsed = this.parseFile(root, absPath);
        if (parsed) this.notesById.set(parsed.id, parsed);
      }

      if (this.debounceTimer) clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        this.recomputeLinks();
        const snap = this.getSnapshot();
        if (snap) onSnapshotUpdate(snap);
      }, 180);
    };

    this.watcher
      .on('add', (p) => handleChange(p, false))
      .on('change', (p) => handleChange(p, false))
      .on('unlink', (p) => handleChange(p, true));
  }

  public stopWatcher(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.watcher) {
      void this.watcher.close();
      this.watcher = null;
    }
  }
}

export function seedDemoVault(targetDir: string): string {
  const resolved = path.resolve(targetDir);
  fs.mkdirSync(resolved, { recursive: true });
  fs.mkdirSync(path.join(resolved, '.obsidian'), { recursive: true });

  const topicsByFolder: Record<string, string[]> = {
    Startup: [
      'Astrocortex Product Vision',
      'Voice-First Agent Loop',
      'Local-First Privacy Architecture',
      'Seed Deck Narrative',
      'Customer Discovery Interviews',
      'Zero-Latency PKM Benchmarks',
      'Pricing & Open Source Strategy',
      'Onboarding Flow Spec',
    ],
    Projects: [
      'Universe 3D Particle Engine',
      'SQLite Hybrid Vector Index',
      'Windows SMTC Bridge',
      'AudioSphere FFT Visualizer',
      'CalDAV Sync Adapter',
      'Custom GLSL Bloom Pipeline',
      'Keyboard Command Palette',
      'Markdown Wikilink Resolver',
    ],
    Neuroscience: [
      'Spaced Repetition & Synaptic Plasticity',
      'Hippocampal Indexing Theory',
      'Attention Networks & Flow State',
      'Memory Consolidation During REM',
      'Dopaminergic Reward Prediction',
      'Semantic Spreading Activation',
      'Working Memory Chunking Limits',
      'Default Mode Network Creativity',
    ],
    Ideas: [
      'Orbital Timeline Morph',
      'Ambient Voice Capture Shortcut',
      'Mood Resonance Correlation',
      'Celtic Knot Knowledge Topology',
      'Semantic Backlink Auto-Suggester',
      'Ephemeral Scratchpad Inbox',
      'Acoustic UI Feedback',
      'Cross-Folder Bridge Discovery',
    ],
    Books: [
      'How to Take Smart Notes',
      'The Design of Everyday Things',
      'Thinking in Systems',
      'Make It Stick',
      'Designing Data-Intensive Applications',
      'The Art of Doing Science',
      'Gödel Escher Bach',
      'Deep Work',
    ],
    Health: [
      'Zone 2 Aerobic Baseline',
      'Sleep Architecture Protocol',
      'Morning Sunlight & Circadian Anchor',
      'Strength Progression Log',
      'Caffeine Cutoff Timing',
      'Hydration & Electrolytes',
      'Mobility Routine',
      'HRV Recovery Notes',
    ],
    People: [
      'Elena Vance',
      'Marcus Chen',
      'Dr. Aria Patel',
      'Jonas Lindqvist',
      'Sofia Alvarez',
      'Liam OConnor',
      'Maya Takahashi',
      'Noah Lindholm',
    ],
    Meeting: [
      'Weekly Architecture Sync',
      'Design Critique — Glassmorphism',
      'Q4 Roadmap Alignment',
      'Audio Pipeline Latency Review',
      'Beta Tester Feedback Debrief',
      'Open-Meteo Integration Check',
    ],
    Writing: [
      'Why Spatial Knowledge Matters',
      'Notes as Living Constellations',
      'Building Without Cloud Lock-In',
      'The Return of Local Software',
      'Voice as the Fastest Thought Capture',
      'Shaders for Thought Visualization',
    ],
    Code: [
      'GLSL Point Sprite Antialiasing',
      'Web Worker Transferable Buffers',
      'SQLite FTS5 BM25 Ranking',
      'Reciprocal Rank Fusion Formula',
      'Electron Security & Context Isolation',
      'Atomic File Writes on Windows',
    ],
    Design: [
      'Obsidian Void Color System',
      'High-Contrast Pill Hierarchy',
      'Translucent Glassmorphic Cards',
      'Typography — Inter & JetBrains Mono',
      '9-Icon Semicircular Tool Arc',
      'Mood Gradient Slider Ergonomics',
    ],
    Inbox: [
      'Explore WebGPU Compute Shaders',
      'Test Kokoro-82M English Voices',
      'Review Open-Meteo Hourly Rain Alerts',
      'Draft Release Checklist v3',
    ],
  };

  const allNoteTitles: string[] = [];
  for (const list of Object.values(topicsByFolder)) {
    allNoteTitles.push(...list);
  }

  let idx = 0;
  for (const [folder, titles] of Object.entries(topicsByFolder)) {
    const folderDir = path.join(resolved, folder);
    fs.mkdirSync(folderDir, { recursive: true });
    for (const title of titles) {
      const linkA = allNoteTitles[(idx + 3) % allNoteTitles.length];
      const linkB = allNoteTitles[(idx + 11) % allNoteTitles.length];
      const linkC = allNoteTitles[(idx + 23) % allNoteTitles.length];
      const tagA = folder.toLowerCase();
      const tagB = idx % 2 === 0 ? 'evergreen' : 'active';
      const content = `---
title: "${title}"
tags:
  - ${tagA}
  - ${tagB}
status: ${idx % 3 === 0 ? 'seedling' : 'evergreen'}
---

# ${title}

Core synthesis inside **${folder}** exploring how [[${linkA}]] connects with [[${linkB}]].

## Key Insights
- Builds directly upon concepts from [[${linkC}]].
- Designed for 60 FPS local-first responsiveness and clear cognitive structure.
- Tagged #${tagA} #${tagB} #knowledge-graph.

## Next Steps
- [ ] Cross-link insights back to [[Astrocortex Product Vision]]
- [x] Verify deterministic indexing and FTS5 recall
`;
      const filePath = path.join(folderDir, `${title}.md`);
      if (!fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, content, 'utf8');
      }
      idx += 1;
    }
  }

  // Seed 30 days of Journal/YYYY-MM-DD.md entries for Today analytics & streaks
  const journalDir = path.join(resolved, 'Journal');
  fs.mkdirSync(journalDir, { recursive: true });
  const feelingsPool = [
    ['Grateful', 'Focused', 'Energized'],
    ['Calm', 'Hopeful', 'Motivated'],
    ['Focused', 'Curious', 'Creative'],
    ['Tired', 'Calm', 'Reflective'],
    ['Motivated', 'Grateful', 'Inspired'],
  ];
  const impactsPool = [
    ['Work', 'Health', 'Hobbies'],
    ['Work', 'Family', 'Friends'],
    ['Health', 'Learning', 'Identity'],
  ];

  const today = new Date();
  for (let offset = 29; offset >= 0; offset -= 1) {
    const d = new Date(today);
    d.setDate(today.getDate() - offset);
    const iso = d.toISOString().slice(0, 10);
    // Leave one gap 18 days ago so current streak is 18 and longest streak is 18
    if (offset === 18) continue;
    const mood = Math.min(96, Math.max(38, Math.round(62 + Math.sin(offset * 0.55) * 20 + (offset % 5) * 3)));
    const feelings = feelingsPool[offset % feelingsPool.length];
    const impacts = impactsPool[offset % impactsPool.length];
    const journalPath = path.join(journalDir, `${iso}.md`);
    if (!fs.existsSync(journalPath)) {
      const md = `---
date: "${iso}"
mood: ${mood}
feelings:
  - ${feelings[0]}
  - ${feelings[1]}
  - ${feelings[2]}
impacts:
  - ${impacts[0]}
  - ${impacts[1]}
tags:
  - journal
  - daily
---

# ${iso}

## Morning
Focused on advancing [[Universe 3D Particle Engine]] and keeping [[Zone 2 Aerobic Baseline]] consistent.

## Evening
Wrapped up key milestones with clarity. Connected insights from [[How to Take Smart Notes]].
`;
      fs.writeFileSync(journalPath, md, 'utf8');
    }
  }

  return resolved;
}
