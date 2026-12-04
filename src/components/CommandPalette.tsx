import React, { useEffect, useRef, useState } from 'react';
import { FileText, Search, Sparkles } from 'lucide-react';
import type { PrimaryView, SearchHit } from '../types/ipc';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onOpenNote: (noteId: string) => void;
  onSelectView: (view: PrimaryView) => void;
  onRunVoice: () => void;
}

const VIEW_COMMANDS: Array<{ label: string; view: PrimaryView }> = [
  { label: 'Go to Universe (3D Particle Cloud)', view: 'universe' },
  { label: 'Go to Brain (WebGL Force Graph)', view: 'brain' },
  { label: 'Go to Notes Studio', view: 'notes' },
  { label: 'Go to AI Hub', view: 'ai' },
  { label: 'Go to Calendar', view: 'calendar' },
  { label: 'Go to Today / Daily Journal', view: 'today' },
  { label: 'Go to Mail', view: 'mail' },
  { label: 'Go to Inbox', view: 'inbox' },
  { label: 'Go to Ask Vault', view: 'ask' },
];

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  onOpenNote,
  onSelectView,
  onRunVoice,
}) => {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setHits([]);
    setActiveIdx(0);
    setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (!trimmed || trimmed.startsWith('>')) {
      setHits([]);
      return;
    }
    const timer = setTimeout(() => {
      void window.cortex.search.query(trimmed, 12).then((res) => {
        setHits(res);
        setActiveIdx(0);
      });
    }, 90);
    return () => clearTimeout(timer);
  }, [query, open]);

  if (!open) return null;

  const isCommandMode = query.trim().startsWith('>') || query.trim() === '';
  const cmdFilter = query.trim().replace(/^>\s*/, '').toLowerCase();
  const filteredCommands = VIEW_COMMANDS.filter((c) => c.label.toLowerCase().includes(cmdFilter));

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onClose();
      return;
    }
    const total = isCommandMode ? filteredCommands.length : hits.length;
    if (total === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (i + 1) % total);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (i - 1 + total) % total);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (isCommandMode) {
        const chosen = filteredCommands[activeIdx];
        if (chosen) {
          onSelectView(chosen.view);
          onClose();
        }
      } else {
        const chosen = hits[activeIdx];
        if (chosen) {
          onOpenNote(chosen.id);
          onClose();
        }
      }
    }
  };

  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div
        className="glass-card-strong palette-modal"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 16px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
          <Search size={16} style={{ color: '#A1A1AA' }} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Obsidian vault (FTS5 + vector) or type > for commands…"
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              color: '#F4F4F5',
              fontSize: 13.5,
              outline: 'none',
            }}
          />
          <button
            type="button"
            className="btn-glass"
            style={{ padding: '4px 10px', fontSize: 11 }}
            onClick={() => {
              onRunVoice();
              onClose();
            }}
          >
            <Sparkles size={12} />
            <span>Voice</span>
          </button>
        </div>

        <div style={{ maxHeight: 360, overflowY: 'auto', padding: 8 }}>
          {isCommandMode ? (
            filteredCommands.map((cmd, idx) => (
              <button
                key={cmd.view}
                type="button"
                onClick={() => {
                  onSelectView(cmd.view);
                  onClose();
                }}
                style={{
                  width: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 12px',
                  borderRadius: 8,
                  border: 'none',
                  background: idx === activeIdx ? 'rgba(255,255,255,0.09)' : 'transparent',
                  color: '#F4F4F5',
                  cursor: 'pointer',
                  textAlign: 'left',
                  fontSize: 12.5,
                }}
              >
                <span>{cmd.label}</span>
                <span className="kbd-chip">View</span>
              </button>
            ))
          ) : hits.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', color: '#71717A', fontSize: 12.5 }}>
              No matching notes found for “{query}”.
            </div>
          ) : (
            hits.map((hit, idx) => (
              <button
                key={hit.id}
                type="button"
                onClick={() => {
                  onOpenNote(hit.id);
                  onClose();
                }}
                style={{
                  width: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                  padding: '9px 12px',
                  borderRadius: 8,
                  border: 'none',
                  background: idx === activeIdx ? 'rgba(255,255,255,0.09)' : 'transparent',
                  color: '#F4F4F5',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 500 }}>
                    <FileText size={13} style={{ color: '#38BDF8' }} />
                    <span>{hit.title}</span>
                  </span>
                  <span className="badge-mono">{hit.folder} · {hit.matchType}</span>
                </div>
                {hit.excerpt && (
                  <span style={{ fontSize: 11.5, color: '#A1A1AA', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {hit.excerpt}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
