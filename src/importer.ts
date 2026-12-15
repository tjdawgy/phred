import type { HealthDB, HealthSample, ImportRecord } from './db';
import { dedupeKey, parsePayload, type BadLine } from './parser';

export type ImportOutcome =
  | { ok: true; importRecord: ImportRecord; badLines: BadLine[] }
  | { ok: false; error: string };

/** Local time as ISO 8601 with offset, e.g. 2026-12-15T06:42:00-07:00 */
export function nowIsoWithOffset(d = new Date()): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
  );
}

/**
 * Parse the pasted text and save new samples. Samples whose dedupeKey is
 * already stored (or repeated within the same paste) are counted as
 * duplicates and skipped, so importing the same payload twice adds nothing.
 */
export async function importPayload(db: HealthDB, rawText: string): Promise<ImportOutcome> {
  const parsed = parsePayload(rawText);
  if (!parsed.ok) return parsed;

  return db.transaction('rw', db.imports, db.healthSamples, async () => {
    const keyed = parsed.samples.map((s) => ({ ...s, dedupeKey: dedupeKey(s) }));
    const keys = keyed.map((s) => s.dedupeKey);
    const existing = new Set(
      (await db.healthSamples.where('dedupeKey').anyOf(keys).toArray()).map((s) => s.dedupeKey),
    );

    const fresh: typeof keyed = [];
    for (const s of keyed) {
      if (existing.has(s.dedupeKey)) continue;
      existing.add(s.dedupeKey); // also skips repeats inside this paste
      fresh.push(s);
    }

    const importRecord: ImportRecord = {
      importedAt: nowIsoWithOffset(),
      rawText,
      lineCount: parsed.lineCount,
      addedCount: fresh.length,
      duplicateCount: keyed.length - fresh.length,
      errorCount: parsed.badLines.length,
    };
    const importId = (await db.imports.add(importRecord)) as number;
    importRecord.id = importId;

    const rows: HealthSample[] = fresh.map((s) => ({ ...s, importId }));
    await db.healthSamples.bulkAdd(rows);

    return { ok: true as const, importRecord, badLines: parsed.badLines };
  });
}

export async function deleteAllData(db: HealthDB): Promise<void> {
  await db.transaction('rw', db.imports, db.healthSamples, async () => {
    await db.imports.clear();
    await db.healthSamples.clear();
  });
}
