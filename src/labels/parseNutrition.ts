// US Nutrition Facts parser (D68): label text (on-device OCR or iPhone Live
// Text) → per-serving nutrient rows in food units, the serving size
// (household measure + grams / ml), servings per container, the nutrients
// printed only as %DV ("not converted", never guessed) and the lines it didn't
// recognize. Handles the 2016+ and older layouts, dual-column labels (the first
// column, per serving, is used), side-by-side rows, names and numbers on
// separate lines, and common OCR mix-ups (O/0, l/1, "g" read as "9").
// Pure; tested in nutritionlabel.test.ts.
import type { TextLine } from './parseLabel';
import { LOW_CONFIDENCE } from './parseLabel';
import { foodNutrient, type FoodUnit } from '../food/nutrients';

export interface NutritionRow {
  key: string;
  name: string;
  /** Per serving, in the key's food unit (converted from the label's unit when it differs). */
  amount: number;
  unit: FoodUnit;
  /** "also 24 g in the second column", "label says less than 1 g", "400 IU on the label". */
  note: string;
  /** The label text it came from. */
  source: string;
  /** OCR wasn't sure, a character was corrected, or the amount needs a look: shown amber. */
  low: boolean;
}

/** A nutrient on the label that can't be turned into an amount (only %DV, or an unconvertible unit). */
export interface NotConverted {
  key: string;
  name: string;
  /** "10% DV only", "5,000 IU (can't convert)". */
  reason: string;
  source: string;
}

export interface LabelServing {
  /** Household measure as printed: "2/3 cup", "1 bar", "2 Tbsp." (null when only a weight is printed). */
  household: string | null;
  grams: number | null;
  ml: number | null;
  low: boolean;
}

export interface ParsedNutrition {
  rows: NutritionRow[];
  notConverted: NotConverted[];
  serving: LabelServing | null;
  servingsPerContainer: number | null;
  /** Two amounts per row (per serving / per container, or as packaged / as prepared): the first was used. */
  dualColumn: boolean;
  unrecognized: string[];
}

// ---- names (anchored where a name starts; longest first, never inside another name)
type NameKey = string | '__ignore' | '__other';
const NAMES: [RegExp, NameKey][] = [
  [/calories\s+from\s+fat|fat\s+cal\.?/, '__ignore'],
  [/calories|calorie/, 'energy_kcal'],
  [/(?:poly|mono)\s?-?unsaturated\s+fat|omega[- ]?6/, '__other'],
  [/saturated\s+fat|sat\.?\s+fat/, 'sat_fat'],
  [/trans\s+fat/, 'trans_fat'],
  [/total\s+fat|fat/, 'fat'],
  [/cholesterol|cholest\.?/, 'cholesterol'],
  [/sodium/, 'sodium'],
  [/net\s+carb(?:ohydrate)?s?|(?:in)?soluble\s+fib(?:er|re)|sugar\s+alcohols?|other\s+carb(?:ohydrate)?s?|allulose|erythritol/, '__other'],
  [/total\s+carb(?:ohydrate)?s?\.?|total\s+carb\.|carbohydrates?|carbs/, 'carbs'],
  [/dietary\s+fib(?:er|re)|fib(?:er|re)/, 'fiber'],
  [/(?:incl(?:udes|\.)?\s+)?added\s+sugars?/, 'added_sugars'],
  [/total\s+sugars?|sugars?/, 'sugars'],
  [/protein/, 'protein'],
  [/vitamin\s+a|vit\.?\s+a/, 'vitamin_a'],
  [/vitamin\s+c|vit\.?\s+c/, 'vitamin_c'],
  [/vitamin\s+d[23]?|vit\.?\s+d/, 'vitamin_d'],
  [/vitamin\s+e|vit\.?\s+e/, 'vitamin_e'],
  [/vitamin\s+k1?|vit\.?\s+k/, 'vitamin_k1'],
  [/vitamin\s+k2/, 'vitamin_k2'],
  [/thiamine?|vitamin\s+b-?1/, 'thiamin'],
  [/riboflavin|vitamin\s+b-?2/, 'riboflavin'],
  [/niacin|vitamin\s+b-?3/, 'niacin'],
  [/pantothenic\s+acid|vitamin\s+b-?5/, 'pantothenic_acid'],
  [/vitamin\s+b-?6|vit\.?\s+b-?6/, 'vitamin_b6'],
  [/biotin/, 'biotin'],
  [/folate|folic\s+acid/, 'folate'],
  [/vitamin\s+b-?12|vit\.?\s+b-?12/, 'vitamin_b12'],
  [/choline/, 'choline'],
  [/calcium/, 'calcium'],
  [/iron/, 'iron'],
  [/magnesium/, 'magnesium'],
  [/zinc/, 'zinc'],
  [/selenium/, 'selenium'],
  [/copper/, 'copper'],
  [/manganese/, 'manganese'],
  [/chromium/, 'chromium'],
  [/iodine/, 'iodine'],
  [/molybdenum/, 'molybdenum'],
  [/potassium/, 'potassium'],
  [/caffeine/, 'caffeine'],
  [/phosphorus|chloride|lutein|lycopene|inositol/, '__other'],
];
const NAME_RES = NAMES.map(([re, key]) => ({ re: new RegExp(`(?<![a-z])(?:${re.source})(?![a-z])`, 'gi'), key }));

