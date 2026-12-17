import 'fake-indexeddb/auto';
import { zipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB, type Workout } from '../db';
import { FIT_EPOCH_OFFSET, decodeFit, fitFilesIn, isFit, recordFieldName } from '../training/fit';
import { embeddedFiles, fitLinksIn, linkLabel, loadWorkoutFit } from '../training/fitLoad';
import { MAX_CHART_POINTS, elevationGainFt, paceMinPerMile, paceText, timeSeries } from '../training/fitSeries';

// ---- A tiny FIT writer built from the FIT protocol spec, for test files only.
type Field = { num: number; size: number; type: number };
class FitWriter {
  bytes: number[] = [];
  define(local: number, global: number, fields: Field[], opts: { bigEndian?: boolean; devFieldSizes?: number[] } = {}) {
    const dev = opts.devFieldSizes ?? [];
    this.bytes.push(0x40 | (dev.length ? 0x20 : 0) | local, 0, opts.bigEndian ? 1 : 0);
    this.bytes.push(...(opts.bigEndian ? [global >> 8, global & 0xff] : [global & 0xff, global >> 8]), fields.length);
    for (const f of fields) this.bytes.push(f.num, f.size, f.type);
    if (dev.length) {
      this.bytes.push(dev.length);
      dev.forEach((size, i) => this.bytes.push(i, size, 0));
    }
  }
  /** values in field order; sizes from the definition; big-endian if asked. */
  data(local: number, fields: Field[], values: number[], opts: { bigEndian?: boolean; compressedOffset?: number; dev?: number[] } = {}) {
    this.bytes.push(opts.compressedOffset !== undefined ? 0x80 | (local << 5) | opts.compressedOffset : local);
    fields.forEach((f, i) => {
      const v = values[i] >>> 0;
      const le = Array.from({ length: f.size }, (_, k) => (v >>> (8 * k)) & 0xff);
      this.bytes.push(...(opts.bigEndian ? le.reverse() : le));
    });
    this.bytes.push(...(opts.dev ?? []));
  }
  file(): Uint8Array {
    const size = this.bytes.length;
    const header = [14, 0x20, 0x08, 0x08, size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, size >>> 24, 0x2e, 0x46, 0x49, 0x54, 0, 0];
    return new Uint8Array([...header, ...this.bytes, 0, 0]); // CRC not checked
  }
}
const UINT8 = 0x02, UINT16 = 0x84, UINT32 = 0x86;
const REC: Field[] = [
  { num: 253, size: 4, type: UINT32 }, // timestamp
  { num: 3, size: 1, type: UINT8 }, // heart_rate
  { num: 5, size: 4, type: UINT32 }, // distance, cm
  { num: 73, size: 4, type: UINT32 }, // enhanced_speed, mm/s
  { num: 78, size: 4, type: UINT32 }, // enhanced_altitude, (m + 500) × 5
];
const T0 = 1797290027 - FIT_EPOCH_OFFSET; // FIT seconds
const alt = (m: number) => Math.round((m + 500) * 5);

function walkFile(): Uint8Array {
  const w = new FitWriter();
  w.define(0, 20, REC);
  w.data(0, REC, [T0, 98, 0, 1400, alt(1600)]);
  w.data(0, REC, [T0 + 1, 0xff, 140, 1400, alt(1601)]); // HR invalid
  // Compressed timestamp record: same fields but no timestamp.
  const noTs = REC.slice(1);
  w.define(1, 20, noTs);
  w.data(1, noTs, [102, 280, 1450, alt(1602.4)], { compressedOffset: (T0 + 2) & 0x1f });
  // A lap message (19) with a developer field to skip.
  w.define(2, 19, [{ num: 253, size: 4, type: UINT32 }], { devFieldSizes: [2] });
  w.data(2, [{ num: 253, size: 4, type: UINT32 }], [T0 + 3], { dev: [9, 9] });
  // Big-endian definition with the older speed/altitude fields.
  const old: Field[] = [{ num: 253, size: 4, type: UINT32 }, { num: 3, size: 1, type: UINT8 }, { num: 6, size: 2, type: UINT16 }, { num: 2, size: 2, type: UINT16 }];
  w.define(3, 20, old, { bigEndian: true });
  w.data(3, old, [T0 + 4, 110, 2000, alt(1603)], { bigEndian: true });
  return w.file();
}

