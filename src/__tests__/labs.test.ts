import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { DB_VERSION, HealthDB, STORES, type LabPanel, type LabResult, type SupplementItem, type Target } from '../db';
import { backupToJson, BACKUP_FORMAT, createBackup, hasManualData, migrateBackup, parseBackup, previewRows, restoreRows, type BackupFile } from '../backup/backup';
import { allCsvFiles, labsCsv } from '../backup/csv';
import { INITIAL_GOALS } from '../goals';
import { LAB_CSV_HEADER, parseCsv, parseLabCsv, planImport } from '../labs/import';
import {
  addMonths,
  changesBetweenDraws,
  changeSinceLast,
  changeText,
  DEFAULT_PREP_ITEMS,
  groupByCategory,
  isPrepDone,
  markerHistory,
  markerKey,
  nextDrawDate,
  parseRangeText,
  parseValue,
  position,
  prepCardShown,
  prepDue,
  referenceRange,
  resultStatus,
} from '../labs/labs';
import {
  applyImport,
  deletePanel,
  deleteResult,
  loadLabs,
  loadLabSettings,
  restorePanel,
  restoreResult,
  saveLabSettings,
  savePanel,
  saveResult,
  setPrepDone,
  setTracked,
  undoImport,
  undoSaveResult,
} from '../labs/store';
import { parseHash, hrefFor } from '../router';

// Tests run in America/Denver (vite.config.ts).
const H = LAB_CSV_HEADER.join(',');
const csv = (...rows: string[]) => [H, ...rows].join('\n');

const newDb = () => new HealthDB(`labs-${Math.random()}`);

async function importText(db: HealthDB, text: string) {
  const parsed = parseLabCsv(text);
  const plan = planImport(parsed, await loadLabs(db));
  return { plan, undo: await applyImport(db, plan) };
}

async function dumpLabs(db: HealthDB) {
  const strip = <T extends object>(rows: T[]) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !['id', 'createdAt', 'updatedAt', 'panelId', 'markerId'].includes(k))));
  const d = await loadLabs(db);
  return {
    markers: strip(d.markers).sort((a, b) => String(a.key).localeCompare(String(b.key))),
    panels: strip(d.panels).sort((a, b) => String(a.date).localeCompare(String(b.date))),
    results: d.results
      .map((r) => ({
        ...strip([r])[0],
        marker: d.markers.find((m) => m.id === r.markerId)!.key,
        panel: d.panels.find((p) => p.id === r.panelId)!.date,
      }))
      .sort((a, b) => `${a.panel}${a.marker}`.localeCompare(`${b.panel}${b.marker}`)),
  };
}

const result = (patch: Partial<LabResult>): LabResult => ({
  panelId: 1,
  markerId: 1,
  value: null,
  valueText: '',
  comparator: null,
  unit: '',
  refLow: null,
  refHigh: null,
  refText: '',
  optimalLow: null,
  optimalHigh: null,
  source: 'manual',
  createdAt: '',
  updatedAt: '',
  ...patch,
});

const withValue = (text: string, patch: Partial<LabResult> = {}) => result({ ...parseValue(text), ...patch });

describe('CSV reader', () => {
  it('quotes, commas and line breaks inside quotes, "" escapes, CRLF, BOM, blank lines', () => {
    const rows = parseCsv('\uFEFFa,"b, c","say ""hi"""\r\n\r\n1,"two\nlines",3\r\n,,\n4,5,6');
    expect(rows.map((r) => r.fields)).toEqual([
      ['a', 'b, c', 'say "hi"'],
      ['1', 'two\nlines', '3'],
      ['4', '5', '6'],
    ]);
    expect(rows.map((r) => r.line)).toEqual([1, 3, 6]);
  });
});

