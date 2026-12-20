// Database upgrades that move data (schema lives in db.ts).
import type { Transaction } from 'dexie';
import type { CaffeineEntry, Drink, DrinkPreset, FoodTarget, Target } from './db';
import { INITIAL_GOALS, INITIAL_GOALS_DATE } from './goals';
import { starterTags } from './checkins/checkins';
import { migrateFoodTargets } from './food/nutrientGoals';
import { canonicalBarcode } from './barcode/barcode';

/** The three example drinks version 4 seeded. */
export const OLD_SEED_NAMES = ['brewed coffee', 'espresso shot', 'energy drink'];
const OLD_SEED_NOTE = 'edit to match your label';

export const drinkKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * v4 → v5:
 * - Drinks library built from logged caffeine entries (values from each
 *   drink's latest entry). Old presets: the seeded examples are dropped unless
 *   they were logged; any other preset is kept. Entries point at the new ids.
 * - Water goal gets mode "ramp", step day Monday, and a fixed amount; a sleep
 *   goal is added. The bottle-size setting is removed.
 */
export async function migrateToV5(tx: Transaction): Promise<void> {
  const presets = (await tx.table('drinkPresets').toArray()) as DrinkPreset[];
  const entries = ((await tx.table('caffeineEntries').toArray()) as CaffeineEntry[]).sort(
    (a, b) => new Date(a.time).getTime() - new Date(b.time).getTime(),
  );
  const used = new Set(entries.map((e) => e.drinkId).filter((id) => id != null));

  const library = new Map<string, Drink>();
  for (const p of presets) {
    const isSeed = OLD_SEED_NAMES.includes(drinkKey(p.name)) || p.note === OLD_SEED_NOTE;
    if (isSeed && !used.has(p.id!)) continue;
    library.set(drinkKey(p.name), {
      key: drinkKey(p.name),
      name: p.name.trim(),
      mg: p.mg,
      oz: p.oz,
      countsAsWater: p.countsAsWater,
      lastUsedAt: '',
      uses: 0,
      source: 'manual',
    });
  }
  for (const e of entries) {
    const key = drinkKey(e.drinkName ?? '');
    if (!key) continue;
    const prev = library.get(key);
    library.set(key, {
      key,
      name: e.drinkName.trim(),
      mg: e.mg,
      oz: e.oz,
      countsAsWater: e.countsAsWater,
      lastUsedAt: e.time,
      uses: (prev?.uses ?? 0) + 1,
      source: 'manual',
    });
  }

  const drinks = tx.table('drinks');
  const ids = new Map<string, number>();
  for (const d of library.values()) ids.set(d.key, (await drinks.add(d)) as number);
  for (const e of entries) {
    const id = ids.get(drinkKey(e.drinkName ?? '')) ?? null;
    if (id !== e.drinkId) await tx.table('caffeineEntries').update(e.id!, { drinkId: id });
  }
  await tx.table('drinkPresets').clear();

  await tx
    .table('targets')
    .toCollection()
    .modify((t: Target & Record<string, unknown>) => {
      if (t.kind === 'water' && t.mode === undefined) {
        t.mode = 'ramp';
        t.stepDay = 1; // Monday, as before
        t.fixedOz = t.goalOz;
      }
    });
  if ((await tx.table('targets').where('kind').equals('sleep').count()) === 0)
    await tx.table('targets').add({ ...INITIAL_GOALS.sleep, startDate: INITIAL_GOALS_DATE });

  await tx.table('settings').delete('water.bottles');
  await tx.table('settings').delete('logging.seeded');
}

/** v5 → v6: new check-in and tag tables; the starter tags are added once. */
export async function migrateToV6(tx: Transaction): Promise<void> {
  const tags = tx.table('tags');
  for (const t of starterTags()) if (!(await tags.get(t.id))) await tags.add(t);
}

/** v6 → v7: new weights table; the weight goal gets its first version (defaults, filled in after the first weigh-in). */
export async function migrateToV7(tx: Transaction): Promise<void> {
  if ((await tx.table('targets').where('kind').equals('weight').count()) === 0)
    await tx.table('targets').add({ ...INITIAL_GOALS.weight, startDate: INITIAL_GOALS_DATE });
}

/** v8 → v9: ingredients per item (D47). Existing items get an empty list. */
export async function migrateToV9(tx: Transaction): Promise<void> {
  await tx
    .table('supplementItems')
    .toCollection()
    .modify((i: Record<string, unknown>) => {
      if (!Array.isArray(i.ingredients)) i.ingredients = [];
    });
}

/** v9 → v10: food library and logs (new empty tables); the food targets and eating window get their first versions. */
export async function migrateToV10(tx: Transaction): Promise<void> {
  for (const kind of ['food', 'eatingWindow'] as const)
    if ((await tx.table('targets').where('kind').equals(kind).count()) === 0)
      await tx.table('targets').add({ ...INITIAL_GOALS[kind], startDate: INITIAL_GOALS_DATE });
}

/**
 * v11 → v12 (D58): the food targets (carbs per meal, carbs per day, fiber) become
 * nutrient goals with the same start dates; the old rows are removed.
 */
export async function migrateToV12(tx: Transaction): Promise<void> {
  const targets = tx.table('targets');
  const food = (await targets.where('kind').equals('food').toArray()) as FoodTarget[];
  const goals = tx.table('nutrientGoals');
  if (food.length && (await goals.count()) === 0) {
    const createdAt = new Date().toISOString();
    for (const v of migrateFoodTargets(food)) await goals.add({ ...v, source: 'manual', createdAt });
  }
  await targets.where('kind').equals('food').delete();
}

/** v12 → v13 (D65): drinks can link to a food; caffeine and food entries can point at each other. Nothing is linked yet. */
export async function migrateToV13(tx: Transaction): Promise<void> {
  await tx
    .table('drinks')
    .toCollection()
    .modify((d: Record<string, unknown>) => {
      if (d.foodLink === undefined) d.foodLink = null;
    });
  await tx
    .table('caffeineEntries')
    .toCollection()
    .modify((c: Record<string, unknown>) => {
      if (c.foodLogId === undefined) c.foodLogId = null;
    });
  await tx
    .table('foodLogs')
    .toCollection()
    .modify((l: Record<string, unknown>) => {
      if (l.caffeineEntryId === undefined) l.caffeineEntryId = null;
    });
}

/** v13 → v14 (D66): supplement items can carry a barcode. Existing items have none. */
export async function migrateToV14(tx: Transaction): Promise<void> {
  await tx
    .table('supplementItems')
    .toCollection()
    .modify((i: Record<string, unknown>) => {
      if (i.barcode === undefined) i.barcode = null;
    });
}

/** v15 (D68): foods' barcodes indexed; USDA's gtinUpc ("0016000160583") rewritten in canonical form, unreadable → null. */
export async function migrateToV15(tx: Transaction): Promise<void> {
  await tx
    .table('foods')
    .toCollection()
    .modify((f: Record<string, unknown>) => {
      f.barcode = canonicalBarcode(f.barcode);
    });
}

