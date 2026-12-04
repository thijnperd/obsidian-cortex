import React from 'react';
import {
  Calendar,
  CloudRain,
  FileText,
  Mail,
  Music,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sun,
} from 'lucide-react';
import type {
  CalendarEventItem,
  MailInboxState,
  SearchHit,
  SmtcMediaState,
  WeatherData,
} from '../../types/ipc';

interface ContextualWidgetsProps {
  weather: WeatherData | null;
  media: SmtcMediaState | null;
  calendarEvents: CalendarEventItem[];
  mail: MailInboxState | null;
  noteHits: SearchHit[];
  onControlMedia: (action: 'play-pause' | 'next' | 'previous') => void;
  onOpenNote: (noteId: string) => void;
  onOpenCalendar: () => void;
}

export const ContextualWidgets: React.FC<ContextualWidgetsProps> = ({
  weather,
  media,
  calendarEvents,
  mail,
  noteHits,
  onControlMedia,
  onOpenNote,
  onOpenCalendar,
}) => {
  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);

  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() - 2 + i);
    return {
      iso: d.toISOString().slice(0, 10),
      dayLabel: d.toLocaleDateString('en-US', { weekday: 'narrow' }),
      num: d.getDate(),
      isToday: d.toISOString().slice(0, 10) === todayIso,
    };
  });

  const upcomingEvents = calendarEvents.filter((e) => e.date >= todayIso).slice(0, 3);
  const mediaPct =
    media && media.durationSec > 0
      ? Math.min(100, Math.round((media.positionSec / media.durationSec) * 100))
      : 35;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto', paddingRight: 4 }}>
      {/* Calendar Card */}
      <section className="glass-card" aria-label="Calendar overview" style={{ padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5 }}>
            <Calendar size={13} style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />
            <span>Calendar</span>
          </span>
          <button
            type="button"
            onClick={onOpenCalendar}
            style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', fontSize: 11.5, cursor: 'pointer' }}
          >
            Open
          </button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4, marginBottom: 10 }}>
          {weekDays.map((d) => (
            <div
              key={d.iso}
              style={{
                textAlign: 'center',
                padding: '5px 0',
                borderRadius: 'var(--radius-sm)',
                background: d.isToday ? '#FFFFFF' : 'rgba(255,255,255,0.03)',
                color: d.isToday ? '#09090B' : 'var(--text-secondary)',
              }}
            >
              <div style={{ fontSize: 10, opacity: 0.75 }}>{d.dayLabel}</div>
              <div className="mono" style={{ fontSize: 11.5, fontWeight: 700 }}>{d.num}</div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {upcomingEvents.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>No upcoming events today.</div>
          ) : (
            upcomingEvents.map((ev) => (
              <div key={ev.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <span style={{ width: 6, height: 6, borderRadius: 99, background: ev.color, flexShrink: 0 }} aria-hidden="true" />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.title}</span>
                </span>
                <span className="mono" style={{ color: 'var(--text-muted)', fontSize: 11 }}>{ev.startTime}</span>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Weather Card (Open-Meteo) */}
      {weather && (
        <section className="glass-card" aria-label="Weather forecast" style={{ padding: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{weather.city} · Open-Meteo</div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 2 }}>
                <span className="mono" style={{ fontSize: 22, fontWeight: 600 }}>{weather.temperatureC}°C</span>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{weather.condition}</span>
              </div>
            </div>
            {weather.precipAlert ? (
              <CloudRain size={22} style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />
            ) : (
              <Sun size={22} style={{ color: 'var(--accent-gold)' }} aria-hidden="true" />
            )}
          </div>
          {weather.precipAlert && (
            <div className="mono" style={{ fontSize: 11.5, color: 'var(--accent-sky)', marginTop: 6 }}>
              {weather.precipAlert}
            </div>
          )}
          {weather.forecast.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginTop: 10 }}>
              {weather.forecast.slice(0, 4).map((f) => (
                <div key={f.date} style={{ textAlign: 'center', padding: '5px 4px', borderRadius: 'var(--radius-sm)', background: 'rgba(255,255,255,0.03)' }}>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
                    {new Date(`${f.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' })}
                  </div>
                  <div className="mono" style={{ fontSize: 11, fontWeight: 600 }}>{f.tempMax}°/{f.tempMin}°</div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Windows SMTC Music Card */}
      <section className="glass-card" aria-label="Windows media playback" style={{ padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5 }}>
            <Music size={13} style={{ color: 'var(--accent-violet)' }} aria-hidden="true" />
            <span>Windows Media (SMTC)</span>
          </span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            {media?.status ?? 'Stopped'}
          </span>
        </div>
        <div style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {media?.title ?? 'No active media'}
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {media?.artist ?? 'Start Spotify, browser audio, or local player'}
        </div>
        <div style={{ width: '100%', height: 3, borderRadius: 99, background: 'rgba(255,255,255,0.08)', margin: '10px 0' }}>
          <div style={{ width: `${mediaPct}%`, height: '100%', background: '#FFFFFF', borderRadius: 99 }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
          <button type="button" className="btn-icon" aria-label="Previous track" onClick={() => onControlMedia('previous')}>
            <SkipBack size={12} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn-pill-white"
            style={{ padding: '5px 14px' }}
            aria-label={media?.status === 'Playing' ? 'Pause media' : 'Play media'}
            onClick={() => onControlMedia('play-pause')}
          >
            {media?.status === 'Playing' ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
          </button>
          <button type="button" className="btn-icon" aria-label="Next track" onClick={() => onControlMedia('next')}>
            <SkipForward size={12} aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Mail Card */}
      <section className="glass-card" aria-label="Mail summary" style={{ padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5 }}>
            <Mail size={13} style={{ color: 'var(--accent-emerald)' }} aria-hidden="true" />
            <span>Mail</span>
          </span>
          <span className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
            {mail?.configured ? `${mail.unreadCount} unread · your inbox` : 'Optional IMAP'}
          </span>
        </div>
        {mail?.configured && mail.messages.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {mail.messages.slice(0, 3).map((m) => (
              <div key={m.uid} style={{ fontSize: 12 }}>
                <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.subject}</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{m.from}</div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Connect local IMAP/SMTP in the Mail view or Connections tab.
          </div>
        )}
      </section>

      {/* Notes Card */}
      {noteHits.length > 0 && (
        <section className="glass-card" aria-label="Retrieved vault notes" style={{ padding: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5, marginBottom: 8 }}>
            <FileText size={13} style={{ color: 'var(--accent-gold)' }} aria-hidden="true" />
            <span>Vault Notes</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {noteHits.slice(0, 3).map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => onOpenNote(h.id)}
                style={{
                  background: 'rgba(255,255,255,0.03)',
                  border: '1px solid var(--glass-border)',
                  borderRadius: 'var(--radius-sm)',
                  padding: '8px 10px',
                  textAlign: 'left',
                  color: 'var(--text-primary)',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 600 }}>{h.title}</div>
                <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {h.excerpt}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