describe('lab CSV parser', () => {
  it('reads rows: numbers, comparators, text values, blanks, yes/no', () => {
    const p = parseLabCsv(
      csv(
        '2026-11-25,Quest,Dr. Lee,yes,Lipids,LDL-C,98,mg/dL,,,<100,,70,yes',
        '2026-11-25,Quest,,,"Inflammation, misc",hs-CRP,<0.5,mg/L,0,3,,,1,',
        '2026-11-25,Quest,,,Urine,Ketones,Negative,,,,Negative,,,no',
        '2026-11-25,Quest,,,CBC,Platelets,"1,234",x10E3/uL,150,450,150-450,,,',
      ),
    );
    expect(p.error).toBeNull();
    expect(p.bad).toEqual([]);
    expect(p.rows).toHaveLength(4);
    expect(p.rows[0]).toMatchObject({
      date: '2026-11-25',
      lab: 'Quest',
      orderedBy: 'Dr. Lee',
      fasting: true,
      category: 'Lipids',
      marker: 'LDL-C',
      value: { value: 98, valueText: '98', comparator: null },
      refLow: null,
      refHigh: 100, // filled from "<100"
      refText: '<100',
      optimalLow: null,
      optimalHigh: 70,
      tracked: true,
    });
    expect(p.rows[1]).toMatchObject({ category: 'Inflammation, misc', fasting: null, value: { value: 0.5, comparator: '<', valueText: '<0.5' }, refLow: 0, refHigh: 3, tracked: null });
    expect(p.rows[2]).toMatchObject({ value: { value: null, valueText: 'Negative', comparator: null }, tracked: false });
    expect(p.rows[3].value.value).toBe(1234);
  });

  it('reports bad rows with the reason and never guesses', () => {
    const p = parseLabCsv(
      csv(
        '11/25/2026,Quest,,,Lipids,LDL-C,98,mg/dL,,,,,,',
        '2026-02-30,Quest,,,Lipids,LDL-C,98,mg/dL,,,,,,',
        '2026-11-25,Quest,,,Lipids,,98,mg/dL,,,,,,',
        '2026-11-25,Quest,,,Lipids,HDL,,mg/dL,,,,,,',
        '2026-11-25,Quest,,,Lipids,HDL,45,mg/dL,abc,,,,,',
        '2026-11-25,Quest,,maybe,Lipids,HDL,45,mg/dL,,,,,,',
        '2026-11-25,Quest,,,Lipids,HDL,45,mg/dL,60,40,,,,',
        '2026-11-25,Quest,,,Lipids,HDL,45,mg/dL,,,,,,sure',
        '2026-11-25,Quest,,,Lipids,HDL,45,mg/dL,,,,,,',
        '2026-11-25,quest,,,Lipids,hdl,46,mg/dL,,,,,,',
      ),
    );
    expect(p.rows).toHaveLength(1);
    expect(p.bad.map((b) => [b.line, b.reason])).toEqual([
      [2, 'Date "11/25/2026" isn\'t YYYY-MM-DD.'],
      [3, 'Date "2026-02-30" isn\'t YYYY-MM-DD.'],
      [4, 'No marker name.'],
      [5, 'No value.'],
      [6, 'ref_low "abc" isn\'t a number.'],
      [7, 'fasting "maybe" should be yes, no or blank.'],
      [8, 'ref_low is above ref_high.'],
      [9, 'tracked "sure" should be yes, no or blank.'],
      [11, 'hdl is already on line 10 for this panel.'],
    ]);
    expect(p.bad[0].text).toContain('11/25/2026');
  });

  it('a missing or wrong header rejects the whole text', () => {
    expect(parseLabCsv('').error).toMatch(/empty/);
    expect(parseLabCsv('date,marker,value\n2026-11-25,LDL,98').error).toMatch(/Missing: lab, ordered_by/);
    // Column order and case don't matter; extra columns are ignored.
    const p = parseLabCsv(`extra,${[...LAB_CSV_HEADER].reverse().join(',').toUpperCase()}\nx,,,,,,,mg/dL,98,LDL-C,Lipids,,,Quest,2026-11-25`);
    expect(p.error).toBeNull();
    expect(p.rows[0]).toMatchObject({ marker: 'LDL-C', value: { value: 98 }, date: '2026-11-25', lab: 'Quest' });
  });
});

