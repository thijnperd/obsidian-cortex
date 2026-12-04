import React, { useState } from 'react';
import { ArrowRight, Inbox, Plus } from 'lucide-react';
import type { VaultSnapshot } from '../types/ipc';

interface InboxViewProps {
  snapshot: VaultSnapshot | null;
  onOpenNote: (noteId: string) => void;
}

export const InboxView: React.FC<InboxViewProps> = ({ snapshot, onOpenNote }) => {
  const [quickTitle, setQuickTitle] = useState('');
  const [quickBody, setQuickBody] = useState('');
  const [targetFolders, setTargetFolders] = useState<Record<string, string>>({});

  const inboxNotes = (snapshot?.notes ?? []).filter((n) => n.folder === 'Inbox');
  const folderOptions = (snapshot?.folders ?? [])
    .map((f) => f.name)
    .filter((name) => name !== 'Inbox');

  const handleCapture = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    await window.cortex.vault.createNote('Inbox', title, `# ${title}\n\n${quickBody.trim()}\n`);
    setQuickTitle('');
    setQuickBody('');
  };

  return (
    <div style={{ height: '100%', overflowY: 'auto', padding: '28px 36px', maxWidth: 960, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
        <Inbox size={20} style={{ color: '#38BDF8' }} />
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>Inbox Triage</h1>
        <span className="badge-mono">{inboxNotes.length} notes</span>
      </div>

      <form onSubmit={handleCapture} className="glass-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 24 }}>
        <input
          className="input-dark"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder="Quick thought or note title…"
        />
        <textarea
          className="input-dark"
          rows={3}
          value={quickBody}
          onChange={(e) => setQuickBody(e.target.value)}
          placeholder="Optional details, #tags, or [[wikilinks]]…"
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="submit" className="btn-pill-white">
            <Plus size={13} />
            <span>Capture to Inbox</span>
          </button>
        </div>
      </form>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {inboxNotes.length === 0 ? (
          <div className="glass-card" style={{ padding: 24, textAlign: 'center', color: '#71717A' }}>
            Inbox zero. Capture a quick note above to triage later.
          </div>
        ) : (
          inboxNotes.map((n) => {
            const dest = targetFolders[n.id] ?? folderOptions[0] ?? 'Ideas';
            return (
              <div
                key={n.id}
                className="glass-card"
                style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}
              >
                <div style={{ minWidth: 0, cursor: 'pointer' }} onClick={() => onOpenNote(n.id)}>
                  <div style={{ fontWeight: 600, fontSize: 13.5 }}>{n.title}</div>
                  <div style={{ fontSize: 12, color: '#A1A1AA', marginTop: 3 }}>{n.excerpt || 'Empty note'}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                  <select
                    className="input-dark"
                    style={{ width: 130 }}
                    value={dest}
                    onChange={(e) => setTargetFolders((p) => ({ ...p, [n.id]: e.target.value }))}
                  >
                    {folderOptions.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-glass"
                    onClick={() => void window.cortex.vault.moveNote(n.id, dest)}
                  >
                    <span>Move</span>
                    <ArrowRight size={12} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
