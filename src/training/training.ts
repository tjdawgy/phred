// Training (pure): workout order and dates, sport filters, weekly totals, the Today
// Workouts tile, and the raw-data report a workout's "Copy raw data" button copies.
import { messageName, recordFieldName } from './fit';
import type { DailyMetrics, Workout } from '../db';
import { daysBetween, weekdayOnOrBefore } from '../logging/day';
import { isoDate } from '../util/time';

/** Local date the workout started (its start time if known, else its COROS date). */
export const workoutDate = (w: Pick<Workout, 'startTs' | 'date'>) => (w.startTs != null ? isoDate(new Date(w.startTs * 1000)) : w.date);

/** Newest first: by start time, then date. */
export const newestFirst = (a: Workout, b: Workout) =>
  workoutDate(b).localeCompare(workoutDate(a)) || (b.startTs ?? 0) - (a.startTs ?? 0) || b.labelId.localeCompare(a.labelId);

export interface SportFilter {
  sport: string;
  count: number;
}

/** One chip per sport name, most workouts first. */
export function sportFilters(workouts: Workout[]): SportFilter[] {
  const counts = new Map<string, number>();
  for (const w of workouts) counts.set(w.sportName, (counts.get(w.sportName) ?? 0) + 1);
  return [...counts.entries()].map(([sport, count]) => ({ sport, count })).sort((a, b) => b.count - a.count || a.sport.localeCompare(b.sport));
}

/** Training load from the activity detail ("Training Load: 45"), if COROS gave one. */
export function trainingLoadOf(w: Pick<Workout, 'detailFields'>): number | null {
  const t = w.detailFields?.['Training Load'];
  if (t == null) return null;
  const m = t.trim().match(/^(\d+(?:\.\d+)?)\b/);
  return m ? Number(m[1]) : null;
}

/** Weeks start on Monday. */
export const WEEK_START_DAY = 1;
export const weekOf = (date: string) => weekdayOnOrBefore(date, WEEK_START_DAY);

export interface WeekTotal {
  weekStart: string; // the Monday, YYYY-MM-DD
  count: number;
  minutes: number;
  /** Sum of training loads, or null when no workout that week has one. */
  load: number | null;
}

/** The last `weeks` weeks (oldest first), ending with the week of `today`. */
export function weeklyTotals(workouts: Workout[], today: string, weeks = 8): WeekTotal[] {
  const thisWeek = weekOf(today);
  const out: WeekTotal[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const [y, m, d] = thisWeek.split('-').map(Number);
    out.push({ weekStart: new Date(Date.UTC(y, m - 1, d - 7 * i)).toISOString().slice(0, 10), count: 0, minutes: 0, load: null });
  }
  const byWeek = new Map(out.map((w) => [w.weekStart, w]));
  for (const w of workouts) {
    const wk = byWeek.get(weekOf(workoutDate(w)));
    if (!wk) continue;
    wk.count++;
    wk.minutes += (w.durationSec ?? 0) / 60;
    const load = trainingLoadOf(w);
    if (load != null) wk.load = (wk.load ?? 0) + load;
  }
  for (const w of out) w.minutes = Math.round(w.minutes);
  return out;
}

export type WorkoutsTile =
  | { kind: 'today'; workouts: Workout[] } // oldest first
  | { kind: 'last'; workout: Workout; daysSince: number }
  | { kind: 'none' };

/**
 * Today's Workouts tile: every workout today, else the last one with the
 * number of calendar days since it (yesterday = 1; DST-safe), else none.
 */
export function workoutsTile(workouts: Workout[], now = new Date()): WorkoutsTile {
  const today = isoDate(now);
  const todays = workouts.filter((w) => workoutDate(w) === today).sort((a, b) => -newestFirst(a, b));
  if (todays.length) return { kind: 'today', workouts: todays };
  const past = workouts.filter((w) => workoutDate(w) < today).sort(newestFirst);
  if (!past.length) return { kind: 'none' };
  return { kind: 'last', workout: past[0], daysSince: daysBetween(workoutDate(past[0]), today) };
}

export const daysSinceText = (n: number) => (n === 1 ? '1 day since' : `${n} days since`);

/** This workout's own block from a querySportRecords response ("2. Strength — …" up to the next record). */
export function sportRecordBlock(text: string, labelId: string): string | null {
  const blocks = text.split(/\n(?=\s*\d+\.\s)/);
  return blocks.find((b) => b.includes(labelId))?.trim() ?? null;
}

