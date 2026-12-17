// Parsers for COROS MCP tool responses. COROS answers mostly in human-readable
// TEXT, so these read that text line by line. Rule: never guess. If a value we
// expect can't be read, the field stays null and a warning keeps the raw text.
import type { HrvStatus } from '../db';

export interface ParseWarning {
  date?: string;
  reason: string;
  raw: string;
}

export interface Parsed<T> {
  records: T[];
  warnings: ParseWarning[];
  /** Dates COROS says have no data (not warnings). */
  noData?: string[];
}

// ---------------------------------------------------------------- text helpers

/**
 * A response's text sometimes arrives as a JSON string ("\"2026-12-15\\nSleep…\"").
 * Decode that, and normalize line endings.
 */
export function decodeText(text: string): string {
  let t = text;
  const s = t.trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      const v = JSON.parse(s);
      if (typeof v === 'string') t = v;
    } catch {
      /* not a JSON string; use as is */
    }
  }
  return t.replace(/\r\n?/g, '\n');
}

/** All text from an MCP tool result (content[].text), decoded. */
export function extractText(result: unknown): string {
  const r = result as { content?: { type?: string; text?: string }[]; structuredContent?: unknown };
  const texts = (r?.content ?? []).filter((c) => c?.type === 'text' && typeof c.text === 'string');
  if (texts.length > 0) return texts.map((c) => decodeText(c.text!)).join('\n');
  if (r?.structuredContent !== undefined) return JSON.stringify(r.structuredContent, null, 2);
  return '';
}

/** "Key: value" → [key, value], splitting at the first colon. */
export function splitKeyValue(line: string): [string, string] | null {
  const m = line.match(/^\s*([^:]+?)\s*:\s*(.*?)\s*$/);
  return m ? [m[1], m[2]] : null;
}

export interface DateBlock {
  date: string;
  /** Text on the date line after the date, e.g. "69 bpm" in "2026-12-15: 69 bpm". */
  rest: string;
  lines: string[];
  raw: string;
}

/**
 * Split text into blocks that each start with a line beginning with a date
 * ("2026-12-15", "2026-12-15:", "2026-12-15: 69 bpm"). Lines before the first
 * date (titles) are returned as `preamble`.
 */
export function splitDateBlocks(text: string): { preamble: string[]; blocks: DateBlock[] } {
  const preamble: string[] = [];
  const blocks: DateBlock[] = [];
  for (const line of decodeText(text).split('\n')) {
    const m = line.match(/^(\d{4}-\d{2}-\d{2})(?::|\s*$)\s*(.*?)\s*$/);
    if (m) {
      blocks.push({ date: m[1], rest: m[2], lines: [], raw: line });
    } else if (blocks.length > 0) {
      const b = blocks[blocks.length - 1];
      b.raw += '\n' + line;
      if (line.trim() !== '') b.lines.push(line.trim());
    } else if (line.trim() !== '') {
      preamble.push(line.trim());
    }
  }
  return { preamble, blocks };
}

/** "Key: value" lines → map (keys as written). */
export function fieldsOf(lines: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of lines) {
    const kv = splitKeyValue(l);
    if (kv) out[kv[0]] = kv[1];
  }
  return out;
}

// ---------------------------------------------------------------- value readers
// Each returns null when the text isn't in the expected shape.

