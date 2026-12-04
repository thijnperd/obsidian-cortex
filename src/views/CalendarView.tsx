import React, { useEffect, useMemo, useRef, useState } from 'react';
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

  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const pressedOutsideRef = useRef(false);

  const [title, setTitle] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [color, setColor] = useState(EVENT_COLORS[0]!);
  const [location, setLocation] = useState('');

  useEffect(() => {
    void window.cortex.calendar.listEvents().then(setEvents);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (modalOpen) {
      if (!dialog.open) dialog.showModal();
      requestAnimationFrame(() => titleInputRef.current?.focus());
    } else if (dialog.open) {
      dialog.close();
    }
  }, [modalOpen]);

  const monthGrid = useMemo(() => {
    const year = cursorDate.getFullYear();
    const month = cursorDate.getMonth();
    const first = new Date(year, month, 1);
    const startOffset = (first.getDay() + 6) % 7;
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
    setSelectedDate(defaultDate);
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

  const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
  };

  return (
    <div style={{ height: '100%', display: 'grid', gridTemplateColumns: '1fr 312px', overflow: 'hidden' }}>
      {/* Main Calendar Grid */}
      <div style={{ display: 'flex', flexDirection: 'column', padding: '18px 22px', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <CalIcon size={18} style={{ color: 'var(--accent-sky)' }} aria-hidden="true" />
            <h1 style={{ margin: 0, fontSize: 19, fontWeight: 600 }}>
              {cursorDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
            </h1>
            <div style={{ display: 'flex', gap: 4 }}>
              <button
                type="button"
                className="btn-icon"
                aria-label="Previous month"
                onClick={() => setCursorDate((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))}
              >
                <ChevronLeft size={14} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn-icon"
                aria-label="Next month"
                onClick={() => setCursorDate((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))}
              >
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div
              role="group"
              aria-label="Calendar layout"
              style={{ display: 'flex', gap: 2, background: 'rgba(255,255,255,0.04)', padding: 2, borderRadius: 999 }}
            >
              {(['month', 'week'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`pill-tab ${viewMode === m ? 'is-active' : ''}`}
                  aria-pressed={viewMode === m}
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
              <Upload size={12} aria-hidden="true" />
              <span>.ics</span>
            </button>
            <button
              type="button"
              className="btn-icon"
              title="Export .ics"
              aria-label="Export calendar as .ics"
              onClick={async () => {
                const res = await window.cortex.calendar.exportIcsDialog();
                if (res.exported > 0) setSyncMessage(`Exported ${res.exported} events`);
              }}
            >
              <Download size={14} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="btn-icon"
              title="Sync CalDAV feed"
              aria-label="Sync CalDAV feed"
              onClick={async () => {
                const res = await window.cortex.calendar.syncCaldav();
                setEvents(res.events);
                setSyncMessage(res.error ?? `Synced ${res.synced} events`);
              }}
            >
              <RefreshCw size={14} aria-hidden="true" />
            </button>
            <button type="button" className="btn-pill-white" onClick={() => openNewEventModal()}>
              <Plus size={13} aria-hidden="true" />
              <span>New event</span>
            </button>
          </div>
        </div>

        {syncMessage && (
          <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 8 }}>
            {syncMessage}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, marginBottom: 6 }}>
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
            <div key={d} className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', paddingLeft: 6 }}>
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
                role="button"
                tabIndex={0}
                aria-label={`${cell.iso}, ${cellEvents.length} events`}
                aria-pressed={isSelected}
                onClick={() => setSelectedDate(cell.iso)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedDate(cell.iso);
                  }
                }}
                className="glass-card cal-cell"
                style={{
                  padding: 8,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                  opacity: cell.inMonth ? 1 : 0.45,
                  borderColor: isSelected ? 'rgba(255,255,255,0.45)' : 'var(--glass-border)',
                  background: isSelected ? 'rgba(255,255,255,0.075)' : 'rgba(255,255,255,0.025)',
                  overflow: 'hidden',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span
                    className="mono"
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      padding: '1px 7px',
                      borderRadius: 999,
                      background: isToday ? '#FFFFFF' : 'transparent',
                      color: isToday ? '#09090B' : 'var(--text-secondary)',
                    }}
                  >
                    {cell.dayNum}
                  </span>
                  <button
                    type="button"
                    className="btn-icon cal-quick-add"
                    style={{ width: 20, height: 20, borderRadius: 999 }}
                    aria-label={`Add event on ${cell.iso}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      openNewEventModal(cell.iso);
                    }}
                  >
                    <Plus size={11} aria-hidden="true" />
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, overflow: 'hidden' }}>
                  {cellEvents.slice(0, 3).map((ev) => (
                    <div
                      key={ev.id}
                      style={{
                        fontSize: 11,
                        padding: '2px 6px',
                        borderRadius: 5,
                        background: `${ev.color}24`,
                        borderLeft: `2px solid ${ev.color}`,
                        color: 'var(--text-primary)',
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
      <aside
        className="reading-surface"
        aria-label="Selected day agenda"
        style={{
          borderLeft: '1px solid var(--glass-border)',
          padding: 18,
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
          overflowY: 'auto',
        }}
      >
        <div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)' }}>Selected day</div>
          <div style={{ fontSize: 17, fontWeight: 600, marginTop: 2 }}>
            {new Date(`${selectedDate}T12:00:00`).toLocaleDateString('en-US', {
              weekday: 'long',
              month: 'short',
              day: 'numeric',
            })}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <button type="button" className="btn-pill-white" style={{ flex: 1 }} onClick={() => openNewEventModal(selectedDate)}>
              <Plus size={12} aria-hidden="true" />
              <span>Event</span>
            </button>
            <button type="button" className="btn-glass" style={{ flex: 1 }} onClick={() => onOpenTodayJournal(selectedDate)}>
              Journal
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {selectedDayEvents.length === 0 ? (
            <div className="glass-card" style={{ padding: 14, fontSize: 12, color: 'var(--text-muted)' }}>
              No events scheduled for this day.
            </div>
          ) : (
            selectedDayEvents.map((ev) => (
              <div key={ev.id} className="glass-card" style={{ padding: '10px 12px', borderLeft: `3px solid ${ev.color}` }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <div style={{ fontWeight: 600, fontSize: 12.5 }}>{ev.title}</div>
                  <button
                    type="button"
                    className="btn-icon"
                    style={{ width: 22, height: 22 }}
                    aria-label={`Delete event ${ev.title}`}
                    onClick={async () => setEvents(await window.cortex.calendar.deleteEvent(ev.id))}
                  >
                    <Trash2 size={11} aria-hidden="true" />
                  </button>
                </div>
                <div className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', marginTop: 3 }}>
                  {ev.startTime} – {ev.endTime} {ev.location ? `· ${ev.location}` : ''}
                </div>
              </div>
            ))
          )}
        </div>

        <div>
          <div className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}>
            Coming up
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {comingUp.map((ev) => (
              <div
                key={ev.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 8,
                  fontSize: 12,
                  padding: '6px 9px',
                  borderRadius: 'var(--radius-sm)',
                  background: 'rgba(255,255,255,0.03)',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ev.title}</span>
                <span className="mono" style={{ fontSize: 11, color: 'var(--text-muted)', flexShrink: 0 }}>
                  {ev.date.slice(5)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </aside>

      {/* Native <dialog> modal */}
      <dialog
        ref={dialogRef}
        className="astro-dialog"
        aria-labelledby="new-event-heading"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (dialogRef.current) dialogRef.current.returnValue = '';
          setModalOpen(false);
        }}
        onPointerDown={(e) => {
          pressedOutsideRef.current = isOutsideDialog(e);
        }}
        onPointerUp={(e) => {
          if (pressedOutsideRef.current && isOutsideDialog(e)) setModalOpen(false);
        }}
        style={{ width: 400 }}
      >
        <form onSubmit={handleSaveEvent} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h2 id="new-event-heading" style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
            New Event
          </h2>
          <input
            ref={titleInputRef}
            autoFocus
            className="input-dark"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Event title"
            aria-label="Event title"
            required
          />
          <input
            type="date"
            className="input-dark"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-label="Event date"
            required
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <input
              type="time"
              className="input-dark"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              aria-label="Start time"
            />
            <input
              type="time"
              className="input-dark"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              aria-label="End time"
            />
          </div>
          <input
            className="input-dark"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Location (optional)"
            aria-label="Event location"
          />
          <div style={{ display: 'flex', gap: 8 }} role="group" aria-label="Event color">
            {EVENT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                aria-pressed={color === c}
                onClick={() => setColor(c)}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 999,
                  background: c,
                  border: color === c ? '2px solid #FFFFFF' : '2px solid transparent',
                  cursor: 'pointer',
                }}
              />
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button type="button" className="btn-glass" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn-pill-white">
              Create event
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
};
