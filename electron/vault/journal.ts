import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';
import type { JournalAnalytics, JournalEntry } from '../../src/types/ipc';
import type { VaultEngine } from './vaultEngine';

const QUOTES = [
  'Clarity comes from connecting what you already know, not hoarding what you might forget.',
  'Small daily signals compound into an unmistakable trajectory.',
  'Notice what gave you energy today; build tomorrow around it.',
  'Calm attention is the highest-leverage tool in the room.',
  'Write for the version of yourself who needs this insight six months from now.',
];

export function quoteForDate(date: string): string {
  let sum = 0;
  for (let i = 0; i < date.length; i += 1) sum += date.charCodeAt(i);
  return QUOTES[sum % QUOTES.length] ?? QUOTES[0]!;
}

function extractSection(body: string, heading: string): string {
  const re = new RegExp(`^##\\s+${heading}\\s*\\n([\\s\\S]*?)(?=^##\\s+|\\Z)`, 'im');
  const match = re.exec(body);
  return match?.[1]?.trim() ?? '';
}

export function getJournalEntry(vault: VaultEngine, date: string): JournalEntry {
  const noteId = `Journal/${date}`;
  try {
    const detail = vault.readNote(noteId);
    const fm = detail.frontmatter;
    const mood = typeof fm.mood === 'number' ? Math.max(0, Math.min(100, fm.mood)) : 68;
    const feelings = Array.isArray(fm.feelings)
      ? fm.feelings.filter((v): v is string => typeof v === 'string')
      : [];
    const impacts = Array.isArray(fm.impacts)
      ? fm.impacts.filter((v): v is string => typeof v === 'string')
      : [];

    return {
      date,
      noteId: detail.id,
      mood,
      feelings,
      impacts,
      morningText: extractSection(detail.rawBody, 'Morning'),
      eveningText: extractSection(detail.rawBody, 'Evening'),
      quote: quoteForDate(date),
    };
  } catch {
    return {
      date,
      noteId,
      mood: 68,
      feelings: [],
      impacts: [],
      morningText: '',
      eveningText: '',
      quote: quoteForDate(date),
    };
  }
}

export function saveJournalEntry(vault: VaultEngine, entry: JournalEntry): JournalEntry {
  const noteId = `Journal/${entry.date}`;
  let existingFm: Record<string, unknown> = {};
  try {
    const existing = vault.readNote(noteId);
    existingFm = { ...existing.frontmatter };
  } catch {
    existingFm = {};
  }

  const nextFm: Record<string, unknown> = {
    ...existingFm,
    date: entry.date,
    mood: Math.round(Math.max(0, Math.min(100, entry.mood))),
    feelings: entry.feelings,
    impacts: entry.impacts,
    tags: Array.isArray(existingFm.tags) ? existingFm.tags : ['journal', 'daily'],
  };

  const body = `# ${entry.date}

## Morning
${entry.morningText.trim()}

## Evening
${entry.eveningText.trim()}
`;

  const full = matter.stringify(body, nextFm);
  vault.writeNote(noteId, full);
  return getJournalEntry(vault, entry.date);
}

export function computeJournalAnalytics(vault: VaultEngine): JournalAnalytics {
  const notes = vault.getAllNoteDetails().filter((n) => n.folder === 'Journal');
  const moodByDate = new Map<string, number>();
  const feelingCounts = new Map<string, number>();

  for (const note of notes) {
    const base = path.basename(note.id);
    const fmDate = typeof note.frontmatter.date === 'string' ? note.frontmatter.date : base;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fmDate)) continue;
    const mood = typeof note.frontmatter.mood === 'number' ? note.frontmatter.mood : null;
    if (mood !== null) moodByDate.set(fmDate, mood);

    if (Array.isArray(note.frontmatter.feelings)) {
      for (const f of note.frontmatter.feelings) {
        if (typeof f === 'string' && f.trim()) {
          feelingCounts.set(f, (feelingCounts.get(f) ?? 0) + 1);
        }
      }
    }
  }

  const today = new Date();
  const last30Days: Array<{ date: string; mood: number | null }> = [];
  for (let i = 29; i >= 0; i -= 1) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const iso = d.toISOString().slice(0, 10);
    last30Days.push({ date: iso, mood: moodByDate.get(iso) ?? null });
  }

  // Compute current & longest streak across all dated journal files
  const allDates = Array.from(
    new Set(
      notes
        .map((n) => (typeof n.frontmatter.date === 'string' ? n.frontmatter.date : path.basename(n.id)))
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)),
    ),
  ).sort();

  let longestStreak = 0;
  let running = 0;
  let prevTime: number | null = null;
  for (const d of allDates) {
    const t = Date.parse(`${d}T00:00:00Z`);
    if (prevTime !== null && Math.round((t - prevTime) / 86400_000) === 1) {
      running += 1;
    } else {
      running = 1;
    }
    if (running > longestStreak) longestStreak = running;
    prevTime = t;
  }

  // Current streak ending today or yesterday
  const dateSet = new Set(allDates);
  let currentStreak = 0;
  const cursor = new Date(today);
  const todayIso = cursor.toISOString().slice(0, 10);
  if (!dateSet.has(todayIso)) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (dateSet.has(cursor.toISOString().slice(0, 10))) {
    currentStreak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  const mostFelt = Array.from(feelingCounts.entries())
    .map(([feeling, count]) => ({ feeling, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 7);

  // Ensure fs import isn't unused
  void fs;

  return {
    currentStreak,
    longestStreak,
    last30Days,
    mostFelt,
  };
}
