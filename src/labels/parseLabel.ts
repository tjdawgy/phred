// Supplement Facts parser (D48): label text (OCR or Live Text) → proposed
// ingredient rows, the label's serving size, and the lines it didn't
// recognize. Never guesses: a row needs a listed nutrient name AND an amount
// with a unit. Pure; tested in labels.test.ts. Reused for food labels later.
import type { IngredientUnit } from '../db';
import { matchNutrient, nutrientByKey } from '../supplements/ingredients';

/** One line of text, with the OCR's confidence (0–100) when there is one. */
export interface TextLine {
  text: string;
  confidence?: number | null;
}

export interface ProposedRow {
  key: string;
  name: string; // display name of the listed nutrient
  amount: number; // per label serving, as printed (first amount/unit)
  unit: IngredientUnit;
  /** Other amounts printed with it, e.g. "also 5,000 IU on the label". */
  note: string;
  /** The label text it came from. */
  source: string;
  /** OCR wasn't sure, or a character had to be corrected: check this row. */
  lowConfidence: boolean;
}

export interface ServingSize {
  count: number;
  word: string; // "capsules", "softgels"…
}

export interface ParsedLabel {
  rows: ProposedRow[];
  serving: ServingSize | null;
  unrecognized: string[];
}

/** Below this OCR confidence a row is highlighted for checking. */
export const LOW_CONFIDENCE = 70;

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

// ---- cleaning
interface Cleaned {
  text: string;
  fixed: boolean; // an OCR character was corrected
}

/** Lines that are panel furniture, not ingredients. */
const IGNORE = [
  /^amount per\b/,
  /^per serving\b/,
  /^(%|percent|daily value|dv\b)/,
  /^servings? per (container|bottle|package)/,
  /^each (capsule|tablet|softgel|serving|gummy|caplet|scoop)/,
  /daily values? (\(dv\) )?(is |are )?not established/,
  /percent daily values?/,
  /based on a 2,?000/,
  /^(amount|serving)$/,
];
/** These start the end of the facts panel: everything after is ignored (until the next panel). */
const STOP = /^(other ingredients|other ingred|inactive ingredients|suggested use|directions|recommended use|warning|warnings|caution|keep out of|store in|distributed by|manufactured (by|for)|allergen|contains no|free of|these statements|this product)/;
const START = /^(supp|nutr)[a-z ]{0,10}facts\b/; // tolerant: "Supp ement Facts"


