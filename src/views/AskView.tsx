import React, { useState } from 'react';
import { FileText, MessageSquare, Send, Sparkles } from 'lucide-react';
import type { AgentChatMessage } from '../types/ipc';

interface AskViewProps {
  onOpenNote: (noteId: string) => void;
}

interface AskTurn extends AgentChatMessage {
  citedNoteIds?: string[];
}

export const AskView: React.FC<AskViewProps> = ({ onOpenNote }) => {
  const [turns, setTurns] = useState<AskTurn[]>([
    {
      role: 'assistant',
      content:
        'Ask anything across your Obsidian vault. Hybrid SQLite FTS5 + vector search retrieves relevant notes and cites them inline.',
    },
  ]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = input.trim();
    if (!q || busy) return;
    setInput('');
    const nextHistory: AskTurn[] = [...turns, { role: 'user', content: q }];
    setTurns(nextHistory);
    setBusy(true);
    try {
      const res = await window.cortex.ai.runPrompt(
        q,
        nextHistory.map((t) => ({ role: t.role, content: t.content })),
      );
      setTurns((prev) => [
        ...prev,
        { role: 'assistant', content: res.text, citedNoteIds: res.citedNoteIds },
      ]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="reading-surface" style={{ height: '100%', display: 'flex', flexDirection: 'column', padding: '24px 28px' }}>
      <div style={{ maxWidth: 860, width: '100%', margin: '0 auto', flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <MessageSquare size={19} style={{ color: 'var(--accent-violet)' }} aria-hidden="true" />
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 600 }}>Ask Vault</h1>
          <span className="badge-mono">Hybrid FTS5 + Vector Recall</span>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, paddingRight: 6 }}>
          {turns.map((turn, idx) => (
            <div
              key={idx}
              className="glass-card"
              style={{
                padding: '14px 16px',
                alignSelf: turn.role === 'user' ? 'flex-end' : 'flex-start',
                maxWidth: '82%',
                background: turn.role === 'user' ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.03)',
              }}
            >
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                {turn.role === 'assistant' && <Sparkles size={11} style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />}
                <span>{turn.role === 'user' ? 'You' : 'Astrocortex'}</span>
              </div>
              <div style={{ whiteSpace: 'pre-wrap', fontSize: 13.5, color: 'var(--text-primary)', lineHeight: 1.6 }}>
                {turn.content}
              </div>
              {turn.citedNoteIds && turn.citedNoteIds.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                  {turn.citedNoteIds.map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="btn-glass"
                      style={{ fontSize: 11.5, padding: '4px 10px' }}
                      onClick={() => onOpenNote(id)}
                    >
                      <FileText size={11} aria-hidden="true" />
                      <span>{id}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <form onSubmit={handleAsk} style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <input
            className="input-dark"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about your notes, decisions, or ideas…"
            aria-label="Ask about your vault"
            style={{ padding: '10px 14px', fontSize: 13 }}
          />
          <button type="submit" className="btn-pill-white" disabled={busy}>
            <Send size={13} aria-hidden="true" />
            <span>{busy ? 'Thinking…' : 'Ask'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