describe('FIT decoder', () => {
  it('reads records: timestamps, HR, distance, speed, altitude, invalid values, compressed timestamps, big-endian, dev fields', () => {
    const r = decodeFit(walkFile());
    expect(r.warnings).toEqual([]);
    expect(r.messageCounts).toEqual({ 20: 4, 19: 1 });
    expect(r.recordFields).toEqual([2, 3, 5, 6, 73, 78, 253]);
    expect(recordFieldName(3)).toBe('heart_rate');
    const ts0 = T0 + FIT_EPOCH_OFFSET;
    expect(r.records).toEqual([
      { ts: ts0, hr: 98, distanceM: 0, speedMs: 1.4, altitudeM: 1600 },
      { ts: ts0 + 1, hr: null, distanceM: 1.4, speedMs: 1.4, altitudeM: 1601 },
      { ts: ts0 + 2, hr: 102, distanceM: 2.8, speedMs: 1.45, altitudeM: 1602.4 },
      { ts: ts0 + 4, hr: 110, distanceM: null, speedMs: 2, altitudeM: 1603 },
    ]);
  });

  it('a compressed timestamp rolls over past 32 seconds', () => {
    const w = new FitWriter();
    w.define(0, 20, REC);
    const base = (T0 | 0x1f) - 1; // low 5 bits = 30
    w.data(0, REC, [base, 90, 0, 0, alt(0)]);
    const noTs = REC.slice(1);
    w.define(1, 20, noTs);
    w.data(1, noTs, [91, 0, 0, alt(0)], { compressedOffset: 2 }); // 30 → 34
    expect(decodeFit(w.file()).records.map((x) => x.ts - FIT_EPOCH_OFFSET)).toEqual([base, base + 4]);
  });

  it('finds .fit files directly or inside a ZIP; anything else gives none', () => {
    const fit = walkFile();
    expect(isFit(fit)).toBe(true);
    expect(fitFilesIn(fit)).toHaveLength(1);
    const zip = zipSync({ 'a/123.fit': fit, 'readme.txt': new TextEncoder().encode('hi') });
    expect(fitFilesIn(zip).map((f) => f.length)).toEqual([fit.length]);
    expect(fitFilesIn(new TextEncoder().encode('<html>Access denied</html>'))).toEqual([]);
  });

  it('warns on a cut-off file and keeps what it read', () => {
    const f = walkFile();
    const r = decodeFit(f.subarray(0, 14 + 45)); // header + definition (21) + one record (18) + part of the next
    expect(r.records).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/shorter/);
    expect(r.records.length).toBeGreaterThan(0);
  });
});

describe('FIT set messages (strength)', () => {
  it('reads set_type, duration, reps, weight and exercise category', () => {
    const w = new FitWriter();
    w.define(0, 20, REC);
    w.data(0, REC, [T0, 98, 0, 0, alt(1600)]);
    const SET: Field[] = [
      { num: 254, size: 2, type: UINT16 }, // message_index
      { num: 0, size: 4, type: UINT32 }, // duration, ms
      { num: 3, size: 2, type: UINT16 }, // repetitions
      { num: 4, size: 2, type: UINT16 }, // weight, kg × 16
      { num: 5, size: 1, type: UINT8 }, // set_type
      { num: 7, size: 4, type: UINT16 }, // category: array of 2
      { num: 8, size: 2, type: UINT16 }, // category_subtype
    ];
    w.define(1, 225, SET);
    w.data(1, SET, [0, 28930, 7, 0xffff, 1, 28, 0xffff]);
    w.data(1, SET, [1, 72990, 0xffff, 0xffff, 0, 0xffff, 0xffff]);
    const r = decodeFit(w.file());
    expect(r.sets).toEqual([
      { setType: 1, durationSec: 28.93, reps: 7, weightKg: null, category: 28, subtype: null, fields: [0, 3, 4, 5, 7, 8, 254] },
      { setType: 0, durationSec: 72.99, reps: null, weightKg: null, category: null, subtype: null, fields: [0, 3, 4, 5, 7, 8, 254] },
    ]);
    expect(r.records).toHaveLength(1);
  });
});

