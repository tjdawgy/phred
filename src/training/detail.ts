// Workout detail (pure): the activity summary's fields in US units, and COROS's lap table
// (queryActivityLapData with "columns") for any non-strength sport. Formats seen Dec 2026 (walk).
// Known fields are converted; anything else is shown exactly as COROS sent it (never guessed).
import { formatDuration, kmToMiles, metersToFeet, paceKmToMile } from '../util/units';

export interface DetailRow {
  label: string;
  value: string;
  /** true = shown as COROS sent it (an unknown field, or a value that didn't read). */
  asSent?: boolean;
}

/** "15:18 /km" → seconds per km. */
export function readPacePerKm(v: string): number | null {
  const m = v.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})\s*\/\s*km$/i);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

/** Seconds per km → "24:37 /mi". */
export const pacePerMileText = (secPerKm: number) => `${formatDuration(paceKmToMile(secPerKm))} /mi`;

const num = (v: string, unit: string): number | null => {
  const m = v.trim().match(new RegExp(`^(\\d[\\d,]*(?:\\.\\d+)?)\\s*${unit}$`, 'i'));
  return m ? Number(m[1].replace(/,/g, '')) : null;
};

type Conv = { label: string; read: (v: string) => string | null };

const SUMMARY: Record<string, Conv> = {
  'Workout Time': { label: 'Workout time', read: (v) => (/^\d+(:\d{2}){1,2}$/.test(v.trim()) ? v.trim() : null) },
  Distance: {
    label: 'Distance',
    read: (v) => {
      const km = num(v, 'km');
      if (km != null) return `${kmToMiles(km).toFixed(2)} mi`;
      const m = num(v, 'm');
      return m != null ? `${kmToMiles(m / 1000).toFixed(2)} mi` : null;
    },
  },
  'Average Pace': { label: 'Avg pace', read: (v) => mapNull(readPacePerKm(v), pacePerMileText) },
  'Moving Average Pace': { label: 'Moving pace', read: (v) => mapNull(readPacePerKm(v), pacePerMileText) },
  Steps: { label: 'Steps', read: (v) => mapNull(num(v, ''), (n) => n.toLocaleString('en-US')) },
  'Average Heart Rate': { label: 'Avg HR', read: (v) => mapNull(num(v, 'bpm'), (n) => `${n} bpm`) },
  'Max Heart Rate': { label: 'Max HR', read: (v) => mapNull(num(v, 'bpm'), (n) => `${n} bpm`) },
  'Average Cadence': { label: 'Avg cadence', read: (v) => mapNull(num(v, 'spm'), (n) => `${n} spm`) },
  'Elevation Gain': { label: 'Elevation gain', read: (v) => mapNull(num(v, 'm'), (n) => `${Math.round(metersToFeet(n))} ft`) },
  'Elevation Loss': { label: 'Elevation loss', read: (v) => mapNull(num(v, 'm'), (n) => `${Math.round(metersToFeet(n))} ft`) },
  Calories: { label: 'Calories (estimate)', read: (v) => mapNull(num(v, 'kcal'), (n) => `${n.toLocaleString('en-US')} kcal`) },
  'Training Load': { label: 'Training load', read: (v) => mapNull(num(v, ''), (n) => `${n}`) },
};

function mapNull<T>(v: T | null, f: (x: T) => string): string | null {
  return v == null ? null : f(v);
}

/** The top card already shows these from the sport record; the details card leaves them out. */
export const SHOWN_ABOVE = new Set(['Workout Time', 'Distance', 'Average Heart Rate', 'Calories']);

/**
 * Every summary field, in COROS's order, converted to US units where known.
 * `skip` = keys already shown elsewhere. Strength: avg HR is low trust (D23).
 */
export function summaryRows(fields: Record<string, string> | null | undefined, opts: { skip?: Set<string>; strength?: boolean } = {}): DetailRow[] {
  if (!fields) return [];
  const rows: DetailRow[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (opts.skip?.has(key) || value.trim() === '') continue;
    const c = SUMMARY[key];
    const v = c?.read(value) ?? null;
    let label = c?.label ?? key;
    if (opts.strength && /Heart Rate/.test(key)) label += ' (low trust while lifting)';
    rows.push(v == null ? { label, value, asSent: true } : { label, value: v });
  }
  return rows;
}

