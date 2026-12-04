import React, { useEffect, useState } from 'react';
import { Bot, CheckCircle2, ChevronUp, Loader2, Mic, Send, X } from 'lucide-react';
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
  // Content-first noise reduction: start compact so 3D canvas / notes / calendar remain unobstructed
  const [expanded, setExpanded] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);

  const hasLiveActivity = toolEvents.some((t) => Date.now() - t.timestamp < 5000);
  useEffect(() => {
    if (hasLiveActivity || isRecording) {
      setExpanded(true);
    }
  }, [hasLiveActivity, isRecording]);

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

  if (!expanded) {
    return (
      <div className="glass-card-strong floating-ai-pill">
        <button
          type="button"
          onClick={() => setExpanded(true)}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--text-primary)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12.5,
            fontWeight: 500,
            cursor: 'pointer',
            padding: 0,
          }}
        >
          <Bot size={14} style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />
          <span>Ask AI</span>
          <ChevronUp size={13} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn-pill-white"
          style={{
            padding: 6,
            background: isRecording ? 'var(--accent-rose)' : '#FFFFFF',
            color: isRecording ? '#FFFFFF' : '#09090B',
          }}
          onClick={onToggleRecord}
          aria-label="Start voice capture"
        >
          <Mic size={13} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <section className="glass-card-strong floating-ai-overlay" aria-label="Quick AI assistant">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <button
          type="button"
          onClick={onOpenAIHub}
          style={{
            background: 'none',
            border: 'none',
            color: 'var(--text-primary)',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontWeight: 600,
            fontSize: 12.5,
            cursor: 'pointer',
            padding: 0,
          }}
        >
          <Bot size={14} style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />
          <span>Live Agent</span>
        </button>
        <button
          type="button"
          className="btn-icon"
          style={{ width: 24, height: 24 }}
          onClick={() => setExpanded(false)}
          aria-label="Minimize overlay"
          title="Minimize"
        >
          <X size={13} aria-hidden="true" />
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
                fontSize: 12,
                color: 'var(--text-secondary)',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {t.status === 'running' ? (
                  <Loader2 size={12} className="spin" style={{ color: 'var(--accent-gold)' }} aria-hidden="true" />
                ) : (
                  <CheckCircle2 size={12} style={{ color: 'var(--accent-emerald)' }} aria-hidden="true" />
                )}
                <span>{t.label}</span>
              </span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {(t.durationMs / 1000).toFixed(2)}s
              </span>
            </div>
          ))}
        </div>
      )}

      {lastReply && (
        <div
          style={{
            fontSize: 12,
            color: 'var(--text-secondary)',
            maxHeight: 80,
            overflowY: 'auto',
            marginBottom: 8,
            padding: '8px 10px',
            borderRadius: 'var(--radius-sm)',
            background: 'rgba(255,255,255,0.03)',
            border: '1px solid var(--glass-border)',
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
          aria-label="Ask AI or run a tool"
          style={{ padding: '6px 10px', fontSize: 12 }}
        />
        <button
          type="button"
          className="btn-pill-white"
          style={{
            padding: 7,
            background: isRecording ? 'var(--accent-rose)' : '#FFFFFF',
            color: isRecording ? '#FFFFFF' : '#09090B',
          }}
          onClick={onToggleRecord}
          aria-label="Voice input"
        >
          <Mic size={13} aria-hidden="true" />
        </button>
        <button type="submit" className="btn-icon" disabled={busy} aria-label="Send prompt">
          <Send size={13} aria-hidden="true" />
        </button>
      </form>
    </section>
  );
};
