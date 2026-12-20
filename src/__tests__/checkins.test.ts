import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { DB_VERSION, HealthDB, STORES, type CaffeineEntry, type CaffeineTarget, type Checkin, type Tag } from '../db';
import { BACKUP_FORMAT, backupToJson, createBackup, migrateBackup, parseBackup, previewRows, restoreRows, type BackupFile } from '../backup/backup';
import { allCsvFiles, checkinsCsv } from '../backup/csv';
import { checkinDateFor, gratefulPreview, hadLateCaffeine, LATE_CAFFEINE_TAG, promptDue, STARTER_TAGS, summaryText } from '../checkins/checkins';
import { addTag, getCheckin, listTags, renameTag, saveCheckin, setTagHidden } from '../checkins/store';
import { INITIAL_GOALS, type Goals } from '../goals';
import { checkinAdjustment, computeReadiness, type ReadinessInputs } from '../readiness';

// Tests run in America/Denver (vite.config.ts).

// ---- Readiness v1.1
const FULL: ReadinessInputs = { hrv: { avg: 38, baseline: 38, low: 33, high: 43 }, rhr: { today: 60, usual: 60 }, asleepMin: 450 };
// Watch score for FULL: 0.4·70 + 0.35·85 + 0.25·100 = 82.75 → 83.

describe('readiness v1.1: morning check-in adjustment', () => {
  it('no check-in: the v1 watch score, unchanged', () => {
    const r = computeReadiness(FULL, 450);
    expect(r.enough && [r.score, r.watch, r.checkin]).toEqual([83, 83, null]);
    expect(computeReadiness(FULL, 450, null)).toEqual(r);
  });

  it('all items: avg of Rested, Energy, Mood, 6 − Soreness', () => {
    // 5, 5, 4, (6 − 1) = 5 → avg 4.75 → (1.75 × 5) = 8.75 → +9
    expect(checkinAdjustment({ rested: 5, energy: 5, mood: 4, soreness: 1 })).toMatchObject({ avg: 4.75, adjustment: 9 });
    const r = computeReadiness(FULL, 450, { rested: 5, energy: 5, mood: 4, soreness: 1 });
    expect(r.enough && [r.watch, r.checkin, r.score, r.label]).toEqual([83, 9, 92, 'Ready']);
  });

  it('partial items: only answered items count', () => {
    expect(checkinAdjustment({ rested: 2, energy: null, mood: 4 })).toMatchObject({ avg: 3, adjustment: 0 });
    expect(checkinAdjustment({ energy: 1 })).toMatchObject({ avg: 1, adjustment: -10 });
    expect(checkinAdjustment({ rested: 4, energy: 3 })).toMatchObject({ avg: 3.5, adjustment: 3 }); // 2.5 → 3
    expect(checkinAdjustment({ rested: 2, energy: 3 })).toMatchObject({ avg: 2.5, adjustment: -3 }); // −2.5 → −3
  });

  it('soreness counts the other way round', () => {
    expect(checkinAdjustment({ soreness: 1 })!.adjustment).toBe(10); // none → 5
    expect(checkinAdjustment({ soreness: 5 })!.adjustment).toBe(-10); // very sore → 1
    expect(checkinAdjustment({ soreness: 3 })!.adjustment).toBe(0);
  });

  it('capped at ±10', () => {
    expect(checkinAdjustment({ rested: 5, energy: 5, mood: 5, soreness: 1 })!.adjustment).toBe(10);
    expect(checkinAdjustment({ rested: 1, energy: 1, mood: 1, soreness: 5 })!.adjustment).toBe(-10);
  });

  it('final score clamped to 0–100, label from the final score', () => {
    const top = computeReadiness({ hrv: { avg: 50, baseline: 38, low: 33, high: 43 }, rhr: { today: 50, usual: 60 }, asleepMin: 600 }, 450, {
      rested: 5,
      energy: 5,
    });
    expect(top.enough && [top.watch, top.score]).toEqual([100, 100]);
    const bottom = computeReadiness({ hrv: { avg: 20, baseline: 38, low: 33, high: 43 }, rhr: { today: 75, usual: 60 }, asleepMin: null }, 450, {
      energy: 1,
    });
    expect(bottom.enough && [bottom.watch, bottom.score]).toEqual([0, 0]);
    // 71 Ready − 5 → 66 Moderate
    const r = computeReadiness({ hrv: { avg: 38, baseline: 38, low: 33, high: 43 }, rhr: null, asleepMin: 330 }, 450, { energy: 2 });
    expect(r.enough && [r.watch, r.checkin, r.score, r.label]).toEqual([71, -5, 66, 'Moderate']);
  });

  it('nothing answered: no adjustment', () => {
    expect(checkinAdjustment({ rested: null, energy: null })).toBeNull();
    expect(checkinAdjustment({})).toBeNull();
    const r = computeReadiness(FULL, 450, { rested: null });
    expect(r.enough && [r.score, r.checkin]).toEqual([83, null]);
  });

  it('watch "Not enough data" stays that way', () => {
    const r = computeReadiness({ hrv: null, rhr: null, asleepMin: 450 }, 450, { rested: 5, energy: 5, mood: 5, soreness: 1 });
    expect(r.enough).toBe(false);
    expect(r.reasons.map((x) => x.text)).not.toContain(expect.stringMatching(/You feel/));
  });

  it('−5 or lower adds "You feel: …", sorted with the other reasons', () => {
    const r = computeReadiness(FULL, 450, { rested: 3, energy: 1, mood: 3, soreness: 5 }); // avg 2 → −5
    expect(r.enough && r.checkin).toBe(-5);
    expect(r.reasons[0].text).toBe('You feel: low energy, sore');
    expect(r.reasons).toHaveLength(3);
    // −4 adds nothing
    const mild = computeReadiness(FULL, 450, { rested: 2, energy: 2, mood: 3, soreness: 3 }); // avg 2.5 → −3
    expect(mild.reasons.some((x) => x.text.startsWith('You feel'))).toBe(false);
  });
});

