// "Paste from Claude" (D88), pure: the "phred-food v1" text Claude writes in the
// planning chat → items to review. Nothing is guessed: a row with anything wrong
// is listed with every reason and can't be added; an unknown column is named on
// each row that has a value in it, and that value isn't counted.
// Dexie side: logClaudeItems in store.ts. Tested in claudefood.test.ts.
import type { Nutrients, Portion } from '../db';
import { parseCsv } from '../labs/import';
import { servingPortions } from './barcodeLookup';
import { amountText } from './food';
import { FOOD_NUTRIENTS, foodNutrient } from './nutrients';
import type { FoodData } from './usda';

export const CLAUDE_FOOD_VERSION = 'phred-food v1';
export const CLAUDE_SOURCE = 'Claude estimate' as const;
/** The columns that aren't nutrients. Only grams may be blank or left out. */
export const ITEM_COLUMNS = ['name', 'amount', 'unit', 'grams'] as const;
/** Every column Phred accepts, in order. */
export const CLAUDE_COLUMNS: string[] = [...ITEM_COLUMNS, ...FOOD_NUTRIENTS.map((n) => n.key)];

export interface ClaudeItem {
  line: number;
  name: string;
  amount: number;
  unit: string;
  /** Grams for the whole amount. */
  grams: number | null;
  /** For the whole amount, in Phred's units. */
  nutrients: Nutrients;
  /** Values that aren't counted (unknown columns). */
  notes: string[];
}

export interface BadItem {
  line: number;
  name: string;
  reasons: string[];
}

export interface ClaudeFoodParse {
  items: ClaudeItem[];
  bad: BadItem[];
  /** Header names Phred doesn't know. */
  unknownColumns: string[];
  /** Set when the text as a whole can't be read. */
  error: string | null;
}

const columnId = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, '_');
/** A nutrient column is Phred's key ("sat_fat") or Phred's own name for it ("Saturated fat"). Nothing looser. */
const KEY_BY_COLUMN = new Map(FOOD_NUTRIENTS.flatMap((n) => [[columnId(n.name), n.key], [n.key, n.key]] as [string, string][]));

/** "12", "0.5", ".5", "1,250". Not "~500", "12 g", "1,5" or "-3". */
function plainNumber(s: string): number | null {
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d*)?$|^\.\d+$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

const fail = (error: string): ClaudeFoodParse => ({ items: [], bad: [], unknownColumns: [], error });

export function parseClaudeFood(text: string): ClaudeFoodParse {
  // The ``` lines of a copied code block are blanked (line numbers stay right).
  const rows = parseCsv(text.replace(/^\uFEFF/, '').replace(/^[ \t]*```[^\r\n]*$/gm, ''));
  const first = (rows[0]?.fields ?? []).join(',').trim().toLowerCase().replace(/\s+/g, ' ');
  if (first !== CLAUDE_FOOD_VERSION) {
    const other = first.match(/^phred-food (v\S+)$/);
    return fail(
      other
        ? `This text is "phred-food ${other[1]}", but this app reads "${CLAUDE_FOOD_VERSION}".`
        : `This isn't Phred food text. The first line must be exactly "${CLAUDE_FOOD_VERSION}".`,
    );
  }
  if (!rows[1]) return fail('There is no header row under the first line.');

  const header = rows[1].fields.map((f) => f.trim());
  const columns = header.map((h) => {
    const id = columnId(h);
    return (ITEM_COLUMNS as readonly string[]).includes(id) ? id : (KEY_BY_COLUMN.get(id) ?? null);
  });
  const missing = ['name', 'amount', 'unit'].filter((c) => !columns.includes(c));
  if (missing.length) return fail(`The header row (line ${rows[1].line}) has no ${missing.map((m) => `"${m}"`).join(', ')} column.`);
  const twice = columns.find((c, i) => c != null && columns.indexOf(c) !== i);
  if (twice) return fail(`The header row has the "${twice}" column twice.`);
  if (rows.length < 3) return fail('There are no items under the header row.');

  const items: ClaudeItem[] = [];
  const bad: BadItem[] = [];
  for (const r of rows.slice(2)) {
    const cells = r.fields.map((f) => f.trim());
    const cell = (c: string) => cells[columns.indexOf(c)] ?? '';
    const name = cell('name').replace(/\s+/g, ' ');
    if (cells.length !== header.length) {
      // Its values may sit under the wrong columns, so none of them are read.
      const why = cells.length > header.length ? 'A name with a comma needs "quotes".' : 'Blank values still need their commas.';
      bad.push({ line: r.line, name, reasons: [`${cells.length} values for ${header.length} columns. ${why}`] });
      continue;
    }
    const reasons: string[] = [];
    if (!name) reasons.push('no name');
    const unit = cell('unit').replace(/\s+/g, ' ');
    if (!unit) reasons.push('no unit');
    const amount = plainNumber(cell('amount'));
    if (!cell('amount')) reasons.push('no amount');
    else if (!amount) reasons.push(`amount "${cell('amount')}" isn't a number above 0`);
    let grams: number | null = null;
    if (cell('grams')) {
      grams = plainNumber(cell('grams'));
      if (!grams) reasons.push(`grams "${cell('grams')}" isn't a number above 0`);
    }
    if (unit.toLowerCase() === 'g' && amount) {
      if (grams && Math.abs(grams - amount) > 0.5) reasons.push(`amount is ${amount} g but grams says ${grams}`);
      grams = amount;
    }

    const nutrients: Nutrients = {};
    const notes: string[] = [];
    columns.forEach((c, i) => {
      const v = cells[i];
      if (v === '' || (ITEM_COLUMNS as readonly string[]).includes(c ?? '')) return; // blank = unknown
      if (c == null) {
        notes.push(`${header[i] ? `Unknown column "${header[i]}"` : `Column ${i + 1} has no name`}: ${v} isn't counted`);
        return;
      }
      const n = plainNumber(v);
      if (n == null) reasons.push(`${c} "${v}" isn't a plain number (${foodNutrient(c)!.unit})`);
      else nutrients[c] = n;
    });
    if (!reasons.length && !Object.keys(nutrients).length) reasons.push('no nutrient values');
    if (reasons.length) bad.push({ line: r.line, name, reasons: [...reasons, ...notes] });
    else items.push({ line: r.line, name, amount: amount!, unit, grams, nutrients, notes });
  }
  return { items, bad, unknownColumns: header.filter((h, i) => h && columns[i] == null), error: null };
}

/**
 * An item as a library food: one serving = the amount Claude gave ("2 taco"), so its numbers stay
 * exact; one unit ("taco") and, with grams, g and oz can be picked too.
 */
export function claudeFood(item: ClaudeItem): FoodData {
  const whole = item.amount === 1 ? item.unit : amountText(item.amount, item.unit);
  const all: Portion[] = [
    { label: whole, grams: item.grams, servings: 1 },
    { label: item.unit, grams: item.grams != null ? item.grams / item.amount : null, servings: 1 / item.amount },
    ...servingPortions(whole, item.grams, null).slice(1),
  ];
  const label = (p: Portion) => p.label.toLowerCase();
  return {
    name: item.name,
    brand: null,
    kind: 'custom',
    fdcId: null,
    usdaDataType: null,
    basis: 'perServing',
    servingGrams: item.grams,
    nutrients: { ...item.nutrients },
    portions: all.filter((p, i) => all.findIndex((q) => label(q) === label(p)) === i),
    barcode: null,
    source: CLAUDE_SOURCE,
  };
}
