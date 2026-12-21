// Supplement barcode lookup (D67): DSLD mapping from recorded replies (Dec 17 2026),
// library first, offline, not found, several products for one UPC; barcode on items
// (migration to version 14, backup round-trip, supplements.csv).
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HealthDB, STORES, type SupplementItem } from '../db';
import { backupToJson, createBackup, migrateBackup, parseBackup, restoreRows } from '../backup/backup';
import { supplementsCsv } from '../backup/csv';
import { normalizeBarcode, type Barcode } from '../barcode/barcode';
import { perUnit } from '../labels/parseLabel';
import {
  dsldLabelUrl,
  dsldQueries,
  dsldRowKey,
  dsldSearchUrl,
  dsldUnit,
  lookupBarcode,
  mapDsldLabel,
  NOT_FOUND_TEXT,
  OFFLINE_TEXT,
  searchDsld,
  servingWordOf,
  UNREACHABLE_TEXT,
  upcMatches,
  type DsldLabel,
} from '../supplements/dsld';
import { saveItem, type ItemInput } from '../supplements/store';

const FIX = resolve(import.meta.dirname, 'fixtures/dsld');
const fixture = (name: string) => JSON.parse(readFileSync(resolve(FIX, name), 'utf8'));
const label = (id: string) => fixture(`label-${id}.json`) as DsldLabel;
const bc = (s: string): Barcode => {
  const r = normalizeBarcode(s);
  if (!r.ok) throw new Error(r.error);
  return r.barcode;
};

const KAGED = bc('8 52253 00782 0');
const COQ10 = bc('0 31604 02616 5');
const NONE = bc('0 12345 67890 5');

