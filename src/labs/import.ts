// Labs import (D54), pure: CSV text → rows → a plan (preview) against what's stored.
// Nothing is guessed: a row that can't be read is listed with the reason.
import type { LabMarker, LabPanel, LabResult } from '../db';
import { isIsoDate, markerKey, parseNumber, parseRangeText, parseValue, type ParsedValue } from './labs';

export const LAB_CSV_HEADER = [
  'date',
  'lab',
  'ordered_by',
  'fasting',
  'category',
  'marker',
  'value',
  'unit',
  'ref_low',
  'ref_high',
  'ref_text',
  'optimal_low',
  'optimal_high',
  'tracked',
] as const;
type Column = (typeof LAB_CSV_HEADER)[number];

/**
 * CSV → rows of fields. Quoted fields may hold commas, line breaks and "" for
 * a quote. Any line ending; a leading BOM is ignored. Each row keeps the line
 * number it starts on.
 */
export function parseCsv(text: string): { line: number; fields: string[] }[] {
  const s = text.replace(/^\uFEFF/, '');
  const rows: { line: number; fields: string[] }[] = [];
  let fields: string[] = [];
  let field = '';
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  let i = 0;
  const endRow = () => {
    fields.push(field);
    rows.push({ line: rowLine, fields });
    fields = [];
    field = '';
  };
  while (i < s.length) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        continue;
      }
      if (c === '\r' || c === '\n') {
        line++;
        if (c === '\r' && s[i + 1] === '\n') {
          field += '\n';
          i += 2;
          continue;
        }
        field += '\n';
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"' && field.trim() === '') {
      field = '';
      quoted = true;
      i++;
      continue;
    }
    if (c === ',') {
      fields.push(field);
      field = '';
      i++;
      continue;
    }
    if (c === '\r' || c === '\n') {
      endRow();
      i += c === '\r' && s[i + 1] === '\n' ? 2 : 1;
      line++;
      rowLine = line;
      continue;
    }
    field += c;
    i++;
  }
  if (field !== '' || fields.length) endRow();
  return rows.filter((r) => r.fields.some((f) => f.trim() !== ''));
}

export interface LabRow {
  line: number;
  date: string;
  lab: string;
  orderedBy: string;
  fasting: boolean | null;
  category: string;
  marker: string;
  value: ParsedValue;
  unit: string;
  refLow: number | null;
  refHigh: number | null;
  refText: string;
  optimalLow: number | null;
  optimalHigh: number | null;
  tracked: boolean | null;
}

export interface BadRow {
  line: number;
  text: string;
  reason: string;
}

export interface ParsedLabCsv {
  rows: LabRow[];
  bad: BadRow[];
  /** Set when the whole text can't be read (no or wrong header). */
  error: string | null;
}

const yesNo = (s: string): boolean | null | undefined => {
  const t = s.trim().toLowerCase();
  if (t === '') return null;
  if (t === 'yes' || t === 'y' || t === 'true') return true;
  if (t === 'no' || t === 'n' || t === 'false') return false;
  return undefined; // not readable
};

/** Header names → column positions (case and spaces ignored; extra columns ignored). */
function headerIndex(fields: string[]): Map<Column, number> | string {
  const names = fields.map((f) => f.trim().toLowerCase().replace(/\s+/g, '_'));
  const idx = new Map<Column, number>();
  for (const col of LAB_CSV_HEADER) {
    const i = names.indexOf(col);
    if (i >= 0) idx.set(col, i);
  }
  const missing = LAB_CSV_HEADER.filter((c) => !idx.has(c));
  if (missing.length) return `The first line must be the header (${LAB_CSV_HEADER.join(',')}). Missing: ${missing.join(', ')}.`;
  return idx;
}