describe('import plan, apply, Undo', () => {
  const first = csv(
    '2026-05-20,Quest,Dr. Lee,yes,Lipids,LDL-C,120,mg/dL,,,<100,,,yes',
    '2026-05-20,Quest,,,Lipids,HDL-C,44,mg/dL,,,>39,,,',
    '2026-11-25,Quest,Dr. Lee,yes,Lipids,LDL-C,98,mg/dL,,,<100,,,yes',
    '2026-11-25,LabCorp,,no,Hormones,Total Testosterone,512,ng/dL,264,916,,500,900,yes',
  );

  it('groups rows into panels (same date + lab) and creates markers once', async () => {
    const db = newDb();
    const plan = planImport(parseLabCsv(first), await loadLabs(db));
    expect(plan.panels.map((p) => [p.date, p.lab, p.rows.length, p.existingId])).toEqual([
      ['2026-05-20', 'Quest', 2, null],
      ['2026-11-25', 'LabCorp', 1, null],
      ['2026-11-25', 'Quest', 1, null],
    ]);
    expect(plan.panels[0]).toMatchObject({ orderedBy: 'Dr. Lee', fasting: true });
    expect(plan.resultCount).toBe(4);
    expect(plan.newMarkers.map((m) => [m.key, m.tracked])).toEqual([
      ['ldl_c', true],
      ['hdl_c', false],
      ['total_testosterone', true],
    ]);
    expect(plan.replacements).toEqual([]);

    await applyImport(db, plan);
    const d = await loadLabs(db);
    expect(d.panels).toHaveLength(3);
    expect(d.markers.map((m) => [m.name, m.category, m.unit, m.sortOrder])).toEqual([
      ['LDL-C', 'Lipids', 'mg/dL', 1],
      ['HDL-C', 'Lipids', 'mg/dL', 2],
      ['Total Testosterone', 'Hormones', 'ng/dL', 3],
    ]);
    expect(d.results).toHaveLength(4);
    expect(d.panels.every((p) => p.source === 'import')).toBe(true);
  });

  it('matches existing markers by key or exact name; previews replacements; re-import replaces', async () => {
    const db = newDb();
    await importText(db, first);
    // "ldl c" has the same key as "LDL-C"; "hdl-c" matches by name (any case).
    const again = csv('2026-11-25,Quest,,,Lipids,ldl c,102,mg/dL,,,<100,,,', '2026-11-25,quest,,,Lipids,hdl-c,50,mg/dL,,,>39,,,');
    const plan = planImport(parseLabCsv(again), await loadLabs(db));
    expect(plan.newMarkers).toEqual([]);
    expect(plan.panels).toHaveLength(1);
    expect(plan.panels[0].existingId).not.toBeNull();
    expect(plan.replacements).toEqual([{ date: '2026-11-25', lab: 'Quest', marker: 'LDL-C', oldValue: '98', newValue: '102' }]);

    const before = await dumpLabs(db);
    const undo = await applyImport(db, plan);
    const d = await loadLabs(db);
    expect(d.markers).toHaveLength(3);
    expect(d.panels).toHaveLength(3);
    const ldl = d.markers.find((m) => m.key === 'ldl_c')!;
    const quest = d.panels.find((p) => p.date === '2026-11-25' && p.lab === 'Quest')!;
    expect(d.results.filter((r) => r.panelId === quest.id && r.markerId === ldl.id).map((r) => r.value)).toEqual([102]);
    expect(d.results).toHaveLength(5);

    await undoImport(db, undo);
    expect(await dumpLabs(db)).toEqual(before);
  });

  it('Undo of a first import removes everything it added', async () => {
    const db = newDb();
    const { undo } = await importText(db, first);
    await undoImport(db, undo);
    expect(await db.labMarkers.count()).toBe(0);
    expect(await db.labPanels.count()).toBe(0);
    expect(await db.labResults.count()).toBe(0);
  });

  it('the import is one transaction: a failure changes nothing', async () => {
    const db = newDb();
    await importText(db, first);
    const before = await dumpLabs(db);
    const plan = planImport(parseLabCsv(csv('2027-01-10,Quest,,,Lipids,LDL-C,90,mg/dL,,,,,,', '2027-01-10,Quest,,,Lipids,Brand New,1,x,,,,,,')), await loadLabs(db));
    // The panel and the new marker are written first; then storing a result fails.
    db.labResults.hook('creating', () => {
      throw new Error('boom');
    });
    await expect(applyImport(db, plan)).rejects.toThrow();
    expect(await dumpLabs(db)).toEqual(before);
  });
});

