import React, { useEffect, useRef, useState } from 'react';
import type { UniverseSettings, VaultNoteSummary, VaultSnapshot } from '../types/ipc';
import { DEFAULT_PARTICLE_COUNT, type UniverseGeometryPayload } from '../graphics/universeLayouts';
import { UniverseEngine } from '../graphics/UniverseEngine';
import { SHAPE_MODES } from '../components/CustomizeDrawer';

interface UniverseViewProps {
  snapshot: VaultSnapshot | null;
  settings: UniverseSettings;
  selectedFolder: string | null;
  onSelectShapeMode: (mode: UniverseSettings['shapeMode']) => void;
  onOpenNote: (noteId: string) => void;
}

export const UniverseView: React.FC<UniverseViewProps> = ({
  snapshot,
  settings,
  selectedFolder,
  onSelectShapeMode,
  onOpenNote,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<UniverseEngine | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const notesRef = useRef<VaultNoteSummary[]>([]);

  const [fps, setFps] = useState(60);
  const [hoveredNote, setHoveredNote] = useState<{ note: VaultNoteSummary; x: number; y: number } | null>(null);
  const [building, setBuilding] = useState(true);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const engine = new UniverseEngine(el, settings, setFps);
    engineRef.current = engine;

    const onResize = () => engine.resize();
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('resize', onResize);
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.updateSettings(settings);
  }, [settings]);

  useEffect(() => {
    if (!snapshot) return;
    setBuilding(true);
    const activeNotes = selectedFolder
      ? snapshot.notes.filter((n) => n.folder === selectedFolder)
      : snapshot.notes;
    notesRef.current = activeNotes;

    const activeIds = new Set(activeNotes.map((n) => n.id));
    const activeEdges = snapshot.edges.filter((e) => activeIds.has(e.source) && activeIds.has(e.target));

    workerRef.current?.terminate();
    const worker = new Worker(new URL('../workers/universeWorker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (ev: MessageEvent<UniverseGeometryPayload>) => {
      engineRef.current?.setGeometry(ev.data);
      setBuilding(false);
    };

    worker.postMessage({
      notes: activeNotes,
      edges: activeEdges,
      folders: snapshot.folders,
      particleCount: DEFAULT_PARTICLE_COUNT,
    });

    return () => {
      worker.terminate();
    };
  }, [snapshot, selectedFolder]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const idx = engineRef.current?.pickHeroNode(e.clientX, e.clientY) ?? null;
    if (idx !== null && notesRef.current[idx]) {
      setHoveredNote({ note: notesRef.current[idx]!, x: e.clientX, y: e.clientY });
    } else if (hoveredNote) {
      setHoveredNote(null);
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const idx = engineRef.current?.pickHeroNode(e.clientX, e.clientY) ?? null;
    if (idx !== null && notesRef.current[idx]) {
      onOpenNote(notesRef.current[idx]!.id);
    }
  };

  const nodeCount = selectedFolder
    ? (snapshot?.notes.filter((n) => n.folder === selectedFolder).length ?? 0)
    : (snapshot?.notes.length ?? 0);
  const edgeCount = snapshot?.edges.length ?? 0;

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <div
        ref={containerRef}
        onPointerMove={handlePointerMove}
        onClick={handleClick}
        style={{ width: '100%', height: '100%', cursor: hoveredNote ? 'pointer' : 'grab' }}
      />

      {/* Single-row horizontally snapped 10-mode formation dock */}
      <nav
        aria-label="Universe shape formations"
        className="glass-card snap-row"
        style={{
          position: 'absolute',
          left: 16,
          bottom: 16,
          right: 210,
          maxWidth: 'fit-content',
          padding: 4,
          borderRadius: 999,
          zIndex: 12,
        }}
      >
        {SHAPE_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            className={`pill-tab ${settings.shapeMode === m.id ? 'is-active' : ''}`}
            aria-pressed={settings.shapeMode === m.id}
            style={{ fontSize: 11.5, padding: '5px 11px' }}
            onClick={() => onSelectShapeMode(m.id)}
          >
            {m.label}
          </button>
        ))}
      </nav>

      {/* Top-right monospace telemetry HUD */}
      <div
        className="glass-card mono"
        style={{
          position: 'absolute',
          right: 16,
          top: 14,
          padding: '6px 12px',
          fontSize: 11.5,
          color: 'var(--text-secondary)',
          zIndex: 12,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <span>
          {nodeCount.toLocaleString()} nodes · {edgeCount.toLocaleString()} edges ·{' '}
          {DEFAULT_PARTICLE_COUNT.toLocaleString()} particles
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--accent-emerald)' }}>
          <span
            aria-hidden="true"
            style={{
              width: 6,
              height: 6,
              borderRadius: 999,
              background: 'var(--accent-emerald)',
            }}
          />
          {fps} FPS
        </span>
        {building && <span style={{ color: 'var(--accent-gold)' }}>Indexing…</span>}
      </div>

      {hoveredNote && (
        <div
          className="glass-card-strong"
          style={{
            position: 'fixed',
            left: Math.min(window.innerWidth - 280, hoveredNote.x + 14),
            top: Math.min(window.innerHeight - 90, hoveredNote.y + 14),
            padding: '8px 12px',
            pointerEvents: 'none',
            zIndex: 40,
            maxWidth: 260,
          }}
        >
          <div style={{ fontWeight: 600, fontSize: 12.5 }}>{hoveredNote.note.title}</div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
            {hoveredNote.note.folder} · {hoveredNote.note.wordCount} words
          </div>
        </div>
      )}
    </div>
  );
};