const MACRO_G = new Set(['fat', 'sat_fat', 'trans_fat', 'carbs', 'fiber', 'sugars', 'added_sugars', 'protein']);

// ---- furniture
const START = /^(nutrition|nutritional)\s*(facts|information)\b|^nutr[a-z ]{0,8}facts\b/i;
/** The footnote (and anything after): ignored until the next panel. Old labels' DV table would otherwise read as nutrients. */
const STOP =
  /^(the\s+%\s*daily\s+value|%\s*daily\s+values?\s*\(?dv\)?\s+tells|percent\s+daily\s+values?\s+are|your\s+daily\s+values?\s+may|calories:\s*2,?000|calories\s+2,?000\s+2,?500|calories\s+per\s+gram|ingredients\b|contains\b|allergen|distributed\s+by|manufactured\s+(by|for)|keep\s+refrigerated|best\s+(by|before))/i;
const IGNORE = [/^per\s+(serving|container|package)\b/i, /^%\s*(daily\s+value|dv)/i, /^daily\s+value/i, /^(as\s+packaged|as\s+prepared|prepared|unprepared)$/i, /^%?\s*dv\*?$/i, /^2,?000\s+calorie/i];

// ---- OCR clean-up
interface Cleaned {
  text: string;
  fixed: boolean;
}

/** O/o → 0 and l/I → 1 inside numbers (or alone right before a unit): "1Og" → "10g", "Omg" → "0mg". */
function fixDigits(s: string): Cleaned {
  let fixed = false;
  const text = s.replace(/(?<![A-Za-z0-9])([0-9OoIl][0-9OoIl,.]*)(?=\s*(?:mcg|mg|m9|mc9|g|iu|%)(?![a-z])|\s|$|\))/gi, (tok: string) => {
    const hasDigit = /\d/.test(tok);
    const alone = /^[Oo]$/.test(tok);
    if (!hasDigit && !alone) return tok;
    const out = tok.replace(/[Oo]/g, '0').replace(/[Il]/g, '1');
    if (out !== tok) fixed = true;
    return out;
  });
  return { text, fixed };
}

/** Unit spellings and OCR variants: "m9" → mg, "mc9"/"meg"/"µg" → mcg, "lU" → IU; "8g" → "8 g". */
function fixUnits(s: string): Cleaned {
  let fixed = false;
  let t = s.replace(/[µμ]g\b/g, 'mcg');
  t = t.replace(/(\d)\s*(mc9|meg|rncg|mcq|mog|mcg|ug)(?![a-z])/gi, (_m, d: string, u: string) => {
    if (!/^(mcg|ug)$/i.test(u)) fixed = true;
    return `${d} mcg`;
  });
  t = t.replace(/(\d)\s*(m9|rng|mq|rnq|mg)(?![a-z])/gi, (_m, d: string, u: string) => {
    if (u.toLowerCase() !== 'mg') fixed = true;
    return `${d} mg`;
  });
  t = t.replace(/(\d)\s*([1lI]U|I\.U\.|iu)(?![a-z])/g, (_m, d: string, u: string) => {
    if (!/^(IU|iu|I\.U\.)$/.test(u)) fixed = true;
    return `${d} IU`;
  });
  t = t.replace(/(\d)\s*(g|grams?|gm)(?![a-z])/gi, '$1 g');
  t = t.replace(/(\d)\s*(ml|mL)(?![a-z])/g, '$1 ml');
  t = t.replace(/\bmcg\s+(dfe|rae)\b/gi, (_m, q: string) => `mcg ${q.toUpperCase()}`);
  // "less than 1 g" → "<1 g".
  t = t.replace(/\bless\s+than\s+(?=\d)/gi, '<');
  return { text: t, fixed };
}