describe('status rules', () => {
  it('two-sided reference: bounds are inclusive', () => {
    const r = { refLow: 3.5, refHigh: 5, refText: '' };
    expect(resultStatus(withValue('3.5', r)).status).toBe('in');
    expect(resultStatus(withValue('5', r)).status).toBe('in');
    expect(resultStatus(withValue('3.4', r))).toEqual({ status: 'outside', side: 'below', approximate: false });
    expect(resultStatus(withValue('5.01', r))).toEqual({ status: 'outside', side: 'above', approximate: false });
  });

  it('one-sided printed ranges: < and > are exclusive, ≤ / <= and ≥ / >= inclusive', () => {
    expect(parseRangeText('<100')).toEqual({ low: null, high: { v: 100, inclusive: false } });
    expect(parseRangeText('≤1.0')).toEqual({ low: null, high: { v: 1, inclusive: true } });
    expect(parseRangeText('<= 1.0')).toEqual({ low: null, high: { v: 1, inclusive: true } });
    expect(parseRangeText('>39')).toEqual({ low: { v: 39, inclusive: false }, high: null });
    expect(parseRangeText('>= 30')).toEqual({ low: { v: 30, inclusive: true }, high: null });
    expect(parseRangeText('3.5 - 5.0')).toEqual({ low: { v: 3.5, inclusive: true }, high: { v: 5, inclusive: true } });
    expect(parseRangeText('Negative')).toBeNull();

    // refHigh stored, text says "<100": 100 is outside, 99.9 in.
    expect(resultStatus(withValue('100', { refHigh: 100, refText: '<100' })).status).toBe('outside');
    expect(resultStatus(withValue('99.9', { refHigh: 100, refText: '<100' })).status).toBe('in');
    // Only the text, no numbers stored.
    expect(resultStatus(withValue('100', { refText: '<100' })).status).toBe('outside');
    expect(resultStatus(withValue('1.0', { refHigh: 1, refText: '≤1.0' })).status).toBe('in');
    expect(resultStatus(withValue('1.01', { refHigh: 1, refText: '≤1.0' })).status).toBe('outside');
    expect(resultStatus(withValue('39', { refLow: 39, refText: '>39' }))).toMatchObject({ status: 'outside', side: 'below' });
    expect(resultStatus(withValue('40', { refLow: 39, refText: '>39' })).status).toBe('in');
    // One stored bound, no text: inclusive.
    expect(resultStatus(withValue('100', { refHigh: 100 })).status).toBe('in');
    expect(referenceRange({ refLow: null, refHigh: 100, refText: '' })).toEqual({ low: null, high: { v: 100, inclusive: true } });
  });

  it('optimal-only status: inside the reference, outside optimal', () => {
    const r = { refLow: 264, refHigh: 916, optimalLow: 500, optimalHigh: 900 };
    expect(resultStatus(withValue('450', r))).toEqual({ status: 'outsideOptimal', side: 'below', approximate: false });
    expect(resultStatus(withValue('500', r)).status).toBe('in');
    expect(resultStatus(withValue('200', r)).status).toBe('outside'); // reference wins
    expect(resultStatus(withValue('600', { optimalLow: 700 })).status).toBe('outsideOptimal');
    expect(resultStatus(withValue('600')).status).toBe('none');
  });

  it('comparator results compare conservatively and are approximate', () => {
    // "<0.5" with "≤1.0": every possible value is in range.
    expect(resultStatus(withValue('<0.5', { refHigh: 1, refText: '≤1.0' }))).toEqual({ status: 'in', side: null, approximate: true });
    // "<10" with 264–916: entirely below.
    expect(resultStatus(withValue('<10', { refLow: 264, refHigh: 916 }))).toEqual({ status: 'outside', side: 'below', approximate: true });
    // "<20" with 10–50: could be below 10 → flagged.
    expect(position(20, '<', { low: { v: 10, inclusive: true }, high: { v: 50, inclusive: true } })).toBe('below');
    // ">90" with ≥60: in. ">90" with ≤100: could be above → flagged.
    expect(resultStatus(withValue('>90', { refLow: 60 })).status).toBe('in');
    expect(resultStatus(withValue('>90', { refHigh: 100 }))).toMatchObject({ status: 'outside', side: 'above', approximate: true });
    // "<200" with "<100": could be over 100.
    expect(resultStatus(withValue('<200', { refText: '<100' }))).toMatchObject({ status: 'outside', side: 'above' });
  });

  it('text results: in range when they match the printed reference, else no status', () => {
    expect(resultStatus(withValue('Negative', { refText: 'negative' })).status).toBe('in');
    expect(resultStatus(withValue('Positive', { refText: 'Negative' })).status).toBe('none');
  });

  it('values and keys', () => {
    expect(parseValue('≥ 60')).toEqual({ value: 60, valueText: '≥ 60', comparator: '>' });
    expect(parseValue(' 5.2 ')).toEqual({ value: 5.2, valueText: '5.2', comparator: null });
    expect(parseValue('<neg')).toEqual({ value: null, valueText: '<neg', comparator: null });
    expect(markerKey('LDL-C')).toBe('ldl_c');
    expect(markerKey(' Vitamin D, 25-OH ')).toBe('vitamin_d_25_oh');
  });
});

