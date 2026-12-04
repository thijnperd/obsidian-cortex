import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Brain,
  Calendar,
  CheckCircle2,
  CheckSquare,
  CloudSun,
  Cpu,
  FileText,
  Loader2,
  Mail,
  Mic,
  Music,
  Plus,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import type {
  ActivityStats,
  AgentMemoryEntry,
  AppSettings,
  CalendarEventItem,
  MailInboxState,
  SearchHit,
  SmtcMediaState,
  ToolArcKey,
  ToolExecutionEvent,
  WeatherData,
} from '../types/ipc';
import type { VoiceClient, VoicePhase } from '../services/voiceClient';
import { AudioSphere } from '../graphics/AudioSphere';
import { ContextualWidgets } from '../components/ai/ContextualWidgets';
import { OptionalDownloadsPanel } from '../components/OptionalDownloadsPanel';

interface AIHubViewProps {
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  voiceClient: VoiceClient;
  voicePhase: VoicePhase;
  transcript: string;
  lastReply: string;
  toolEvents: ToolExecutionEvent[];
  onToggleMic: () => void;
  onRunPrompt: (prompt: string) => Promise<void>;
  onOpenNote: (noteId: string) => void;
  onOpenCalendar: () => void;
}

type HubTab = 'overview' | 'memory' | 'connections' | 'activity';

const ARC_TOOLS: Array<{ key: ToolArcKey; label: string; icon: React.ComponentType<{ size?: number }> }> = [
  { key: 'calendar', label: 'Calendar', icon: Calendar },
  { key: 'weather', label: 'Weather', icon: CloudSun },
  { key: 'mail', label: 'Mail', icon: Mail },
  { key: 'music', label: 'Music', icon: Music },
  { key: 'notes', label: 'Notes', icon: FileText },
  { key: 'tasks', label: 'Tasks', icon: CheckSquare },
  { key: 'search', label: 'Search', icon: Search },
  { key: 'memory', label: 'Memory', icon: Brain },
  { key: 'system', label: 'System', icon: Cpu },
];

const SUGGESTION_PILLS = [
  'Morning briefing',
  'Weather & calendar',
  'Notes on Universe shaders',
  'Toggle Windows music',
];