function clean(raw: string): Cleaned {
  const a = raw
    .replace(/\t/g, ' ')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[•·|*†‡]/g, ' ');
  const d = fixDigits(a);
  const u = fixUnits(d.text);
  const text = u.text
    .replace(/\s+/g, ' ')
    .trim()
    // "Amount Per Serving Calories 230" → "Calories 230".
    .replace(/^amount\s*(\/|per)\s*serving\s*/i, '')
    // "Includes 10 g Added Sugars" (or OCR's "109") → "Added Sugars 10 g".
    .replace(/\bincl(?:udes|\.)?\s+(<?\s*\d[\d,]*(?:\.\d+)?(?:\s*g)?)\s+(added\s+sugars?)/i, '$2 $1');
  return { text, fixed: d.fixed || u.fixed };
}

// ---- amounts
type LabelUnit = 'g' | 'mg' | 'mcg' | 'IU' | 'mcg DFE' | 'mcg RAE' | 'kcal' | null;

interface Token {
  value: number;
  unit: LabelUnit;
  /** Followed by "%": a Daily Value, not an amount. */
  dv: boolean;
  lessThan: boolean;
  text: string;
}

const TOKEN = /(<\s*)?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(%|mcg DFE|mcg RAE|mcg|mg|g|IU|kcal|cal)?(?![a-z0-9])/gi;

function tokens(s: string): Token[] {
  const out: Token[] = [];
  for (const m of s.matchAll(TOKEN)) {
    const value = Number(`${m[2].replace(/,/g, '')}${m[3] ? `.${m[3]}` : ''}`);
    if (!Number.isFinite(value)) continue;
    const u = m[4]?.toLowerCase();
    const unit: LabelUnit =
      u == null || u === '%'
        ? null
        : u === 'mcg dfe'
          ? 'mcg DFE'
          : u === 'mcg rae'
            ? 'mcg RAE'
            : u === 'iu'
              ? 'IU'
              : u === 'cal' || u === 'kcal'
                ? 'kcal'
                : (u as LabelUnit);
    out.push({ value, unit, dv: u === '%', lessThan: !!m[1], text: m[0].trim() });
  }
  return out;
}

/** A label amount → the key's food unit, or why it can't be. */
function convert(key: string, value: number, unit: LabelUnit): { amount: number; note: string } | { reason: string } {
  const to = foodNutrient(key)!.unit;
  const MASS: Record<string, number> = { g: 1, mg: 1e-3, mcg: 1e-6 };
  if (unit === 'kcal') return to === 'kcal' ? { amount: value, note: '' } : { reason: `${value} kcal` };
  if (unit === 'IU') {
    if (key === 'vitamin_d') return { amount: value / 40, note: `${fmt(value)} IU on the label` };
    return { reason: `${fmt(value)} IU (can't convert)` };
  }
  if (unit === 'mcg DFE') return key === 'folate' ? { amount: value, note: '' } : { amount: value, note: '' };
  if (key === 'folate' && unit != null) return { reason: `${fmt(value)} ${unit} (not DFE)` };
  const u = unit === 'mcg RAE' ? 'mcg' : unit;
  if (u == null || to === 'kcal') return { amount: value, note: '' };
  return { amount: (value * MASS[u]) / MASS[to], note: u === to ? '' : `${fmt(value)} ${unit} on the label` };
}

const fmt = (n: number) => String(Math.round(n * 1000) / 1000);

// ---- serving size
/** "Serving size 2/3 cup (55g)" → household "2/3 cup", 55 g. "(559)": "g" read as 9 → 55 g, flagged. */
export function parseServingSize(text: string): LabelServing | null {
  const m = /^serv(?:ing)?\.?\s*size\s*:?\s*(.*)$/i.exec(text.trim());
  const body = (m ? m[1] : text).trim();
  if (!body) return null;
  let low = false;
  let grams: number | null = null;
  let ml: number | null = null;
  let household = body;
  const paren = /\(([^)]*\d[^)]*)\)?/.exec(body) ?? /\(([^)]*)\)?\s*$/.exec(body);
  const weightPart = paren ? paren[1] : body;
  const g = /(\d+(?:\.\d+)?)\s*g\b/i.exec(weightPart);
  const mlm = /(\d+(?:\.\d+)?)\s*ml\b/i.exec(weightPart);
  if (g) grams = Number(g[1]);
  if (mlm) ml = Number(mlm[1]);
  if (!g && !mlm && paren) {
    const nine = /^\s*(\d+)9\s*$/.exec(paren[1]);
    if (nine) {
      grams = Number(nine[1]);
      low = true;
    }
  }
  if (paren) household = body.slice(0, paren.index).trim();
  else if (grams != null || ml != null) household = body.replace(/(\d+(?:\.\d+)?)\s*(g|ml)\b.*/i, '').trim();
  return { household: household || null, grams, ml, low };
}

