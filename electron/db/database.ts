import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type {
  ActivityStats,
  AgentMemoryEntry,
  CalendarEventItem,
  SearchHit,
  ToolArcKey,
  VaultEdge,
  VaultNoteDetail,
} from '../../src/types/ipc';

// eslint-disable-next-line @typescript-eslint/no-require-imports
import * as sqliteVec from 'sqlite-vec';

export class CortexDatabase {
  private db: DatabaseSync;
  public readonly hasSqliteVec: boolean;

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath, { allowExtension: true });
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');

    let vecLoaded = false;
    try {
      sqliteVec.load(this.db);
      vecLoaded = true;
    } catch {
      vecLoaded = false;
    }
    this.hasSqliteVec = vecLoaded;

    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS notes (
        vault_path TEXT NOT NULL,
        id TEXT NOT NULL,
        title TEXT NOT NULL,
        folder TEXT NOT NULL,
        tags_text TEXT NOT NULL DEFAULT '',
        excerpt TEXT NOT NULL DEFAULT '',
        body TEXT NOT NULL DEFAULT '',
        word_count INTEGER NOT NULL DEFAULT 0,
        modified_at INTEGER NOT NULL DEFAULT 0,
        hash TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (vault_path, id)
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
        vault_path UNINDEXED,
        id UNINDEXED,
        title,
        folder,
        tags_text,
        body,
        tokenize = 'porter unicode61'
      );

      CREATE TABLE IF NOT EXISTS links (
        vault_path TEXT NOT NULL,
        source_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        weight INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (vault_path, source_id, target_id)
      );

      CREATE TABLE IF NOT EXISTS embeddings (
        vault_path TEXT NOT NULL,
        note_id TEXT NOT NULL,
        model TEXT NOT NULL,
        dims INTEGER NOT NULL,
        vector BLOB NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (vault_path, note_id)
      );

      CREATE TABLE IF NOT EXISTS agent_memory (
        id TEXT PRIMARY KEY,
        key TEXT NOT NULL,
        content TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS agent_activity (
        id TEXT PRIMARY KEY,
        tool TEXT NOT NULL,
        label TEXT NOT NULL,
        status TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        timestamp INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS calendar_events (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        color TEXT NOT NULL DEFAULT '#38BDF8',
        location TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'local'
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pinned_notes (
        vault_path TEXT NOT NULL,
        note_id TEXT NOT NULL,
        pinned_at INTEGER NOT NULL,
        PRIMARY KEY (vault_path, note_id)
      );
    `);

    if (this.hasSqliteVec) {
      try {
        this.db.exec(`
          CREATE VIRTUAL TABLE IF NOT EXISTS vec_notes USING vec0(
            note_key TEXT PRIMARY KEY,
            embedding float[768]
          );
        `);
      } catch {
        // Ignore if virtual table dims differ; fallback BLOB search handles any dimension
      }
    }
  }

  public syncVault(vaultPath: string, notes: VaultNoteDetail[], edges: VaultEdge[]): void {
    const deleteNotes = this.db.prepare('DELETE FROM notes WHERE vault_path = ?');
    const deleteFts = this.db.prepare('DELETE FROM notes_fts WHERE vault_path = ?');
    const deleteLinks = this.db.prepare('DELETE FROM links WHERE vault_path = ?');

    const insertNote = this.db.prepare(`
      INSERT INTO notes (vault_path, id, title, folder, tags_text, excerpt, body, word_count, modified_at, hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertFts = this.db.prepare(`
      INSERT INTO notes_fts (vault_path, id, title, folder, tags_text, body)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    const insertLink = this.db.prepare(`
      INSERT OR REPLACE INTO links (vault_path, source_id, target_id, weight)
      VALUES (?, ?, ?, ?)
    `);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      deleteNotes.run(vaultPath);
      deleteFts.run(vaultPath);
      deleteLinks.run(vaultPath);

      for (const n of notes) {
        const tagsText = n.tags.join(' ');
        insertNote.run(
          vaultPath,
          n.id,
          n.title,
          n.folder,
          tagsText,
          n.excerpt,
          n.rawBody,
          n.wordCount,
          n.modifiedAt,
          n.hash,
        );
        insertFts.run(vaultPath, n.id, n.title, n.folder, tagsText, n.rawBody);
      }

      for (const e of edges) {
        insertLink.run(vaultPath, e.source, e.target, e.weight);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public upsertEmbedding(vaultPath: string, noteId: string, model: string, vector: Float32Array): void {
    const buf = Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO embeddings (vault_path, note_id, model, dims, vector, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(vaultPath, noteId, model, vector.length, buf, Date.now());

    if (this.hasSqliteVec && vector.length === 768) {
      try {
        const noteKey = `${vaultPath}::${noteId}`;
        this.db.prepare('DELETE FROM vec_notes WHERE note_key = ?').run(noteKey);
        this.db
          .prepare('INSERT INTO vec_notes (note_key, embedding) VALUES (?, ?)')
          .run(noteKey, buf);
      } catch {
        // Fallback table `embeddings` remains authoritative
      }
    }
  }

  public searchFts(vaultPath: string, query: string, limit = 20): SearchHit[] {
    const tokens = query
      .trim()
      .split(/\s+/)
      .map((t) => t.replace(/["'*:^(){}[\]]/g, ''))
      .filter(Boolean);
    if (tokens.length === 0) return [];

    const ftsQuery = tokens.map((t) => `"${t}"*`).join(' ');
    try {
      const rows = this.db
        .prepare(
          `SELECT n.id, n.title, n.folder, n.excerpt, -bm25(notes_fts, 10.0, 2.0, 4.0, 1.0) AS score
           FROM notes_fts
           JOIN notes n ON n.vault_path = notes_fts.vault_path AND n.id = notes_fts.id
           WHERE notes_fts MATCH ? AND notes_fts.vault_path = ?
           ORDER BY score DESC
           LIMIT ?`,
        )
        .all(ftsQuery, vaultPath, limit) as Array<{
        id: string;
        title: string;
        folder: string;
        excerpt: string;
        score: number;
      }>;

      return rows.map((r) => ({
        id: r.id,
        title: r.title,
        folder: r.folder,
        excerpt: r.excerpt,
        score: Number(r.score ?? 0),
        matchType: 'fts',
      }));
    } catch {
      // Fallback LIKE search if FTS query syntax is unusual
      const like = `%${query.trim()}%`;
      const rows = this.db
        .prepare(
          `SELECT id, title, folder, excerpt FROM notes
           WHERE vault_path = ? AND (title LIKE ? OR body LIKE ? OR tags_text LIKE ?)
           LIMIT ?`,
        )
        .all(vaultPath, like, like, like, limit) as Array<{
        id: string;
        title: string;
        folder: string;
        excerpt: string;
      }>;
      return rows.map((r, idx) => ({
        id: r.id,
        title: r.title,
        folder: r.folder,
        excerpt: r.excerpt,
        score: Math.max(0.1, 1 - idx * 0.05),
        matchType: 'fts',
      }));
    }
  }

  public hybridSearch(
    vaultPath: string,
    query: string,
    queryVector?: Float32Array,
    limit = 20,
  ): SearchHit[] {
    const ftsHits = this.searchFts(vaultPath, query, limit * 2);
    if (!queryVector || queryVector.length === 0) {
      return ftsHits.slice(0, limit);
    }

    const embRows = this.db
      .prepare(
        `SELECT e.note_id, e.vector, n.title, n.folder, n.excerpt
         FROM embeddings e
         JOIN notes n ON n.vault_path = e.vault_path AND n.id = e.note_id
         WHERE e.vault_path = ?`,
      )
      .all(vaultPath) as Array<{
      note_id: string;
      vector: Uint8Array;
      title: string;
      folder: string;
      excerpt: string;
    }>;

    if (embRows.length === 0) return ftsHits.slice(0, limit);

    const vecScored = embRows
      .map((row) => {
        const view = new Float32Array(
          row.vector.buffer,
          row.vector.byteOffset,
          Math.floor(row.vector.byteLength / 4),
        );
        return {
          id: row.note_id,
          title: row.title,
          folder: row.folder,
          excerpt: row.excerpt,
          sim: cosineSimilarity(queryVector, view),
        };
      })
      .sort((a, b) => b.sim - a.sim)
      .slice(0, limit * 2);

    // Reciprocal Rank Fusion
    const k = 60;
    const fused = new Map<string, SearchHit>();

    ftsHits.forEach((hit, rank) => {
      fused.set(hit.id, {
        ...hit,
        score: 1 / (k + rank + 1),
        matchType: 'fts',
      });
    });

    vecScored.forEach((hit, rank) => {
      const rrf = 1 / (k + rank + 1);
      const existing = fused.get(hit.id);
      if (existing) {
        existing.score += rrf;
        existing.matchType = 'hybrid';
      } else {
        fused.set(hit.id, {
          id: hit.id,
          title: hit.title,
          folder: hit.folder,
          excerpt: hit.excerpt,
          score: rrf,
          matchType: 'vector',
        });
      }
    });

    return Array.from(fused.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  public getPinnedIds(vaultPath: string): string[] {
    const rows = this.db
      .prepare('SELECT note_id FROM pinned_notes WHERE vault_path = ? ORDER BY pinned_at DESC')
      .all(vaultPath) as Array<{ note_id: string }>;
    return rows.map((r) => r.note_id);
  }

  public setPinned(vaultPath: string, noteId: string, pinned: boolean): string[] {
    if (pinned) {
      this.db
        .prepare('INSERT OR REPLACE INTO pinned_notes (vault_path, note_id, pinned_at) VALUES (?, ?, ?)')
        .run(vaultPath, noteId, Date.now());
    } else {
      this.db
        .prepare('DELETE FROM pinned_notes WHERE vault_path = ? AND note_id = ?')
        .run(vaultPath, noteId);
    }
    return this.getPinnedIds(vaultPath);
  }

  public listMemory(): AgentMemoryEntry[] {
    const rows = this.db
      .prepare('SELECT id, key, content, category, updated_at FROM agent_memory ORDER BY updated_at DESC')
      .all() as Array<{
      id: string;
      key: string;
      content: string;
      category: string;
      updated_at: number;
    }>;
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      content: r.content,
      category: r.category,
      updatedAt: r.updated_at,
    }));
  }

  public upsertMemory(key: string, content: string, category = 'general'): AgentMemoryEntry {
    const existing = this.db
      .prepare('SELECT id FROM agent_memory WHERE key = ?')
      .get(key) as { id: string } | undefined;
    const id = existing?.id ?? `mem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const updatedAt = Date.now();
    this.db
      .prepare(
        'INSERT OR REPLACE INTO agent_memory (id, key, content, category, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, key, content, category, updatedAt);
    return { id, key, content, category, updatedAt };
  }

  public deleteMemory(id: string): void {
    this.db.prepare('DELETE FROM agent_memory WHERE id = ?').run(id);
  }

  public logActivity(entry: {
    id: string;
    tool: ToolArcKey;
    label: string;
    status: string;
    durationMs: number;
    summary: string;
    timestamp: number;
  }): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO agent_activity (id, tool, label, status, duration_ms, summary, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(entry.id, entry.tool, entry.label, entry.status, entry.durationMs, entry.summary, entry.timestamp);
  }

  public getActivityStats(): ActivityStats {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const dayStartMs = startOfDay.getTime();

    const todayRows = this.db
      .prepare('SELECT timestamp FROM agent_activity WHERE timestamp >= ?')
      .all(dayStartMs) as Array<{ timestamp: number }>;

    const hourlyBuckets = new Array<number>(24).fill(0);
    for (const row of todayRows) {
      const hour = new Date(row.timestamp).getHours();
      if (hour >= 0 && hour < 24) {
        hourlyBuckets[hour] = (hourlyBuckets[hour] ?? 0) + 1;
      }
    }

    const recentRows = this.db
      .prepare(
        `SELECT id, tool, label, status, duration_ms, summary, timestamp
         FROM agent_activity ORDER BY timestamp DESC LIMIT 50`,
      )
      .all() as Array<{
      id: string;
      tool: string;
      label: string;
      status: string;
      duration_ms: number;
      summary: string;
      timestamp: number;
    }>;

    return {
      totalToday: todayRows.length,
      hourlyBuckets,
      recent: recentRows.map((r) => ({
        id: r.id,
        tool: r.tool as ToolArcKey,
        label: r.label,
        status: r.status,
        durationMs: r.duration_ms,
        summary: r.summary,
        timestamp: r.timestamp,
      })),
    };
  }

  public listCalendarEvents(): CalendarEventItem[] {
    const rows = this.db
      .prepare(
        `SELECT id, title, date, start_time, end_time, color, location, description, source
         FROM calendar_events ORDER BY date ASC, start_time ASC`,
      )
      .all() as Array<{
      id: string;
      title: string;
      date: string;
      start_time: string;
      end_time: string;
      color: string;
      location: string;
      description: string;
      source: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      date: r.date,
      startTime: r.start_time,
      endTime: r.end_time,
      color: r.color,
      location: r.location,
      description: r.description,
      source: (r.source as CalendarEventItem['source']) ?? 'local',
    }));
  }

  public saveCalendarEvent(ev: CalendarEventItem): CalendarEventItem[] {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO calendar_events (id, title, date, start_time, end_time, color, location, description, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ev.id,
        ev.title,
        ev.date,
        ev.startTime,
        ev.endTime,
        ev.color || '#38BDF8',
        ev.location ?? '',
        ev.description ?? '',
        ev.source ?? 'local',
      );
    return this.listCalendarEvents();
  }

  public deleteCalendarEvent(id: string): CalendarEventItem[] {
    this.db.prepare('DELETE FROM calendar_events WHERE id = ?').run(id);
    return this.listCalendarEvents();
  }

  public getSetting<T>(key: string, fallback: T): T {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    if (!row) return fallback;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return fallback;
    }
  }

  public setSetting(key: string, value: unknown): void {
    this.db
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run(key, JSON.stringify(value));
  }

  public getDbPath(): string {
    return path.resolve('.');
  }

  public close(): void {
    this.db.close();
  }
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 1e-8 ? dot / denom : 0;
}
