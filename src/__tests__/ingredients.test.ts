import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { DB_VERSION, HealthDB, STORES, type Ingredient, type SupplementItem } from '../db';
import { BACKUP_FORMAT, backupToJson, createBackup, migrateBackup, parseBackup, restoreRows, type BackupFile } from '../backup/backup';
import { supplementsCsv } from '../backup/csv';
import { saveItem, type ItemInput } from '../supplements/store';
import {
  BORON_WARNING,
  blankIngredientDraft,
  duplicatesOf,
  hasBoron,
  ingredientsCsvText,
  ingredientsFromDrafts,
  ingredientsLine,
  itemLabel,
  makeIngredient,
  matchNutrient,
  mergeIngredients,
  moveIngredient,
  NUTRIENTS,
  parseIngredientAmount,
  searchNutrients,
  toIngredientDraft,
} from '../supplements/ingredients';

const input = (extra: Partial<ItemInput> = {}): ItemInput => ({
  name: 'D3 + K2',
  brand: '',
  kind: 'supplement',
  strength: '',
  unit: 'softgel',
  startDate: '2026-12-01',
  stopDate: null,
  onHand: null,
  refillAlertDays: 7,
  notes: '',
  ingredients: [],
  ...extra,
});

const D3 = makeIngredient('vitamin_d', '', 5000, 'IU', 'i1');
const K2 = makeIngredient('vitamin_k2', '', 100, 'mcg', 'i2');

