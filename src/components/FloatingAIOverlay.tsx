import React, { useState } from 'react';
import { Bot, CheckCircle2, Loader2, Mic, Send, X } from 'lucide-react';
import type { ToolExecutionEvent } from '../types/ipc';

interface FloatingAIOverlayProps {
  visible: boolean;
  toolEvents: ToolExecutionEvent[];
  lastReply: string;
  isRecording: boolean;
  onToggleRecord: () => void;
  onSendPrompt: (prompt: string) => Promise<void>;
  onOpenAIHub: () => void;
}

export const FloatingAIOverlay: React.FC<FloatingAIOverlayProps> = ({
  visible,
  toolEvents,
  lastReply,
  isRecording,
  onToggleRecord,
  onSendPrompt,
  onOpenAIHub,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);

  if (!visible) return null;

  const recentTools = toolEvents.slice(0, 4);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setInput('');
    setBusy(true);
    try {
      await onSendPrompt(text);
    } finally {
      setBusy(false);
    }
  };

  if (collapsed) {
    return (
      <button
        type="button"
        className="btn-pill-white"
        style={{ position: 'fixed', right: 20, bottom: 20, zIndex: 45, boxShadow: '0 12px 32px rgba(0,0,0,0.5)' }}
        onClick={() => setCollapsed(false)}
      >
        <Bot size={14} />
        <span>Astrocortex AI</span>
      </button>
    );
  }

  return (
    <div className="glass-card-strong floating-ai-overlay">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <button
          type="button"
          onClick={onOpenAIHub}
          style={{
            background: 'none',
            border: 'none',
            color: '#F4F4F5',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontWeight: 600,
            fontSize: 12,
            cursor: 'pointer',
            padding: 0,
          }}
        >
          <Bot size={14} style={{ color: '#38BDF8' }} />
          <span>Live Agent</span>
        </button>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          style={{ background: 'none', border: 'none', color: '#71717A', cursor: 'pointer', padding: 2 }}
          title="Minimize overlay"
        >
          <X size={13} />
        </button>
      </div>

      {recentTools.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 }}>
          {recentTools.map((t) => (
            <div
              key={t.callId}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: 11.5,
                color: '#D4D4D8',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {t.status === 'running' ? (
                  <Loader2 size={12} className="spin" style={{ color: '#FBBF24' }} />
                ) : (
                  <CheckCircle2 size={12} style={{ color: '#34D399' }} />
                )}
                <span>{t.label}</span>
              </span>
              <span className="mono" style={{ fontSize: 10.5, color: '#71717A' }}>
                {(t.durationMs / 1000).toFixed(2)}s
              </span>
            </div>
          ))}
        </div>
      )}

      {lastReply && (
        <div
          style={{
            fontSize: 11.5,
            color: '#A1A1AA',
            maxHeight: 68,
            overflowY: 'auto',
            marginBottom: 8,
            padding: '6px 8px',
            borderRadius: 8,
            background: 'rgba(255,255,255,0.03)',
          }}
        >
          {lastReply}
        </div>
      )}

      <form onSubmit={submit} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          className="input-dark"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask AI or run a tool…"
          style={{ padding: '6px 9px', fontSize: 12 }}
        />
        <button
          type="button"
          className="btn-pill-white"
          style={{ padding: 7, background: isRecording ? '#EF4444' : '#FFFFFF', color: isRecording ? '#FFFFFF' : '#09090B' }}
          onClick={onToggleRecord}
          title="Voice input"
        >
          <Mic size={13} />
        </button>
        <button type="submit" className="btn-glass" style={{ padding: 7 }} disabled={busy} title="Send">
          <Send size={13} />
        </button>
      </form>
    </div>
  );
};