describe('FIT charts', () => {
  const rec = (s: number, hr: number | null, speed: number | null, altM: number | null) => ({ ts: 1000 + s, hr, distanceM: null, speedMs: speed, altitudeM: altM });

  it('pace from speed in min/mi, with stops as gaps', () => {
    expect(paceMinPerMile(1609.344 / 600)).toBeCloseTo(10); // 10:00 / mi
    expect(paceMinPerMile(0.5)).toBeNull();
    expect(paceMinPerMile(null)).toBeNull();
    expect(paceText(8.0833)).toBe('8:05');
    expect(paceText(9.999)).toBe('10:00');
  });

  it('time series in US units; buckets keep at most MAX_CHART_POINTS', () => {
    const s = timeSeries([rec(0, 100, 2.68224, 100), rec(60, 120, 0, 110), rec(120, null, null, null)]);
    expect(s.minutes).toEqual([0, 1, 2]);
    expect(s.hr).toEqual([100, 120, null]);
    expect(s.pace).toEqual([10, null, null]);
    expect(s.elevationFt).toEqual([328, 361, null]);
    expect(s.has).toEqual({ hr: true, pace: true, elevation: true });

    const many = Array.from({ length: 3600 }, (_, i) => rec(i, 130, 3, 50));
    const big = timeSeries(many);
    expect(big.minutes.length).toBeLessThanOrEqual(MAX_CHART_POINTS);
    expect(big.hr.every((v) => v === 130)).toBe(true);
    expect(timeSeries([]).has).toEqual({ hr: false, pace: false, elevation: false });
    // A strength workout: HR only.
    expect(timeSeries([rec(0, 95, null, null)]).has).toEqual({ hr: true, pace: false, elevation: false });
  });

  it('elevation gain and loss ignore changes under 1 m', () => {
    const r = [rec(0, null, null, 100), rec(1, null, null, 100.5), rec(2, null, null, 103), rec(3, null, null, 101)];
    expect(elevationGainFt(r)).toEqual({ gainFt: 10, lossFt: 7 });
    expect(elevationGainFt([rec(0, null, null, 5)])).toBeNull();
  });
});

