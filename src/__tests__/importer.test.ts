import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB } from '../db';
import { deleteAllData, importPayload } from '../importer';

const PAYLOAD = [
  'HSYNC1',
  'weight|2026-12-15T06:42:00-07:00||182.4|lb|Withings',
  'sleep|2026-12-14T23:00:00-07:00|2026-12-15T01:00:00-07:00|Core||Apple Watch',
  'sleep|2026-12-15T01:00:00-07:00|2026-12-15T02:00:00-07:00|Deep||Apple Watch',
  'bad line',
].join('\n');

let db: HealthDB;
let n = 0;

beforeEach(async () => {
  db = new HealthDB(`test-${n++}`);
  await db.open();
});

describe('importPayload', () => {
  it('adds new rows and records the import', async () => {
    const r = await importPayload(db, PAYLOAD);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.importRecord).toMatchObject({
      lineCount: 4,
      addedCount: 3,
      duplicateCount: 0,
      errorCount: 1,
      rawText: PAYLOAD,
    });
    expect(r.badLines).toHaveLength(1);
    expect(await db.healthSamples.count()).toBe(3);
    const row = await db.healthSamples.where('type').equals('weight').first();
    expect(row?.importId).toBe(r.importRecord.id);
    expect(row?.dedupeKey).toBe('weight|2026-12-15T06:42:00-07:00||182.4|Withings');
  });

  it('adds 0 new rows when the same payload is pasted twice', async () => {
    await importPayload(db, PAYLOAD);
    const second = await importPayload(db, PAYLOAD);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.importRecord.addedCount).toBe(0);
    expect(second.importRecord.duplicateCount).toBe(3);
    expect(await db.healthSamples.count()).toBe(3);
    expect(await db.imports.count()).toBe(2);
  });

  it('dedupes repeated lines inside one paste', async () => {
    const line = 'rhr|2026-12-15T07:00:00-07:00||52|bpm|Watch';
    const r = await importPayload(db, `HSYNC1\n${line}\n${line}\r\n${line}`);
    if (!r.ok) throw new Error(r.error);
    expect(r.importRecord.addedCount).toBe(1);
    expect(r.importRecord.duplicateCount).toBe(2);
  });

  it('adds only the new rows from an overlapping payload', async () => {
    await importPayload(db, PAYLOAD);
    const r = await importPayload(db, PAYLOAD + '\nrhr|2026-12-15T07:00:00-07:00||52|bpm|Watch');
    if (!r.ok) throw new Error(r.error);
    expect(r.importRecord.addedCount).toBe(1);
    expect(r.importRecord.duplicateCount).toBe(3);
  });

  it('keeps blank-source rows as "unknown" and still dedupes them', async () => {
    const text = 'HSYNC1\nrhr|2026-12-15T07:00:00-07:00||52|bpm|';
    const first = await importPayload(db, text);
    if (!first.ok) throw new Error(first.error);
    expect(first.importRecord.addedCount).toBe(1);
    expect(first.importRecord.errorCount).toBe(0);
    expect((await db.healthSamples.toArray())[0].source).toBe('unknown');
    const second = await importPayload(db, text);
    if (!second.ok) throw new Error(second.error);
    expect(second.importRecord.addedCount).toBe(0);
  });

  it('saves nothing when the header is wrong', async () => {
    const r = await importPayload(db, 'nope');
    expect(r.ok).toBe(false);
    expect(await db.imports.count()).toBe(0);
  });

  it('deleteAllData empties both tables', async () => {
    await importPayload(db, PAYLOAD);
    await deleteAllData(db);
    expect(await db.healthSamples.count()).toBe(0);
    expect(await db.imports.count()).toBe(0);
  });
});
