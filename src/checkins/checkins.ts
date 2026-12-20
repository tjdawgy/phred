// Morning and night check-ins: the items, the date rule, tags, and the
// late-caffeine suggestion (see CLAUDE.md "Check-ins"). Plain logic, tested
// in checkins.test.ts.
import type { CaffeineEntry, Checkin, CheckinKind, Tag } from '../db';
import { goalOn, type Goals } from '../goals';
import { anyLate } from '../logging/caffeine';
import { daysAgo, isoDate, isoWithOffset } from '../util/time';

export interface Item {
  id: string;
  label: string;
  /** Word for 1 … 5. */
  words: [string, string, string, string, string];
  /** True when 1 is the GOOD end (Soreness, Stress). */
  inverted?: boolean;
  /** Short phrase when this item is low, for "You feel: …". */
  lowPhrase?: string;
}

const RESTED_WORDS: Item['words'] = ['Drained', 'Low', 'OK', 'Good', 'Great'];
const MOOD_WORDS: Item['words'] = ['Rough', 'Low', 'OK', 'Good', 'Great'];

export const MORNING_ITEMS: Item[] = [
  { id: 'rested', label: 'Rested', words: RESTED_WORDS, lowPhrase: 'not rested' },
  { id: 'energy', label: 'Energy', words: RESTED_WORDS, lowPhrase: 'low energy' },
  { id: 'mood', label: 'Mood', words: MOOD_WORDS, lowPhrase: 'low mood' },
  { id: 'soreness', label: 'Soreness', words: ['None', 'Mild', 'Moderate', 'Sore', 'Very sore'], inverted: true, lowPhrase: 'sore' },
];

export const NIGHT_ITEMS: Item[] = [
  { id: 'energy', label: 'Energy', words: RESTED_WORDS },
  { id: 'mood', label: 'Mood', words: MOOD_WORDS },
  { id: 'stress', label: 'Stress', words: ['Calm', 'Low', 'Some', 'High', 'Very high'], inverted: true },
  { id: 'dayRating', label: 'Day rating', words: ['Bad', 'Meh', 'OK', 'Good', 'Great'] },
];

export const itemsFor = (kind: CheckinKind) => (kind === 'morning' ? MORNING_ITEMS : NIGHT_ITEMS);

export const KIND_TITLE: Record<CheckinKind, string> = { morning: 'Morning check-in', night: 'Night check-in' };

/** A night check-in done before 4:00 AM belongs to the previous date. */
export const NIGHT_ROLLOVER_HOUR = 4;

/** The date a check-in made at `now` belongs to (local). */
export function checkinDateFor(kind: CheckinKind, now = new Date()): string {
  if (kind === 'night' && now.getHours() < NIGHT_ROLLOVER_HOUR) return isoDate(daysAgo(1, now));
  return isoDate(now);
}

/** When Today shows the prompt cards: morning 4 AM–noon, night from 6 PM (until 4 AM). */
export const MORNING_FROM_HOUR = 4;
export const MORNING_UNTIL_HOUR = 12;
export const NIGHT_FROM_HOUR = 18;

export function promptDue(kind: CheckinKind, now = new Date()): boolean {
  const h = now.getHours();
  if (kind === 'morning') return h >= MORNING_FROM_HOUR && h < MORNING_UNTIL_HOUR;
  return h >= NIGHT_FROM_HOUR || h < NIGHT_ROLLOVER_HOUR;
}

/** One-line summary, e.g. "Rested Good · Energy OK · Soreness Mild · 2 tags". */
export function summaryText(c: Pick<Checkin, 'kind' | 'answers' | 'tagIds' | 'note' | 'grateful'>): string {
  const parts = itemsFor(c.kind)
    .filter((i) => c.answers[i.id] != null)
    .map((i) => `${i.label} ${i.words[c.answers[i.id]! - 1]}`);
  if (c.tagIds.length) parts.push(`${c.tagIds.length} tag${c.tagIds.length > 1 ? 's' : ''}`);
  if (c.note.trim()) parts.push('note');
  if (c.kind === 'night' && (c.grateful ?? '').trim()) parts.push('grateful');
  return parts.length ? parts.join(' · ') : 'Nothing answered';
}

/** D75: the night check-in's "Grateful for…" on one line (whitespace collapsed); null when there's none. */
export function gratefulPreview(c: Pick<Checkin, 'kind' | 'grateful'>): string | null {
  if (c.kind !== 'night') return null;
  const t = (c.grateful ?? '').replace(/\s+/g, ' ').trim();
  return t || null;
}

// ---- tags
/** Code finds the late-caffeine tag by this id. */
export const LATE_CAFFEINE_TAG = 'late-caffeine';

export const STARTER_TAGS: [id: string, label: string][] = [
  ['work-deadline', 'work deadline'],
  ['poor-sleep', 'poor sleep'],
  ['travel', 'travel'],
  ['sick', 'sick'],
  [LATE_CAFFEINE_TAG, 'late caffeine'],
  ['late-meal', 'late meal'],
];

export const starterTags = (now = isoWithOffset()): Tag[] =>
  STARTER_TAGS.map(([id, label]) => ({ id, label, hidden: false, createdAt: now }));

/** Trimmed label with single spaces; '' if empty. */
export const cleanLabel = (s: string) => s.trim().replace(/\s+/g, ' ');
export const labelKey = (s: string) => cleanLabel(s).toLowerCase();

/** Tags in a stable order: starter tags first (in their order), then by creation. */
export function sortTags(tags: Tag[]): Tag[] {
  const starter = new Map(STARTER_TAGS.map(([id], i) => [id, i]));
  return [...tags].sort(
    (a, b) =>
      (starter.get(a.id) ?? 99) - (starter.get(b.id) ?? 99) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

// ---- late caffeine suggestion (D37)
/**
 * True when any caffeine logged on `date` is at or after that date's cutoff
 * goal (the version in effect on that date): the same rule as the Caffeine
 * card's "Late" tag (`isLate`).
 */
export function hadLateCaffeine(date: string, caffeine: Pick<CaffeineEntry, 'date' | 'time'>[], goals: Goals): boolean {
  const cutoff = goalOn(goals, 'caffeine', date).cutoff;
  return anyLate(caffeine.filter((e) => e.date === date), cutoff);
}

// ---- Today's slim status row (when no prompt card is due)
/**
 * Text for the status row Today shows when neither check-in card is due, e.g.
 * "Morning ✓ · Night opens 6 PM" or "Morning — · Night ✓". null when a card is
 * due (the card shows instead).
 */
export function checkinStatusText(now: Date, morningDone: boolean, nightDone: boolean): string | null {
  if ((!morningDone && promptDue('morning', now)) || (!nightDone && promptDue('night', now))) return null;
  const h = now.getHours();
  const morning = morningDone ? 'Morning ✓' : h < MORNING_FROM_HOUR ? 'Morning opens 4 AM' : 'Morning —';
  const night = nightDone ? 'Night ✓' : 'Night opens 6 PM';
  return `${morning} · ${night}`;
}