/** "8 servings per container", "Servings Per Container about 2.5", "About 8 servings". */
export function parseServingsPer(text: string): number | null {
  const a = /(\d+(?:\.\d+)?)\s+servings?\s+per/i.exec(text);
  const b = /servings?\s+per\s+(?:container|package|bottle|can|box)\s*:?\s*(?:about|approx\.?|abt\.?)?\s*(\d+(?:\.\d+)?)/i.exec(text);
  const c = /\bservings\s*:?\s*(?:about\s*)?(\d+(?:\.\d+)?)\s*$/i.exec(text); // "Servings 6" (side-by-side layout)
  const v = a ? Number(a[1]) : b ? Number(b[1]) : c ? Number(c[1]) : null;
  return v != null && v > 0 ? v : null;
}

// ---- the parser
interface Pending {
  key: string;
  raw: string;
  low: boolean;
}

export function parseNutritionLabel(input: string | TextLine[]): ParsedNutrition {
  const lines: TextLine[] = typeof input === 'string' ? input.split(/\r\n|\r|\n/).map((text) => ({ text })) : input;
  const rows: NutritionRow[] = [];
  const notConverted: NotConverted[] = [];
  const unrecognized: string[] = [];
  let serving: LabelServing | null = null;
  let servingsPerContainer: number | null = null;
  let dualColumn = false;
  let stopped = false;
  let waitingServing = false;
  const queue: Pending[] = [];
  const have = (key: string) => rows.some((r) => r.key === key) || notConverted.some((n) => n.key === key);

  /** Puts a nutrient's amount tokens into a row (or "not converted"). Returns false when nothing could be read. */
  const take = (key: string, toks: Token[], raw: string, low: boolean, bareOk: boolean): boolean => {
    const name = foodNutrient(key)!.name;
    const amounts = toks.filter((t) => !t.dv);
    const dvs = toks.filter((t) => t.dv);
    if (have(key)) {
      unrecognized.push(raw); // the same nutrient again (a second panel or column read on its own)
      return true;
    }
    if (amounts.length === 0) {
      if (dvs.length && !MACRO_G.has(key) && key !== 'energy_kcal') {
        notConverted.push({ key, name, reason: `${fmt(dvs[0].value)}% DV only`, source: raw });
        return true;
      }
      return false;
    }
    let first = amounts[0];
    let flagged = low;
    let note = '';
    // A number with no unit: calories need none; for grams nutrients a trailing "9" is usually an OCR'd "g".
    if (first.unit == null) {
      if (key === 'energy_kcal') first = { ...first, unit: 'kcal' };
      else if (!bareOk) return false;
      else {
        const unit = foodNutrient(key)!.unit;
        const s = first.text.replace(/^<\s*/, '');
        if (unit === 'g' && /^\d+9$/.test(s) && !s.includes('.')) {
          first = { ...first, value: Number(s.slice(0, -1)), unit: 'g' };
          note = `read “${s}” as ${first.value} g`;
        } else {
          first = { ...first, unit: unit as LabelUnit };
          note = 'no unit printed';
        }
        flagged = true;
      }
    }
    if (key === 'energy_kcal' && first.unit !== 'kcal') return false;
    const c = convert(key, first.value, first.unit);
    if ('reason' in c) {
      notConverted.push({ key, name, reason: c.reason, source: raw });
      return true;
    }
    const others = (key === 'folate' && /\(/.test(raw) ? [] : amounts.slice(1));
    if (others.length) {
      dualColumn = true;
      note = [note, `also ${others.map((t) => t.text).join(', ')} in the next column`].filter(Boolean).join('; ');
    }
    if (first.lessThan) {
      note = [note, `label says less than ${fmt(first.value)} ${first.unit}`].filter(Boolean).join('; ');
      flagged = true;
    }
    if (c.note) note = [c.note, note].filter(Boolean).join('; ');
    rows.push({ key, name, amount: Math.round(c.amount * 1000) / 1000, unit: foodNutrient(key)!.unit, note, source: raw, low: flagged });
    return true;
  };

  const flushQueue = () => {
    for (const p of queue) if (!have(p.key)) unrecognized.push(p.raw);
    queue.length = 0;
  };

  for (const line of lines) {
    const raw = line.text.replace(/\s+/g, ' ').trim();
    if (!raw) continue;
    const cleaned = clean(raw);
    let text = cleaned.text;
    const fixed = cleaned.fixed;
    if (!text) continue;
    const low = fixed || (line.confidence != null && line.confidence < LOW_CONFIDENCE);
    const head = START.exec(text);
    if (head) {
      stopped = false;
      // "Nutrition Facts Serv. Size 1 bar (40g) Servings 6": read what follows the title.
      const after = text.slice(head[0].length).trim();
      if (!after) continue;
      text = after;
    }
    if (stopped) continue;
    if (STOP.test(text)) {
      flushQueue();
      stopped = true;
      continue;
    }

    // Serving size and servings per container (either order, maybe on one line).
    const per = parseServingsPer(text);
    if (per != null) servingsPerContainer ??= per;
    const ss = /serv(?:ing)?\.?\s*size\b/i.exec(text);
    if (ss) {
      const s = parseServingSize(text.slice(ss.index));
      if (s && (s.household || s.grams || s.ml)) serving ??= s;
      else waitingServing = serving == null;
      continue;
    }
    if (per != null) continue;
    if (waitingServing) {
      waitingServing = false;
      const s = parseServingSize(text);
      if (s && (s.grams != null || s.ml != null)) {
        serving = s;
        continue;
      }
    }
    if (/\bper\s+(container|package)\b|\bas\s+prepared\b/i.test(text) && segments(text).length === 0) {
      dualColumn = true; // the header of a two-column label
      continue;
    }
    if (IGNORE.some((re) => re.test(text))) continue;

    const segs = segments(text);
    if (segs.length === 0) {
      const toks = tokens(text);
      const amounts = toks.filter((t) => !t.dv);
      if (toks.length && !/[a-z]{3,}/i.test(text.replace(/\b(mcg|mg|iu|kcal|dfe|rae|cal)\b/gi, ''))) {
        // Numbers only: the amount of a name read on its own line, or a DV / second column.
        if (queue.length) {
          const p = queue[0];
          if (take(p.key, toks, `${p.raw} ${raw}`, low || p.low, true)) queue.shift();
          continue;
        }
        const last = rows[rows.length - 1];
        if (amounts.length && last) {
          dualColumn = true;
          const extra = `also ${amounts.map((t) => t.text).join(', ')} in the next column`;
          last.note = last.note ? `${last.note}; ${extra}` : extra;
        }
        continue;
      }
      if (/[a-z]{3,}/i.test(text)) unrecognized.push(raw);
      continue;
    }

    // Text before the first name that isn't furniture.
    const lead = text.slice(0, segs[0].start).trim();
    if (/[a-z]{3,}/i.test(lead)) unrecognized.push(raw);
    for (const seg of segs) {
      if (seg.key === '__ignore') continue;
      if (seg.key === '__other') {
        unrecognized.push(segs.length === 1 ? raw : seg.text);
        continue;
      }
      const toks = tokens(seg.rest);
      if (toks.length === 0) {
        if (!have(seg.key)) queue.push({ key: seg.key, raw: segs.length === 1 ? raw : seg.text, low });
        continue;
      }
      if (!take(seg.key, toks, segs.length === 1 ? raw : seg.text, low, true)) unrecognized.push(segs.length === 1 ? raw : seg.text);
    }
  }
  flushQueue();
  return { rows, notConverted, serving, servingsPerContainer, dualColumn, unrecognized };
}

interface Segment {
  key: NameKey;
  start: number;
  /** The text after the name, up to the next name. */
  rest: string;
  text: string;
}

/**
 * The nutrient names on a line, in order, each with the text after it ("Total
 * Fat 8g 10% Total Carb. 37g 13%" → two). Names inside parentheses ("(240 mcg
 * folic acid)") don't count; a longer name wins over one inside it.
 */
function segments(text: string): Segment[] {
  const t = text;
  const masked = t.replace(/\([^)]*\)?/g, (m) => ' '.repeat(m.length));
  const found: { key: NameKey; start: number; end: number }[] = [];
  for (const { re, key } of NAME_RES) {
    re.lastIndex = 0;
    for (const m of masked.matchAll(re)) found.push({ key, start: m.index!, end: m.index! + m[0].length });
  }
  found.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const picked: typeof found = [];
  for (const f of found) if (!picked.some((p) => f.start < p.end && p.start < f.end)) picked.push(f);
  picked.sort((a, b) => a.start - b.start);
  return picked.map((p, i) => {
    const restEnd = i + 1 < picked.length ? picked[i + 1].start : t.length;
    return { key: p.key, start: p.start, rest: t.slice(p.end, restEnd), text: t.slice(p.start, restEnd).trim() };
  });
}