describe('history', () => {
  const panels: LabPanel[] = ['2026-01-10', '2026-05-20', '2026-11-25'].map((date, i) => ({
    id: i + 1,
    date,
    lab: 'Quest',
    orderedBy: '',
    fasting: null,
    notes: '',
    source: 'import',
    createdAt: '',
    updatedAt: '',
  }));

  it('change since last test skips a panel missing the marker', () => {
    const results = [withValue('120', { panelId: 1, markerId: 7 }), withValue('5', { panelId: 2, markerId: 8 }), withValue('98', { panelId: 3, markerId: 7 })];
    const h = markerHistory(7, panels, results);
    expect(h.map((x) => x.panel.date)).toEqual(['2026-01-10', '2026-11-25']);
    const c = changeSinceLast(h)!;
    expect(c).toMatchObject({ delta: -22, direction: 'down', approximate: false });
    expect(c.previous.panel.date).toBe('2026-01-10');
    expect(changeText(c)).toBe('↓ 22');
    expect(changeSinceLast(h.slice(0, 1))).toBeNull();
    expect(changeSinceLast(markerHistory(7, panels, [results[0], withValue('<130', { panelId: 3, markerId: 7 })]))).toMatchObject({ delta: 10, direction: 'up', approximate: true });
  });

  it('"Changed between draws" from supplement start/stop dates and goal versions', () => {
    const item = (name: string, startDate: string, stopDate: string | null) => ({ name, startDate, stopDate }) as SupplementItem;
    const items = [
      item('Magnesium', '2026-01-10', null), // started the day of the first draw (after it) → counts
      item('Fish oil', '2025-06-01', '2026-03-01'),
      item('Creatine', '2026-05-20', null), // started the day of the second draw → between 2 and 3
      item('Old', '2024-01-01', null),
    ];
    const targets = [
      { ...INITIAL_GOALS.food, id: 1, startDate: '2025-12-15' } as Target, // first version: not a change
      { ...INITIAL_GOALS.food, id: 2, startDate: '2026-02-01', dayCarbsG: 120 } as Target,
      { ...INITIAL_GOALS.sleep, id: 3, startDate: '2026-12-01' } as Target, // after the last draw
    ];
    const b = changesBetweenDraws(panels, items, targets);
    expect(b.map((x) => [x.from.date, x.to.date, x.changes.map((c) => `${c.date} ${c.text}`)])).toEqual([
      [
        '2026-01-10',
        '2026-05-20',
        ['2026-01-10 Started Magnesium', '2026-02-01 Food goal: Carbs ≤ 50 g per meal and ≤ 120 g per day; fiber 35 g a day', '2026-03-01 Stopped Fish oil'],
      ],
      ['2026-05-20', '2026-11-25', ['2026-05-20 Started Creatine']],
    ]);
  });

  it('groups markers by category, Other last', () => {
    const m = (name: string, category: string, sortOrder: number) => ({ name, category, sortOrder }) as never;
    expect(groupByCategory([m('A', '', 1), m('B', 'Lipids', 2), m('C', 'Hormones', 3), m('D', 'Lipids', 0)]).map((g) => [g.category, g.markers.map((x: { name: string }) => x.name)])).toEqual([
      ['Lipids', ['D', 'B']],
      ['Hormones', ['C']],
      ['Other', ['A']],
    ]);
  });
});

