import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Play, X } from 'lucide-react';
import type { BrainRenderStyle, UniverseSettings, VaultNoteSummary, VaultSnapshot } from '../types/ipc';
import {
  DEFAULT_PARTICLE_COUNT,
  type SpatialFormation,
  type UniverseGeometryPayload,
} from '../graphics/universeLayouts';
import { UniverseEngine, type ProjectedNodeLabel } from '../graphics/UniverseEngine';
import { SHAPE_MODES } from '../components/CustomizeDrawer';
import { BrainView } from './BrainView';

interface SpatialWorkspaceViewProps {
  mode: 'universe' | 'brain';
  snapshot: VaultSnapshot | null;
  settings: UniverseSettings;
  selectedFolder: string | null;
  onSelectFolder: (folder: string | null) => void;
  onUpdateUniverse: (patch: Partial<UniverseSettings>) => void;
  onOpenNote: (noteId: string) => void;
}

const BRAIN_STYLES: Array<{ id: BrainRenderStyle; label: string }> = [
  { id: 'shell', label: 'Cortical shell' },
  { id: 'notes', label: 'Notes form brain' },
  { id: 'force', label: 'Force graph' },
];

export const SpatialWorkspaceView: React.FC<SpatialWorkspaceViewProps> = ({
  mode,
  snapshot,
  settings,
  selectedFolder,
  onSelectFolder,
  onUpdateUniverse,
  onOpenNote,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<UniverseEngine | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const notesRef = useRef<VaultNoteSummary[]>([]);

  const [fps, setFps] = useState(60);
  const [labels, setLabels] = useState<ProjectedNodeLabel[]>([]);
  const [hoveredNote, setHoveredNote] = useState<{ note: VaultNoteSummary; x: number; y: number } | null>(null);
  const [previewNote, setPreviewNote] = useState<VaultNoteSummary | null>(null);
  const [building, setBuilding] = useState(true);

  const useForceGraph = mode === 'brain' && settings.brainStyle === 'force';

  const desiredFormation: SpatialFormation =
    mode === 'brain'
      ? settings.brainStyle === 'notes'
        ? 'brain-surface'
        : 'brain-shell'
      : settings.shapeMode;

  const filteredNotes = useMemo(() => {
    const all = snapshot?.notes ?? [];
    return selectedFolder ? all.filter((n) => n.folder === selectedFolder) : all;
  }, [snapshot, selectedFolder]);

  // Mount one persistent WebGL engine across Universe <-> Brain so dots visibly fly into place
  useEffect(() => {
    const el = containerRef.current;
    if (!el || useForceGraph) return;

    const engine = new UniverseEngine(el, settings, desiredFormation, setFps, setLabels);
    engineRef.current = engine;

    const onResize = () => engine.resize();
    window.addEventListener('resize', onResize);

    return () => {
      window.removeEventListener('resize', onResize);
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useForceGraph]);

  useEffect(() => {
    if (!useForceGraph) {
      engineRef.current?.updateSettings(settings, desiredFormation);
    }
  }, [settings, desiredFormation, useForceGraph]);

  useEffect(() => {
    if (!snapshot || useForceGraph) return;
    setBuilding(true);
    notesRef.current = filteredNotes;

    const activeIds = new Set(filteredNotes.map((n) => n.id));
    const activeEdges = snapshot.edges.filter((e) => activeIds.has(e.source) && activeIds.has(e.target));

    workerRef.current?.terminate();
    const worker = new Worker(new URL('../workers/universeWorker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;

    worker.onmessage = (ev: MessageEvent<UniverseGeometryPayload>) => {
      engineRef.current?.setGeometry(ev.data, filteredNotes);
      setBuilding(false);
    };

    worker.postMessage({
      notes: filteredNotes,
      edges: activeEdges,
      folders: snapshot.folders,
      particleCount: DEFAULT_PARTICLE_COUNT,
    });

    return () => {
      worker.terminate();
    };
  }, [snapshot, filteredNotes, useForceGraph]);

  if (useForceGraph) {
    return (
      <div style={{ position: 'relative', width: '100%', height: '100%' }}>
        <BrainView
          snapshot={snapshot}
          selectedFolder={selectedFolder}
          onSelectFolder={onSelectFolder}
          onOpenNote={onOpenNote}
        />
        <div
          className="glass-card"
          role="group"
          aria-label="Brain representation"
          style={{
            position: 'absolute',
            left: 16,
            bottom: 16,
            padding: 3,
            borderRadius: 999,
            display: 'flex',
            gap: 2,
            zIndex: 25,
          }}
        >
          {BRAIN_STYLES.map((b) => (
            <button
              key={b.id}
              type="button"
              className={`pill-tab ${settings.brainStyle === b.id ? 'is-active' : ''}`}
              aria-pressed={settings.brainStyle === b.id}
              style={{ fontSize: 11.5, padding: '4px 10px' }}
              onClick={() => onUpdateUniverse({ brainStyle: b.id })}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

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
      const picked = notesRef.current[idx]!;
      if (mode === 'brain') {
        setPreviewNote(picked);
      } else {
        onOpenNote(picked.id);
      }
    }
  };

  const nodeCount = filteredNotes.length;
  const edgeCount = snapshot?.edges.length ?? 0;

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      <div
        ref={containerRef}
        onPointerMove={handlePointerMove}
        onClick={handleClick}
        style={{ width: '100%', height: '100%', cursor: hoveredNote ? 'pointer' : 'grab' }}
      />

      {/* Projected crisp white hub labels in Brain view */}
      {mode === 'brain' && (
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', overflow: 'hidden' }}>
          {labels.map(
            (l) =>
              l.visible && (
                <div
                  key={l.id}
                  style={{
                    position: 'absolute',
                    left: l.x,
                    top: l.y,
                    transform: 'translate(-50%, -135%)',
                    fontSize: 11,
                    fontWeight: 500,
                    color: '#FFFFFF',
                    textShadow: '0 1px 8px rgba(0,0,0,0.92)',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {l.title}
                </div>
              ),
          )}
        </div>
      )}

      {/* Brain top filter bar */}
      {mode === 'brain' && (
        <div
          className="glass-card"
          style={{
            position: 'absolute',
            top: 14,
            left: 16,
            right: 16,
            padding: '6px 10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            zIndex: 12,
          }}
        >
          <div className="snap-row" role="group" aria-label="Brain folder filters" style={{ gap: 6 }}>
            <button
              type="button"
              className={`pill-tab ${selectedFolder === null ? 'is-active' : ''}`}
              aria-pressed={selectedFolder === null}
              onClick={() => onSelectFolder(null)}
            >
              Whole brain
            </button>
            {(snapshot?.folders ?? []).map((f) => (
              <button
                key={f.name}
                type="button"
                className={`pill-tab ${selectedFolder === f.name ? 'is-active' : ''}`}
                aria-pressed={selectedFolder === f.name}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}
                onClick={() => onSelectFolder(selectedFolder === f.name ? null : f.name)}
              >
                <span className="folder-dot" aria-hidden="true" style={{ background: f.color }} />
                <span>{f.name}</span>
              </button>
            ))}
          </div>
          <span className="badge-mono" style={{ flexShrink: 0 }}>
            {nodeCount} notes
          </span>
        </div>
      )}

      {/* Universe bottom dock: Galaxy + 10 Shape Modes + Replay Flight button */}
      {mode === 'universe' && (
        <div
          style={{
            position: 'absolute',
            left: 16,
            bottom: 16,
            right: 200,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            zIndex: 12,
          }}
        >
          <nav
            aria-label="Universe shape formations"
            className="glass-card snap-row"
            style={{
              maxWidth: 'calc(100% - 120px)',
              padding: 4,
              borderRadius: 999,
            }}
          >
            {SHAPE_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                className={`pill-tab ${settings.shapeMode === m.id ? 'is-active' : ''}`}
                aria-pressed={settings.shapeMode === m.id}
                style={{ fontSize: 11.5, padding: '5px 11px' }}
                onClick={() => onUpdateUniverse({ shapeMode: m.id })}
              >
                {m.label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            className="btn-glass"
            style={{ padding: '6px 11px', fontSize: 11.5, flexShrink: 0 }}
            onClick={() => engineRef.current?.replayReveal()}
            title="Replay dot-flight arrival animation"
          >
            <Play size={11} aria-hidden="true" />
            <span>Replay</span>
          </button>
        </div>
      )}

      {/* Brain bottom-left representation switcher */}
      {mode === 'brain' && (
        <div
          className="glass-card"
          role="group"
          aria-label="Brain representation"
          style={{
            position: 'absolute',
            left: 16,
            bottom: 16,
            padding: 3,
            borderRadius: 999,
            display: 'flex',
            gap: 2,
            zIndex: 15,
          }}
        >
          {BRAIN_STYLES.map((b) => (
            <button
              key={b.id}
              type="button"
              className={`pill-tab ${settings.brainStyle === b.id ? 'is-active' : ''}`}
              aria-pressed={settings.brainStyle === b.id}
              style={{ fontSize: 11.5, padding: '4px 10px' }}
              onClick={() => onUpdateUniverse({ brainStyle: b.id })}
            >
              {b.label}
            </button>
          ))}
        </div>
      )}

      {/* Universe Telemetry HUD */}
      {mode === 'universe' && (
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
              style={{ width: 6, height: 6, borderRadius: 999, background: 'var(--accent-emerald)' }}
            />
            {fps} FPS
          </span>
          {building && <span style={{ color: 'var(--accent-gold)' }}>Indexing…</span>}
        </div>
      )}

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

      {mode === 'brain' && previewNote && (
        <div
          className="glass-card-strong"
          style={{
            position: 'absolute',
            left: 16,
            bottom: 62,
            width: 340,
            padding: 16,
            zIndex: 20,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
            <div>
              <span className="badge-mono">{previewNote.folder}</span>
              <h3 style={{ margin: '8px 0 4px', fontSize: 15 }}>{previewNote.title}</h3>
            </div>
            <button
              type="button"
              className="btn-icon"
              style={{ width: 24, height: 24 }}
              aria-label="Close note preview"
              onClick={() => setPreviewNote(null)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', margin: '6px 0 12px' }}>
            {previewNote.excerpt || 'No preview available.'}
          </p>
          <button type="button" className="btn-pill-white" onClick={() => onOpenNote(previewNote.id)}>
            <FileText size={13} aria-hidden="true" />
            <span>Open in Notes</span>
          </button>
        </div>
      )}
    </div>
  );
};