export function readInt(v: string): number | null {
  const m = v.trim().match(/^(\d[\d,]*)$/);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

/** "75%" or "75" → 75 */
export function readPercent(v: string): number | null {
  const m = v.trim().match(/^(\d+(?:\.\d+)?)\s*%$/);
  return m ? Number(m[1]) : null;
}

/** "7h 41min", "8h", "21 min", "0 min" → minutes */
export function readHoursMinutes(v: string): number | null {
  const m = v.trim().match(/^(?:(\d+)\s*h)?\s*(?:(\d+)\s*min)?$/);
  if (!m || (m[1] === undefined && m[2] === undefined)) return null;
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
}

/** "49:26" or "1:02:03" → seconds */
export function readClockDuration(v: string): number | null {
  const m = v.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** "<number> <unit>" → number, e.g. readUnit("123 bpm", "bpm") → 123 */
export function readUnit(v: string, unit: string): number | null {
  const m = v.trim().match(new RegExp(`^(\\d[\\d,]*(?:\\.\\d+)?)\\s*${unit}$`, 'i'));
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

/** "2.85 km" → 2.85, "850 m" → 0.85 */
export function readDistanceKm(v: string): number | null {
  const km = readUnit(v, 'km');
  if (km !== null) return km;
  const m = readUnit(v, 'm');
  return m !== null ? m / 1000 : null;
}

// ---------------------------------------------------------------- querySleepOverview

export interface SleepRecord {
  date: string;
  sleepScore: number | null;
  asleepMin: number | null;
  periodMin: number | null;
  deepPct: number | null;
  lightPct: number | null;
  remPct: number | null;
  awakePct: number | null;
  awakeMin: number | null;
  awakeCount: number | null;
  sleepStartLocal: string | null;
  sleepEndLocal: string | null;
  napsMin: number | null;
}

/** "Sleep detail for this day is not available yet.", "No sleep data", "No data" */
const SLEEP_NO_DATA = /not available yet|^no (sleep )?data\.?$/i;

export function parseSleepOverview(text: string): Parsed<SleepRecord> {
  const records: SleepRecord[] = [];
  const warnings: ParseWarning[] = [];
  const noData: string[] = [];

  for (const b of splitDateBlocks(text).blocks) {
    const body = [b.rest, ...b.lines].filter(Boolean);
    if (body.length > 0 && body.every((l) => SLEEP_NO_DATA.test(l))) {
      noData.push(b.date);
      continue;
    }
    const f = fieldsOf(b.lines);
    const rec: SleepRecord = {
      date: b.date,
      sleepScore: null,
      asleepMin: null,
      periodMin: null,
      deepPct: null,
      lightPct: null,
      remPct: null,
      awakePct: null,
      awakeMin: null,
      awakeCount: null,
      sleepStartLocal: null,
      sleepEndLocal: null,
      napsMin: null,
    };
    let known = 0;
    const read = <K extends keyof SleepRecord>(
      key: string | ((k: string) => boolean),
      field: K,
      reader: (v: string) => SleepRecord[K] | null,
    ) => {
      const k = typeof key === 'string' ? (key in f ? key : undefined) : Object.keys(f).find(key);
      if (k === undefined) return;
      known++;
      const v = reader(f[k]);
      if (v === null) warnings.push({ date: b.date, reason: `Couldn't read "${k}"`, raw: `${k}: ${f[k]}` });
      else rec[field] = v;
    };
    read('Sleep Score', 'sleepScore', readInt);
    read('Main Sleep (asleep)', 'asleepMin', readHoursMinutes);
    read('Main Sleep Period (incl. awake)', 'periodMin', readHoursMinutes);
    read('Deep Sleep Ratio', 'deepPct', readPercent);
    read('Light Sleep Ratio', 'lightPct', readPercent);
    read('REM Ratio', 'remPct', readPercent);
    read('Awake Ratio', 'awakePct', readPercent);
    read('Awake Time', 'awakeMin', readHoursMinutes);
    read((k) => k.startsWith('Awake Count'), 'awakeCount', readInt);
    read('Naps Total', 'napsMin', readHoursMinutes);
    if ('Main Sleep Window' in f) {
      known++;
      const m = f['Main Sleep Window'].match(
        /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s*-\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})$/,
      );
      if (m) {
        rec.sleepStartLocal = `${m[1]}T${m[2]}`;
        rec.sleepEndLocal = `${m[3]}T${m[4]}`;
      } else {
        warnings.push({ date: b.date, reason: 'Couldn\'t read "Main Sleep Window"', raw: `Main Sleep Window: ${f['Main Sleep Window']}` });
      }
    }

    if (known > 0) records.push(rec);
    else warnings.push({ date: b.date, reason: "Couldn't read this sleep entry", raw: b.raw });
  }
  return { records, warnings, noData };
}

// ---------------------------------------------------------------- queryRestingHeartRate

export interface RhrRecord {
  date: string;
  rhr: number | null; // null = "No data"
}

export function parseRestingHr(text: string): Parsed<RhrRecord> {
  const records: RhrRecord[] = [];
  const warnings: ParseWarning[] = [];
  for (const b of splitDateBlocks(text).blocks) {
    const value = b.rest || b.lines[0] || '';
    const bpm = readUnit(value, 'bpm');
    if (bpm !== null) records.push({ date: b.date, rhr: bpm });
    else if (/^no data$/i.test(value.trim())) records.push({ date: b.date, rhr: null });
    else warnings.push({ date: b.date, reason: "Couldn't read resting heart rate", raw: b.raw });
  }
  return { records, warnings };
}

// ---------------------------------------------------------------- querySleepHrv

export interface HrvRecord {
  date: string;
  hrvAvg: number | null;
  hrvStatus: HrvStatus | null;
  hrvLow: number | null;
  hrvHigh: number | null;
  hrvBaseline: number | null;
}

/** Known statuses map to short names; any other word is kept as written. */
export function readHrvStatus(s: string): HrvStatus | null {
  const t = s.trim();
  const known: Record<string, HrvStatus> = {
    'below normal': 'Below',
    below: 'Below',
    'above normal': 'Above',
    above: 'Above',
    normal: 'Normal',
    'within normal': 'Normal',
    'within normal range': 'Normal',
    low: 'Low',
  };
  return known[t.toLowerCase()] ?? (t === '' ? null : t);
}

const HRV_TIME_SERIES = /^[ \t]*Sleep HRV Time Series\b/im;
export const HRV_TIME_SERIES_OMITTED = '[HRV points section removed by Phred]';

/**
 * querySleepHrv answers with two sections: "HRV Assessment" (daily summaries)
 * and "Sleep HRV Time Series — Last N days" (raw points). Phred never keeps
 * the time series: this returns the text up to that header, plus a note.
 */
export function stripHrvTimeSeries(text: string): string {
  const t = decodeText(text);
  const i = t.search(HRV_TIME_SERIES);
  return i < 0 ? t : `${t.slice(0, i).trimEnd()}\n\n${HRV_TIME_SERIES_OMITTED}`;
}

/** "No data", "no official sleep HRV value for this day; raw HRV points omitted." */
const HRV_NO_DATA = /^no data\.?$|no official sleep hrv value/i;

/** Daily HRV assessments only. The time-series section is ignored entirely. */
export function parseSleepHrv(text: string): Parsed<HrvRecord> {
  const records: HrvRecord[] = [];
  const warnings: ParseWarning[] = [];
  const noData: string[] = [];
  for (const b of splitDateBlocks(stripHrvTimeSeries(text)).blocks) {
    const body = [b.rest, ...b.lines].filter((l) => l && !/^=+$/.test(l) && l !== HRV_TIME_SERIES_OMITTED);
    if (body.length > 0 && body.every((l) => HRV_NO_DATA.test(l))) {
      noData.push(b.date); // a day without HRV
      continue;
    }
    const f = fieldsOf(b.lines);
    const rec: HrvRecord = { date: b.date, hrvAvg: null, hrvStatus: null, hrvLow: null, hrvHigh: null, hrvBaseline: null };
    let known = 0;
    const warn = (k: string) => warnings.push({ date: b.date, reason: `Couldn't read "${k}"`, raw: `${k}: ${f[k]}` });

    if ('HRV Avg' in f) {
      known++;
      const m = f['HRV Avg'].match(/^(\d+(?:\.\d+)?)\s*ms(?:\s*[—–-]\s*(.+))?$/);
      if (!m) warn('HRV Avg');
      else {
        rec.hrvAvg = Number(m[1]);
        if (m[2] !== undefined) {
          rec.hrvStatus = readHrvStatus(m[2]);
        }
      }
    }
    if ('Normal Range' in f) {
      known++;
      const m = f['Normal Range'].match(/^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)\s*ms$/);
      if (m) {
        rec.hrvLow = Number(m[1]);
        rec.hrvHigh = Number(m[2]);
      } else warn('Normal Range');
    }
    if ('Baseline' in f) {
      known++;
      const v = readUnit(f['Baseline'], 'ms');
      if (v !== null) rec.hrvBaseline = v;
      else warn('Baseline');
    }

    if (known > 0) records.push(rec);
    else warnings.push({ date: b.date, reason: "Couldn't read this HRV entry", raw: b.raw });
  }
  return { records, warnings, noData };
}

