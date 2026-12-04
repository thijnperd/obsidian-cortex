import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, FileText, Search, Sparkles } from 'lucide-react';
import type { PrimaryView, SearchHit } from '../types/ipc';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onOpenNote: (noteId: string) => void;
  onSelectView: (view: PrimaryView) => void;
  onRunVoice: () => void;
}

const VIEW_COMMANDS: Array<{ label: string; view: PrimaryView; hint: string }> = [
  { label: 'Universe', view: 'universe', hint: '3D particle knowledge base' },
  { label: 'Brain', view: 'brain', hint: 'WebGL force-directed graph' },
  { label: 'Notes', view: 'notes', hint: 'Markdown studio & backlinks' },
  { label: 'AI Hub', view: 'ai', hint: 'Voice agent & telemetry' },
  { label: 'Calendar', view: 'calendar', hint: 'Schedule & .ics sync' },
  { label: 'Today', view: 'today', hint: 'Daily journal & mood check-in' },
  { label: 'Mail', view: 'mail', hint: 'Local IMAP/SMTP inbox' },
  { label: 'Inbox', view: 'inbox', hint: 'Quick capture triage' },
  { label: 'Ask', view: 'ask', hint: 'Hybrid vault Q&A' },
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
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      setQuery('');
      setHits([]);
      setActiveIdx(0);
      if (!dialog.open) dialog.showModal();
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (dialog.open) {
      dialog.close();
    }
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
    }, 80);
    return () => clearTimeout(timer);
  }, [query, open]);

  const isCommandMode = query.trim().startsWith('>') || query.trim() === '';
  const cmdFilter = query.trim().replace(/^>\s*/, '').toLowerCase();
  const filteredCommands = VIEW_COMMANDS.filter(
    (c) => c.label.toLowerCase().includes(cmdFilter) || c.hint.toLowerCase().includes(cmdFilter),
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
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

  const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
  };

  return (
    <dialog
      ref={dialogRef}
      className="astro-dialog"
      aria-labelledby="palette-heading"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = '';
        onClose();
      }}
      onPointerDown={(e) => {
        pressedOutsideRef.current = isOutsideDialog(e);
      }}
      onPointerUp={(e) => {
        if (pressedOutsideRef.current && isOutsideDialog(e)) onClose();
      }}
      style={{ width: 'min(620px, 92vw)', marginTop: '11vh' }}
    >
      <div onKeyDown={handleKeyDown}>
        <h2 id="palette-heading" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>
          Search vault or run command
        </h2>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 16px',
            borderBottom: '1px solid var(--glass-border)',
          }}
        >
          <Search size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} aria-hidden="true" />
          <input
            ref={inputRef}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Obsidian vault or type > for views…"
            aria-label="Search Obsidian vault or type > for views"
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              color: 'var(--text-primary)',
              fontSize: 14,
              outline: 'none',
            }}
          />
          <button
            type="button"
            className="btn-glass"
            style={{ padding: '4px 10px', fontSize: 11.5 }}
            onClick={() => {
              onRunVoice();
              onClose();
            }}
          >
            <Sparkles size={12} aria-hidden="true" />
            <span>Voice</span>
          </button>
        </div>

        <div style={{ maxHeight: 380, overflowY: 'auto', padding: 8 }}>
          <div className="sidebar-section-label" style={{ paddingTop: 4 }}>
            {isCommandMode ? 'Workspace views' : `Vault results (${hits.length})`}
          </div>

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
                  borderRadius: 'var(--radius-sm)',
                  border: 'none',
                  background: idx === activeIdx ? 'rgba(255,255,255,0.09)' : 'transparent',
                  color: 'var(--text-primary)',
                  cursor: 'pointer',
                  textAlign: 'left',
                  fontSize: 13,
                }}
              >
                <span>
                  <span style={{ fontWeight: 500 }}>{cmd.label}</span>
                  <span style={{ color: 'var(--text-muted)', marginLeft: 10, fontSize: 12 }}>{cmd.hint}</span>
                </span>
                <ArrowRight size={13} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
              </button>
            ))
          ) : hits.length === 0 ? (
            <div style={{ padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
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
                  borderRadius: 'var(--radius-sm)',
                  border: 'none',
                  background: idx === activeIdx ? 'rgba(255,255,255,0.09)' : 'transparent',
                  color: 'var(--text-primary)',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
                    <FileText size={13} style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />
                    <span>{hit.title}</span>
                  </span>
                  <span className="badge-mono">
                    {hit.folder} · {hit.matchType}
                  </span>
                </div>
                {hit.excerpt && (
                  <span
                    style={{
                      fontSize: 12,
                      color: 'var(--text-muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {hit.excerpt}
                  </span>
                )}
              </button>
            ))
          )}
        </div>

        <div
          className="mono"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            padding: '8px 16px',
            borderTop: '1px solid var(--glass-border)',
            fontSize: 11,
            color: 'var(--text-muted)',
          }}
        >
          <span>↑↓ Navigate · ↵ Open</span>
          <span>&gt; Commands · Esc Close</span>
        </div>
      </div>
    </dialog>
  );
};
