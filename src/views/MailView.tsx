import React, { useEffect, useState } from 'react';
import { Mail, RefreshCw, Send, Settings } from 'lucide-react';
import type { AppSettings, MailInboxState, MailMessageSummary } from '../types/ipc';

interface MailViewProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
}

export const MailView: React.FC<MailViewProps> = ({ settings, onUpdateSettings }) => {
  const [inbox, setInbox] = useState<MailInboxState | null>(null);
  const [selected, setSelected] = useState<MailMessageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sendStatus, setSendStatus] = useState('');

  const loadMail = async () => {
    setLoading(true);
    try {
      const data = await window.cortex.integrations.getMail();
      setInbox(data);
      if (data.messages[0] && !selected) setSelected(data.messages[0]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await window.cortex.integrations.sendMail(to, subject, body);
    if (res.ok) {
      setSendStatus('Sent!');
      setComposeOpen(false);
      setTo('');
      setSubject('');
      setBody('');
    } else {
      setSendStatus(res.error ?? 'Failed to send');
    }
  };

  return (
    <div className="reading-surface" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 20px',
          borderBottom: '1px solid var(--glass-border)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Mail size={18} style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />
          <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>Mail</h1>
          {inbox && <span className="badge-mono">{inbox.unreadCount} unread</span>}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn-glass" onClick={() => setShowConfig((v) => !v)} aria-expanded={showConfig}>
            <Settings size={13} aria-hidden="true" />
            <span>IMAP / SMTP</span>
          </button>
          <button type="button" className="btn-glass" onClick={() => void loadMail()} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'spin' : ''} aria-hidden="true" />
            <span>{loading ? 'Syncing…' : 'Refresh'}</span>
          </button>
          <button type="button" className="btn-pill-white" onClick={() => setComposeOpen(true)}>
            <Send size={12} aria-hidden="true" />
            <span>Compose</span>
          </button>
        </div>
      </div>

      {showConfig && (
        <div className="glass-card" style={{ margin: 16, padding: 14, display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
          <input className="input-dark" aria-label="IMAP Host" value={settings.imapHost} onChange={(e) => void onUpdateSettings({ imapHost: e.target.value })} placeholder="IMAP Host (e.g. imap.gmail.com)" />
          <input className="input-dark" aria-label="IMAP Port" type="number" value={settings.imapPort} onChange={(e) => void onUpdateSettings({ imapPort: Number(e.target.value) })} placeholder="IMAP Port (993)" />
          <input className="input-dark" aria-label="Email or Username" value={settings.imapUser} onChange={(e) => void onUpdateSettings({ imapUser: e.target.value })} placeholder="Email / Username" />
          <input className="input-dark" aria-label="App Password" type="password" value={settings.imapPass} onChange={(e) => void onUpdateSettings({ imapPass: e.target.value })} placeholder="App Password" />
          <input className="input-dark" aria-label="SMTP Host" value={settings.smtpHost} onChange={(e) => void onUpdateSettings({ smtpHost: e.target.value })} placeholder="SMTP Host (e.g. smtp.gmail.com)" />
          <input className="input-dark" aria-label="SMTP Port" type="number" value={settings.smtpPort} onChange={(e) => void onUpdateSettings({ smtpPort: Number(e.target.value) })} placeholder="SMTP Port (587)" />
        </div>
      )}

      {composeOpen && (
        <form onSubmit={handleSend} className="glass-card" style={{ margin: 16, padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontWeight: 600 }}>New Email</div>
          <input className="input-dark" aria-label="Recipient" value={to} onChange={(e) => setTo(e.target.value)} placeholder="To" required />
          <input className="input-dark" aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" required />
          <textarea className="input-dark" aria-label="Email message" rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Message…" required />
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{sendStatus}</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn-glass" onClick={() => setComposeOpen(false)}>Cancel</button>
              <button type="submit" className="btn-pill-white">Send</button>
            </div>
          </div>
        </form>
      )}

      <div style={{ flex: 1, display: 'grid', gridTemplateColumns: '340px 1fr', overflow: 'hidden' }}>
        <div style={{ borderRight: '1px solid var(--glass-border)', overflowY: 'auto', padding: 10 }}>
          {!inbox?.configured ? (
            <div className="glass-card" style={{ padding: 16, color: 'var(--text-secondary)', fontSize: 12.5 }}>
              Configure local IMAP/SMTP credentials above to sync your inbox directly with zero cloud intermediary.
            </div>
          ) : inbox.error ? (
            <div className="glass-card" style={{ padding: 16, color: 'var(--accent-rose)', fontSize: 12.5 }}>
              {inbox.error}
            </div>
          ) : inbox.messages.length === 0 ? (
            <div style={{ padding: 20, color: 'var(--text-muted)', textAlign: 'center' }}>Inbox is empty.</div>
          ) : (
            inbox.messages.map((m) => (
              <button
                key={m.uid}
                type="button"
                onClick={() => setSelected(m)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  padding: '10px 12px',
                  marginBottom: 4,
                  borderRadius: 'var(--radius-sm)',
                  border: selected?.uid === m.uid ? '1px solid var(--glass-border-strong)' : '1px solid transparent',
                  background: selected?.uid === m.uid ? 'rgba(255,255,255,0.08)' : 'transparent',
                  color: 'var(--text-primary)',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontWeight: m.seen ? 500 : 700, fontSize: 12.5 }}>{m.subject}</div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>{m.from}</div>
              </button>
            ))
          )}
        </div>

        <div style={{ padding: 28, overflowY: 'auto' }}>
          {selected ? (
            <div className="glass-card" style={{ padding: 24, maxWidth: '68ch' }}>
              <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>{selected.subject}</h2>
              <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-muted)', marginBottom: 16 }}>
                From: {selected.from} · {new Date(selected.date).toLocaleString()}
              </div>
              <div style={{ color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', lineHeight: 1.65 }}>
                {selected.bodyText ?? selected.snippet}
              </div>
            </div>
          ) : (
            <div style={{ color: 'var(--text-muted)', marginTop: 48, textAlign: 'center' }}>
              Select a message to read.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
