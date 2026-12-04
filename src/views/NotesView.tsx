import React, { useEffect, useMemo, useState } from 'react';
import { marked } from 'marked';
import { ExternalLink, Pin, Save, Sparkles } from 'lucide-react';
import type { VaultNoteDetail, VaultSnapshot } from '../types/ipc';

interface NotesViewProps {
  snapshot: VaultSnapshot | null;
  selectedNoteId: string | null;
  selectedFolder: string | null;
  onSelectNote: (noteId: string) => void;
  onLocateInUniverse: (noteId: string) => void;
}

type EditorMode = 'split' | 'edit' | 'read';

export const NotesView: React.FC<NotesViewProps> = ({
  snapshot,
  selectedNoteId,
  selectedFolder,
  onSelectNote,
  onLocateInUniverse,
}) => {
  const [note, setNote] = useState<VaultNoteDetail | null>(null);
  const [draft, setDraft] = useState('');
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<EditorMode>('split');
  const [filter, setFilter] = useState('');

  const filteredNotes = useMemo(() => {
    const all = snapshot?.notes ?? [];
    const byFolder = selectedFolder ? all.filter((n) => n.folder === selectedFolder) : all;
    const q = filter.trim().toLowerCase();
    if (!q) return byFolder;
    return byFolder.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.folder.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q)),
    );
  }, [snapshot, selectedFolder, filter]);

  const activeId = selectedNoteId ?? filteredNotes[0]?.id ?? null;

  useEffect(() => {
    if (!activeId) {
      setNote(null);
      setDraft('');
      return;
    }
    let mounted = true;
    void window.cortex.vault.readNote(activeId).then((detail) => {
      if (mounted) {
        setNote(detail);
        setDraft(detail.content);
        setDirty(false);
      }
    });
    return () => {
      mounted = false;
    };
  }, [activeId]);

  const handleSave = async () => {
    if (!note) return;
    setSaving(true);
    try {
      const updated = await window.cortex.vault.saveNote(note.id, draft);
      setNote(updated);
      setDraft(updated.content);
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!dirty || !note) return;
    const timer = setTimeout(() => {
      void handleSave();
    }, 900);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, dirty]);

  const renderedHtml = useMemo(() => {
    const body = draft.replace(/^---[\s\S]*?---\r?\n?/, '');
    const withWiki = body.replace(/\[\[([^[\]]+)\]\]/g, (_m, inner: string) => {
      const target = inner.split('|')[0]?.split('#')[0]?.trim() ?? '';
      const label = inner.split('|')[1]?.trim() ?? inner.trim();
      return `<a href="#wiki:${encodeURIComponent(target)}" class="wikilink-pill">${label}</a>`;
    });
    return marked.parse(withWiki) as string;
  }, [draft]);

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = (e.target as HTMLElement).closest('a');
    if (!target) return;
    const href = target.getAttribute('href') ?? '';
    if (href.startsWith('#wiki:')) {
      e.preventDefault();
      const targetName = decodeURIComponent(href.slice('#wiki:'.length)).toLowerCase();
      const match = (snapshot?.notes ?? []).find(
        (n) =>
          n.id.toLowerCase() === targetName ||
          n.title.toLowerCase() === targetName ||
          n.id.split('/').pop()?.toLowerCase() === targetName,
      );
      if (match) onSelectNote(match.id);
    }
  };

  const isPinned = note ? snapshot?.pinnedIds.includes(note.id) ?? false : false;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '280px 1fr', height: '100%' }}>
      <div
        className="reading-surface"
        style={{
          borderRight: '1px solid var(--glass-border)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div style={{ padding: 10, borderBottom: '1px solid var(--glass-border)' }}>
          <input
            className="input-dark"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter notes by title or #tag…"
            aria-label="Filter notes"
          />
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {filteredNotes.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
              No notes match “{filter}”.
            </div>
          ) : (
            filteredNotes.map((n) => {
              const active = n.id === activeId;
              return (
                <button
                  key={n.id}
                  type="button"
                  aria-current={active ? 'true' : undefined}
                  onClick={() => onSelectNote(n.id)}
                  style={{
                    padding: '9px 10px',
                    borderRadius: 'var(--radius-sm)',
                    border: active ? '1px solid var(--glass-border-strong)' : '1px solid transparent',
                    background: active ? 'rgba(255,255,255,0.08)' : 'transparent',
                    textAlign: 'left',
                    cursor: 'pointer',
                    color: 'var(--text-primary)',
                  }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {n.title}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 3 }}>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{n.folder}</span>
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{n.wordCount}w</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Opaque reading/editing studio */}
      <div className="reading-surface" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {note ? (
          <>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 16px',
                borderBottom: '1px solid var(--glass-border)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span className="badge-mono">{note.folder}</span>
                <span style={{ fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {note.title}
                </span>
                <span className="mono" style={{ fontSize: 11, color: dirty ? 'var(--accent-gold)' : 'var(--text-muted)' }}>
                  {saving ? 'Saving…' : dirty ? 'Unsaved' : 'Saved'}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div
                  role="group"
                  aria-label="Editor mode"
                  style={{ display: 'flex', gap: 2, background: 'rgba(255,255,255,0.04)', padding: 2, borderRadius: 999 }}
                >
                  {(['edit', 'split', 'read'] as EditorMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`pill-tab ${mode === m ? 'is-active' : ''}`}
                      aria-pressed={mode === m}
                      style={{ textTransform: 'capitalize', padding: '4px 11px', fontSize: 11.5 }}
                      onClick={() => setMode(m)}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => void window.cortex.vault.togglePin(note.id, !isPinned)}
                  aria-label={isPinned ? 'Unpin note' : 'Pin note'}
                  aria-pressed={isPinned}
                  title={isPinned ? 'Unpin note' : 'Pin note'}
                >
                  <Pin size={14} style={{ color: isPinned ? 'var(--accent-gold)' : 'currentColor' }} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => onLocateInUniverse(note.id)}
                  aria-label="Locate note in 3D Universe"
                  title="Locate in Universe"
                >
                  <Sparkles size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn-icon"
                  onClick={() => void window.cortex.vault.revealNote(note.id)}
                  aria-label="Reveal file in Windows Explorer"
                  title="Reveal in Windows Explorer"
                >
                  <ExternalLink size={14} aria-hidden="true" />
                </button>
                <button type="button" className="btn-pill-white" style={{ padding: '5px 12px' }} onClick={() => void handleSave()}>
                  <Save size={12} aria-hidden="true" />
                  <span>Save</span>
                </button>
              </div>
            </div>

            <div
              style={{
                flex: 1,
                display: 'grid',
                gridTemplateColumns: mode === 'split' ? '1fr 1fr' : '1fr',
                overflow: 'hidden',
              }}
            >
              {(mode === 'edit' || mode === 'split') && (
                <textarea
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    setDirty(true);
                  }}
                  aria-label="Markdown source editor"
                  spellCheck={false}
                  style={{
                    width: '100%',
                    height: '100%',
                    padding: '20px 24px',
                    background: 'transparent',
                    border: 'none',
                    borderRight: mode === 'split' ? '1px solid var(--glass-border)' : 'none',
                    color: 'var(--text-primary)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12.5,
                    lineHeight: 1.7,
                    resize: 'none',
                    outline: 'none',
                  }}
                />
              )}

              {(mode === 'read' || mode === 'split') && (
                <div
                  onClick={handlePreviewClick}
                  style={{
                    padding: '24px 32px',
                    overflowY: 'auto',
                  }}
                >
                  {note.tags.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
                      {note.tags.map((t) => (
                        <span key={t} className="badge-mono" style={{ color: 'var(--accent-sky)' }}>
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="markdown-preview" dangerouslySetInnerHTML={{ __html: renderedHtml }} />

                  <div style={{ marginTop: 32, paddingTop: 16, borderTop: '1px solid var(--glass-border)' }}>
                    <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 8 }}>
                      Backlinks ({note.backlinks.length})
                    </div>
                    {note.backlinks.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                        No backlinks yet — notes that link here with [[{note.title}]] will appear here.
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {note.backlinks.map((bId) => (
                          <button
                            key={bId}
                            type="button"
                            className="btn-glass"
                            style={{ fontSize: 11.5, padding: '4px 10px' }}
                            onClick={() => onSelectNote(bId)}
                          >
                            [[{bId}]]
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </>
        ) : (
          <div style={{ margin: 'auto', color: 'var(--text-muted)' }}>Select or create a Markdown note.</div>
        )}
      </div>
    </div>
  );
};
