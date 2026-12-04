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
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', maxWidth: 880, margin: '0 auto', padding: '24px 28px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
        <MessageSquare size={19} style={{ color: '#A78BFA' }} />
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
              background: turn.role === 'user' ? 'rgba(255,255,255,0.09)' : 'rgba(255,255,255,0.04)',
            }}
          >
            <div style={{ fontSize: 11, color: '#71717A', marginBottom: 4, display: 'flex', alignItems: 'center', gap: 5 }}>
              {turn.role === 'assistant' && <Sparkles size={11} style={{ color: '#38BDF8' }} />}
              <span>{turn.role === 'user' ? 'You' : 'Astrocortex'}</span>
            </div>
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, color: '#F4F4F5' }}>{turn.content}</div>
            {turn.citedNoteIds && turn.citedNoteIds.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                {turn.citedNoteIds.map((id) => (
                  <button
                    key={id}
                    type="button"
                    className="btn-glass"
                    style={{ fontSize: 11, padding: '4px 9px' }}
                    onClick={() => onOpenNote(id)}
                  >
                    <FileText size={11} />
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
          style={{ padding: '10px 14px' }}
        />
        <button type="submit" className="btn-pill-white" disabled={busy}>
          <Send size={13} />
          <span>{busy ? 'Thinking…' : 'Ask'}</span>
        </button>
      </form>
    </div>
  );
};