describe('next labs and prep', () => {
  it('next draw defaults to the latest panel + 6 months (month-end safe); a set date wins', () => {
    expect(nextDrawDate(null, [])).toBeNull();
    expect(nextDrawDate(null, [{ date: '2026-05-20' }, { date: '2026-11-25' }])).toBe('2027-05-25');
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28');
    expect(addMonths('2027-08-31', 6)).toBe('2028-02-29');
    expect(nextDrawDate('2027-04-01', [{ date: '2026-11-25' }])).toBe('2027-04-01');
  });

  it('prep items due by lead time, cumulative, DST-safe', () => {
    // Daylight saving starts Sunday 2027-03-14 in Denver; the draw is the morning after.
    const draw = '2027-03-15';
    const ids = (today: string) => prepDue(DEFAULT_PREP_ITEMS, draw, today).map((i) => i.id);
    expect(prepCardShown(draw, '2027-02-28')).toBe(false); // 15 days out
    expect(ids('2027-02-28')).toEqual([]);
    expect(prepCardShown(draw, '2027-03-01')).toBe(true); // 14 days
    expect(ids('2027-03-01')).toEqual(['prep-creatine']);
    expect(ids('2027-03-11')).toEqual(['prep-creatine']); // 4 days
    expect(ids('2027-03-12')).toEqual(['prep-creatine', 'prep-multi']); // 72 h
    expect(ids('2027-03-14')).toEqual(['prep-creatine', 'prep-multi', 'prep-exercise', 'prep-intercourse']); // 24 h (the DST day)
    expect(ids('2027-03-15')).toHaveLength(DEFAULT_PREP_ITEMS.length); // morning of
    expect(prepCardShown(draw, '2027-03-16')).toBe(false);
    expect(ids('2027-03-16')).toEqual([]);
    expect(prepDue(DEFAULT_PREP_ITEMS, null, '2027-03-15')).toEqual([]);
  });

  it('settings: defaults until saved; checks are per draw date', async () => {
    const db = newDb();
    const s = await loadLabSettings(db);
    expect(s.nextDrawDate).toBeNull();
    expect(s.prepItems.map((i) => i.text)).toContain('Hold creatine and protein supplements');
    expect(s.prepItems).toHaveLength(9);
    await setPrepDone(db, 'prep-water', '2027-05-25', true);
    let after = await loadLabSettings(db);
    expect(isPrepDone(after.prepItems.find((i) => i.id === 'prep-water')!, '2027-05-25')).toBe(true);
    expect(isPrepDone(after.prepItems.find((i) => i.id === 'prep-water')!, '2027-06-01')).toBe(false); // new date → unchecked
    await saveLabSettings(db, { nextDrawDate: '2027-06-01' });
    after = await loadLabSettings(db);
    expect(after.nextDrawDate).toBe('2027-06-01');
    expect(after.prepItems).toHaveLength(9);
  });
});