describe('FIT loading', () => {
  it('finds links in text and link items, labels them without the signed query', () => {
    expect(fitLinksIn('File: 1.fit\nDownload: https://files.example.com/fit/1.fit?sig=abc.', [{ type: 'resource_link', uri: 'https://files.example.com/fit/2.fit' }])).toEqual([
      'https://files.example.com/fit/1.fit?sig=abc',
      'https://files.example.com/fit/2.fit',
    ]);
    expect(linkLabel('https://files.example.com/fit/1.fit?sig=abc')).toBe('files.example.com/…/1.fit');
    const b64 = btoa(String.fromCharCode(1, 2, 3));
    expect(embeddedFiles([{ type: 'resource', resource: { uri: 'x', blob: b64 } }, { type: 'text', text: 'hi' }])).toEqual([new Uint8Array([1, 2, 3])]);
  });

  let db: HealthDB;
  let n = 0;
  const W: Workout = { labelId: '900000000000000001', date: '2026-12-15', sportName: 'Walk', sportType: 900, location: null, startTs: null, endTs: null, start: null, end: null, durationSec: 600, distanceKm: 1, sets: null, avgHr: null, calories: null, listFields: {}, isStrength: false, detailFields: null, detailRawId: null, lapRaw: null, lapRawId: null, source: 'COROS', updatedAt: 'x' };
  beforeEach(async () => {
    db = new HealthDB(`fit-${n++}`);
    await db.open();
    await db.workouts.put(W);
  });
  const text = (t: string, isError = false) => ({ toolText: { text: t, isError }, content: [{ type: 'text', text: t }] });

  it('downloads from the link and saves the chart data', async () => {
    const calls: string[] = [];
    const r = await loadWorkoutFit(db, W, {
      call: async (tool, args) => {
        calls.push(`${tool} ${JSON.stringify(args)}`);
        return text('1 file\nhttps://cdn.example.com/a/900000000000000001.fit?Expires=1&Signature=x');
      },
      fetchBytes: async () => walkFile(),
    });
    expect(calls).toEqual(['queryActivityFitFileDownloadUrls {"labelId":"900000000000000001","sportType":900}']);
    expect(r.fit).toMatchObject({ via: 'link', sampleCount: 4 });
    expect(r.log.join('\n')).toContain('cdn.example.com/…/900000000000000001.fit');
    expect(r.log.join('\n')).not.toContain('Signature');
    const saved = await db.workouts.get(W.labelId);
    expect(saved?.fit?.series.has).toEqual({ hr: true, pace: true, elevation: true });
    expect(await db.corosRaw.count()).toBe(1);
  });

  it('when the browser blocks the link, falls back to the file in the reply and says why', async () => {
    const bytes = walkFile();
    const b64 = btoa(String.fromCharCode(...bytes));
    const r = await loadWorkoutFit(db, W, {
      call: async (tool) =>
        tool === 'queryActivityFitFileDownloadUrls'
          ? text('https://cdn.example.com/a/1.fit')
          : { toolText: { text: '1 file', isError: false }, content: [{ type: 'resource', resource: { uri: 'file:///1.fit', mimeType: 'application/octet-stream', blob: b64 } }] },
      fetchBytes: async () => {
        throw new TypeError('Load failed');
      },
    });
    expect(r.log.join('\n')).toMatch(/couldn't download from cdn\.example\.com\/…\/1\.fit \(Load failed\).*CORS/);
    expect(r.fit).toMatchObject({ via: 'file', sampleCount: 4 });
    // The stored reply keeps the size, not the file.
    const stored = (await db.corosRaw.toArray()).find((x) => x.tool === 'downloadActivityFitFiles')!;
    expect(stored.rawText).toContain(`<${bytes.length} bytes>`);
    expect(stored.rawText).not.toContain(b64);
  });

  it('nothing works: the log says each step, and the workout keeps the log', async () => {
    const r = await loadWorkoutFit(db, W, {
      call: async (tool) => (tool === 'downloadActivityFitFiles' ? text('Daily FIT limit reached', true) : text('No FIT file for this activity yet.')),
      fetchBytes: async () => new Uint8Array(),
    });
    expect(r.fit).toBeNull();
    expect(r.log).toEqual([
      'Asking COROS: queryActivityFitFileDownloadUrls…',
      'The reply had no download link in it.',
      'Asking COROS: downloadActivityFitFiles…',
      'COROS answered with an error: Daily FIT limit reached',
      'No FIT data for this workout.',
    ]);
    expect((await db.workouts.get(W.labelId))?.fitLog).toEqual(r.log);
  });

  it('a download that is not a FIT file is explained', async () => {
    const r = await loadWorkoutFit(db, W, {
      call: async (tool) => (tool === 'downloadActivityFitFiles' ? text('', true) : text('https://cdn.example.com/x.fit')),
      fetchBytes: async () => new TextEncoder().encode('<?xml version="1.0"?><Error>AccessDenied</Error>'),
    });
    expect(r.log.join('\n')).toMatch(/isn't a FIT or ZIP file \(starts with 3c 3f 78 6d/);
  });
});
