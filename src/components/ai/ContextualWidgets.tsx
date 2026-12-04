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

  // Build 7-day strip starting 2 days before today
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
      <div className="glass-card" style={{ padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}>
            <Calendar size={13} style={{ color: '#38BDF8' }} />
            <span>Calendar</span>
          </span>
          <button
            type="button"
            onClick={onOpenCalendar}
            style={{ background: 'none', border: 'none', color: '#A1A1AA', fontSize: 11, cursor: 'pointer' }}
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
                borderRadius: 9,
                background: d.isToday ? '#FFFFFF' : 'rgba(255,255,255,0.03)',
                color: d.isToday ? '#09090B' : '#D4D4D8',
              }}
            >
              <div style={{ fontSize: 9.5, opacity: 0.7 }}>{d.dayLabel}</div>
              <div className="mono" style={{ fontSize: 11.5, fontWeight: 700 }}>{d.num}</div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {upcomingEvents.length === 0 ? (
            <div style={{ fontSize: 11.5, color: '#71717A' }}>No upcoming events today.</div>
          ) : (
            upcomingEvents.map((ev) => (
              <div key={ev.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11.5 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <span style={{ width: 6, height: 6, borderRadius: 99, background: ev.color, flexShrink: 0 }} />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.title}</span>
                </span>
                <span className="mono" style={{ color: '#71717A', fontSize: 10.5 }}>{ev.startTime}</span>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Weather Card (Open-Meteo) */}
      {weather && (
        <div className="glass-card" style={{ padding: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div>
              <div style={{ fontSize: 11, color: '#A1A1AA' }}>{weather.city} · Open-Meteo</div>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, marginTop: 2 }}>
                <span className="mono" style={{ fontSize: 22, fontWeight: 600 }}>{weather.temperatureC}°C</span>
                <span style={{ fontSize: 12, color: '#D4D4D8' }}>{weather.condition}</span>
              </div>
            </div>
            {weather.precipAlert ? (
              <CloudRain size={22} style={{ color: '#38BDF8' }} />
            ) : (
              <Sun size={22} style={{ color: '#FBBF24' }} />
            )}
          </div>
          {weather.precipAlert && (
            <div className="mono" style={{ fontSize: 11, color: '#38BDF8', marginTop: 6 }}>
              {weather.precipAlert}
            </div>
          )}
          {weather.forecast.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginTop: 10 }}>
              {weather.forecast.slice(0, 4).map((f) => (
                <div key={f.date} style={{ textAlign: 'center', padding: '5px 4px', borderRadius: 8, background: 'rgba(255,255,255,0.03)' }}>
                  <div style={{ fontSize: 10, color: '#71717A' }}>
                    {new Date(`${f.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' })}
                  </div>
                  <div className="mono" style={{ fontSize: 11, fontWeight: 600 }}>{f.tempMax}°/{f.tempMin}°</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Windows SMTC Music Card */}
      <div className="glass-card" style={{ padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}>
            <Music size={13} style={{ color: '#A78BFA' }} />
            <span>Windows Media (SMTC)</span>
          </span>
          <span className="mono" style={{ fontSize: 10.5, color: '#71717A' }}>
            {media?.status ?? 'Stopped'}
          </span>
        </div>
        <div style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {media?.title ?? 'No active media'}
        </div>
        <div style={{ fontSize: 11.5, color: '#A1A1AA', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {media?.artist ?? 'Start Spotify, browser audio, or local player'}
        </div>
        <div style={{ width: '100%', height: 3, borderRadius: 99, background: 'rgba(255,255,255,0.08)', margin: '10px 0' }}>
          <div style={{ width: `${mediaPct}%`, height: '100%', background: '#FFFFFF', borderRadius: 99 }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
          <button type="button" className="btn-glass" style={{ padding: '5px 9px' }} onClick={() => onControlMedia('previous')}>
            <SkipBack size={12} />
          </button>
          <button type="button" className="btn-pill-white" style={{ padding: '5px 14px' }} onClick={() => onControlMedia('play-pause')}>
            {media?.status === 'Playing' ? <Pause size={12} /> : <Play size={12} />}
          </button>
          <button type="button" className="btn-glass" style={{ padding: '5px 9px' }} onClick={() => onControlMedia('next')}>
            <SkipForward size={12} />
          </button>
        </div>
      </div>

      {/* Mail Card */}
      <div className="glass-card" style={{ padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}>
            <Mail size={13} style={{ color: '#34D399' }} />
            <span>Mail</span>
          </span>
          <span className="mono" style={{ fontSize: 10.5, color: '#A1A1AA' }}>
            {mail?.configured ? `${mail.unreadCount} unread · your inbox` : 'Optional IMAP'}
          </span>
        </div>
        {mail?.configured && mail.messages.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {mail.messages.slice(0, 3).map((m) => (
              <div key={m.uid} style={{ fontSize: 11.5 }}>
                <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.subject}</div>
                <div style={{ fontSize: 10.5, color: '#71717A' }}>{m.from}</div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontSize: 11.5, color: '#71717A' }}>
            Connect local IMAP/SMTP in the Mail view or Connections tab.
          </div>
        )}
      </div>

      {/* Notes Card */}
      {noteHits.length > 0 && (
        <div className="glass-card" style={{ padding: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12, marginBottom: 8 }}>
            <FileText size={13} style={{ color: '#FBBF24' }} />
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
                  border: '1px solid rgba(255,255,255,0.06)',
                  borderRadius: 8,
                  padding: '7px 9px',
                  textAlign: 'left',
                  color: '#F4F4F5',
                  cursor: 'pointer',
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 600 }}>{h.title}</div>
                <div style={{ fontSize: 10.5, color: '#A1A1AA', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {h.excerpt}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
