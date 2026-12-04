import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, X } from 'lucide-react';
import type { VaultNoteSummary, VaultSnapshot } from '../types/ipc';
import { BrainGraphEngine, type ProjectedLabel } from '../graphics/BrainGraphEngine';

interface BrainViewProps {
  snapshot: VaultSnapshot | null;
  selectedFolder: string | null;
  onSelectFolder: (folder: string | null) => void;
  onOpenNote: (noteId: string) => void;
}

export const BrainView: React.FC<BrainViewProps> = ({
  snapshot,
  selectedFolder,
  onSelectFolder,
  onOpenNote,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<BrainGraphEngine | null>(null);
  const [labels, setLabels] = useState<ProjectedLabel[]>([]);
  const [previewNote, setPreviewNote] = useState<VaultNoteSummary | null>(null);

  const filteredNotes = useMemo(() => {
    const all = snapshot?.notes ?? [];
    return selectedFolder ? all.filter((n) => n.folder === selectedFolder) : all;
  }, [snapshot, selectedFolder]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const engine = new BrainGraphEngine(el, setLabels);
    engineRef.current = engine;
    const onResize = () => engine.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!snapshot || !engineRef.current) return;
    engineRef.current.setData(filteredNotes, snapshot.edges, snapshot.folders);
  }, [snapshot, filteredNotes]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const picked = engineRef.current?.pickNode(e.clientX, e.clientY) ?? null;
    setPreviewNote(picked);
  };

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' }}>
      <div ref={containerRef} onClick={handleClick} style={{ width: '100%', height: '100%', cursor: 'pointer' }} />

      {/* Projected crisp white hub labels */}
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
                  transform: 'translate(-50%, -130%)',
                  fontSize: 11,
                  fontWeight: 500,
                  color: '#FFFFFF',
                  textShadow: '0 1px 8px rgba(0,0,0,0.9)',
                  whiteSpace: 'nowrap',
                }}
              >
                {l.title}
              </div>
            ),
        )}
      </div>

      {/* Top filter bar */}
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
          {filteredNotes.length} notes
        </span>
      </div>

      {previewNote && (
        <div
          className="glass-card-strong"
          style={{
            position: 'absolute',
            left: 20,
            bottom: 20,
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
