import React from 'react';
import { FolderOpen, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { PrimaryView, UniverseShapeMode } from '../types/ipc';

interface TopBarProps {
  activeView: PrimaryView;
  shapeMode: UniverseShapeMode;
  onChangeShapeMode: (mode: UniverseShapeMode) => void;
  selectedFolder: string | null;
  onClearFolder: () => void;
  filteredCount: number;
  isRecording: boolean;
  onToggleRecord: () => void;
  onOpenVault: () => void;
  onSeedDemo: () => void;
  onToggleCustomize: () => void;
}

const QUICK_SHAPES: Array<{ id: UniverseShapeMode; label: string }> = [
  { id: 'planet', label: 'Planet' },
  { id: 'time-spiral', label: 'Time Spiral' },
  { id: 'writing-city', label: 'Writing City' },
  { id: 'tree', label: 'Tree' },
  { id: 'mountains', label: 'Mountains' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activeView,
  shapeMode,
  onChangeShapeMode,
  selectedFolder,
  onClearFolder,
  filteredCount,
  isRecording,
  onToggleRecord,
  onOpenVault,
  onSeedDemo,
  onToggleCustomize,
}) => {
  return (
    <header className="astro-topbar">
      <div className="astro-topbar-group">
        <span className="badge-mono" style={{ textTransform: 'capitalize' }}>
          {activeView}
        </span>
        {selectedFolder && (
          <button type="button" className="btn-glass" style={{ padding: '3px 10px', fontSize: 11.5 }} onClick={onClearFolder}>
            <span>{selectedFolder}</span>
            <span className="mono" style={{ color: '#71717A' }}>×</span>
          </button>
        )}
      </div>

      <div className="astro-topbar-group">
        {activeView === 'universe' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, background: 'rgba(255,255,255,0.03)', padding: 3, borderRadius: 999, border: '1px solid rgba(255,255,255,0.07)' }}>
            {QUICK_SHAPES.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`pill-tab ${shapeMode === s.id ? 'is-active' : ''}`}
                onClick={() => onChangeShapeMode(s.id)}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}

        {activeView === 'brain' && (
          <span className="badge-mono">
            {selectedFolder ?? 'Whole brain'} · {filteredCount} notes
          </span>
        )}
      </div>

      <div className="astro-topbar-group">
        <button type="button" className="btn-glass" style={{ padding: '5px 10px' }} onClick={onOpenVault} title="Open Obsidian Vault Folder">
          <FolderOpen size={13} />
        </button>
        <button type="button" className="btn-glass" style={{ padding: '5px 10px' }} onClick={onSeedDemo} title="Load / Refresh Demo Vault">
          <RefreshCw size={13} />
        </button>
        <button type="button" className="btn-glass" style={{ padding: '5px 10px' }} onClick={onToggleCustomize} title="Customize">
          <SlidersHorizontal size={13} />
        </button>
        <button
          type="button"
          className="btn-pill-white"
          onClick={onToggleRecord}
          title="Voice Capture (Ctrl+Shift+Space)"
        >
          <span className={`record-dot ${isRecording ? 'is-live' : ''}`} />
          <span>{isRecording ? 'Listening…' : 'Record'}</span>
          <Sparkles size={12} />
        </button>
      </div>
    </header>
  );
};
