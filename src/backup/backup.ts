// Backup (one JSON file of every table) and restore (replace everything).
// COROS sign-in data (tokens, client registration, PKCE state) is NEVER
// written to a backup, and never restored from one.
import Dexie from 'dexie';
import { DB_VERSION, HealthDB, STORES } from '../db';
import { KEYS } from '../coros/tokens';
import { USDA_KEY_SETTING } from '../food/store';
import { isoDate } from '../util/time';

export const BACKUP_FORMAT = 'phred-backup';
export const LAST_BACKUP_KEY = 'backup.lastAt';
export const BANNER_DISMISSED_KEY = 'backup.bannerDismissedOn';

/** Settings that never go into a backup (or come back from one): COROS sign-in data and the USDA API key. */
const NEVER_BACKED_UP = new Set<string>([KEYS.server, KEYS.client, KEYS.pending, KEYS.tokens, USDA_KEY_SETTING]);
const isPrivateSetting = (key: string) => NEVER_BACKED_UP.has(key) || key.startsWith('backup.');

export type Rows = Record<string, Record<string, unknown>[]>;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  appVersion: string;
  exportedAt: string;
  tables: Rows;
}

const appVersion = () => (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev');

export const backupFileName = (now = new Date()) => `phred-backup-${isoDate(now)}.json`;

/** Every table, minus COROS sign-in data. */
export async function createBackup(db: HealthDB, now = new Date()): Promise<BackupFile> {
  const tables: Rows = {};
  await db.transaction('r', db.tables, async () => {
    for (const t of db.tables) {
      let rows = (await t.toArray()) as Record<string, unknown>[];
      if (t.name === 'settings') rows = rows.filter((r) => !isPrivateSetting(String(r.key)));
      tables[t.name] = rows;
    }
  });
  return { format: BACKUP_FORMAT, schemaVersion: db.verno, appVersion: appVersion(), exportedAt: now.toISOString(), tables };
}

export const backupToJson = (b: BackupFile) => JSON.stringify(b);

export class BackupError extends Error {}

/** Tables that exist at a given schema version. */
function tablesAt(version: number): Set<string> {
  const names = new Set<string>();
  for (let v = 1; v <= version; v++)
    for (const [name, spec] of Object.entries(STORES[v] ?? {})) {
      if (spec === null) names.delete(name);
      else names.add(name);
    }
  return names;
}

/** Checks the file is a Phred backup this app can read. Throws BackupError with a plain message. */
export function parseBackup(text: string): BackupFile {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    throw new BackupError("This file isn't a Phred backup (it isn't valid JSON).");
  }
  const b = data as Partial<BackupFile>;
  if (!b || typeof b !== 'object' || b.format !== BACKUP_FORMAT) throw new BackupError("This file isn't a Phred backup.");
  if (!Number.isInteger(b.schemaVersion) || b.schemaVersion! < 1)
    throw new BackupError('This backup has no valid schema version, so Phred can’t read it.');
  if (b.schemaVersion! > DB_VERSION)
    throw new BackupError(
      `This backup was made by a newer version of Phred (data version ${b.schemaVersion}; this app has ${DB_VERSION}). Update Phred first: close it and reopen it, then try again.`,
    );
  if (typeof b.exportedAt !== 'string' || Number.isNaN(Date.parse(b.exportedAt))) throw new BackupError('This backup has no valid export date.');
  if (!b.tables || typeof b.tables !== 'object' || Array.isArray(b.tables)) throw new BackupError('This backup has no tables.');
  const known = tablesAt(b.schemaVersion!);
  for (const [name, rows] of Object.entries(b.tables)) {
    if (!known.has(name)) throw new BackupError(`This backup has an unknown table "${name}".`);
    if (!Array.isArray(rows) || rows.some((r) => !r || typeof r !== 'object' || Array.isArray(r)))
      throw new BackupError(`The "${name}" table in this backup is damaged.`);
  }
  return b as BackupFile;
}

/**
 * Loads the backup into a scratch database at ITS version, lets the app's own
 * upgrades bring it to the current version, and returns every table. This
 * also proves every row can be stored before the real data is touched.
 */
export async function migrateBackup(b: BackupFile): Promise<Rows> {
  const name = `phred-restore-check-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    const old = new Dexie(name);
    for (let v = 1; v <= b.schemaVersion; v++) if (STORES[v]) old.version(v).stores(STORES[v]);
    await old.open();
    await old.transaction('rw', old.tables, async () => {
      for (const t of old.tables) {
        let rows = b.tables[t.name] ?? [];
        if (t.name === 'settings') rows = rows.filter((r) => !isPrivateSetting(String(r.key)));
        if (rows.length) await t.bulkAdd(rows);
      }
    });
    old.close();
    const upgraded = new HealthDB(name);
    await upgraded.open();
    const out: Rows = {};
    for (const t of upgraded.tables) out[t.name] = (await t.toArray()) as Record<string, unknown>[];
    upgraded.close();
    return out;
  } catch (err) {
    if (err instanceof BackupError) throw err;
    throw new BackupError(`This backup couldn't be read: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    await Dexie.delete(name).catch(() => {});
  }
}

