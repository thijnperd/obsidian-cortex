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
      <div style={{ borderRight: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'rgba(12,12,17,0.7)' }}>
        <div style={{ padding: 10, borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
          <input
            className="input-dark"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter notes by title or #tag…"
          />
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {filteredNotes.map((n) => {
            const active = n.id === activeId;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => onSelectNote(n.id)}
                style={{
                  padding: '9px 10px',
                  borderRadius: 10,
                  border: active ? '1px solid rgba(255,255,255,0.18)' : '1px solid transparent',
                  background: active ? 'rgba(255,255,255,0.08)' : 'transparent',
                  textAlign: 'left',
                  cursor: 'pointer',
                  color: '#F4F4F5',
                }}
              >
                <div style={{ fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {n.title}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 3 }}>
                  <span style={{ fontSize: 10.5, color: '#71717A' }}>{n.folder}</span>
                  <span className="mono" style={{ fontSize: 10, color: '#71717A' }}>{n.wordCount}w</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {note ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 16px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <span className="badge-mono">{note.folder}</span>
                <span style={{ fontWeight: 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {note.title}
                </span>
                <span className="mono" style={{ fontSize: 11, color: dirty ? '#FBBF24' : '#71717A' }}>
                  {saving ? 'Saving…' : dirty ? 'Modified' : 'Saved'}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <div style={{ display: 'flex', gap: 2, background: 'rgba(255,255,255,0.04)', padding: 2, borderRadius: 999 }}>
                  {(['edit', 'split', 'read'] as EditorMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`pill-tab ${mode === m ? 'is-active' : ''}`}
                      style={{ textTransform: 'capitalize', padding: '3px 10px', fontSize: 11 }}
                      onClick={() => setMode(m)}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn-glass"
                  style={{ padding: '5px 9px' }}
                  onClick={() => void window.cortex.vault.togglePin(note.id, !isPinned)}
                  title={isPinned ? 'Unpin note' : 'Pin note'}
                >
                  <Pin size={13} style={{ color: isPinned ? '#FBBF24' : '#A1A1AA' }} />
                </button>
                <button
                  type="button"
                  className="btn-glass"
                  style={{ padding: '5px 9px' }}
                  onClick={() => onLocateInUniverse(note.id)}
                  title="Locate in Universe"
                >
                  <Sparkles size={13} />
                </button>
                <button
                  type="button"
                  className="btn-glass"
                  style={{ padding: '5px 9px' }}
                  onClick={() => void window.cortex.vault.revealNote(note.id)}
                  title="Reveal in Windows Explorer"
                >
                  <ExternalLink size={13} />
                </button>
                <button type="button" className="btn-pill-white" style={{ padding: '5px 11px' }} onClick={() => void handleSave()}>
                  <Save size={12} />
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
                  spellCheck={false}
                  style={{
                    width: '100%',
                    height: '100%',
                    padding: '18px 20px',
                    background: 'transparent',
                    border: 'none',
                    borderRight: mode === 'split' ? '1px solid rgba(255,255,255,0.08)' : 'none',
                    color: '#E4E4E7',
                    fontFamily: 'var(--font-mono)',
                    fontSize: 12.5,
                    lineHeight: 1.65,
                    resize: 'none',
                    outline: 'none',
                  }}
                />
              )}

              {(mode === 'read' || mode === 'split') && (
                <div
                  onClick={handlePreviewClick}
                  style={{
                    padding: '20px 26px',
                    overflowY: 'auto',
                    color: '#D4D4D8',
                    fontSize: 13.5,
                    lineHeight: 1.7,
                  }}
                >
                  {note.tags.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
                      {note.tags.map((t) => (
                        <span key={t} className="badge-mono" style={{ color: '#38BDF8' }}>
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="markdown-preview" dangerouslySetInnerHTML={{ __html: renderedHtml }} />

                  {note.backlinks.length > 0 && (
                    <div style={{ marginTop: 28, paddingTop: 14, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: '#71717A', textTransform: 'uppercase', marginBottom: 8 }}>
                        Backlinks ({note.backlinks.length})
                      </div>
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
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        ) : (
          <div style={{ margin: 'auto', color: '#71717A' }}>Select or create a Markdown note.</div>
        )}
      </div>
    </div>
  );
};