// ---------------------------------------------------------------- querySportRecords

export interface WorkoutRecord {
  labelId: string;
  date: string;
  sportName: string;
  sportType: number | null;
  location: string | null;
  startTs: number | null;
  endTs: number | null;
  durationSec: number | null;
  distanceKm: number | null;
  sets: number | null;
  avgHr: number | null;
  calories: number | null;
  listFields: Record<string, string>;
}

const RECORD_HEADER = /^\s*\d+\.\s+(.+?)\s+[—–]\s+(\d{4}-\d{2}-\d{2})\s*$/;

/**
 * Activity list. Each record starts with "N. Sport — YYYY-MM-DD"; its fields are
 * "Key: value" pieces separated by "|" or new lines (COROS sometimes breaks a
 * line just before a "|").
 */
export function parseSportRecords(text: string): Parsed<WorkoutRecord> {
  const records: WorkoutRecord[] = [];
  const warnings: ParseWarning[] = [];

  const chunks: { sportName: string; date: string; body: string[]; raw: string }[] = [];
  for (const line of decodeText(text).split('\n')) {
    const h = line.match(RECORD_HEADER);
    if (h) chunks.push({ sportName: h[1], date: h[2], body: [], raw: line });
    else if (chunks.length > 0) {
      const c = chunks[chunks.length - 1];
      c.body.push(line);
      c.raw += '\n' + line;
    }
  }

  for (const c of chunks) {
    const fields: Record<string, string> = {};
    const unread: string[] = [];
    for (const piece of c.body.join('\n').split(/\n|\|/)) {
      const seg = piece.trim();
      if (seg === '') continue;
      const kv = seg.match(/^(\w+)=(\S+)$/);
      if (kv) {
        fields[kv[1]] = kv[2];
        continue;
      }
      const pair = splitKeyValue(seg);
      if (!pair) {
        unread.push(seg);
        continue;
      }
      const inner = pair[1].match(/^(\w+)=(\S+)$/); // "Time Window: startTimestamp=…"
      if (inner) fields[inner[1]] = inner[2];
      else fields[pair[0]] = pair[1];
    }

    const raw = c.raw.trimEnd();
    const labelId = fields['LabelId']?.match(/^\d+$/) ? fields['LabelId'] : null;
    if (!labelId) {
      warnings.push({ date: c.date, reason: "Couldn't find this workout's LabelId", raw });
      continue;
    }
    for (const u of unread) warnings.push({ date: c.date, reason: "Couldn't read part of a workout", raw: u });

    const read = <T>(key: string, reader: (v: string) => T | null): T | null => {
      if (!(key in fields)) return null;
      const v = reader(fields[key]);
      if (v === null) warnings.push({ date: c.date, reason: `Couldn't read "${key}"`, raw: `${key}: ${fields[key]}` });
      return v;
    };

    records.push({
      labelId,
      date: c.date,
      sportName: c.sportName,
      sportType: read('SportType', readInt),
      location: fields['Location'] ?? null,
      startTs: read('startTimestamp', readInt),
      endTs: read('endTimestamp', readInt),
      durationSec: read('Duration', readClockDuration),
      distanceKm: read('Distance', readDistanceKm),
      sets: read('Sets', readInt),
      avgHr: read('Avg HR', (v) => readUnit(v, 'bpm')),
      calories: read('Calories', (v) => readUnit(v, 'kcal')),
      listFields: fields,
    });
  }

  if (chunks.length === 0 && decodeText(text).trim() !== '' && !/\(0 records\)|no (sport )?records/i.test(text)) {
    warnings.push({ reason: "Couldn't find any workouts in this activity list", raw: decodeText(text) });
  }
  return { records, warnings };
}