/**
 * Everything COROS sent for one workout, as text to paste back to Claude for the
 * field inventory: its sport-record block, the activity detail and the lap data.
 * Holds no sign-in data.
 */
export function workoutRawReport(w: Workout, parts: { sportRecord: string | null; summary?: string | null; detail: string | null; detailTool?: string }): string {
  const fit = w.fit
    ? [
        `${w.fit.sampleCount} samples, ${Math.round((w.fit.lastTs - w.fit.firstTs) / 60)} min, via ${w.fit.via === 'link' ? 'download link' : 'file in the reply'}`,
        `Record fields: ${w.fit.recordFields.map(recordFieldName).join(', ')}`,
        `Messages: ${Object.entries(w.fit.messageCounts).map(([k, v]) => `${messageName(Number(k))} ×${v}`).join(', ')}`,
        ...(w.fit.warnings.length ? [`Warnings: ${w.fit.warnings.join(' ')}`] : []),
        ...(w.fit.sets?.length
          ? [
              `Set messages (FIT set_type 1 = active, 0 = rest; category = FIT exercise_category number):`,
              ...w.fit.sets.map(
                (x, i) =>
                  `  ${i + 1}. type ${x.setType ?? '-'} · ${x.durationSec ?? '-'} s · reps ${x.reps ?? '-'} · weight ${x.weightKg ?? '-'} kg · category ${x.category ?? '-'} / ${x.subtype ?? '-'} · fields ${x.fields.join(',')}`,
              ),
            ]
          : []),
      ].join('\n')
    : null;
  const section = (title: string, body: string | null) => `=== ${title} ===\n${body?.trim() || '(not fetched yet)'}`;
  return [
    `Phred workout raw data · ${w.sportName} · ${workoutDate(w)} · labelId ${w.labelId} · sportType ${w.sportType ?? '?'}`,
    section('querySportRecords (this workout)', parts.sportRecord),
    section('queryActivitySummary', parts.summary ?? null),
    section(parts.detailTool ?? 'queryActivityDetail', parts.detail),
    section('queryActivityLapData', w.lapRaw),
    section('FIT file (parsed on the phone)', [fit, ...(w.fitLog ?? [])].filter(Boolean).join('\n') || null),
  ].join('\n\n');
}

/** "Today", "Yesterday", or "Tue, Dec 15" for a YYYY-MM-DD date. */
export function workoutDayLabel(date: string, today: string): string {
  const diff = daysBetween(date, today);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

// ---------------------------------------------------------------- EvoLab training load & recovery

/** Days the Training load card charts (formula constant). */
export const LOAD_CHART_DAYS = 28;

export interface LoadDay {
  date: string;
  comment: string | null;
  short: number | null;
  long: number | null;
  ratio: number | null;
}

type LoadRow = Pick<DailyMetrics, 'date' | 'loadComment' | 'loadShort' | 'loadLong' | 'loadRatio'>;

/** The last `n` days up to `today` (oldest first; days with no load are nulls) and the latest day COROS gave a load for. */
export function loadSeries(rows: LoadRow[], today: string, n = LOAD_CHART_DAYS): { days: LoadDay[]; latest: LoadDay | null } {
  const by = new Map(rows.map((r) => [r.date, r]));
  const days: LoadDay[] = [];
  const [y, m, d] = today.split('-').map(Number);
  for (let i = n - 1; i >= 0; i--) {
    const date = new Date(Date.UTC(y, m - 1, d - i)).toISOString().slice(0, 10);
    const r = by.get(date);
    days.push({ date, comment: r?.loadComment ?? null, short: r?.loadShort ?? null, long: r?.loadLong ?? null, ratio: r?.loadRatio ?? null });
  }
  const has = (r: LoadRow) => r.loadShort != null || r.loadLong != null || r.loadRatio != null;
  const last = rows.filter((r) => r.date <= today && has(r)).sort((a, b) => b.date.localeCompare(a.date))[0];
  const latest = last ? { date: last.date, comment: last.loadComment ?? null, short: last.loadShort ?? null, long: last.loadLong ?? null, ratio: last.loadRatio ?? null } : null;
  return { days, latest };
}

/** "Recovery 97% · Fresh · full in 8h" from a recovery snapshot's fields, or null when it has none of them. */
export function recoveryText(fields: Record<string, string> | null | undefined): string | null {
  if (!fields) return null;
  const parts = [
    fields['Recovery'] && `Recovery ${fields['Recovery']}`,
    fields['Level'],
    fields['Estimated Full Recovery'] && `full in ${fields['Estimated Full Recovery']}`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}
