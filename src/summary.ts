import type { HealthSample } from './db';
import { isoToMs } from './parser';

export interface TypeSummary {
  type: string;
  count: number;
  earliestStart: string;
  latestEnd: string | null;
  sources: string[];
  firstRows: HealthSample[];
}

/** One summary per type, sorted by type name. Rows should be in id order. */
export function summarizeByType(samples: HealthSample[]): TypeSummary[] {
  const map = new Map<string, TypeSummary>();
  for (const s of samples) {
    let t = map.get(s.type);
    if (!t) {
      t = { type: s.type, count: 0, earliestStart: s.start, latestEnd: null, sources: [], firstRows: [] };
      map.set(s.type, t);
    }
    t.count++;
    if (isoToMs(s.start) < isoToMs(t.earliestStart)) t.earliestStart = s.start;
    const end = s.end ?? s.start;
    if (t.latestEnd === null || isoToMs(end) > isoToMs(t.latestEnd)) t.latestEnd = end;
    if (!t.sources.includes(s.source)) t.sources.push(s.source);
    if (t.firstRows.length < 3) t.firstRows.push(s);
  }
  return [...map.values()].sort((a, b) => a.type.localeCompare(b.type));
}

export interface SleepNight {
  /** The local morning the night belongs to, e.g. "2026-12-15". */
  morning: string;
  /** Minutes per stage value (Core, Deep, REM, Awake, In Bed...). */
  stages: { stage: string; minutes: number }[];
  sampleCount: number;
}

function localDateString(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The most recent night of sleep: find the latest sleep end time, then take
 * every sleep sample that ends after 12:00 pm (local time) on the day before
 * that morning. Sleep belongs to the morning it ends.
 */
export function latestSleepNight(samples: HealthSample[]): SleepNight | null {
  const sleep = samples.filter((s) => s.type === 'sleep' && s.end);
  if (sleep.length === 0) return null;

  const latestEndMs = Math.max(...sleep.map((s) => isoToMs(s.end!)));
  const morning = new Date(latestEndMs);
  const cutoff = new Date(morning.getFullYear(), morning.getMonth(), morning.getDate() - 1, 12, 0, 0);

  const totals = new Map<string, number>();
  let sampleCount = 0;
  for (const s of sleep) {
    const endMs = isoToMs(s.end!);
    if (endMs <= cutoff.getTime()) continue;
    const stage = s.value === null ? '(blank)' : String(s.value);
    const minutes = (endMs - isoToMs(s.start)) / 60000;
    totals.set(stage, (totals.get(stage) ?? 0) + minutes);
    sampleCount++;
  }

  return {
    morning: localDateString(morning),
    stages: [...totals.entries()]
      .map(([stage, minutes]) => ({ stage, minutes: Math.round(minutes) }))
      .sort((a, b) => b.minutes - a.minutes),
    sampleCount,
  };
}