// ---- the 4 AM rule
describe('night check-in date: before 4:00 AM belongs to the previous date', () => {
  const at = (iso: string) => new Date(iso);
  it('around midnight', () => {
    expect(checkinDateFor('night', at('2026-12-16T23:59:00-07:00'))).toBe('2026-12-16');
    expect(checkinDateFor('night', at('2026-12-17T00:00:00-07:00'))).toBe('2026-12-16');
    expect(checkinDateFor('night', at('2026-12-17T03:59:00-07:00'))).toBe('2026-12-16');
    expect(checkinDateFor('night', at('2026-12-17T04:00:00-07:00'))).toBe('2026-12-17');
    expect(checkinDateFor('night', at('2027-01-01T01:00:00-07:00'))).toBe('2026-12-31'); // across a year
    expect(checkinDateFor('morning', at('2026-12-17T03:00:00-07:00'))).toBe('2026-12-17'); // morning never shifts
  });
  it('across daylight saving changes', () => {
    // Spring forward: 2027-03-14, 2:00 → 3:00 AM (MST → MDT).
    expect(checkinDateFor('night', at('2027-03-14T01:30:00-07:00'))).toBe('2027-03-13');
    expect(checkinDateFor('night', at('2027-03-14T03:30:00-06:00'))).toBe('2027-03-13');
    expect(checkinDateFor('night', at('2027-03-14T04:00:00-06:00'))).toBe('2027-03-14');
    // Fall back: 2026-11-01, 2:00 → 1:00 AM; 1:30 happens twice.
    expect(checkinDateFor('night', at('2026-11-01T01:30:00-06:00'))).toBe('2026-10-31');
    expect(checkinDateFor('night', at('2026-11-01T01:30:00-07:00'))).toBe('2026-10-31');
    expect(checkinDateFor('night', at('2026-11-01T03:59:00-07:00'))).toBe('2026-10-31');
    expect(checkinDateFor('night', at('2026-11-01T04:00:00-07:00'))).toBe('2026-11-01');
  });
  it('when Today shows the prompt cards', () => {
    const local = (h: number) => new Date(2026, 11, 16, h, 0);
    expect([3, 4, 11, 12].map((h) => promptDue('morning', local(h)))).toEqual([false, true, true, false]);
    expect([3, 4, 17, 18, 23].map((h) => promptDue('night', local(h)))).toEqual([true, false, false, true, true]);
  });
});