/** Reads the import CSV. Bad rows are reported with the reason, never guessed. */
export function parseLabCsv(text: string): ParsedLabCsv {
  const raw = parseCsv(text);
  if (!raw.length) return { rows: [], bad: [], error: 'Nothing to import: the text is empty.' };
  const idx = headerIndex(raw[0].fields);
  if (typeof idx === 'string') return { rows: [], bad: [], error: idx };
  const rows: LabRow[] = [];
  const bad: BadRow[] = [];
  const seen = new Map<string, number>(); // panel + marker → line
  for (const { line, fields } of raw.slice(1)) {
    const get = (c: Column) => (fields[idx.get(c)!] ?? '').trim();
    const fail = (reason: string) => bad.push({ line, text: fields.join(','), reason });
    const date = get('date');
    if (!isIsoDate(date)) {
      fail(date ? `Date "${date}" isn't YYYY-MM-DD.` : 'No date.');
      continue;
    }
    const marker = get('marker').replace(/\s+/g, ' ');
    if (!marker) {
      fail('No marker name.');
      continue;
    }
    if (!markerKey(marker)) {
      fail(`Marker "${marker}" has no letters or digits.`);
      continue;
    }
    const valueText = get('value');
    if (!valueText) {
      fail('No value.');
      continue;
    }
    const nums: Partial<Record<Column, number | null>> = {};
    let badNum: string | null = null;
    for (const c of ['ref_low', 'ref_high', 'optimal_low', 'optimal_high'] as const) {
      const t = get(c);
      if (!t) nums[c] = null;
      else if ((nums[c] = parseNumber(t)) == null) badNum = `${c} "${t}" isn't a number.`;
    }
    if (badNum) {
      fail(badNum);
      continue;
    }
    if (nums.ref_low != null && nums.ref_high != null && nums.ref_low > nums.ref_high) {
      fail('ref_low is above ref_high.');
      continue;
    }
    if (nums.optimal_low != null && nums.optimal_high != null && nums.optimal_low > nums.optimal_high) {
      fail('optimal_low is above optimal_high.');
      continue;
    }
    const fasting = yesNo(get('fasting'));
    if (fasting === undefined) {
      fail(`fasting "${get('fasting')}" should be yes, no or blank.`);
      continue;
    }
    const tracked = yesNo(get('tracked'));
    if (tracked === undefined) {
      fail(`tracked "${get('tracked')}" should be yes, no or blank.`);
      continue;
    }
    const lab = get('lab').replace(/\s+/g, ' ');
    const dupKey = `${date}|${lab.toLowerCase()}|${markerKey(marker)}`;
    if (seen.has(dupKey)) {
      fail(`${marker} is already on line ${seen.get(dupKey)} for this panel.`);
      continue;
    }
    seen.set(dupKey, line);
    // A one-sided printed range fills the empty bound ("<100" → ref_high 100).
    const refText = get('ref_text');
    let refLow = nums.ref_low ?? null;
    let refHigh = nums.ref_high ?? null;
    const printed = parseRangeText(refText);
    if (printed && refLow == null && refHigh == null) {
      refLow = printed.low?.v ?? null;
      refHigh = printed.high?.v ?? null;
    }
    rows.push({
      line,
      date,
      lab,
      orderedBy: get('ordered_by'),
      fasting,
      category: get('category'),
      marker,
      value: parseValue(valueText),
      unit: get('unit'),
      refLow,
      refHigh,
      refText,
      optimalLow: nums.optimal_low ?? null,
      optimalHigh: nums.optimal_high ?? null,
      tracked,
    });
  }
  return { rows, bad, error: null };
}

// ---- the plan (what the preview shows and the import does)
export const panelKey = (date: string, lab: string) => `${date}|${lab.trim().toLowerCase()}`;

export interface PlannedPanel {
  key: string;
  date: string;
  lab: string;
  orderedBy: string;
  fasting: boolean | null;
  existingId: number | null;
  rows: LabRow[];
}

export interface PlannedMarker {
  key: string;
  name: string;
  category: string;
  unit: string;
  tracked: boolean;
}

export interface Replacement {
  date: string;
  lab: string;
  marker: string;
  oldValue: string;
  newValue: string;
}

export interface ImportPlan {
  panels: PlannedPanel[];
  resultCount: number;
  newMarkers: PlannedMarker[];
  replacements: Replacement[];
  bad: BadRow[];
}

export interface LabsState {
  markers: LabMarker[];
  panels: LabPanel[];
  results: LabResult[];
}

/** Finds a marker by key (slug of the name) or by exact name. */
export function findMarker(markers: LabMarker[], name: string): LabMarker | undefined {
  const key = markerKey(name);
  return markers.find((m) => m.key === key) ?? markers.find((m) => m.name.trim().toLowerCase() === name.trim().toLowerCase());
}

/** Groups rows into panels (same date + lab), matches markers, finds replacements. */
export function planImport(parsed: ParsedLabCsv, state: LabsState): ImportPlan {
  const panels = new Map<string, PlannedPanel>();
  const newMarkers = new Map<string, PlannedMarker>();
  const replacements: Replacement[] = [];
  for (const row of parsed.rows) {
    const key = panelKey(row.date, row.lab);
    let p = panels.get(key);
    if (!p) {
      const existing = state.panels.find((x) => panelKey(x.date, x.lab) === key);
      p = { key, date: row.date, lab: row.lab, orderedBy: '', fasting: null, existingId: existing?.id ?? null, rows: [] };
      panels.set(key, p);
    }
    if (!p.orderedBy && row.orderedBy) p.orderedBy = row.orderedBy;
    if (p.fasting == null && row.fasting != null) p.fasting = row.fasting;
    p.rows.push(row);

    const marker = findMarker(state.markers, row.marker);
    if (!marker) {
      const mk = markerKey(row.marker);
      if (!newMarkers.has(mk))
        newMarkers.set(mk, { key: mk, name: row.marker, category: row.category, unit: row.unit, tracked: row.tracked === true });
    } else if (p.existingId != null) {
      const old = state.results.find((r) => r.panelId === p!.existingId && r.markerId === marker.id);
      if (old)
        replacements.push({ date: row.date, lab: row.lab, marker: marker.name, oldValue: old.valueText || String(old.value ?? ''), newValue: row.value.valueText });
    }
  }
  return {
    panels: [...panels.values()].sort((a, b) => a.date.localeCompare(b.date) || a.lab.localeCompare(b.lab)),
    resultCount: parsed.rows.length,
    newMarkers: [...newMarkers.values()],
    replacements,
    bad: parsed.bad,
  };
}
