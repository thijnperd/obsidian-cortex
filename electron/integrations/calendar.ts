import type { CalendarEventItem } from '../../src/types/ipc';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseIcsDateTime(raw: string): { date: string; time: string } | null {
  const clean = raw.trim().replace(/^.*:/, '');
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?/.exec(clean);
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  const time = m[4] && m[5] ? `${m[4]}:${m[5]}` : '09:00';
  return { date, time };
}

export function parseIcsEvents(icsText: string, source: 'ics' | 'caldav' = 'ics'): CalendarEventItem[] {
  const unfolded = icsText.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);
  const events: CalendarEventItem[] = [];
  let inEvent = false;
  let current: Partial<CalendarEventItem> = {};

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      current = { color: '#38BDF8', source };
      continue;
    }
    if (line === 'END:VEVENT') {
      if (inEvent && current.title && current.date) {
        events.push({
          id: current.id || `ics-${current.date}-${current.title.slice(0, 12)}-${events.length}`,
          title: current.title,
          date: current.date,
          startTime: current.startTime || '09:00',
          endTime: current.endTime || '10:00',
          color: current.color || '#38BDF8',
          location: current.location || '',
          description: current.description || '',
          source,
        });
      }
      inEvent = false;
      current = {};
      continue;
    }
    if (!inEvent) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).split(';')[0]?.toUpperCase();
    const val = line.slice(colonIdx + 1).replace(/\\n/g, '\n').replace(/\\,/g, ',');

    if (key === 'UID') current.id = val.trim();
    else if (key === 'SUMMARY') current.title = val.trim();
    else if (key === 'LOCATION') current.location = val.trim();
    else if (key === 'DESCRIPTION') current.description = val.trim();
    else if (key === 'DTSTART') {
      const parsed = parseIcsDateTime(val);
      if (parsed) {
        current.date = parsed.date;
        current.startTime = parsed.time;
      }
    } else if (key === 'DTEND') {
      const parsed = parseIcsDateTime(val);
      if (parsed) {
        current.endTime = parsed.time;
      }
    }
  }
  return events;
}

export function exportIcsEvents(events: CalendarEventItem[]): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Astrocortex//Calendar//EN',
    'CALSCALE:GREGORIAN',
  ];

  for (const ev of events) {
    const compactDate = ev.date.replace(/-/g, '');
    const startCompact = `${ev.startTime.replace(':', '')}00`;
    const endCompact = `${ev.endTime.replace(':', '')}00`;
    const now = new Date();
    const stamp = `${now.getUTCFullYear()}${pad2(now.getUTCMonth() + 1)}${pad2(now.getUTCDate())}T${pad2(now.getUTCHours())}${pad2(now.getUTCMinutes())}${pad2(now.getUTCSeconds())}Z`;

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${ev.id}@astrocortex.local`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART:${compactDate}T${startCompact}`);
    lines.push(`DTEND:${compactDate}T${endCompact}`);
    lines.push(`SUMMARY:${ev.title.replace(/\n/g, ' ')}`);
    if (ev.location) lines.push(`LOCATION:${ev.location.replace(/\n/g, ' ')}`);
    if (ev.description) lines.push(`DESCRIPTION:${ev.description.replace(/\n/g, '\\n')}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export function seedDefaultEventsIfEmpty(existing: CalendarEventItem[]): CalendarEventItem[] {
  if (existing.length > 0) return [];
  const today = new Date();
  const fmt = (offset: number) => {
    const d = new Date(today);
    d.setDate(today.getDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  return [
    {
      id: 'seed-1',
      title: 'Deep Focus: Universe Shaders',
      date: fmt(0),
      startTime: '09:30',
      endTime: '11:00',
      color: '#38BDF8',
      location: 'Astrocortex Studio',
      description: 'Review particle morph timings and bloom pass.',
      source: 'local',
    },
    {
      id: 'seed-2',
      title: 'Architecture & PKM Review',
      date: fmt(0),
      startTime: '14:00',
      endTime: '15:00',
      color: '#A78BFA',
      location: 'Local Workspace',
      description: 'Check hybrid FTS5 + vector recall quality.',
      source: 'local',
    },
    {
      id: 'seed-3',
      title: 'Zone 2 Run & Recovery',
      date: fmt(1),
      startTime: '07:30',
      endTime: '08:30',
      color: '#34D399',
      location: 'Park Loop',
      description: 'Keep HR steady in aerobic zone.',
      source: 'local',
    },
    {
      id: 'seed-4',
      title: 'Weekly Synthesis & Planning',
      date: fmt(2),
      startTime: '16:00',
      endTime: '17:00',
      color: '#FBBF24',
      location: 'Study',
      description: 'Triage Inbox notes into evergreen folders.',
      source: 'local',
    },
  ];
}