// ---- late caffeine suggestion
const caf = (time: string): Pick<CaffeineEntry, 'date' | 'time'> => ({ time, date: time.slice(0, 10) });
const goals = (...versions: [string, string][]): Goals => ({
  water: [],
  sleep: [],
  weight: [],
  nutrients: [],
  eatingWindow: [],
  caffeine: versions.map(([startDate, cutoff], i) => ({ ...INITIAL_GOALS.caffeine, id: i + 1, startDate, cutoff }) as CaffeineTarget),
});

describe('late caffeine suggestion', () => {
  const g = goals(['2026-12-15', '14:00']);
  it('before / exactly at / after the cutoff (at or after = late, like the Caffeine card)', () => {
    expect(hadLateCaffeine('2026-12-16', [caf('2026-12-16T13:59:00-07:00')], g)).toBe(false);
    expect(hadLateCaffeine('2026-12-16', [caf('2026-12-16T14:00:00-07:00')], g)).toBe(true); // exactly at: late
    expect(hadLateCaffeine('2026-12-16', [caf('2026-12-16T14:01:00-07:00')], g)).toBe(true);
    expect(hadLateCaffeine('2026-12-16', [caf('2026-12-16T08:00:00-07:00'), caf('2026-12-16T16:30:00-07:00')], g)).toBe(true);
  });
  it('only that date counts', () => {
    expect(hadLateCaffeine('2026-12-16', [caf('2026-12-15T18:00:00-07:00')], g)).toBe(false);
    expect(hadLateCaffeine('2026-12-16', [], g)).toBe(false);
  });
  it('uses the cutoff goal in effect on that date', () => {
    const changed = goals(['2026-12-15', '14:00'], ['2026-12-20', '12:00']);
    expect(hadLateCaffeine('2026-12-19', [caf('2026-12-19T13:00:00-07:00')], changed)).toBe(false);
    expect(hadLateCaffeine('2026-12-20', [caf('2026-12-20T13:00:00-07:00')], changed)).toBe(true);
    expect(hadLateCaffeine('2026-12-20', [caf('2026-12-20T11:59:00-07:00')], changed)).toBe(false);
    expect(hadLateCaffeine('2026-12-20', [caf('2026-12-20T12:00:00-07:00')], changed)).toBe(true);
  });
});

// ---- storage
describe('check-ins and tags in the database', () => {
  it('starter tags are there once, with a fixed id for late caffeine', async () => {
    const db = new HealthDB(`ci-${Math.random()}`);
    const tags = await listTags(db);
    expect(tags.map((t) => t.label)).toEqual(STARTER_TAGS.map(([, l]) => l));
    expect(tags.find((t) => t.id === LATE_CAFFEINE_TAG)?.label).toBe('late caffeine');
    await listTags(db);
    expect(await db.tags.count()).toBe(6);
  });

  it('one check-in per kind per date; saving again replaces it', async () => {
    const db = new HealthDB(`ci-${Math.random()}`);
    const base = { date: '2026-12-16', kind: 'morning' as const, tagIds: [], note: '' };
    const id = await saveCheckin(db, { ...base, answers: { rested: 4 } }, '2026-12-16T07:00:00-07:00');
    const id2 = await saveCheckin(db, { ...base, answers: { rested: 2, energy: 3 }, note: ' tired ' }, '2026-12-16T08:00:00-07:00');
    expect(id2).toBe(id);
    await saveCheckin(db, { ...base, kind: 'night', answers: { mood: 4 } });
    expect(await db.checkins.count()).toBe(2);
    expect(await getCheckin(db, '2026-12-16', 'morning')).toMatchObject({
      answers: { rested: 2, energy: 3 },
      note: 'tired',
      source: 'manual',
      createdAt: '2026-12-16T07:00:00-07:00',
      updatedAt: '2026-12-16T08:00:00-07:00',
    });
  });

  it('new tags, rename (no duplicates), hide', async () => {
    const db = new HealthDB(`ci-${Math.random()}`);
    await listTags(db);
    const id = (await addTag(db, '  Long   run '))!;
    expect((await db.tags.get(id))?.label).toBe('Long run');
    expect(await addTag(db, 'long RUN')).toBe(id); // same name → same tag
    expect(await renameTag(db, id, 'Travel')).toMatch(/already a tag/);
    expect(await renameTag(db, id, 'Long ride')).toBeNull();
    await setTagHidden(db, 'sick', true);
    expect((await db.tags.get('sick'))?.hidden).toBe(true);
    expect(await addTag(db, 'Sick')).toBe('sick'); // re-adding a hidden tag shows it again
    expect((await db.tags.get('sick'))?.hidden).toBe(false);
  });

  it('summary line', () => {
    expect(summaryText({ kind: 'morning', answers: { rested: 4, energy: null, soreness: 2 }, tagIds: ['travel'], note: '' })).toBe(
      'Rested Good · Soreness Mild · 1 tag',
    );
    expect(summaryText({ kind: 'night', answers: {}, tagIds: [], note: 'x' })).toBe('note');
  });
});

