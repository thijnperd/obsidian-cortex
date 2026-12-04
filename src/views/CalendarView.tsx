import React, { useEffect, useMemo, useState } from 'react';
import { Calendar as CalIcon, ChevronLeft, ChevronRight, Download, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import type { CalendarEventItem } from '../types/ipc';

interface CalendarViewProps {
  onOpenTodayJournal: (dateIso: string) => void;
}

const EVENT_COLORS = ['#38BDF8', '#A78BFA', '#34D399', '#FBBF24', '#FB7185'];

export const CalendarView: React.FC<CalendarViewProps> = ({ onOpenTodayJournal }) => {
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [viewMode, setViewMode] = useState<'month' | 'week'>('month');
  const [cursorDate, setCursorDate] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [modalOpen, setModalOpen] = useState(false);
  const [syncMessage, setSyncMessage] = useState('');

  // Modal fields
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [color, setColor] = useState(EVENT_COLORS[0]!);
  const [location, setLocation] = useState('');

  useEffect(() => {
    void window.cortex.calendar.listEvents().then(setEvents);
  }, []);

  const monthGrid = useMemo(() => {
    const year = cursorDate.getFullYear();
    const month = cursorDate.getMonth();
    const first = new Date(year, month, 1);
    const startOffset = (first.getDay() + 6) % 7; // Monday start
    const gridStart = new Date(year, month, 1 - startOffset);

    if (viewMode === 'week') {
      const sel = new Date(`${selectedDate}T12:00:00`);
      const wOffset = (sel.getDay() + 6) % 7;
      const weekStart = new Date(sel);
      weekStart.setDate(sel.getDate() - wOffset);
      return Array.from({ length: 7 }, (_, i) => {
        const d = new Date(weekStart);
        d.setDate(weekStart.getDate() + i);
        return {
          iso: d.toISOString().slice(0, 10),
          dayNum: d.getDate(),
          inMonth: d.getMonth() === month,
        };
      });
    }

    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(gridStart);
      d.setDate(gridStart.getDate() + i);
      return {
        iso: d.toISOString().slice(0, 10),
        dayNum: d.getDate(),
        inMonth: d.getMonth() === month,
      };
    });
  }, [cursorDate, viewMode, selectedDate]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEventItem[]>();
    for (const ev of events) {
      const list = map.get(ev.date) ?? [];
      list.push(ev);
      map.set(ev.date, list);
    }
    return map;
  }, [events]);

  const selectedDayEvents = eventsByDate.get(selectedDate) ?? [];
  const todayIso = new Date().toISOString().slice(0, 10);
  const comingUp = events.filter((e) => e.date >= todayIso).slice(0, 6);

  const openNewEventModal = (defaultDate = selectedDate) => {
    setDate(defaultDate);
    setTitle('');
    setStartTime('10:00');
    setEndTime('11:00');
    setLocation('');
    setModalOpen(true);
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const next = await window.cortex.calendar.saveEvent({
      id: `ev-${Date.now()}`,
      title: title.trim(),
      date,
      startTime,
      endTime,
      color,
      location: location.trim(),
      source: 'local',
    });
    setEvents(next);
    setModalOpen(false);
  };

  return (
    <div style={{ height: '100%', display: 'grid', gridTemplateColumns: '1fr 310px', overflow: 'hidden' }}>
      {/* Main Calendar Grid */}
      <div style={{ display: 'flex', flexDirection: 'column', padding: '18px 22px', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <CalIcon size={18} style={{ color: '#38BDF8' }} />
            <h1 style={{ margin: 0, fontSize: 19, fontWeight: 600 }}>
              {cursorDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
            </h1>
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className="btn-glass"
                style={{ padding: '4px 8px' }}
                onClick={() =>
                  setCursorDate((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))
                }
              >
                <ChevronLeft size={14} />
              </button>
              <button
                type="button"
                className="btn-glass"
                style={{ padding: '4px 8px' }}
                onClick={() =>
                  setCursorDate((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))
                }
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ display: 'flex', gap: 2, background: 'rgba(255,255,255,0.04)', padding: 2, borderRadius: 999 }}>
              {(['month', 'week'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`pill-tab ${viewMode === m ? 'is-active' : ''}`}
                  style={{ textTransform: 'capitalize', padding: '4px 11px', fontSize: 11.5 }}
                  onClick={() => setViewMode(m)}
                >
                  {m}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="btn-glass"
              title="Import .ics"
              onClick={async () => {
                const res = await window.cortex.calendar.importIcsDialog();
                setEvents(res.events);
                setSyncMessage(`Imported ${res.imported} events`);
              }}
            >
              <Upload size={12} />
              <span>.ics</span>
            </button>
            <button
              type="button"
              className="btn-glass"
              title="Export .ics"
              onClick={async () => {
                const res = await window.cortex.calendar.exportIcsDialog();
                if (res.exported > 0) setSyncMessage(`Exported ${res.exported} events`);
              }}
            >
              <Download size={12} />
            </button>
            <button
              type="button"
              className="btn-glass"
              title="Sync CalDAV feed"
              onClick={async () => {
                const res = await window.cortex.calendar.syncCaldav();
                setEvents(res.events);
                setSyncMessage(res.error ?? `Synced ${res.synced} events`);
              }}
            >
              <RefreshCw size={12} />
            </button>
            <button type="button" className="btn-pill-white" onClick={() => openNewEventModal()}>
              <Plus size={13} />
              <span>New event</span>
            </button>
          </div>
        </div>

        {syncMessage && (
          <div className="mono" style={{ fontSize: 11, color: '#A1A1AA', marginBottom: 8 }}>
            {syncMessage}
          </div>
        )}

        {/* Weekday Headers */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, marginBottom: 6 }}>
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
            <div key={d} className="mono" style={{ fontSize: 10.5, color: '#71717A', paddingLeft: 6 }}>
              {d}
            </div>
          ))}
        </div>

        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: 'repeat(7, 1fr)',
            gridTemplateRows: viewMode === 'week' ? '1fr' : 'repeat(6, 1fr)',
            gap: 6,
            overflow: 'hidden',
          }}
        >
          {monthGrid.map((cell) => {
            const cellEvents = eventsByDate.get(cell.iso) ?? [];
            const isSelected = cell.iso === selectedDate;
            const isToday = cell.iso === todayIso;
            return (
              <div
                key={cell.iso}
                onClick={() => setSelectedDate(cell.iso)}
                className="glass-card"
                style={{
                  padding: 7,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  opacity: cell.inMonth ? 1 : 0.42,
                  borderColor: isSelected ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.07)',
                  background: isSelected ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.025)',
                  overflow: 'hidden',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span
                    className="mono"
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      padding: '1px 6px',
                      borderRadius: 999,
                      background: isToday ? '#FFFFFF' : 'transparent',
                      color: isToday ? '#09090B' : '#D4D4D8',
                    }}
                  >
                    {cell.dayNum}
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, overflow: 'hidden' }}>
                  {cellEvents.slice(0, 3).map((ev) => (
                    <div
                      key={ev.id}
                      style={{
                        fontSize: 10.5,
                        padding: '2px 6px',
                        borderRadius: 5,
                        background: `${ev.color}24`,
                        borderLeft: `2px solid ${ev.color}`,
                        color: '#F4F4F5',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {ev.startTime} {ev.title}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right-hand Today Drawer */}
      <aside style={{ borderLeft: '1px solid rgba(255,255,255,0.08)', padding: 18, display: 'flex', flexDirection: 'column', gap: 14, overflowY: 'auto', background: 'rgba(11,11,16,0.72)' }}>
        <div>
          <div className="mono" style={{ fontSize: 11, color: '#71717A', textTransform: 'uppercase' }}>Selected Day</div>
          <div style={{ fontSize: 17, fontWeight: 600, marginTop: 2 }}>
            {new Date(`${selectedDate}T12:00:00`).toLocaleDateString('en-US', {
              weekday: 'long',
              month: 'short',
              day: 'numeric',
            })}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button type="button" className="btn-pill-white" style={{ flex: 1 }} onClick={() => openNewEventModal(selectedDate)}>
              <Plus size={12} />
              <span>Event</span>
            </button>
            <button type="button" className="btn-glass" style={{ flex: 1 }} onClick={() => onOpenTodayJournal(selectedDate)}>
              Journal
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {selectedDayEvents.length === 0 ? (
            <div className="glass-card" style={{ padding: 12, fontSize: 12, color: '#71717A' }}>
              No events scheduled for this day.
            </div>
          ) : (
            selectedDayEvents.map((ev) => (
              <div key={ev.id} className="glass-card" style={{ padding: '10px 12px', borderLeft: `3px solid ${ev.color}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div style={{ fontWeight: 600, fontSize: 12.5 }}>{ev.title}</div>
                  <button
                    type="button"
                    onClick={async () => setEvents(await window.cortex.calendar.deleteEvent(ev.id))}
                    style={{ background: 'none', border: 'none', color: '#71717A', cursor: 'pointer' }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
                <div className="mono" style={{ fontSize: 11, color: '#A1A1AA', marginTop: 3 }}>
                  {ev.startTime} – {ev.endTime} {ev.location ? `· ${ev.location}` : ''}
                </div>
              </div>
            ))
          )}
        </div>

        <div>
          <div className="mono" style={{ fontSize: 11, color: '#71717A', textTransform: 'uppercase', marginBottom: 8 }}>
            Coming up
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {comingUp.map((ev) => (
              <div key={ev.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, padding: '6px 8px', borderRadius: 8, background: 'rgba(255,255,255,0.03)' }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.title}</span>
                <span className="mono" style={{ fontSize: 10.5, color: '#71717A', flexShrink: 0 }}>{ev.date.slice(5)}</span>
              </div>
            ))}
          </div>
        </div>
      </aside>

      {modalOpen && (
        <div className="palette-backdrop" onClick={() => setModalOpen(false)}>
          <form
            onSubmit={handleSaveEvent}
            className="glass-card-strong"
            style={{ width: 380, padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ margin: 0, fontSize: 15 }}>New Event</h3>
            <input className="input-dark" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Event title" required />
            <input type="date" className="input-dark" value={date} onChange={(e) => setDate(e.target.value)} required />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input type="time" className="input-dark" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
              <input type="time" className="input-dark" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            </div>
            <input className="input-dark" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Location (optional)" />
            <div style={{ display: 'flex', gap: 8 }}>
              {EVENT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  style={{
                    width: 22,
                    height: 22,
                    borderRadius: 999,
                    background: c,
                    border: color === c ? '2px solid #FFFFFF' : 'none',
                    cursor: 'pointer',
                  }}
                />
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
              <button type="button" className="btn-glass" onClick={() => setModalOpen(false)}>Cancel</button>
              <button type="submit" className="btn-pill-white">Create event</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