/** Footnote markers and other stray symbols that OCR and labels add. */
const STRAY = /[*†‡§¶®™©•·|_~^`"“”«»<>{}[\]]/g;

/** Fixes OCR letter/digit mix-ups inside numbers ("5,0O0" → "5,000", "l00" → "100"). */
function fixDigits(s: string): Cleaned {
  let fixed = false;
  const text = s.replace(/(?<![A-Za-z])[0-9OoIl][0-9OoIl,.]*(?![A-Za-z0-9])|(?<![A-Za-z])[0-9OoIl][0-9OoIl,.]*(?=\s*(?:mcg|mg|meg|rncg|rng|iu|lu|cfu|g)\b)/gi, (tok) => {
    if (!/\d/.test(tok)) return tok; // a word like "Io" or "I"
    const out = tok.replace(/[Oo]/g, '0').replace(/[Il]/g, '1');
    if (out !== tok) fixed = true;
    return out;
  });
  return { text, fixed };
}

/** Normalizes units after a number: "meg"/"rncg"/"µg" → mcg, "rng" → mg, "lU" → IU, "125mcg" → "125 mcg". */
function fixUnits(s: string): Cleaned {
  let fixed = false;
  let t = s.replace(/[µμ]g\b/g, 'mcg');
  t = t.replace(/(\d)\s*(meg|rncg|mcq|mog|rnog|rncq|mcg|ug)(?![a-z])/gi, (_m, d: string, u: string) => {
    if (u.toLowerCase() !== 'mcg' && u.toLowerCase() !== 'ug') fixed = true;
    return `${d} mcg`;
  });
  t = t.replace(/(\d)\s*(rng|mq|rnq|mg)(?![a-z])/gi, (_m, d: string, u: string) => {
    if (u.toLowerCase() !== 'mg') fixed = true;
    return `${d} mg`;
  });
  t = t.replace(/(\d)\s*([1lI]U|I\.U\.|iu)(?![a-z])/g, (_m, d: string, u: string) => {
    if (u !== 'IU' && u !== 'iu' && u !== 'I.U.') fixed = true;
    return `${d} IU`;
  });
  t = t.replace(/(\d)\s*(cfus?|CFUs?)(?![a-z])/g, '$1 CFU');
  t = t.replace(/(\d)\s*(kcal|cal)(?![a-z])/gi, '$1 kcal');
  // "Calories 10" (no unit printed) → "Calories 10 kcal" (D59).
  t = t.replace(/^(calories?)\s*:?\s*(\d[\d,]*(?:\.\d+)?)(?!\s*kcal)(?![\d.,])/i, '$1 $2 kcal');
  // "Includes 2 g Added Sugars" → "Added Sugars 2 g".
  t = t.replace(/^incl(?:udes|\.)?\s+(\d[\d,]*(?:\.\d+)?\s*g)\s+(added sugars?)/i, '$2 $1');
  t = t.replace(/(\d)(billion|million|g)(?![a-z])/gi, '$1 $2');
  return { text: t, fixed };
}

function clean(raw: string): Cleaned {
  const a = raw.replace(/\t/g, ' ').replace(/[\u2010-\u2015\u2212]/g, '-');
  const d = fixDigits(a);
  const u = fixUnits(d.text);
  const text = u.text
    .replace(/\d+(?:\.\d+)?\s*%(?:\s*DV)?/gi, ' ') // %DV values
    .replace(/%/g, ' ')
    .replace(STRAY, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { text, fixed: d.fixed || u.fixed };
}

// ---- amounts
const AMOUNT = /(?<![A-Za-z0-9.,])(\d{1,3}(?:,\d{3})+|\d+)(?:[.,](\d+))?\s*(billion|million)?\s*(IU|mcg\s*DFE|mcg|mg|g|CFU|kcal)(?![A-Za-z])/gi;

interface Amount {
  value: number;
  unit: IngredientUnit;
  start: number;
  end: number;
  text: string;
}

function unitOf(u: string): IngredientUnit {
  const l = u.toLowerCase();
  if (l === 'iu') return 'IU';
  if (l === 'cfu') return 'CFU';
  if (/^mcg\s*dfe$/.test(l)) return 'mcg DFE'; // folate as dietary folate equivalents (D59)
  return l as IngredientUnit;
}

function amountsIn(s: string): Amount[] {
  const out: Amount[] = [];
  for (const m of s.matchAll(AMOUNT)) {
    const whole = Number(m[1].replace(/,/g, ''));
    const value = (m[2] ? Number(`${whole}.${m[2]}`) : whole) * (m[3]?.toLowerCase() === 'billion' ? 1e9 : m[3]?.toLowerCase() === 'million' ? 1e6 : 1);
    if (!Number.isFinite(value) || value <= 0) continue;
    out.push({ value, unit: unitOf(m[4]), start: m.index!, end: m.index! + m[0].length, text: m[0].trim() });
  }
  return out;
}

/** Words that qualify an amount, not a name ("680 mcg DFE", "(as …)"). */
const QUALIFIERS = /\b(dfe|rae|ne|alpha-te|ate|as|from|and|of)\b/gi;
const hasLetters = (s: string) => /[a-z]{2,}/i.test(s.replace(QUALIFIERS, ' '));

// ---- serving size
export function parseServing(line: string): ServingSize | null {
  const m = /serving size\s*:?\s*(\d+|[lI]|one|two|three|four|five|six)\s+([a-z-]+)/i.exec(line);
  if (!m) return null;
  const count = /^[lI]$/.test(m[1]) ? 1 : /\d/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1].toLowerCase()];
  if (!count || count < 1) return null;
  return { count, word: m[2].toLowerCase() };
}

/** "capsules" → "capsule", "gummies" → "gummy". */
export function singular(word: string): string {
  const w = word.toLowerCase();
  if (w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** Amount printed per serving → per one unit (cap, tab…). */
export const perUnit = (amount: number, servingCount: number) => (servingCount > 0 ? Math.round((amount / servingCount) * 1000) / 1000 : amount);

// ---- the parser
/**
 * Proposes ingredient rows from label text. Each line is read as
 * "<name> <amount unit> [(<other amount>)] [%DV]"; a name alone on a line
 * takes the amount from the next line. Lines with an amount but no listed
 * nutrient (e.g. a proprietary blend) and lines it can't read go to
 * `unrecognized`.
 */
export function parseLabel(input: string | TextLine[]): ParsedLabel {
  const lines = joinContinuations(typeof input === 'string' ? input.split(/\r\n|\r|\n/).map((text) => ({ text })) : input);
  const rows: ProposedRow[] = [];
  const unrecognized: string[] = [];
  let serving: ServingSize | null = null;
  let stopped = false;
  /** A nutrient name seen without an amount, waiting for the next line. */
  let pending: { key: string; raw: string; low: boolean } | null = null;

  const flushPending = () => {
    if (pending) unrecognized.push(pending.raw);
    pending = null;
  };

  for (const line of lines) {
    const raw = line.text.replace(/\s+/g, ' ').trim();
    if (!raw) continue;
    const { text, fixed } = clean(raw);
    const lower = text.toLowerCase();
    const low = fixed || (line.confidence != null && line.confidence < LOW_CONFIDENCE);
    if (START.test(lower)) {
      stopped = false;
      flushPending();
      continue;
    }
    if (stopped) continue;
    if (/^serving size\b/.test(lower)) {
      serving = parseServing(text) ?? serving;
      continue;
    }
    if (STOP.test(lower)) {
      flushPending();
      stopped = true;
      continue;
    }
    if (/^[*†‡]/.test(raw) || IGNORE.some((re) => re.test(lower))) continue;
    if (!/[a-z0-9]/i.test(text)) continue; // only symbols

    const amounts = amountsIn(text);
    if (amounts.length === 0 && NOT_ESTABLISHED.test(lower)) continue; // "† Daily Value not established", OCR-mangled
    if (amounts.length === 0) {
      const m = nameIn(text, text);
      if (m) {
        flushPending();
        pending = { key: m.key, raw, low };
      } else if (/[a-z]{3,}/i.test(text)) unrecognized.push(raw);
      continue;
    }

    // Walk the amounts: the text before each one is a new name, or (no
    // letters) another amount for the row before it.
    let current: ProposedRow | null = null;
    let leftover = false;
    for (let i = 0; i < amounts.length; i++) {
      const a = amounts[i];
      const before = text.slice(i === 0 ? 0 : amounts[i - 1].end, a.start);
      const named = nameIn(before, text);
      if (named) {
        if (i === 0) flushPending();
        current = row(named.key, a, raw, low);
        rows.push(current);
      } else if (!hasLetters(before) || /^\s*\(/.test(before)) {
        if (current) addNote(current, a);
        else if (i === 0 && pending) {
          // "Vitamin K2 (as MK-7)" on one line, "100 mcg" on the next.
          current = row(pending.key, a, `${pending.raw} ${raw}`, low || pending.low);
          rows.push(current);
          pending = null;
        } else leftover = true;
      } else leftover = true; // letters, but not a listed nutrient (e.g. "Proprietary Blend")
    }
    if (leftover || (!current && amounts.length)) unrecognized.push(raw);
    else {
      // A different nutrient named after the last amount, with no amount of its own:
      // it takes the amount on the next line.
      const after = text.slice(amounts[amounts.length - 1].end);
      const m = nameIn(after, text);
      if (m && m.key !== current?.key) pending = { key: m.key, raw: after.trim(), low };
    }
  }
  flushPending();
  return { rows, serving, unrecognized };
}

/**
 * The nutrient a name names. Only the part before any "(" counts, so a blend
 * listing "(… Caffeine)" isn't read as caffeine; the parenthesis only refines
 * a plain "Vitamin K" to K2 when it says MK-7 / menaquinone.
 */
function nameIn(segment: string, line: string): { key: string } | null {
  const p = segment.indexOf('(');
  const head = p >= 0 ? segment.slice(0, p) : segment;
  if (!hasLetters(head)) return null;
  // MK-7 / menaquinone is always K2, even when OCR misreads the subscript
  // ("Vitamin K3 (as Menaquinone-7)", "Vitamin K 2", "MK=7").
  if (MK.test(head)) return { key: 'vitamin_k2' };
  // (A label's own "K1" stays K1, so "Vitamin K1 … Vitamin K2 (as MK-7)" on one line keeps both.)
  if (VITAMIN_K.test(head) && !/k\s*1\b/i.test(head) && (MK.test(segment) || MK.test(line) || /k\s+2\b/i.test(head))) return { key: 'vitamin_k2' };
  const h = matchNutrient(head);
  if (!h) return null;
  if (h.key === 'vitamin_k1' && /^vit(amin)? k$/.test(h.alias) && p >= 0 && matchNutrient(segment.slice(p))?.key === 'vitamin_k2') return { key: 'vitamin_k2' };
  return h;
}

/** Menaquinone or MK-7 / MK-4, with OCR variants ("MK=7", "MK 7", "MK_7"). */
const MK = /menaquinone|\bmk\s*[-=_.:]?\s*[47]\b/i;
/** "Vitamin K", "Vitamin K3", "Vitamin K 2", "Vit K1". */
const VITAMIN_K = /\bvit(?:amin)?\.?\s*k(?:\s*\d)?\b/i;
/** The "† Daily Value (DV) not established" footnote, however OCR spells the start. */
const NOT_ESTABLISHED = /\bnot\s+estab/;

/**
 * Joins continuation lines onto the line above (for matching, never shown as
 * "Not recognized"): a line with no amount that starts with "(" or "from"
 * (OCR: "fom", "frorn"), or that closes a parenthesis it never opened
 * ("MK=7 from Chickpea)" whose "(" OCR lost).
 */
export function joinContinuations(lines: TextLine[]): TextLine[] {
  const out: TextLine[] = [];
  for (const line of lines) {
    const raw = line.text.replace(/\s+/g, ' ').trim();
    const prev = out[out.length - 1];
    if (raw && prev && isContinuation(raw)) {
      const conf = [prev.confidence, line.confidence].filter((c): c is number => c != null);
      out[out.length - 1] = { text: `${prev.text} ${raw}`, confidence: conf.length ? Math.min(...conf) : prev.confidence };
    } else if (raw) out.push({ text: raw, confidence: line.confidence });
  }
  return out;
}

function isContinuation(raw: string): boolean {
  const { text } = clean(raw);
  if (amountsIn(text).length > 0) return false;
  return /^\(/.test(text) || /^(from|fom|frorn|frm|frem)\b/i.test(text) || /^[^(]*\)/.test(text);
}

function row(key: string, a: Amount, source: string, low: boolean): ProposedRow {
  return { key, name: nutrientByKey(key)!.name, amount: a.value, unit: a.unit, note: '', source, lowConfidence: low };
}

function addNote(r: ProposedRow, a: Amount) {
  const t = a.text.replace(/\s+/g, ' ');
  r.note = r.note ? `${r.note}, ${t}` : `also ${t} on the label`;
}

/**
 * An unrecognized line turned into an "Other" row by the user: the name is
 * the text before the first amount, the amount/unit only if printed.
 */
export function otherRowFrom(line: string): { name: string; amount: number | null; unit: IngredientUnit } {
  const { text } = clean(line);
  const a = amountsIn(text)[0];
  const name = (a ? text.slice(0, a.start) : text).replace(/[():,;]+\s*$/, '').trim() || text;
  return { name, amount: a ? a.value : null, unit: a ? a.unit : 'other' };
}