// ---- D75: Grateful for… (night)
describe('grateful for (D75)', () => {
  const night = { date: '2026-12-16', kind: 'night' as const, answers: { mood: 4 }, tagIds: [], note: '' };

  it('saves trimmed, keeps line breaks, and editing replaces it', async () => {
    const db = new HealthDB(`gr-${Math.random()}`);
    await saveCheckin(db, { ...night, grateful: '  Morning sun\nA good talk with Sam  ' });
    expect((await getCheckin(db, '2026-12-16', 'night'))?.grateful).toBe('Morning sun\nA good talk with Sam');
    await saveCheckin(db, { ...night, grateful: 'Quiet evening' });
    expect(await db.checkins.count()).toBe(1);
    expect((await getCheckin(db, '2026-12-16', 'night'))?.grateful).toBe('Quiet evening');
    await saveCheckin(db, { ...night, grateful: '' }); // cleared on edit
    expect((await getCheckin(db, '2026-12-16', 'night'))?.grateful).toBe('');
  });

  it('empty or blank stays empty; morning check-ins never get one', async () => {
    const db = new HealthDB(`gr-${Math.random()}`);
    await saveCheckin(db, { ...night, grateful: '   \n  ' });
    await saveCheckin(db, { ...night, date: '2026-12-15' });
    await saveCheckin(db, { ...night, kind: 'morning', answers: {}, grateful: 'ignored' });
    expect((await getCheckin(db, '2026-12-16', 'night'))?.grateful).toBe('');
    expect((await getCheckin(db, '2026-12-15', 'night'))?.grateful).toBe('');
    expect(await getCheckin(db, '2026-12-16', 'morning')).not.toHaveProperty('grateful');
  });

  it('list preview: one line, whitespace collapsed; none when empty, missing or morning', () => {
    expect(gratefulPreview({ kind: 'night', grateful: 'Sun\n\n  and   tea ' })).toBe('Sun and tea');
    expect(gratefulPreview({ kind: 'night', grateful: '  ' })).toBeNull();
    expect(gratefulPreview({ kind: 'night' })).toBeNull();
    expect(gratefulPreview({ kind: 'morning', grateful: 'x' })).toBeNull();
    expect(summaryText({ kind: 'night', answers: { mood: 4 }, tagIds: [], note: '', grateful: 'tea' })).toBe('Mood Good · grateful');
    expect(summaryText({ kind: 'night', answers: {}, tagIds: [], note: '', grateful: '' })).toBe('Nothing answered');
  });

  it('backup round trip keeps it; an older backup without it restores fine', async () => {
    const db = new HealthDB(`grbk-${Math.random()}`);
    await saveCheckin(db, { ...night, grateful: 'Family dinner\nSunshine' });
    const json = backupToJson(await createBackup(db));
    const file = parseBackup(json);
    const rows = await migrateBackup(file);
    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
    await restoreRows(db, rows, file.exportedAt);
    expect((await getCheckin(db, '2026-12-16', 'night'))?.grateful).toBe('Family dinner\nSunshine');

    // A file written before D75 has no grateful key on its check-ins.
    const oldFile = JSON.parse(json);
    for (const r of oldFile.tables.checkins) delete r.grateful;
    const parsed = parseBackup(JSON.stringify(oldFile));
    await restoreRows(db, await migrateBackup(parsed), parsed.exportedAt);
    const c = (await getCheckin(db, '2026-12-16', 'night'))!;
    expect(c.answers).toEqual({ mood: 4 });
    expect(c.grateful).toBeUndefined();
    expect(gratefulPreview(c)).toBeNull();
    expect(summaryText(c)).toBe('Mood Good');
  });

  it('a version-6 backup (first with check-ins) restores its check-ins with no grateful text', async () => {
    const v6: BackupFile = {
      format: BACKUP_FORMAT,
      schemaVersion: 6,
      appVersion: '0.1.0',
      exportedAt: '2026-12-16T16:00:00.000Z',
      tables: {
        checkins: [{ id: 1, date: '2026-12-15', kind: 'night', answers: { mood: 3 }, tagIds: [], note: 'ok', source: 'manual', createdAt: 'x', updatedAt: 'x' }],
      },
    };
    const db = new HealthDB(`gr6-${Math.random()}`);
    const file = parseBackup(JSON.stringify(v6));
    await restoreRows(db, await migrateBackup(file), file.exportedAt);
    const c = (await getCheckin(db, '2026-12-15', 'night'))!;
    expect(c.note).toBe('ok');
    expect(gratefulPreview(c)).toBeNull();
  });
});