describe('manual entry', () => {
  it('panel + results by hand: new markers, replace on the same marker, Undo, delete panel with Undo', async () => {
    const db = newDb();
    const panelId = await savePanel(db, null, { date: '2026-12-01', lab: 'Quest', orderedBy: '', fasting: true, notes: '' });
    const ranges = { unit: 'ng/mL', refLow: 30, refHigh: 100, refText: '', optimalLow: 50, optimalHigh: 80 };
    const a = await saveResult(db, panelId, null, { markerId: null, newMarker: { name: 'Vitamin D, 25-OH', category: 'Vitamins' }, valueText: '42', ...ranges });
    expect(a.newMarkerId).not.toBeNull();
    let d = await loadLabs(db);
    expect(d.markers[0]).toMatchObject({ name: 'Vitamin D, 25-OH', key: 'vitamin_d_25_oh', category: 'Vitamins', unit: 'ng/mL', tracked: false });
    expect(d.results[0]).toMatchObject({ value: 42, source: 'manual' });
    expect(resultStatus(d.results[0]).status).toBe('outsideOptimal');

    // Same marker typed again (another spelling) → replaces that result.
    const b = await saveResult(db, panelId, null, { markerId: null, newMarker: { name: 'vitamin d 25 oh', category: '' }, valueText: '55', ...ranges });
    expect(b.replaced?.value).toBe(42);
    d = await loadLabs(db);
    expect(d.markers).toHaveLength(1);
    expect(d.results.map((r) => r.value)).toEqual([55]);
    await undoSaveResult(db, b);
    expect((await loadLabs(db)).results.map((r) => r.value)).toEqual([42]);

    // Delete a result, Undo.
    d = await loadLabs(db);
    const row = await deleteResult(db, d.results[0].id!);
    expect(await db.labResults.count()).toBe(0);
    await restoreResult(db, row!);
    expect(await db.labResults.count()).toBe(1);

    await setTracked(db, d.markers[0].id!, true);
    expect((await db.labMarkers.get(d.markers[0].id!))!.tracked).toBe(true);

    const deleted = await deletePanel(db, panelId);
    expect(await db.labPanels.count()).toBe(0);
    expect(await db.labResults.count()).toBe(0);
    await restorePanel(db, deleted!);
    expect(await db.labPanels.count()).toBe(1);
    expect(await db.labResults.count()).toBe(1);

    // Undo of a result that made a new marker removes the marker too.
    const c = await saveResult(db, panelId, null, { markerId: null, newMarker: { name: 'Ferritin', category: 'Iron' }, valueText: '80', ...ranges });
    await undoSaveResult(db, c);
    expect((await loadLabs(db)).markers.map((m) => m.name)).toEqual(['Vitamin D, 25-OH']);
  });
});