/**
 * Replaces ALL data with the backup, in one transaction: if anything fails,
 * nothing changes. COROS is left signed out; the next sync backfills again.
 */
export async function restoreRows(db: HealthDB, rows: Rows, exportedAt: string): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const t of db.tables) {
      await t.clear();
      let data = rows[t.name] ?? [];
      if (t.name === 'settings') data = data.filter((r) => !isPrivateSetting(String(r.key)));
      if (data.length) await t.bulkAdd(data);
    }
    // Sign-in data was cleared above. Re-read 90 days on the next sync so any
    // gap since the backup fills in.
    const sync = await db.settings.get(KEYS.sync);
    if (sync?.value && typeof sync.value === 'object')
      await db.settings.put({ key: KEYS.sync, value: { ...(sync.value as object), backfillDone: false, lastError: null } });
    // The phone now holds exactly the backup's data.
    await db.settings.put({ key: LAST_BACKUP_KEY, value: exportedAt });
  });
}

// ---- preview before restoring
export interface PreviewRow {
  table: string;
  label: string;
  count: number;
  from: string | null; // YYYY-MM-DD
  to: string | null;
}

const LABELS: Record<string, [label: string, dateField: string | null]> = {
  sleepNights: ['Sleep nights', 'date'],
  dailyMetrics: ['Daily metrics (HR, HRV, steps)', 'date'],
  workouts: ['Workouts', 'date'],
  recoverySnapshots: ['Recovery snapshots', 'syncedAt'],
  corosRaw: ['Raw COROS responses', 'fetchedAt'],
  waterEntries: ['Water entries', 'date'],
  caffeineEntries: ['Caffeine entries', 'date'],
  drinks: ['Drinks', null],
  targets: ['Goals (all versions)', 'startDate'],
  nutrientGoals: ['Food goals (all versions)', 'startDate'],
  providerApprovals: ['Provider-approved upper limits', 'since'],
  checkins: ['Check-ins', 'date'],
  weights: ['Weigh-ins', 'date'],
  supplementItems: ['Supplements & meds', null],
  supplementSchedules: ['Supplement schedules (all versions)', 'effectiveFrom'],
  supplementLogs: ['Supplement logs', 'date'],
  foodLogs: ['Food log entries', 'date'],
  foods: ['Food library', null],
  savedMeals: ['Saved meals', null],
  labPanels: ['Lab panels', 'date'],
  labResults: ['Lab results', null],
  labMarkers: ['Lab markers', null],
  labSettings: ['Next labs & prep', null],
  programs: ['Training programs', null],
  workoutSessions: ['Lifting sessions', 'date'],
  workoutSets: ['Lifting sets', 'date'],
  testResults: ['Program test results', 'date'],
  manualWorkouts: ['Manual workouts', 'date'],
  linkDismissals: ['Dismissed COROS link suggestions', null],
  tags: ['Tags', null],
  settings: ['Settings', null],
  imports: ['Old Shortcut imports', 'importedAt'],
  healthSamples: ['Old Shortcut samples', 'start'],
  drinkPresets: ['Old drink presets', null],
};

/** Record counts and date ranges per table (tables with no rows are left out). */
export function previewRows(rows: Rows): PreviewRow[] {
  const out: PreviewRow[] = [];
  for (const [table, [label, field]] of Object.entries(LABELS)) {
    const list = rows[table] ?? [];
    if (!list.length) continue;
    let from: string | null = null;
    let to: string | null = null;
    if (field)
      for (const r of list) {
        const v = r[field];
        if (typeof v !== 'string' || v.length < 10) continue;
        const d = /^\d{4}-\d{2}-\d{2}$/.test(v.slice(0, 10)) && !v.includes('T') ? v : isoDate(new Date(v));
        if (!from || d < from) from = d;
        if (!to || d > to) to = d;
      }
    out.push({ table, label, count: list.length, from, to });
  }
  return out;
}

/** Whether there is anything logged by hand (for the backup reminder). */
export async function hasManualData(db: HealthDB): Promise<boolean> {
  return (
    (await db.waterEntries.count()) +
      (await db.caffeineEntries.count()) +
      (await db.checkins.count()) +
      (await db.weights.count()) +
      (await db.supplementLogs.count()) +
      (await db.foodLogs.count()) +
      (await db.labPanels.count()) +
      (await db.workoutSessions.count()) +
      (await db.testResults.count()) +
      (await db.manualWorkouts.count()) +
      (await db.savedMeals.count()) >
    0
  );
}

/** Backup reminder: more than 7 days since the last backup (or never). Fixed, see CLAUDE.md. */
export const BACKUP_REMINDER_DAYS = 7;

export function backupIsDue(lastBackupAt: string | null, now = new Date()): boolean {
  if (!lastBackupAt) return true;
  return now.getTime() - new Date(lastBackupAt).getTime() > BACKUP_REMINDER_DAYS * 86400000;
}