export const AIHubView: React.FC<AIHubViewProps> = ({
  settings,
  onUpdateSettings,
  voiceClient,
  voicePhase,
  transcript,
  lastReply,
  toolEvents,
  onToggleMic,
  onRunPrompt,
  onOpenNote,
  onOpenCalendar,
}) => {
  const [subTab, setSubTab] = useState<HubTab>('overview');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);

  const [activity, setActivity] = useState<ActivityStats>({ totalToday: 0, hourlyBuckets: new Array(24).fill(0), recent: [] });
  const [memories, setMemories] = useState<AgentMemoryEntry[]>([]);
  const [memKey, setMemKey] = useState('');
  const [memVal, setMemVal] = useState('');

  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [media, setMedia] = useState<SmtcMediaState | null>(null);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEventItem[]>([]);
  const [mail, setMail] = useState<MailInboxState | null>(null);
  const [noteHits, setNoteHits] = useState<SearchHit[]>([]);

  const sphereContainerRef = useRef<HTMLDivElement>(null);
  const sphereRef = useRef<AudioSphere | null>(null);

  useEffect(() => {
    if (subTab !== 'overview' || !sphereContainerRef.current) return;
    const sphere = new AudioSphere(sphereContainerRef.current, () => voiceClient.sampleSpectrum());
    sphereRef.current = sphere;
    const onResize = () => sphere.resize();
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      sphere.dispose();
      sphereRef.current = null;
    };
  }, [subTab, voiceClient]);

  useEffect(() => {
    sphereRef.current?.setPhase(voicePhase);
  }, [voicePhase]);

  useEffect(() => {
    void window.cortex.ai.getActivityStats().then(setActivity);
    void window.cortex.ai.listMemory().then(setMemories);
    void window.cortex.integrations.getWeather().then(setWeather);
    void window.cortex.integrations.getMedia().then(setMedia);
    void window.cortex.calendar.listEvents().then(setCalendarEvents);
    void window.cortex.integrations.getMail().then(setMail);
  }, []);

  useEffect(() => {
    const latest = toolEvents[0];
    if (!latest || latest.status !== 'done') return;
    if (latest.widgetType === 'weather' && latest.widgetData) {
      setWeather(latest.widgetData as WeatherData);
    } else if (latest.widgetType === 'music' && latest.widgetData) {
      setMedia(latest.widgetData as SmtcMediaState);
    } else if (latest.widgetType === 'mail' && latest.widgetData) {
      setMail(latest.widgetData as MailInboxState);
    } else if (latest.widgetType === 'notes' && latest.widgetData) {
      const payload = latest.widgetData as { hits?: SearchHit[] };
      if (payload.hits) setNoteHits(payload.hits);
    } else if (latest.widgetType === 'calendar' && latest.widgetData) {
      const payload = latest.widgetData as { events?: CalendarEventItem[] };
      if (payload.events) setCalendarEvents(payload.events);
    }
    void window.cortex.ai.getActivityStats().then(setActivity);
  }, [toolEvents]);

  const activeToolKeys = new Set(
    toolEvents.filter((e) => Date.now() - e.timestamp < 5000).map((e) => e.tool),
  );

  const handleSubmit = async (text: string) => {
    const clean = text.trim();
    if (!clean || busy) return;
    setInput('');
    setBusy(true);
    try {
      await onRunPrompt(clean);
    } finally {
      setBusy(false);
    }
  };

  const handleControlMedia = async (action: 'play-pause' | 'next' | 'previous') => {
    const updated = await window.cortex.integrations.controlMedia(action);
    setMedia(updated);
  };

  const providerBadge =
    settings.aiProvider === 'local-router'
      ? 'Local Tool Router · free'
      : settings.aiProvider === 'ollama'
        ? `Ollama · ${settings.aiModel}`
        : `${settings.aiProvider} · ${settings.aiModel} · ${settings.reasoningEffort} effort`;

  const maxBucket = Math.max(1, ...activity.hourlyBuckets);
  const auraColor =
    voicePhase === 'listening'
      ? 'rgba(56, 189, 248, 0.16)'
      : voicePhase === 'speaking'
        ? 'rgba(251, 191, 36, 0.16)'
        : voicePhase === 'processing'
          ? 'rgba(167, 139, 250, 0.16)'
          : 'rgba(255, 255, 255, 0.06)';

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* Sub-navigation bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '10px 20px',
          borderBottom: '1px solid var(--glass-border)',
        }}
      >
        <div
          role="tablist"
          aria-label="AI Hub views"
          style={{
            display: 'flex',
            gap: 4,
            background: 'rgba(255,255,255,0.03)',
            padding: 3,
            borderRadius: 999,
            border: '1px solid var(--glass-border)',
          }}
        >
          {(['overview', 'memory', 'connections', 'activity'] as HubTab[]).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={subTab === t}
              className={`pill-tab ${subTab === t ? 'is-active' : ''}`}
              style={{ textTransform: 'capitalize' }}
              onClick={() => setSubTab(t)}
            >
              {t}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="badge-mono"
          style={{ cursor: 'pointer' }}
          onClick={() => setSubTab('connections')}
          title="Configure AI provider or optional downloads"
        >
          {providerBadge}
        </button>
      </div>

      {subTab === 'overview' && (
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: '280px 1fr 312px',
            gap: 16,
            padding: '16px 20px',
            overflow: 'hidden',
          }}
        >
          {/* Left Panel: Live Telemetry */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, overflow: 'hidden' }}>
            <section
              className="glass-card"
              aria-label="Active tool telemetry"
              style={{ padding: 14, flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <span style={{ fontWeight: 600, fontSize: 12.5 }}>Now</span>
                <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>MCP Tools</span>
              </div>
              <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {toolEvents.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.55 }}>
                    Run a voice or text prompt to stream live tool execution telemetry.
                  </div>
                ) : (
                  toolEvents.slice(0, 10).map((ev) => (
                    <div
                      key={ev.callId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: '8px 10px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'rgba(255,255,255,0.03)',
                        border: '1px solid rgba(255,255,255,0.04)',
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, minWidth: 0 }}>
                        {ev.status === 'running' ? (
                          <Loader2 size={13} className="spin" style={{ color: 'var(--accent-gold)', flexShrink: 0 }} aria-hidden="true" />
                        ) : (
                          <CheckCircle2 size={13} style={{ color: 'var(--accent-emerald)', flexShrink: 0 }} aria-hidden="true" />
                        )}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.label}</span>
                      </span>
                      <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
                        {(ev.durationMs / 1000).toFixed(2)}s
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section className="glass-card" aria-label="Actions done today" style={{ padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 }}>
                <span style={{ fontWeight: 600, fontSize: 12.5 }}>Done today</span>
                <span className="mono" style={{ fontSize: 12, color: 'var(--accent-gold)', fontWeight: 600 }}>
                  {activity.totalToday} actions
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 56 }}>
                {activity.hourlyBuckets.map((count, hr) => (
                  <div
                    key={hr}
                    title={`${hr}:00 — ${count} actions`}
                    style={{
                      flex: 1,
                      height: `${Math.max(10, Math.round((count / maxBucket) * 100))}%`,
                      borderRadius: 3,
                      background: count > 0 ? 'var(--accent-gold)' : 'rgba(255,255,255,0.08)',
                      opacity: count > 0 ? 0.92 : 0.45,
                      transition: 'height 220ms ease',
                    }}
                  />
                ))}
              </div>
              <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--text-muted)', marginTop: 6 }}>
                <span>12a</span>
                <span>6a</span>
                <span>12p</span>
                <span>6p</span>
                <span>11p</span>
              </div>
            </section>
          </div>

          {/* Center: Semicircular 9-Icon Arc + 3D Dotted AudioSphere + Transcript + Command Bar */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between', overflow: 'hidden', position: 'relative' }}>
            <div
              style={{
                position: 'relative',
                width: '100%',
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                background: `radial-gradient(circle at 50% 48%, ${auraColor} 0%, transparent 56%)`,
                transition: 'background 300ms ease',
              }}
            >
              {/* Semicircular 9-Icon Tool Arc with subtle SVG track */}
              <div style={{ position: 'relative', width: 380, height: 96, marginBottom: -28, zIndex: 5 }}>
                <svg
                  viewBox="0 0 380 96"
                  aria-hidden="true"
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
                >
                  <path
                    d="M 25 84 A 165 74 0 0 1 355 84"
                    fill="none"
                    stroke="rgba(255,255,255,0.08)"
                    strokeWidth="1"
                    strokeDasharray="3 4"
                  />
                </svg>
                {ARC_TOOLS.map((tool, i) => {
                  const Icon = tool.icon;
                  const angle = Math.PI + (i / (ARC_TOOLS.length - 1)) * Math.PI;
                  const rx = 165;
                  const ry = 74;
                  const x = 190 + Math.cos(angle) * rx;
                  const y = 84 + Math.sin(angle) * ry;
                  const lit = activeToolKeys.has(tool.key);
                  return (
                    <div
                      key={tool.key}
                      title={tool.label}
                      aria-label={tool.label}
                      style={{
                        position: 'absolute',
                        left: x - 17,
                        top: y - 17,
                        width: 34,
                        height: 34,
                        borderRadius: 999,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: lit ? '#FFFFFF' : '#111118',
                        color: lit ? '#09090B' : 'var(--text-secondary)',
                        border: lit ? '1px solid #FFFFFF' : '1px solid var(--glass-border-strong)',
                        boxShadow: lit ? '0 0 22px rgba(255,255,255,0.55)' : 'none',
                        transition: 'all 220ms ease',
                      }}
                    >
                      <Icon size={14} />
                    </div>
                  );
                })}
              </div>

              <div
                ref={sphereContainerRef}
                role="button"
                tabIndex={0}
                aria-label="Toggle voice assistant"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onToggleMic();
                  }
                }}
                style={{ width: 290, height: 290, cursor: 'pointer', borderRadius: 999 }}
                onClick={onToggleMic}
              />

              <div
                className="mono"
                style={{
                  fontSize: 12,
                  fontWeight: 500,
                  color:
                    voicePhase === 'listening'
                      ? 'var(--accent-sky)'
                      : voicePhase === 'speaking'
                        ? 'var(--accent-gold)'
                        : 'var(--text-secondary)',
                }}
              >
                {voicePhase === 'listening'
                  ? 'Listening…'
                  : voicePhase === 'speaking'
                    ? 'Speaking…'
                    : voicePhase === 'processing'
                      ? 'Thinking…'
                      : 'Tap sphere or press Ctrl+Shift+Space'}
              </div>

              {/* Live transcript & agent response */}
              <div style={{ marginTop: 12, maxWidth: 520, textAlign: 'center', minHeight: 56, padding: '0 14px' }}>
                {transcript && (
                  <div style={{ fontSize: 13.5, fontWeight: 500, color: '#FFFFFF', marginBottom: 6 }}>
                    “{transcript}”
                  </div>
                )}
                {lastReply && (
                  <div
                    style={{
                      fontSize: 12.5,
                      color: 'var(--text-secondary)',
                      whiteSpace: 'pre-wrap',
                      maxHeight: 84,
                      overflowY: 'auto',
                    }}
                  >
                    {lastReply}
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Command Bar */}
            <div style={{ width: '100%', maxWidth: 620, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="snap-row" style={{ justifyContent: 'center', gap: 6 }}>
                {SUGGESTION_PILLS.map((pill) => (
                  <button
                    key={pill}
                    type="button"
                    className="btn-glass"
                    style={{ fontSize: 11.5, padding: '4px 11px' }}
                    onClick={() => void handleSubmit(pill)}
                  >
                    {pill}
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSubmit(input);
                }}
                className="glass-card"
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px 6px 12px', borderRadius: 999 }}
              >
                <select
                  aria-label="Voice and language"
                  value={`${settings.voiceName}|${settings.voiceLanguage}`}
                  onChange={(e) => {
                    const [voiceName, voiceLanguage] = e.target.value.split('|');
                    void onUpdateSettings({ voiceName: voiceName || 'Zoey', voiceLanguage: voiceLanguage || 'English' });
                  }}
                  style={{
                    background: 'rgba(255,255,255,0.06)',
                    border: '1px solid var(--glass-border)',
                    borderRadius: 999,
                    color: 'var(--text-secondary)',
                    fontSize: 11.5,
                    padding: '4px 9px',
                  }}
                >
                  <option value="Zoey|English">Zoey · English</option>
                  <option value="Aria|English">Aria · English</option>
                  <option value="David|English">David · English</option>
                  <option value="Colette|Dutch">Colette · Dutch</option>
                </select>

                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Ask, or say its name…"
                  aria-label="Ask Astrocortex AI"
                  style={{
                    flex: 1,
                    background: 'transparent',
                    border: 'none',
                    color: 'var(--text-primary)',
                    fontSize: 13,
                    outline: 'none',
                  }}
                />

                <button type="submit" className="btn-icon" style={{ borderRadius: 999 }} disabled={busy} aria-label="Send message">
                  <Send size={13} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={onToggleMic}
                  aria-label="Toggle voice capture"
                  aria-pressed={voicePhase === 'listening'}
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 999,
                    border: 'none',
                    background: voicePhase === 'listening' ? 'var(--accent-rose)' : '#FFFFFF',
                    color: voicePhase === 'listening' ? '#FFFFFF' : '#09090B',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    flexShrink: 0,
                  }}
                >
                  <Mic size={16} aria-hidden="true" />
                </button>
              </form>
            </div>
          </div>

          {/* Right Panel: Dynamic Contextual Widgets */}
          <ContextualWidgets
            weather={weather}
            media={media}
            calendarEvents={calendarEvents}
            mail={mail}
            noteHits={noteHits}
            onControlMedia={(a) => void handleControlMedia(a)}
            onOpenNote={onOpenNote}
            onOpenCalendar={onOpenCalendar}
          />
        </div>
      )}

      {subTab === 'memory' && (
        <div style={{ flex: 1, overflowY: 'auto', padding: '24px 32px', maxWidth: 820, margin: '0 auto', width: '100%' }}>
          <h2 style={{ margin: '0 0 12px', fontSize: 18 }}>Persistent Agent Memory (SQLite)</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!memKey.trim() || !memVal.trim()) return;
              await window.cortex.ai.upsertMemory(memKey.trim(), memVal.trim(), 'user');
              setMemKey('');
              setMemVal('');
              setMemories(await window.cortex.ai.listMemory());
            }}
            className="glass-card"
            style={{ padding: 14, display: 'grid', gridTemplateColumns: '180px 1fr auto', gap: 8, marginBottom: 16 }}
          >
            <input className="input-dark" value={memKey} onChange={(e) => setMemKey(e.target.value)} placeholder="Key (e.g. routine)" aria-label="Memory key" />
            <input className="input-dark" value={memVal} onChange={(e) => setMemVal(e.target.value)} placeholder="Memory fact or preference…" aria-label="Memory content" />
            <button type="submit" className="btn-pill-white">
              <Plus size={13} aria-hidden="true" />
              <span>Save</span>
            </button>
          </form>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {memories.length === 0 ? (
              <div className="glass-card" style={{ padding: 20, color: 'var(--text-muted)' }}>
                No memories stored yet. Say “Remember that I prefer deep work before noon” or add one above.
              </div>
            ) : (
              memories.map((m) => (
                <div key={m.id} className="glass-card" style={{ padding: '12px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--accent-sky)' }}>{m.key}</div>
                    <div style={{ fontSize: 13, marginTop: 2 }}>{m.content}</div>
                  </div>
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label={`Delete memory ${m.key}`}
                    onClick={async () => {
                      await window.cortex.ai.deleteMemory(m.id);
                      setMemories(await window.cortex.ai.listMemory());
                    }}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'connections' && (
        <div style={{ flex: 1, overflowY: 'auto', padding: '24px 32px', maxWidth: 860, margin: '0 auto', width: '100%', display: 'flex', flexDirection: 'column', gap: 18 }}>
          <OptionalDownloadsPanel />
        </div>
      )}

      {subTab === 'activity' && (
        <div style={{ flex: 1, overflowY: 'auto', padding: '24px 32px', maxWidth: 860, margin: '0 auto', width: '100%' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <Activity size={18} style={{ color: 'var(--accent-gold)' }} aria-hidden="true" />
            <h2 style={{ margin: 0, fontSize: 18 }}>Tool Execution Log</h2>
            <span className="badge-mono">{activity.recent.length} recent</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {activity.recent.length === 0 ? (
              <div className="glass-card" style={{ padding: 20, color: 'var(--text-muted)' }}>
                No tool runs logged yet.
              </div>
            ) : (
              activity.recent.map((row) => (
                <div key={row.id} className="glass-card" style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 12.5 }}>{row.label}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{row.summary}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="mono" style={{ fontSize: 11.5, color: 'var(--accent-emerald)' }}>{(row.durationMs / 1000).toFixed(2)}s</div>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{new Date(row.timestamp).toLocaleTimeString()}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