describe('database version 11, backup and CSV', () => {
  const sample = csv(
    '2026-05-20,Quest,Dr. Lee,yes,Lipids,LDL-C,120,mg/dL,,,<100,,70,yes',
    '2026-05-20,Quest,Dr. Lee,yes,Inflammation,hs-CRP,<0.5,mg/L,,,≤1.0,,,',
    '2026-11-25,Quest,"Lee, Ann",,Lipids,LDL-C,98,mg/dL,,,<100,,70,yes',
    '2026-11-25,Quest,"Lee, Ann",,Urine,Ketones,Negative,,,,Negative,,,',
    '2026-11-25,LabCorp,,no,Hormones,Total Testosterone,512.5,ng/dL,264,916,,500,900,no',
  );

  it('an existing (version 10) database gets empty lab tables', async () => {
    const name = `v10-${Math.random()}`;
    const old = new Dexie(name);
    for (let v = 1; v <= 10; v++) old.version(v).stores(STORES[v]);
    await old.open();
    await old.table('weights').add({ date: '2026-12-01', lb: 190, time: 'x', source: 'manual', createdAt: 'x', updatedAt: 'x' });
    old.close();
    const db = new HealthDB(name);
    await db.open();
    expect(db.verno).toBe(DB_VERSION);
    expect(await db.labMarkers.count()).toBe(0);
    expect(await db.labPanels.count()).toBe(0);
    expect(await db.labResults.count()).toBe(0);
    expect(await db.weights.count()).toBe(1);
  });

  it('backup → restore keeps labs; preview counts them; reminder counts panels', async () => {
    const db = newDb();
    expect(await hasManualData(db)).toBe(false);
    await importText(db, sample);
    await saveLabSettings(db, { nextDrawDate: '2027-05-01' });
    expect(await hasManualData(db)).toBe(true);
    const before = await dumpLabs(db);
    const json = backupToJson(await createBackup(db));
    const fresh = newDb();
    const file = parseBackup(json);
    const rows = await migrateBackup(file);
    expect(previewRows(rows).filter((p) => p.table.startsWith('lab')).map((p) => [p.table, p.count])).toEqual([
      ['labPanels', 3],
      ['labResults', 5],
      ['labMarkers', 4],
      ['labSettings', 1],
    ]);
    await restoreRows(fresh, rows, file.exportedAt);
    expect(await dumpLabs(fresh)).toEqual(before);
    expect((await loadLabSettings(fresh)).nextDrawDate).toBe('2027-05-01');
  });

  it('an old backup (version 10) restores with no labs', async () => {
    const tables: Record<string, Record<string, unknown>[]> = {};
    for (let v = 1; v <= 10; v++) for (const t of Object.keys(STORES[v])) tables[t] = [];
    tables.weights = [{ id: 1, date: '2026-12-01', lb: 190, time: '2026-12-01T07:00:00-07:00', source: 'manual', createdAt: 'x', updatedAt: 'x' }];
    const old: BackupFile = { format: BACKUP_FORMAT, schemaVersion: 10, appVersion: 'old', exportedAt: '2026-12-02T00:00:00.000Z', tables };
    const db = newDb();
    await importText(db, sample);
    const file = parseBackup(JSON.stringify(old));
    await restoreRows(db, await migrateBackup(file), file.exportedAt);
    expect(await db.labPanels.count()).toBe(0);
    expect(await db.labMarkers.count()).toBe(0);
    expect(await db.labResults.count()).toBe(0);
    expect((await loadLabSettings(db)).prepItems).toHaveLength(9);
    expect(await db.weights.count()).toBe(1);
    expect(DB_VERSION).toBe(19);
  });

  it('labs.csv is in the import format and re-imports to the same data', async () => {
    const db = newDb();
    await importText(db, sample);
    const d = await loadLabs(db);
    const text = labsCsv(d.markers, d.panels, d.results);
    expect(text.split('\r\n')[0]).toBe('\uFEFF' + H);
    expect(text).toContain('2026-11-25,Quest,"Lee, Ann",,Lipids,LDL-C,98,mg/dL,,100,<100,,70,yes');
    expect(text).toContain('2026-05-20,Quest,Dr. Lee,yes,Inflammation,hs-CRP,<0.5,mg/L,,1,≤1.0,,,no');
    expect(allCsvFiles({ water: [], caffeine: [], sleep: [], daily: [], workouts: [], targets: [], labMarkers: d.markers, labPanels: d.panels, labResults: d.results }).map((f) => f.name)).toContain('labs.csv');

    const again = newDb();
    const { plan } = await importText(again, text);
    expect(plan.bad).toEqual([]);
    expect(await dumpLabs(again)).toEqual(await dumpLabs(db));
  });
});

describe('routes', () => {
  it('labs pages live in the Health tab', () => {
    for (const h of ['#/health/labs', '#/health/labs/marker/3', '#/health/labs/panels', '#/health/labs/panel/new', '#/health/labs/panel/4', '#/health/labs/import', '#/health/labs/next'])
      expect(hrefFor(parseHash(h))).toBe(h);
    expect(parseHash('#/labs')).toEqual({ tab: 'health', page: { name: 'labs' } });
    expect(parseHash('#/today/labs/next')).toEqual({ tab: 'today', page: { name: 'labNext' } });
  });
});
