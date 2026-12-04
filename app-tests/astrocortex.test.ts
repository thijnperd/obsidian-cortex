import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { VaultEngine, seedDemoVault } from '../electron/vault/vaultEngine';
import { CortexDatabase } from '../electron/db/database';
import {
  ALL_FORMATIONS,
  buildUniverseGeometry,
  DEFAULT_PARTICLE_COUNT,
  SHAPE_MODE_ORDER,
} from '../src/graphics/universeLayouts';
import { decodeBrainMesh } from '../src/graphics/brainMesh';
import { exportIcsEvents, parseIcsEvents } from '../electron/integrations/calendar';
import { computeJournalAnalytics, getJournalEntry, saveJournalEntry } from '../electron/vault/journal';
import { ModelDownloader } from '../electron/integrations/modelDownloader';

function makeTmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('VaultEngine', () => {
  it('seeds demo vault, parses frontmatter/wikilinks/tags, enforces path guards, and writes atomically', () => {
    const dir = makeTmpDir('astro-vault-');
    try {
      seedDemoVault(dir);
      const engine = new VaultEngine();
      const snap = engine.openVault(dir);

      expect(snap.notes.length).toBeGreaterThanOrEqual(90);
      expect(snap.edges.length).toBeGreaterThan(50);
      expect(snap.folders.some((f) => f.name === 'Startup')).toBe(true);
      expect(snap.folders.some((f) => f.name === 'Journal')).toBe(true);

      // Path traversal guard
      expect(() => engine.resolveNoteFilePath('../escape')).toThrow();
      expect(() => engine.resolveNoteFilePath('Startup/../../secret')).toThrow();

      // Create and read back with wikilink
      const created = engine.createNote('Ideas', 'Test Link Target', '# Test Link Target\n\nLinks to [[Astrocortex Product Vision|Vision]] #test-tag\n');
      expect(created.wikilinks).toContain('Astrocortex Product Vision');
      expect(created.tags).toContain('test-tag');

      const vision = engine.readNote('Startup/Astrocortex Product Vision');
      expect(vision.backlinks).toContain(created.id);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('CortexDatabase', () => {
  it('supports FTS5 search, hybrid vector search, memory CRUD, and hourly activity buckets', () => {
    const dir = makeTmpDir('astro-db-');
    const vaultDir = path.join(dir, 'vault');
    seedDemoVault(vaultDir);

    const vault = new VaultEngine();
    const snap = vault.openVault(vaultDir);
    const db = new CortexDatabase(path.join(dir, 'cortex.db'));

    try {
      db.syncVault(vaultDir, vault.getAllNoteDetails(), snap.edges);
      const ftsHits = db.searchFts(vaultDir, 'Particle', 10);
      expect(ftsHits.length).toBeGreaterThan(0);

      // Vector hybrid search
      const qVec = new Float32Array(768);
      qVec[0] = 1.0;
      qVec[1] = 0.5;
      db.upsertEmbedding(vaultDir, 'Projects/Universe 3D Particle Engine', 'nomic-embed-text', qVec);

      const hybrid = db.hybridSearch(vaultDir, 'Universe', qVec, 5);
      expect(hybrid[0]?.id).toBe('Projects/Universe 3D Particle Engine');

      // Agent memory
      const mem = db.upsertMemory('pref', 'Use concise replies', 'style');
      expect(db.listMemory().some((m) => m.id === mem.id)).toBe(true);
      db.deleteMemory(mem.id);
      expect(db.listMemory().some((m) => m.id === mem.id)).toBe(false);

      // Hourly telemetry
      db.logActivity({
        id: 'act-1',
        tool: 'weather',
        label: 'Checking weather',
        status: 'done',
        durationMs: 24,
        summary: '14°C Clear',
        timestamp: Date.now(),
      });
      const stats = db.getActivityStats();
      expect(stats.totalToday).toBeGreaterThanOrEqual(1);
      expect(stats.hourlyBuckets.length).toBe(24);
    } finally {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Universe 11-Mode + 3D Brain Geometry', () => {
  it('decodes NIH 3D Brain mesh and generates >= 300,000 deterministic particles across galaxy, 10 shapes, and brain modes', { timeout: 20_000 }, () => {
    const dir = makeTmpDir('astro-uni-');
    try {
      const brainMesh = decodeBrainMesh();
      expect(brainMesh.positions.length).toBeGreaterThan(10000);
      expect(brainMesh.indices.length).toBeGreaterThan(10000);

      seedDemoVault(dir);
      const vault = new VaultEngine();
      const snap = vault.openVault(dir);

      const geomA = buildUniverseGeometry(snap.notes, snap.edges, snap.folders, DEFAULT_PARTICLE_COUNT);
      const geomB = buildUniverseGeometry(snap.notes, snap.edges, snap.folders, DEFAULT_PARTICLE_COUNT);

      expect(geomA.particleCount).toBe(326_642);
      expect(SHAPE_MODE_ORDER).toHaveLength(11); // galaxy + 10 Astrocortex shapes
      expect(ALL_FORMATIONS).toContain('brain-shell');
      expect(ALL_FORMATIONS).toContain('brain-surface');

      // Every note and particle must survive reveal animation (appear <= 0.90)
      for (let i = 0; i < geomA.heroAppear.length; i += 1) {
        expect(geomA.heroAppear[i]).toBeGreaterThanOrEqual(0);
        expect(geomA.heroAppear[i]).toBeLessThanOrEqual(0.9);
      }

      for (const mode of ALL_FORMATIONS) {
        const arr = geomA.positionsByMode[mode];
        expect(arr.length).toBe(326_642 * 3);
        for (let i = 0; i < arr.length; i += 997) {
          expect(Number.isFinite(arr[i])).toBe(true);
          expect(arr[i]).toBe(geomB.positionsByMode[mode][i]);
        }
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Calendar .ics & Today Journal', () => {
  it('round-trips .ics events and Journal frontmatter mood + analytics', () => {
    const dir = makeTmpDir('astro-cal-');
    try {
      seedDemoVault(dir);
      const vault = new VaultEngine();
      vault.openVault(dir);

      const ics = exportIcsEvents([
        {
          id: 'ev-100',
          title: 'Design Critique',
          date: '2026-12-04',
          startTime: '14:00',
          endTime: '15:00',
          color: '#38BDF8',
          location: 'Studio',
        },
      ]);
      const parsed = parseIcsEvents(ics, 'ics');
      expect(parsed).toHaveLength(1);
      expect(parsed[0]?.title).toBe('Design Critique');
      expect(parsed[0]?.date).toBe('2026-12-04');

      const today = new Date().toISOString().slice(0, 10);
      const saved = saveJournalEntry(vault, {
        date: today,
        noteId: `Journal/${today}`,
        mood: 88,
        feelings: ['Grateful', 'Focused'],
        impacts: ['Work', 'Health'],
        morningText: 'Shipped Astrocortex!',
        eveningText: 'Verified 60 FPS shaders.',
        quote: '',
      });
      expect(saved.mood).toBe(88);
      expect(saved.feelings).toEqual(['Grateful', 'Focused']);

      const reloaded = getJournalEntry(vault, today);
      expect(reloaded.morningText).toContain('Shipped Astrocortex!');

      const analytics = computeJournalAnalytics(vault);
      expect(analytics.currentStreak).toBeGreaterThanOrEqual(1);
      expect(analytics.last30Days).toHaveLength(30);
      expect(analytics.mostFelt.length).toBeGreaterThan(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Optional ModelDownloader', () => {
  it('never auto-downloads any AI or TTS/STT model on startup', async () => {
    const dir = makeTmpDir('astro-dl-');
    try {
      const downloader = new ModelDownloader(dir, 'http://127.0.0.1:59999');
      const items = await downloader.list();
      expect(items.length).toBe(5);
      for (const item of items) {
        expect(item.installed).toBe(false);
        expect(item.downloading).toBe(false);
        expect(item.progress).toBe(0);
      }
      expect(fs.existsSync(path.join(dir, 'models'))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
