import React, { useEffect, useState } from 'react';
import { Flame, Save, Sparkles } from 'lucide-react';
import type { JournalAnalytics, JournalEntry } from '../types/ipc';

interface TodayViewProps {
  initialDate?: string;
}

const FEELINGS = [
  'Grateful',
  'Calm',
  'Focused',
  'Hopeful',
  'Motivated',
  'Inspired',
  'Creative',
  'Energized',
  'Tired',
  'Stressed',
  'Reflective',
];

const IMPACTS = [
  'Health',
  'Work',
  'Family',
  'Friends',
  'Hobbies',
  'Identity',
  'Spirituality',
  'Learning',
];

function moodLabel(mood: number): { label: string; color: string } {
  if (mood < 25) return { label: 'Heavy', color: '#818CF8' };
  if (mood < 45) return { label: 'Low', color: '#60A5FA' };
  if (mood < 65) return { label: 'Steady', color: '#38BDF8' };
  if (mood < 85) return { label: 'Bright', color: '#34D399' };
  return { label: 'Radiant', color: '#FBBF24' };
}

export const TodayView: React.FC<TodayViewProps> = ({ initialDate }) => {
  const [date, setDate] = useState(() => initialDate || new Date().toISOString().slice(0, 10));
  const [tab, setTab] = useState<'morning' | 'evening'>('morning');
  const [entry, setEntry] = useState<JournalEntry>({
    date,
    noteId: `Journal/${date}`,
    mood: 72,
    feelings: [],
    impacts: [],
    morningText: '',
    eveningText: '',
    quote: '',
  });
  const [analytics, setAnalytics] = useState<JournalAnalytics>({
    currentStreak: 0,
    longestStreak: 0,
    last30Days: [],
    mostFelt: [],
  });
  const [savedFlag, setSavedFlag] = useState('');

  useEffect(() => {
    if (initialDate) setDate(initialDate);
  }, [initialDate]);

  useEffect(() => {
    void window.cortex.journal.getEntry(date).then(setEntry);
    void window.cortex.journal.getAnalytics().then(setAnalytics);
  }, [date]);

  const persist = async (nextEntry: JournalEntry) => {
    setEntry(nextEntry);
    const saved = await window.cortex.journal.saveEntry(nextEntry);
    setEntry(saved);
    setAnalytics(await window.cortex.journal.getAnalytics());
    setSavedFlag(`Saved to ${saved.noteId}.md`);
    setTimeout(() => setSavedFlag(''), 2000);
  };

  const togglePill = (list: string[], value: string): string[] =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  const displayDate = new Date(`${date}T12:00:00`).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
  });

  const moodMeta = moodLabel(entry.mood);

  const chartPoints = analytics.last30Days
    .map((pt, idx) => {
      if (pt.mood === null) return null;
      const x = (idx / Math.max(1, analytics.last30Days.length - 1)) * 260 + 10;
      const y = 90 - (pt.mood / 100) * 76;
      return { x, y, mood: pt.mood, date: pt.date };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  const polyline = chartPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    chartPoints.length > 1
      ? `M ${chartPoints[0]!.x.toFixed(1)},94 L ${chartPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L ')} L ${chartPoints[chartPoints.length - 1]!.x.toFixed(1)},94 Z`
      : '';
  const maxFeltCount = Math.max(1, ...(analytics.mostFelt.map((m) => m.count)));

  return (
    <div style={{ height: '100%', display: 'grid', gridTemplateColumns: '1fr 336px', overflow: 'hidden' }}>
      {/* Main Journal Workspace */}
      <div className="reading-surface" style={{ overflowY: 'auto', padding: '28px 36px' }}>
        <div style={{ maxWidth: 740, margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 10 }}>
            <div>
              <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                Daily Journal · {date}
              </div>
              <h1 style={{ margin: '4px 0 0', fontSize: 32, fontWeight: 700, letterSpacing: '-0.03em' }}>
                {displayDate}
              </h1>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <input
                type="date"
                className="input-dark"
                aria-label="Journal date"
                style={{ width: 145 }}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
              <div
                role="tablist"
                aria-label="Journal time of day"
                style={{ display: 'flex', gap: 2, background: 'rgba(255,255,255,0.04)', padding: 3, borderRadius: 999 }}
              >
                {(['morning', 'evening'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={tab === t}
                    className={`pill-tab ${tab === t ? 'is-active' : ''}`}
                    style={{ textTransform: 'capitalize' }}
                    onClick={() => setTab(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <p style={{ fontSize: 13.5, color: 'var(--text-secondary)', fontStyle: 'italic', margin: '0 0 24px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={14} style={{ color: 'var(--accent-gold)', flexShrink: 0 }} aria-hidden="true" />
            <span>“{entry.quote}”</span>
          </p>

          {/* Interactive Mood Slider */}
          <div className="glass-card" style={{ padding: 18, marginBottom: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <label htmlFor="mood-range" style={{ fontWeight: 600, fontSize: 13.5 }}>
                Mood Check-In
              </label>
              <span className="badge-mono" style={{ color: moodMeta.color, borderColor: `${moodMeta.color}44` }}>
                {moodMeta.label} · {entry.mood}/100
              </span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
              Slide along the line — from a heavy day to a bright one
            </div>
            <input
              id="mood-range"
              type="range"
              min={0}
              max={100}
              value={entry.mood}
              onChange={(e) => setEntry({ ...entry, mood: Number(e.target.value) })}
              onMouseUp={() => void persist(entry)}
              onTouchEnd={() => void persist(entry)}
              onKeyUp={() => void persist(entry)}
              style={{
                width: '100%',
                height: 8,
                borderRadius: 999,
                appearance: 'none',
                background: 'linear-gradient(90deg, #6366F1 0%, #38BDF8 45%, #34D399 75%, #FBBF24 100%)',
                cursor: 'pointer',
              }}
            />
            <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)', marginTop: 8 }}>
              <span>Heavy</span>
              <span>Steady</span>
              <span>Bright</span>
            </div>
          </div>

          {/* Feeling & Impact Pills */}
          <div className="glass-card" style={{ padding: 18, marginBottom: 16 }}>
            <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10 }}>What are you feeling?</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }} role="group" aria-label="Feelings">
              {FEELINGS.map((f) => {
                const active = entry.feelings.includes(f);
                return (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={active}
                    onClick={() => void persist({ ...entry, feelings: togglePill(entry.feelings, f) })}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 999,
                      border: active ? '1px solid #FFFFFF' : '1px solid var(--glass-border-strong)',
                      background: active ? '#FFFFFF' : 'rgba(255,255,255,0.03)',
                      color: active ? '#09090B' : 'var(--text-secondary)',
                      fontSize: 12,
                      fontWeight: active ? 600 : 500,
                      cursor: 'pointer',
                    }}
                  >
                    {f}
                  </button>
                );
              })}
            </div>

            <div style={{ fontWeight: 600, fontSize: 13, margin: '18px 0 10px' }}>What’s having the biggest impact?</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }} role="group" aria-label="Impact factors">
              {IMPACTS.map((imp) => {
                const active = entry.impacts.includes(imp);
                return (
                  <button
                    key={imp}
                    type="button"
                    aria-pressed={active}
                    onClick={() => void persist({ ...entry, impacts: togglePill(entry.impacts, imp) })}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 999,
                      border: active ? '1px solid var(--accent-sky)' : '1px solid var(--glass-border-strong)',
                      background: active ? 'rgba(56,189,248,0.18)' : 'rgba(255,255,255,0.03)',
                      color: active ? 'var(--accent-sky)' : 'var(--text-secondary)',
                      fontSize: 12,
                      fontWeight: active ? 600 : 500,
                      cursor: 'pointer',
                    }}
                  >
                    {imp}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Morning / Evening Reflection */}
          <div className="glass-card" style={{ padding: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <label htmlFor="journal-reflection-input" style={{ fontWeight: 600, fontSize: 13 }}>
                {tab === 'morning' ? 'Morning Intentions' : 'Evening Reflection'}
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {savedFlag && (
                  <span className="mono" style={{ fontSize: 11, color: 'var(--accent-emerald)' }}>
                    {savedFlag}
                  </span>
                )}
                <button type="button" className="btn-pill-white" style={{ padding: '5px 12px' }} onClick={() => void persist(entry)}>
                  <Save size={12} aria-hidden="true" />
                  <span>Save to Vault</span>
                </button>
              </div>
            </div>

            <textarea
              id="journal-reflection-input"
              className="input-dark"
              rows={7}
              value={tab === 'morning' ? entry.morningText : entry.eveningText}
              onChange={(e) =>
                setEntry(
                  tab === 'morning'
                    ? { ...entry, morningText: e.target.value }
                    : { ...entry, eveningText: e.target.value },
                )
              }
              placeholder={
                tab === 'morning'
                  ? 'What matters most today? Link notes with [[Note Title]]…'
                  : 'What did you learn or appreciate today?'
              }
              style={{ lineHeight: 1.7, fontSize: 13.5 }}
            />
          </div>
        </div>
      </div>

      {/* Right Analytics Panel */}
      <aside
        aria-label="Mood and streak analytics"
        style={{
          borderLeft: '1px solid var(--glass-border)',
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          overflowY: 'auto',
          background: 'rgba(11,11,16,0.85)',
        }}
      >
        <div className="glass-card" style={{ padding: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <Flame size={16} style={{ color: 'var(--accent-gold)' }} aria-hidden="true" />
            <span style={{ fontWeight: 600, fontSize: 13 }}>Streak</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <div className="mono" style={{ fontSize: 26, fontWeight: 700 }}>{analytics.currentStreak}</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Current days</div>
            </div>
            <div>
              <div className="mono" style={{ fontSize: 26, fontWeight: 700, color: 'var(--accent-gold)' }}>
                {analytics.longestStreak}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>Longest streak</div>
            </div>
          </div>
        </div>

        <div className="glass-card" style={{ padding: 16 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10 }}>Mood · last 30 days</div>
          <svg viewBox="0 0 280 100" role="img" aria-label="30-day mood trend chart" style={{ width: '100%', height: 108, overflow: 'visible' }}>
            <defs>
              <linearGradient id="moodAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#38BDF8" stopOpacity="0" />
              </linearGradient>
            </defs>
            <line x1="10" y1="50" x2="270" y2="50" stroke="rgba(255,255,255,0.08)" strokeDasharray="3 3" />
            {areaPath && <path d={areaPath} fill="url(#moodAreaGrad)" />}
            {polyline && <polyline fill="none" stroke="#38BDF8" strokeWidth="2" points={polyline} />}
            {chartPoints.map((pt) => (
              <circle key={pt.date} cx={pt.x} cy={pt.y} r={3} fill="#FFFFFF">
                <title>{`${pt.date}: ${pt.mood}/100`}</title>
              </circle>
            ))}
          </svg>
        </div>

        <div className="glass-card" style={{ padding: 16 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10 }}>Most felt</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {analytics.mostFelt.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Log feelings to build your emotional profile.</div>
            ) : (
              analytics.mostFelt.map((item) => (
                <div key={item.feeling}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                    <span>{item.feeling}</span>
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>{item.count}</span>
                  </div>
                  <div style={{ width: '100%', height: 5, borderRadius: 99, background: 'rgba(255,255,255,0.07)' }}>
                    <div
                      style={{
                        width: `${Math.round((item.count / maxFeltCount) * 100)}%`,
                        height: '100%',
                        borderRadius: 99,
                        background: 'linear-gradient(90deg, #A78BFA, #38BDF8)',
                      }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};