// ---------------------------------------------------------------- laps

export interface LapColumn {
  name: string;
  label: string;
}

export interface Lap {
  index: number;
  values: Record<string, number>;
}

export interface LapTable {
  columns: LapColumn[];
  /** COROS's lap groups (e.g. type 2 = the watch's auto laps), the total row left out. */
  laps: Lap[];
  /** The group of type -1: one row for the whole workout. */
  total: Lap | null;
}

/**
 * queryActivityLapData with "columns" (non-strength): {columns: [{name, label}], lapGroups:
 * [{type, laps: [{lapIndex, <name>: number…}]}]}. Group type -1 is the whole-workout total.
 * Returns null when the text isn't this shape.
 */
export function parseLapTable(text: string | null | undefined): LapTable | null {
  if (!text) return null;
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return null;
  }
  const o = j as { columns?: unknown; lapGroups?: unknown };
  if (!Array.isArray(o.columns) || !Array.isArray(o.lapGroups)) return null;
  const columns: LapColumn[] = o.columns
    .filter((c): c is { name: string; label?: string } => typeof c?.name === 'string')
    .map((c) => ({ name: c.name, label: typeof c.label === 'string' ? c.label : c.name }));
  const toLap = (l: Record<string, unknown>): Lap => {
    const values: Record<string, number> = {};
    for (const c of columns) {
      const v = l[c.name];
      if (typeof v === 'number' && Number.isFinite(v)) values[c.name] = v;
    }
    return { index: typeof l.lapIndex === 'number' ? l.lapIndex : 0, values };
  };
  let laps: Lap[] = [];
  let total: Lap | null = null;
  for (const g of o.lapGroups as { type?: unknown; laps?: unknown }[]) {
    if (!Array.isArray(g?.laps)) continue;
    const rows = (g.laps as Record<string, unknown>[]).filter((l) => l && typeof l === 'object').map(toLap);
    if (g.type === -1) total = rows[0] ?? null;
    else if (laps.length === 0) laps = rows; // the first lap group (the watch's laps)
  }
  // Keep only columns that some row has (e.g. no body temperature on this watch), never the lap number.
  const used = columns.filter((c) => c.name !== 'lapIndex' && [...laps, ...(total ? [total] : [])].some((l) => c.name in l.values));
  return { columns: used, laps, total };
}

/**
 * A lap value for display. Units checked against the walk's summary (Dec 2026): distance in cm
 * (284520 = 2.85 km), times in seconds, pace in seconds per km, stride length in cm.
 * Unknown columns show the number as COROS sent it.
 */
export function lapCell(name: string, v: number): string {
  switch (name) {
    case 'distance':
      return `${kmToMiles(v / 100000).toFixed(2)} mi`;
    case 'time':
    case 'totalLength':
      return formatDuration(v);
    case 'avgPace':
      return v > 0 ? pacePerMileText(v) : '—';
    case 'avgHr':
    case 'maxHr':
      return `${Math.round(v)} bpm`;
    case 'avgCadence':
      return `${Math.round(v)} spm`;
    case 'totalCadence':
      return Math.round(v).toLocaleString('en-US');
    case 'avgStrideLength':
      return `${(v / 2.54).toFixed(1)} in`;
    default:
      return String(v);
  }
}

/** Column heading: COROS's label, with "Steps" for total cadence and "Time" vs "Elapsed". */
export function lapHeading(c: LapColumn): string {
  if (c.name === 'totalLength') return 'Elapsed';
  if (c.name === 'avgStrideLength') return 'Stride';
  return c.label.replace(/^Avg\.\s*/, 'Avg ').replace(/ ([A-Z][a-z]+)/g, (w) => w.toLowerCase());
}

/** Pace per lap in min/mi (null when the lap has none), for the lap chart. */
export function lapPaceMinPerMile(l: Lap): number | null {
  const p = l.values.avgPace;
  return p != null && p > 0 ? paceKmToMile(p) / 60 : null;
}
