import React from 'react';
import { FolderOpen, PanelLeft, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { PrimaryView, UniverseShapeMode } from '../types/ipc';

interface TopBarProps {
  activeView: PrimaryView;
  shapeMode: UniverseShapeMode;
  onChangeShapeMode: (mode: UniverseShapeMode) => void;
  selectedFolder: string | null;
  onClearFolder: () => void;
  filteredCount: number;
  isRecording: boolean;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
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

const VIEW_LABELS: Record<PrimaryView, string> = {
  universe: 'Universe',
  brain: 'Brain',
  notes: 'Notes',
  ai: 'AI Hub',
  mail: 'Mail',
  calendar: 'Calendar',
  today: 'Today',
  inbox: 'Inbox',
  ask: 'Ask',
};

export const TopBar: React.FC<TopBarProps> = ({
  activeView,
  shapeMode,
  onChangeShapeMode,
  selectedFolder,
  onClearFolder,
  filteredCount,
  isRecording,
  sidebarCollapsed,
  onToggleSidebar,
  onToggleRecord,
  onOpenVault,
  onSeedDemo,
  onToggleCustomize,
}) => {
  return (
    <header className="astro-topbar">
      <div className="astro-topbar-group">
        <button
          type="button"
          className="btn-icon"
          onClick={onToggleSidebar}
          aria-label={sidebarCollapsed ? 'Expand sidebar (Ctrl+B)' : 'Collapse sidebar (Ctrl+B)'}
          aria-expanded={!sidebarCollapsed}
          title="Toggle sidebar (Ctrl+B)"
        >
          <PanelLeft size={14} aria-hidden="true" />
        </button>

        <span className="badge-mono">{VIEW_LABELS[activeView]}</span>

        {selectedFolder && (
          <button
            type="button"
            className="btn-glass"
            style={{ padding: '4px 10px', fontSize: 11.5 }}
            onClick={onClearFolder}
            aria-label={`Clear folder filter ${selectedFolder}`}
          >
            <span>{selectedFolder}</span>
            <span className="mono" style={{ color: 'var(--text-muted)' }}>×</span>
          </button>
        )}
      </div>

      <div className="astro-topbar-group">
        {activeView === 'universe' && (
          <div
            role="group"
            aria-label="Quick universe formations"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 3,
              background: 'rgba(255,255,255,0.03)',
              padding: 3,
              borderRadius: 999,
              border: '1px solid var(--glass-border)',
            }}
          >
            {QUICK_SHAPES.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`pill-tab ${shapeMode === s.id ? 'is-active' : ''}`}
                aria-pressed={shapeMode === s.id}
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
        <button
          type="button"
          className="btn-icon"
          onClick={onOpenVault}
          title="Open Obsidian Vault Folder"
          aria-label="Open Obsidian Vault Folder"
        >
          <FolderOpen size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn-icon"
          onClick={onSeedDemo}
          title="Refresh Demo Vault"
          aria-label="Refresh Demo Vault"
        >
          <RefreshCw size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn-icon"
          onClick={onToggleCustomize}
          title="Customize Workspace"
          aria-label="Customize Workspace"
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn-pill-white"
          onClick={onToggleRecord}
          aria-pressed={isRecording}
          title="Voice Capture (Ctrl+Shift+Space)"
        >
          <span className={`record-dot ${isRecording ? 'is-live' : ''}`} aria-hidden="true" />
          <span>{isRecording ? 'Listening…' : 'Record'}</span>
          <Sparkles size={12} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
};