// Sport codes for strength training. 402 = COROS "Strength". Workouts with a
// different (custom) code count as strength if they're named "Strength" or
// report Sets.
export const STRENGTH_SPORT_TYPES = new Set([402]);

export function isStrengthWorkout(w: Pick<WorkoutRecord, 'sportType' | 'sportName' | 'sets'>): boolean {
  return (w.sportType !== null && STRENGTH_SPORT_TYPES.has(w.sportType)) || /strength/i.test(w.sportName) || w.sets !== null;
}

// ---------------------------------------------------------------- generic text

/** getActivityDetail / queryRecoveryStatus: every "Key: value" line, as text. */
export function parseKeyValueText(text: string): Record<string, string> {
  return fieldsOf(decodeText(text).split('\n'));
}

// ---------------------------------------------------------------- queryStressLevel / queryDailyHealthData

export interface DailyFieldsRecord {
  date: string;
  fields: Record<string, string>;
  stress: number | null;
  steps: number | null;
  calories: number | null;
}

/**
 * Per-date "Key: value" fields from tools whose exact format we haven't seen.
 * Only takes numbers that are clearly labeled; everything else stays as text.
 */
export function parseDailyFields(text: string, opts: { valueIsStress?: boolean } = {}): Parsed<DailyFieldsRecord> {
  const records: DailyFieldsRecord[] = [];
  const warnings: ParseWarning[] = [];
  const { blocks } = splitDateBlocks(text);
  for (const b of blocks) {
    const fields = fieldsOf(b.lines);
    if (b.rest) fields['value'] = b.rest;
    if (Object.keys(fields).length === 0) {
      warnings.push({ date: b.date, reason: "Couldn't read this day's entry", raw: b.raw });
      continue;
    }
    const find = (test: RegExp) => Object.keys(fields).find((k) => test.test(k));
    const stepsKey = find(/^steps$/i);
    const calKey = find(/^(total )?calories$/i);
    // A bare "date: value" line is the stress level only when it came from the stress tool.
    const stressKey = find(/stress/i) ?? (opts.valueIsStress && 'value' in fields ? 'value' : undefined);
    const steps = stepsKey ? fields[stepsKey].match(/^(\d[\d,]*)(\s*steps)?$/i) : null;
    const stress = stressKey ? fields[stressKey].match(/^(\d+)(?:\s|$|\()/) : null;
    records.push({
      date: b.date,
      fields,
      steps: steps ? Number(steps[1].replace(/,/g, '')) : null,
      calories: calKey ? readUnit(fields[calKey], 'kcal') : null,
      stress: stress ? Number(stress[1]) : null,
    });
  }
  if (blocks.length === 0 && decodeText(text).trim() !== '') {
    warnings.push({ reason: "Couldn't find any dated entries", raw: decodeText(text) });
  }
  return { records, warnings };
}

// ---------------------------------------------------------------- queryDailyHealthData

export interface DailyHealthRecord {
  date: string;
  steps: number | null;
  calories: number | null; // kcal
  exerciseMin: number | null;
  stressAvg: number | null;
  /** "Test RHR: 69 bpm" (null for "No data"); left out when the day has no such line, so it never clears a value. */
  rhr?: number | null;
  /** "Heart Rate: Avg 73 bpm | Min 35 bpm | Max 80 bpm" (the whole day). */
  hrAvg: number | null;
  hrMin: number | null;
  hrMax: number | null;
  sleepHrAvg: number | null;
  sleepHrMin: number | null;
  sleepHrMax: number | null;
  /** Every field as text. Pieces without a "Key:" join the previous key ("Sleep HR": "Avg 72 bpm | Min 64 bpm | Max 85 bpm"). */
  fields: Record<string, string>;
}

/**
 * Real format: a header line (ignored), then per-date blocks headed
 * "--- yyyyMMdd ---" with "Key: value" pieces separated by "|" or new lines.
 * The Sleep Summary "Total" includes awake time, so only Sleep HR is taken
 * from it (asleep time and stages come from querySleepOverview).
 */
export function parseDailyHealthData(text: string): Parsed<DailyHealthRecord> {
  const records: DailyHealthRecord[] = [];
  const warnings: ParseWarning[] = [];

  const blocks: { date: string; lines: string[]; raw: string }[] = [];
  for (const line of decodeText(text).split('\n')) {
    const h = line.match(/^\s*-{2,}\s*(\d{4})(\d{2})(\d{2})\s*-{2,}\s*$/);
    if (h) blocks.push({ date: `${h[1]}-${h[2]}-${h[3]}`, lines: [], raw: line });
    else if (blocks.length > 0) {
      const b = blocks[blocks.length - 1];
      b.raw += '\n' + line;
      if (line.trim() !== '') b.lines.push(line);
    }
  }

  for (const b of blocks) {
    const raw = b.raw.trimEnd();
    if (b.lines.length === 0 || b.lines.every((l) => /^\s*no data\.?\s*$/i.test(l))) continue;
    const fields: Record<string, string> = {};
    for (const line of b.lines) {
      let lastKey: string | null = null;
      for (const piece of line.split('|')) {
        const seg = piece.trim();
        if (seg === '') continue;
        const kv = splitKeyValue(seg);
        if (kv) {
          fields[kv[0]] = kv[1];
          lastKey = kv[0];
        } else if (lastKey) {
          fields[lastKey] = `${fields[lastKey]} | ${seg}`;
        } else {
          warnings.push({ date: b.date, reason: "Couldn't read part of a day's summary", raw: seg });
        }
      }
    }

    const read = <T>(key: string, reader: (v: string) => T | null): T | null => {
      if (!(key in fields)) return null;
      const v = reader(fields[key]);
      if (v === null) warnings.push({ date: b.date, reason: `Couldn't read "${key}"`, raw: `${key}: ${fields[key]}` });
      return v;
    };
    const sleepHr = (part: 'Avg' | 'Min' | 'Max') => (v: string) => {
      const m = v.match(new RegExp(`\\b${part}\\s+(\\d+)\\s*bpm\\b`, 'i'));
      return m ? Number(m[1]) : null;
    };
    const hasSleepHr = 'Sleep HR' in fields;
    const hasHr = 'Heart Rate' in fields;
    const noData = (v: string) => /^no data\.?$/i.test(v.trim());

    const rec: DailyHealthRecord = {
      date: b.date,
      steps: read('Steps', readInt),
      calories: read('Calories', (v) => readUnit(v, 'kcal')),
      exerciseMin: read('Exercise', readHoursMinutes),
      // Dec 2026 format: "Average Stress: 33"; before: "Stress: Avg 47".
      stressAvg:
        'Average Stress' in fields
          ? noData(fields['Average Stress'])
            ? null
            : read('Average Stress', readInt)
          : read('Stress', (v) => {
              const m = v.match(/^Avg\s+(\d+)$/i);
              return m ? Number(m[1]) : null;
            }),
      hrAvg: hasHr ? read('Heart Rate', sleepHr('Avg')) : null,
      hrMin: hasHr ? read('Heart Rate', sleepHr('Min')) : null,
      hrMax: hasHr ? read('Heart Rate', sleepHr('Max')) : null,
      sleepHrAvg: hasSleepHr ? read('Sleep HR', sleepHr('Avg')) : null,
      sleepHrMin: hasSleepHr ? read('Sleep HR', sleepHr('Min')) : null,
      sleepHrMax: hasSleepHr ? read('Sleep HR', sleepHr('Max')) : null,
      fields,
    };
    // Resting HR: "Test RHR" has the same values the old queryRestingHeartRate gave (checked Dec 2026).
    if ('Test RHR' in fields) rec.rhr = noData(fields['Test RHR']) ? null : read('Test RHR', (v) => readUnit(v, 'bpm'));
    if (Object.keys(fields).length === 0) warnings.push({ date: b.date, reason: "Couldn't read this day's summary", raw });
    else records.push(rec);
  }

  if (blocks.length === 0 && decodeText(text).trim() !== '') {
    warnings.push({ reason: "Couldn't find any dated entries", raw: decodeText(text) });
  }
  return { records, warnings };
}

// ---------------------------------------------------------------- queryEvoLab trainingLoad

export interface TrainingLoadRecord {
  date: string;
  /** "Optimized", "Maintaining", … as COROS words it. */
  loadComment: string | null;
  loadShort: number | null;
  loadLong: number | null;
  loadRatio: number | null;
  fields: Record<string, string>;
}

const readDecimal = (v: string): number | null => {
  const m = v.trim().match(/^(\d+(?:\.\d+)?)$/);
  return m ? Number(m[1]) : null;
};

/**
 * Real format (Dec 2026): "Training Load Assessment", "====", then per date a "YYYY-MM-DD" line
 * followed by "Comment: Optimized", "Short-Term Load: 37", "Long-Term Load: 36", "Load Ratio: 1.02".
 */
export function parseTrainingLoad(text: string): Parsed<TrainingLoadRecord> {
  const records: TrainingLoadRecord[] = [];
  const warnings: ParseWarning[] = [];
  let cur: { date: string; fields: Record<string, string> } | null = null;
  const blocks: { date: string; fields: Record<string, string> }[] = [];
  for (const line of decodeText(text).split('\n')) {
    const t = line.trim();
    const d = t.match(/^(\d{4}-\d{2}-\d{2}):?$/);
    if (d) {
      cur = { date: d[1], fields: {} };
      blocks.push(cur);
      continue;
    }
    if (!cur || t === '') continue;
    const kv = splitKeyValue(t);
    if (kv) cur.fields[kv[0]] = kv[1];
    else if (!/^no data\.?$/i.test(t)) warnings.push({ date: cur.date, reason: "Couldn't read a training-load line", raw: t });
  }
  for (const b of blocks) {
    if (Object.keys(b.fields).length === 0) continue;
    const num = (key: string) => {
      if (!(key in b.fields) || /^no data\.?$/i.test(b.fields[key])) return null;
      const v = readDecimal(b.fields[key]);
      if (v === null) warnings.push({ date: b.date, reason: `Couldn't read "${key}"`, raw: `${key}: ${b.fields[key]}` });
      return v;
    };
    const c = b.fields['Comment'];
    records.push({
      date: b.date,
      loadComment: c && !/^no data\.?$/i.test(c) ? c : null,
      loadShort: num('Short-Term Load'),
      loadLong: num('Long-Term Load'),
      loadRatio: num('Load Ratio'),
      fields: b.fields,
    });
  }
  if (blocks.length === 0 && decodeText(text).trim() !== '' && !/no data/i.test(text)) {
    warnings.push({ reason: "Couldn't find any dated entries", raw: decodeText(text) });
  }
  return { records, warnings };
}

// ---------------------------------------------------------------- queryActivityLapData (strength)

/**
 * Strength lap data is JSON: lapGroups[0].laps[] with exerciseNameKey (a body-part label),
 * sets, reps, time (s), weight, avgHr, maxHr, calories. Real structure (Dec 2026), checked
 * against COROS's totals: per exercise group, work and rest laps alternate (sets = 0), then a
 * summary lap for the group (sets > 0: its set count, reps and work time), then a "Rest" lap
 * (the group's total rest). A work lap has calories > 0 and a rest lap 0; reps can be 0 on a
 * work set (the watch didn't count them). Without calories, reps > 0 = work. Lap calories are
 * used only for that test (they're in calories, 1/1000 kcal); weight is kept only when > 0.
 */
export function parseStrengthLaps(text: string): { summary: import('../db').StrengthSummary | null; warnings: ParseWarning[] } {
  const warnings: ParseWarning[] = [];
  const t = decodeText(text).trim();
  let json: unknown;
  try {
    json = JSON.parse(t);
  } catch {
    // Some answers may have a line of text before the JSON object.
    const start = t.indexOf('{');
    const end = t.lastIndexOf('}');
    try {
      json = start >= 0 && end > start ? JSON.parse(t.slice(start, end + 1)) : undefined;
    } catch {
      json = undefined;
    }
  }
  const laps = (json as { lapGroups?: { laps?: unknown[] }[] } | undefined)?.lapGroups?.[0]?.laps;
  if (!Array.isArray(laps)) {
    return { summary: null, warnings: [{ reason: "Couldn't find lapGroups[0].laps in the strength lap data", raw: t.slice(0, 2000) }] };
  }

  const num = (v: unknown): number | null => {
    const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
    return typeof n === 'number' && Number.isFinite(n) ? n : null;
  };
  const sets: import('../db').StrengthSet[] = [];
  const groups: import('../db').StrengthGroup[] = [];
  let groupStart = 0; // index in `sets` where the current group began
  let restLapSec: number | null = null;
  let restBetweenSec = 0;
  let restBetweenCount = 0;

  for (const lap of laps as Record<string, unknown>[]) {
    const name = typeof lap.exerciseNameKey === 'string' ? lap.exerciseNameKey : null;
    const reps = num(lap.reps) ?? 0;
    const lapSets = num(lap.sets) ?? 0;
    const seconds = num(lap.time);
    const calories = num(lap.calories);
    if (name === 'Rest') {
      restLapSec = (restLapSec ?? 0) + (seconds ?? 0);
      const last = groups[groups.length - 1];
      if (last && last.restSec === null) last.restSec = seconds;
    } else if (lapSets > 0) {
      const found = sets.length - groupStart;
      if (found !== lapSets) {
        warnings.push({ reason: `COROS's summary says ${lapSets} sets for this exercise; Phred found ${found}`, raw: JSON.stringify(lap) });
      }
      groups.push({ exercise: name, sets: lapSets, reps, workSec: seconds, restSec: null, avgHr: num(lap.avgHr), maxHr: num(lap.maxHr) });
      groupStart = sets.length;
    } else if (calories !== null ? calories > 0 : reps > 0) {
      const set: import('../db').StrengthSet = { exercise: name, reps, seconds, avgHr: num(lap.avgHr), maxHr: num(lap.maxHr), restAfterSec: null, group: groups.length + 1 };
      const weight = num(lap.weight);
      if (weight !== null && weight > 0) set.weight = weight;
      sets.push(set);
    } else {
      const prev = sets[sets.length - 1];
      if (prev && sets.length > groupStart && prev.restAfterSec === null) prev.restAfterSec = seconds;
      restBetweenSec += seconds ?? 0;
      restBetweenCount++;
    }
  }
  if (groups.length > 0 && sets.length > groupStart) {
    warnings.push({ reason: `${sets.length - groupStart} sets after COROS's last exercise summary`, raw: '' });
  }
  if (groups.length === 0) sets.forEach((s) => delete s.group);

  const bodyParts = [...new Set([...sets.map((s) => s.exercise), ...groups.map((g) => g.exercise)].filter((e): e is string => !!e))];
  return {
    summary: {
      sets,
      // COROS's own totals when it gives summary laps; otherwise counted from the sets.
      totalSets: groups.length > 0 ? groups.reduce((a, g) => a + g.sets, 0) : sets.length,
      totalReps: groups.length > 0 ? groups.reduce((a, g) => a + g.reps, 0) : sets.reduce((a, s) => a + s.reps, 0),
      totalRestSec: restLapSec ?? (restBetweenCount > 0 ? restBetweenSec : null),
      bodyParts,
      ...(groups.length > 0 ? { groups } : {}),
    },
    warnings,
  };
}