describe('nutrient list', () => {
  it('every listed nutrient has a unique stable key', () => {
    const keys = NUTRIENTS.map((n) => n.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain('vitamin_d');
    expect(NUTRIENTS).toHaveLength(41); // 31 vitamins, minerals and others + 10 macro keys (D59)
  });

  it('aliases match to keys', () => {
    const k = (s: string) => matchNutrient(s)?.key;
    expect(k('Vitamin D3 (as cholecalciferol)')).toBe('vitamin_d');
    expect(k('Cholecalciferol')).toBe('vitamin_d');
    expect(k('D3')).toBe('vitamin_d');
    expect(k('Vitamin K2 (as MK-7)')).toBe('vitamin_k2');
    expect(k('Menaquinone-7')).toBe('vitamin_k2');
    expect(k('MK7')).toBe('vitamin_k2');
    expect(k('Vitamin K1')).toBe('vitamin_k1');
    expect(k('Pyridoxine HCl')).toBe('vitamin_b6');
    expect(k('Vitamin B-12')).toBe('vitamin_b12');
    expect(k('Methylcobalamin')).toBe('vitamin_b12');
    expect(k('Cobalamin')).toBe('vitamin_b12');
    expect(k('Folic acid')).toBe('folate');
    expect(k('L-Methylfolate')).toBe('folate');
    expect(k('Pantothenic Acid (as calcium pantothenate)')).toBe('pantothenic_acid');
    expect(k('Calcium (as calcium carbonate)')).toBe('calcium');
    expect(k('Total Omega-3s')).toBe('omega_3');
    expect(k('Boron (as boron citrate)')).toBe('boron');
    expect(k('Multivitamin')).toBeUndefined();
    expect(k('Ashwagandha root extract')).toBeUndefined();
  });

  it('search finds names and aliases', () => {
    expect(searchNutrients('chol').map((n) => n.key)).toEqual(expect.arrayContaining(['vitamin_d', 'choline']));
    expect(searchNutrients('mk-7').map((n) => n.key)).toEqual(['vitamin_k2']);
    expect(searchNutrients('')).toHaveLength(NUTRIENTS.length);
  });
});

describe('ingredients per item', () => {
  it('add / edit / remove / reorder drafts; the key is stored; Other keeps its typed name', () => {
    let drafts = [toIngredientDraft(D3), toIngredientDraft(K2)];
    drafts = [...drafts, { ...blankIngredientDraft(), name: 'Ashwagandha', amount: '600', unit: 'mg' }];
    drafts = drafts.map((d, i) => (i === 0 ? { ...d, amount: '2,000' } : d)); // edit
    drafts = moveIngredient(drafts, 2, -1); // Ashwagandha up
    expect(drafts.map((d) => d.name)).toEqual(['Vitamin D', 'Ashwagandha', 'Vitamin K2']);
    expect(moveIngredient(drafts, 0, -1)).toBe(drafts); // can't move past the top
    drafts = drafts.filter((d) => d.name !== 'Vitamin K2'); // remove
    const list = ingredientsFromDrafts(drafts)!;
    expect(list).toEqual([
      { id: 'i1', key: 'vitamin_d', name: 'Vitamin D', amount: 2000, unit: 'IU' },
      { id: drafts[1].id, key: null, name: 'Ashwagandha', amount: 600, unit: 'mg' },
    ]);
  });

  it('incomplete rows block saving; zero rows is fine', () => {
    expect(ingredientsFromDrafts([])).toEqual([]);
    expect(ingredientsFromDrafts([blankIngredientDraft()])).toBeNull();
    expect(ingredientsFromDrafts([{ ...toIngredientDraft(D3), amount: '0' }])).toBeNull();
    expect(parseIngredientAmount('5,000')).toBe(5000);
    expect(parseIngredientAmount('1,5')).toBe(1.5);
    expect(parseIngredientAmount('.5')).toBe(0.5);
    expect(parseIngredientAmount('abc')).toBeNull();
  });

  it('boron warning', () => {
    expect(hasBoron([D3])).toBe(false);
    expect(hasBoron([D3, makeIngredient('boron', '', 3, 'mg')])).toBe(true);
    expect(hasBoron(undefined)).toBe(false);
    expect(BORON_WARNING).toBe('Contains boron — your plan says to avoid it (low SHBG).');
  });

  it('strength stays the label; with no strength the ingredients are the label', () => {
    expect(ingredientsLine([D3, K2])).toBe('D3 5,000 IU · K2 100 mcg');
    expect(itemLabel({ strength: '', ingredients: [D3, K2] })).toBe('D3 5,000 IU · K2 100 mcg');
    expect(itemLabel({ strength: '5,000 IU', ingredients: [D3, K2] })).toBe('5,000 IU');
    expect(itemLabel({ strength: '', ingredients: [] })).toBe('');
    expect(ingredientsLine([makeIngredient('vitamin_b12', '', 0.5, 'mg'), makeIngredient(null, 'Lactobacillus', 10e9, 'CFU')])).toBe(
      'B12 0.5 mg · Lactobacillus 10 billion CFU',
    );
  });

  it('merging reviewed rows: duplicates are found; replace swaps in place, keep both appends', () => {
    const incoming = [makeIngredient('vitamin_d', '', 1000, 'IU', 'n1'), makeIngredient('magnesium', '', 100, 'mg', 'n2')];
    expect(duplicatesOf([D3, K2], incoming).map((i) => i.key)).toEqual(['vitamin_d']);
    expect(mergeIngredients([D3, K2], incoming, 'replace')).toEqual([{ ...incoming[0], id: 'i1' }, K2, incoming[1]]);
    expect(mergeIngredients([D3, K2], incoming, 'both')).toEqual([D3, K2, ...incoming]);
    // Other rows match by name, ignoring case.
    expect(duplicatesOf([makeIngredient(null, 'Ashwagandha', 1, 'mg')], [makeIngredient(null, 'ashwagandha ', 2, 'mg')])).toHaveLength(1);
  });

  it('saved with the item, and edited', async () => {
    const db = new HealthDB(`ing-${Math.random()}`);
    const id = await saveItem(db, input({ ingredients: [D3, K2] }), null);
    expect((await db.supplementItems.get(id))!.ingredients).toEqual([D3, K2]);
    await saveItem(db, input({ ingredients: [K2] }), null, id);
    expect((await db.supplementItems.get(id))!.ingredients).toEqual([K2]);
  });
});

describe('migration to version 9', () => {
  it('existing items get ingredients: []', async () => {
    const name = `mig9-${Math.random()}`;
    const old = new Dexie(name);
    for (let v = 1; v <= 8; v++) old.version(v).stores(STORES[v]);
    await old.open();
    const { ingredients: _drop, ...v8item } = { ...input(), source: 'manual', createdAt: 'x', updatedAt: 'x' } as SupplementItem;
    await old.table('supplementItems').add(v8item);
    old.close();

    const db = new HealthDB(name);
    await db.open();
    expect(DB_VERSION).toBeGreaterThanOrEqual(9);
    expect(db.verno).toBe(DB_VERSION);
    const items = await db.supplementItems.toArray();
    expect(items).toHaveLength(1);
    expect(items[0].ingredients).toEqual([]);
    expect(items[0].name).toBe('D3 + K2');
  });
});

describe('backup and CSV', () => {
  it('round trip keeps ingredients', async () => {
    const db = new HealthDB(`bk9-${Math.random()}`);
    await saveItem(db, input({ ingredients: [D3, K2] }), null);
    const before = await db.supplementItems.toArray();
    const file = parseBackup(backupToJson(await createBackup(db)));
    const rows = await migrateBackup(file);
    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
    await restoreRows(db, rows, file.exportedAt);
    expect(await db.supplementItems.toArray()).toEqual(before);
  });

  it('an old (version 8) backup without ingredients restores them as []', async () => {
    const v8: BackupFile = {
      format: BACKUP_FORMAT,
      schemaVersion: 8,
      appVersion: '0.1.0',
      exportedAt: '2026-12-16T16:00:00.000Z',
      tables: {
        supplementItems: [{ id: 3, ...input(), ingredients: undefined, source: 'manual', createdAt: 'x', updatedAt: 'x' }],
      },
    };
    delete (v8.tables.supplementItems[0] as Record<string, unknown>).ingredients;
    const db = new HealthDB(`old9-${Math.random()}`);
    const file = parseBackup(JSON.stringify(v8));
    await restoreRows(db, await migrateBackup(file), file.exportedAt);
    const items = await db.supplementItems.toArray();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: 3, name: 'D3 + K2', ingredients: [] });
  });

  it('supplements.csv has an ingredients column', () => {
    const items: SupplementItem[] = [
      { ...input({ ingredients: [D3, K2, makeIngredient(null, 'Ashwagandha, KSM-66', 600, 'mg')] }), id: 1, source: 'manual', createdAt: '', updatedAt: '' },
      { ...input({ name: 'Plain' }), id: 2, source: 'manual', createdAt: '', updatedAt: '' },
    ];
    const lines = supplementsCsv(items, [], '2026-12-16').replace(/^﻿/, '').trimEnd().split('\r\n');
    expect(lines[0].split(',')[4]).toBe('ingredients');
    expect(lines[1]).toContain('"Vitamin D 5000 IU; Vitamin K2 100 mcg; Ashwagandha, KSM-66 600 mg"');
    expect(lines[2]).toBe('Plain,,Supplement,,,softgel,2026-12-01,,,7,No doses,,');
    expect(ingredientsCsvText([makeIngredient(null, 'Fiber blend', 2, 'other')] as Ingredient[])).toBe('Fiber blend 2');
  });
});