// ---- migration from version 5
describe('migration from version 5', () => {
  it('adds empty check-ins and the starter tags, keeping existing data', async () => {
    const name = `mig6-${Math.random()}`;
    const old = new Dexie(name);
    for (let v = 1; v <= 5; v++) old.version(v).stores(STORES[v]);
    await old.open();
    await old.table('waterEntries').add({ time: '2026-12-16T09:00:00-07:00', date: '2026-12-16', oz: 16, source: 'manual' });
    await old.table('settings').put({ key: 'coros.parserVersion', value: 3 });
    old.close();

    const db = new HealthDB(name);
    await db.open();
    expect(db.verno).toBe(DB_VERSION);
    expect(await db.waterEntries.count()).toBe(1);
    expect((await db.settings.get('coros.parserVersion'))?.value).toBe(3);
    expect(await db.checkins.count()).toBe(0);
    expect((await db.tags.toArray()).map((t) => t.id).sort()).toEqual(STARTER_TAGS.map(([id]) => id).sort());
  });
});

// ---- backup and CSV
describe('backup with check-ins and tags', () => {
  it('round trip includes checkins and tags', async () => {
    const db = new HealthDB(`bk6-${Math.random()}`);
    await listTags(db);
    await setTagHidden(db, 'travel', true);
    const own = (await addTag(db, 'Long run'))!;
    await saveCheckin(db, { date: '2026-12-16', kind: 'morning', answers: { rested: 4, soreness: 2 }, tagIds: [own], note: 'ok' });
    await saveCheckin(db, { date: '2026-12-15', kind: 'night', answers: { stress: 4 }, tagIds: [LATE_CAFFEINE_TAG], note: '' });
    const before = { checkins: await db.checkins.toArray(), tags: await db.tags.toArray() };

    const json = backupToJson(await createBackup(db));
    const file = parseBackup(json);
    expect(file.tables.checkins).toHaveLength(2);
    const rows = await migrateBackup(file);
    expect(previewRows(rows).find((p) => p.table === 'checkins')).toMatchObject({ count: 2, from: '2026-12-15', to: '2026-12-16' });

    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
    await restoreRows(db, rows, file.exportedAt);
    expect(await db.checkins.toArray()).toEqual(before.checkins);
    expect(await db.tags.toArray()).toEqual(before.tags);
  });

  it('an old (version 5) backup without them restores with no check-ins and the starter tags', async () => {
    const v5: BackupFile = {
      format: BACKUP_FORMAT,
      schemaVersion: 5,
      appVersion: '0.1.0',
      exportedAt: '2026-12-16T16:00:00.000Z',
      tables: { waterEntries: [{ id: 1, time: '2026-12-15T09:00:00-07:00', date: '2026-12-15', oz: 16, source: 'manual' }] },
    };
    // A version-5 file can't contain the new tables.
    expect(() => parseBackup(JSON.stringify({ ...v5, tables: { checkins: [] } }))).toThrow(/unknown table "checkins"/);

    const db = new HealthDB(`old6-${Math.random()}`);
    await saveCheckin(db, { date: '2026-12-16', kind: 'morning', answers: {}, tagIds: [], note: '' }); // replaced by the restore
    const file = parseBackup(JSON.stringify(v5));
    await restoreRows(db, await migrateBackup(file), file.exportedAt);
    expect(await db.waterEntries.count()).toBe(1);
    expect(await db.checkins.count()).toBe(0);
    expect((await db.tags.toArray()).map((t) => t.id).sort()).toEqual(STARTER_TAGS.map(([id]) => id).sort());
  });
});