/** A fetch that answers from the recorded replies and records every URL. */
function recordedFetch(urls: string[] = []) {
  const routes: Record<string, string> = {
    [dsldSearchUrl('"8 52253 00782 0"')]: 'search-kaged.json',
    [dsldSearchUrl('"0 31604 02616 5"')]: 'search-coq10.json',
    [dsldSearchUrl('"0 12345 67890 5"')]: 'search-none.json',
    [dsldSearchUrl('012345678905')]: 'search-none-digits.json',
  };
  for (const id of ['298741', '248583', '179676', '255113', '63131']) routes[dsldLabelUrl(id)] = `label-${id}.json`;
  return async (url: string) => {
    urls.push(url);
    const file = routes[url];
    if (!file) return new Response('not recorded', { status: 404 });
    return new Response(readFileSync(resolve(FIX, file), 'utf8'), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

const item = (name: string, barcode: string | null): ItemInput => ({
  name,
  brand: 'Kaged',
  kind: 'supplement',
  strength: '',
  unit: 'capsule',
  startDate: '2026-12-17',
  stopDate: null,
  onHand: null,
  refillAlertDays: 7,
  notes: '',
  ingredients: [],
  taperAsked: null,
  barcode,
});

describe('DSLD units and names', () => {
  it('maps DSLD units to ours (only exact ones)', () => {
    expect(dsldUnit('mcg RAE')).toEqual({ unit: 'mcg', factor: 1 });
    expect(dsldUnit('mcg DFE')).toEqual({ unit: 'mcg DFE', factor: 1 });
    expect(dsldUnit('mg NE')).toEqual({ unit: 'mg', factor: 1 });
    expect(dsldUnit('Gram(s)')).toEqual({ unit: 'g', factor: 1 });
    expect(dsldUnit('Calorie(s)')).toEqual({ unit: 'kcal', factor: 1 });
    expect(dsldUnit('IU')).toEqual({ unit: 'IU', factor: 1 });
    expect(dsldUnit('Billion CFU')).toEqual({ unit: 'CFU', factor: 1e9 });
    expect(dsldUnit('NP')).toBeNull();
    expect(dsldUnit('%')).toBeNull();
  });

  it('serving words', () => {
    expect(servingWordOf('Capsule(s)', 2)).toBe('capsules');
    expect(servingWordOf('Softgel(s)', 1)).toBe('softgel');
    expect(servingWordOf('Gummy(ies)', 2)).toBe('gummies');
  });

  it('a row matches only when its name starts with the nutrient; blends and sub-parts never', () => {
    expect(dsldRowKey({ name: 'Boron Glycinate', category: 'mineral' })).toBe('boron');
    expect(dsldRowKey({ name: 'Trans Fat', category: 'fat' })).toBeNull();
    expect(dsldRowKey({ name: 'Calories from Fat', category: 'other' }, 'energy_kcal')).toBeNull();
    expect(dsldRowKey({ name: 'Aquamin F', category: 'blend', ingredientGroup: 'Proprietary Blend', forms: [{ name: 'Calcium' }] })).toBeNull();
    expect(dsldRowKey({ name: 'Ester-C', category: 'vitamin', ingredientGroup: 'Vitamin C' })).toBe('vitamin_c');
    expect(dsldRowKey({ name: 'Vitamin K', category: 'vitamin', forms: [{ name: 'Menaquinone-7' }] })).toBe('vitamin_k2');
    expect(dsldRowKey({ name: 'Vitamin K', category: 'vitamin', forms: [{ name: 'Phylloquinone' }] })).toBe('vitamin_k1');
  });
});

describe('DSLD mapping (recorded multivitamins)', () => {
  it('Kaged Multivitamin: 2 capsules, calories and carbs, RAE / NE / DFE units, blends not recognized', () => {
    const p = mapDsldLabel(label('298741'));
    expect(p).toMatchObject({ id: '298741', name: 'Multivitamin', brand: 'Kaged', upc: '8 52253 00782 0', servingCount: 2, servingWord: 'capsules', unitWord: 'capsule' });
    const row = (key: string) => p.parsed.rows.find((r) => r.key === key)!;
    expect(p.parsed.serving).toEqual({ count: 2, word: 'capsules' });
    // Per serving as on the label; the review divides per capsule.
    expect(row('energy_kcal')).toMatchObject({ amount: 5, unit: 'kcal' });
    expect(row('carbs')).toMatchObject({ amount: 1, unit: 'g' });
    expect(row('vitamin_a')).toMatchObject({ amount: 900, unit: 'mcg', note: 'mcg RAE on the label' });
    expect(row('niacin')).toMatchObject({ amount: 16, unit: 'mg' });
    expect(row('folate')).toMatchObject({ amount: 400, unit: 'mcg DFE' });
    expect(row('vitamin_k1')).toMatchObject({ amount: 120, unit: 'mcg' });
    expect(row('sodium')).toMatchObject({ amount: 10, unit: 'mg' });
    expect(perUnit(row('vitamin_a').amount, p.servingCount)).toBe(450);
    expect(perUnit(row('iron').amount, p.servingCount)).toBe(9);
    expect(perUnit(row('energy_kcal').amount, p.servingCount)).toBe(2.5);
    expect(p.parsed.rows).toHaveLength(24);
    // Proprietary blends (even "with calcium") and botanicals are never matched.
    expect(row('calcium')).toBeUndefined();
    expect(row('magnesium')).toBeUndefined();
    expect(p.parsed.unrecognized).toEqual(['Aquamin F 60 mg (Proprietary Blend)', 'Aquamin Mg 96 mg (Proprietary Blend)', 'ACTIValoe 100 mg']);
  });

  it('Pure Prescriptions Daily Multivitamin: IU kept as IU (never converted here), boron, unlisted ingredients', () => {
    const p = mapDsldLabel(label('248583'));
    const row = (key: string) => p.parsed.rows.find((r) => r.key === key)!;
    expect(p.servingCount).toBe(2);
    expect(row('vitamin_a')).toMatchObject({ amount: 7500, unit: 'IU' });
    expect(row('vitamin_d')).toMatchObject({ amount: 1000, unit: 'IU' });
    expect(row('vitamin_e')).toMatchObject({ amount: 100, unit: 'IU' });
    expect(row('vitamin_b12')).toMatchObject({ amount: 500, unit: 'mcg' });
    expect(row('folate')).toMatchObject({ amount: 400, unit: 'mcg' }); // plain mcg on this label: not DFE
    expect(row('boron')).toMatchObject({ amount: 2, unit: 'mg', note: '' });
    expect(perUnit(row('vitamin_d').amount, 2)).toBe(500);
    expect(p.parsed.unrecognized).toEqual(['Inositol 100 mg', 'Alpha Lipoic Acid 100 mg', 'Vanadium 100 mcg']);
  });

  it('fish oil: nested rows; "Calories from Fat", "Trans Fat 0 g" and amounts not on the label are not guessed', () => {
    const p = mapDsldLabel(label('63131'));
    expect(p.parsed.rows.map((r) => [r.key, r.amount, r.unit])).toEqual([
      ['energy_kcal', 15, 'kcal'],
      ['fat', 1.5, 'g'],
      ['cholesterol', 5, 'mg'],
    ]);
    expect(p.parsed.unrecognized).toContain('Calories from Fat 10 kcal');
    expect(p.parsed.unrecognized).toContain('Eicosapentaenoic Acid (no amount on the label)');
    expect(p.parsed.unrecognized.some((u) => u.startsWith('Trans Fat'))).toBe(false);
  });

  it('amounts for a different serving quantity are scaled to the label serving', () => {
    const p = mapDsldLabel({
      id: 1,
      servingSizes: [{ order: 1, minQuantity: 2, unit: 'Tablet(s)' }],
      ingredientRows: [{ name: 'Zinc', category: 'mineral', quantity: [{ servingSizeOrder: 1, servingSizeQuantity: 1, operator: '=', quantity: 15, unit: 'mg' }] }],
    });
    expect(p.parsed.rows[0]).toMatchObject({ key: 'zinc', amount: 30, unit: 'mg' });
  });
});

describe('finding a product by barcode', () => {
  it('UPC-A: the printed form as an exact phrase first, then the plain digits', () => {
    expect(dsldQueries(KAGED)).toEqual(['"8 52253 00782 0"', '852253007820']);
    expect(dsldQueries(bc('4006381333931'))).toEqual(['4006381333931']);
    expect(dsldSearchUrl('"8 52253 00782 0"')).toBe('https://api.ods.od.nih.gov/dsld/v9/search-filter?q=%228%2052253%2000782%200%22&size=10');
  });

  it('a label counts only when its own UPC is the scanned one', () => {
    expect(upcMatches('8 52253 00782 0', KAGED)).toBe(true);
    expect(upcMatches('0852253007820', KAGED)).toBe(true);
    expect(upcMatches('0 31604 02616 5', KAGED)).toBe(false);
    expect(upcMatches('', KAGED)).toBe(false);
  });

  it('one product', async () => {
    const urls: string[] = [];
    const products = await searchDsld(KAGED, recordedFetch(urls));
    expect(products.map((p) => p.name)).toEqual(['Multivitamin']);
    expect(urls).toEqual([dsldSearchUrl('"8 52253 00782 0"'), dsldLabelUrl('298741')]);
  });

  it('several products for one UPC: all returned (newest first) so the user picks', async () => {
    const products = await searchDsld(COQ10, recordedFetch());
    expect(products.map((p) => [p.id, p.entryDate])).toEqual([
      ['255113', '2021-08-23'],
      ['179676', '2018-07-25'],
    ]);
    expect(products.every((p) => p.name === 'CoQ10 200 mg' && p.brand === 'Nature Made')).toBe(true);
  });

  it('search hits whose UPC is different are dropped', async () => {
    const fetchFn = async (url: string) => {
      if (url.includes('search-filter')) return new Response(JSON.stringify({ hits: [{ _id: '248583' }] }));
      return new Response(JSON.stringify(label('248583')));
    };
    expect(await searchDsld(KAGED, fetchFn)).toEqual([]);
  });
});

describe('lookupBarcode: library first, then DSLD', () => {
  it('an item with the barcode is found without any network call (works offline)', async () => {
    const db = new HealthDB(`bc-${Math.random()}`);
    await saveItem(db, item('Kaged Multi', KAGED.code), null);
    const urls: string[] = [];
    const r = await lookupBarcode(db, bc('0852253007820'), { fetch: recordedFetch(urls), online: false });
    expect(r.kind).toBe('library');
    if (r.kind === 'library') expect(r.items.map((i) => i.name)).toEqual(['Kaged Multi']);
    expect(urls).toEqual([]);
  });

  it('not in the library → DSLD', async () => {
    const db = new HealthDB(`bc-${Math.random()}`);
    const r = await lookupBarcode(db, KAGED, { fetch: recordedFetch(), online: true });
    expect(r.kind).toBe('dsld');
  });

  it('skipLibrary looks DSLD up even when an item has the code', async () => {
    const db = new HealthDB(`bc-${Math.random()}`);
    await saveItem(db, item('Kaged Multi', KAGED.code), null);
    const r = await lookupBarcode(db, KAGED, { fetch: recordedFetch(), online: true, skipLibrary: true });
    expect(r.kind).toBe('dsld');
  });

  it('not found in DSLD (both searches tried) → the Scan label / Paste fallback', async () => {
    const db = new HealthDB(`bc-${Math.random()}`);
    const urls: string[] = [];
    expect(await lookupBarcode(db, NONE, { fetch: recordedFetch(urls), online: true })).toEqual({ kind: 'notFound' });
    expect(urls).toEqual([dsldSearchUrl('"0 12345 67890 5"'), dsldSearchUrl('012345678905')]);
    expect(NOT_FOUND_TEXT).toBe("Not in NIH's database. Try Scan label or Paste from label.");
  });

  it('offline and not in the library: no call, a clear message', async () => {
    const db = new HealthDB(`bc-${Math.random()}`);
    const urls: string[] = [];
    expect(await lookupBarcode(db, KAGED, { fetch: recordedFetch(urls), online: false })).toEqual({ kind: 'error', message: OFFLINE_TEXT, offline: true });
    expect(urls).toEqual([]);
  });

  it('network failure and server errors', async () => {
    const db = new HealthDB(`bc-${Math.random()}`);
    const down = async () => {
      throw new TypeError('Load failed');
    };
    expect(await lookupBarcode(db, KAGED, { fetch: down, online: true })).toEqual({ kind: 'error', message: UNREACHABLE_TEXT, offline: true });
    const r = await lookupBarcode(db, KAGED, { fetch: async () => new Response('', { status: 503 }), online: true });
    expect(r).toMatchObject({ kind: 'error', offline: false });
    if (r.kind === 'error') expect(r.message).toMatch(/503/);
  });
});

describe('barcode on supplement items (version 14)', () => {
  it('migration: a version-13 database gives existing items barcode null; the index works', async () => {
    const name = `v13-${Math.random()}`;
    const old = new Dexie(name);
    for (let v = 1; v <= 13; v++) old.version(v).stores(STORES[v]);
    const { barcode: _b, ...v13item } = item('Old item', null);
    await old.table('supplementItems').add({ ...v13item, source: 'manual', createdAt: 'x', updatedAt: 'x' });
    old.close();
    const db = new HealthDB(name);
    expect(db.verno).toBe(19);
    expect((await db.supplementItems.toArray())[0].barcode).toBeNull();
    await saveItem(db, item('New', KAGED.code), null);
    expect((await db.supplementItems.where('barcode').equals(KAGED.code).toArray()).map((i) => i.name)).toEqual(['New']);
  });

  it('backup round-trip keeps the barcode; an older backup restores with none', async () => {
    const db = new HealthDB(`bcb-${Math.random()}`);
    await saveItem(db, item('Kaged Multi', KAGED.code), null);
    const file = parseBackup(backupToJson(await createBackup(db)));
    expect(file.schemaVersion).toBe(19);
    const fresh = new HealthDB(`bcr-${Math.random()}`);
    await restoreRows(fresh, await migrateBackup(file), file.exportedAt);
    expect((await fresh.supplementItems.toArray())[0].barcode).toBe(KAGED.code);
    // A version-13 file (no barcode field) is migrated: barcode null.
    const { programs: _p, workoutSessions: _s, workoutSets: _w, testResults: _t, manualWorkouts: _m, linkDismissals: _l, savedMeals: _sm, ...v13Tables } = file.tables; // not in a real version-13 file
    const v13 = { ...file, schemaVersion: 13, tables: { ...v13Tables, supplementItems: (file.tables.supplementItems as unknown as SupplementItem[]).map(({ barcode: _x, ...i }) => i) } };
    const older = new HealthDB(`bco-${Math.random()}`);
    const parsed = parseBackup(JSON.stringify(v13));
    await restoreRows(older, await migrateBackup(parsed), parsed.exportedAt);
    expect((await older.supplementItems.toArray())[0].barcode).toBeNull();
  });

  it('supplements.csv has a barcode column', async () => {
    const db = new HealthDB(`bcc-${Math.random()}`);
    await saveItem(db, item('Kaged Multi', KAGED.code), null);
    const lines = supplementsCsv(await db.supplementItems.toArray(), []).replace(/^\uFEFF/, '').split('\r\n');
    expect(lines[0].endsWith(',notes,barcode')).toBe(true);
    expect(lines[1].endsWith(',852253007820')).toBe(true);
  });
});