describe('checkins.csv', () => {
  const lines = (csv: string) => csv.replace(/^﻿/, '').trimEnd().split('\r\n');
  const tags: Tag[] = [
    { id: 'travel', label: 'travel', hidden: true, createdAt: '' },
    { id: LATE_CAFFEINE_TAG, label: 'late caffeine', hidden: false, createdAt: '' },
    { id: 'x1', label: 'Run, long', hidden: false, createdAt: '' },
  ];
  const c = (date: string, kind: 'morning' | 'night', answers: Checkin['answers'], tagIds: string[], note = ''): Checkin => ({
    date,
    kind,
    answers,
    tagIds,
    note,
    source: 'manual',
    createdAt: '',
    updatedAt: '',
  });

  it('one row per check-in, items, tag labels joined with "; ", note', () => {
    const rows = [
      c('2026-12-16', 'night', { energy: 2, mood: 3, stress: 5, dayRating: 1 }, [LATE_CAFFEINE_TAG, 'x1'], 'long "day"'),
      c('2026-12-16', 'morning', { rested: 4, energy: null, mood: 5, soreness: 1 }, ['travel']),
      c('2026-12-15', 'morning', {}, []),
    ];
    expect(lines(checkinsCsv(rows, tags))).toEqual([
      'date,kind,rested,energy,mood,soreness,stress,day_rating,tags,note,grateful',
      '2026-12-15,morning,,,,,,,,,',
      '2026-12-16,morning,4,,5,1,,,travel,,',
      '2026-12-16,night,,2,3,,5,1,"late caffeine; Run, long","long ""day""",',
    ]);
  });

  it('grateful column (D75): the text, quoted when needed; blank when skipped or on older rows', () => {
    const night = { ...c('2026-12-17', 'night', { mood: 4 }, []), grateful: 'Sun, a walk\nand "tea"' };
    const empty = { ...c('2026-12-18', 'night', {}, []), grateful: '' };
    const old = c('2026-12-19', 'night', {}, []); // no grateful key at all
    expect(checkinsCsv([night, empty, old], tags).replace(/^\uFEFF/, '')).toBe(
      'date,kind,rested,energy,mood,soreness,stress,day_rating,tags,note,grateful\r\n' +
        '2026-12-17,night,,,4,,,,,,"Sun, a walk\nand ""tea"""\r\n' +
        '2026-12-18,night,,,,,,,,,\r\n' +
        '2026-12-19,night,,,,,,,,,\r\n',
    );
  });

  it('is part of the CSV export', () => {
    const files = allCsvFiles({ water: [], caffeine: [], sleep: [], daily: [], workouts: [], targets: [], checkins: [], tags: [] });
    expect(files.map((f) => f.name)).toContain('checkins.csv');
  });
});
