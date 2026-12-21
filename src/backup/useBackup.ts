// "Back up now" and "Export CSV", shared by Settings and the Today reminder.
import { useCallback, useEffect, useState } from 'react';
import { db } from '../db';
import { errorText } from '../coros/oauth';
import { backupFileName, backupToJson, createBackup, LAST_BACKUP_KEY } from './backup';
import { allCsvFiles } from './csv';
import { shareableFile, shareFiles, type ShareResult } from './share';

export const BACKUP_EVENT = 'phred:backup-changed';
const notify = () => window.dispatchEvent(new Event(BACKUP_EVENT));

export async function getLastBackupAt(): Promise<string | null> {
  const v = (await db.settings.get(LAST_BACKUP_KEY))?.value;
  return typeof v === 'string' ? v : null;
}

export async function recordBackup(at = new Date().toISOString()) {
  await db.settings.put({ key: LAST_BACKUP_KEY, value: at });
  notify();
}

export function useLastBackupAt(): string | null | undefined {
  const [at, setAt] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const load = () => getLastBackupAt().then(setAt);
    load();
    window.addEventListener(BACKUP_EVENT, load);
    return () => window.removeEventListener(BACKUP_EVENT, load);
  }, []);
  return at;
}

type Kind = 'backup' | 'csv';

interface Pending {
  kind: Kind;
  files: File[];
}

export interface Download {
  name: string;
  url: string;
}

export interface BackupActions {
  busy: Kind | null;
  message: string | null;
  error: string | null;
  /** Files ready to share, waiting for a tap (iOS needs a fresh tap). */
  pending: Pending | null;
  /** Fallback when sharing files isn't available. */
  downloads: { kind: Kind; links: Download[] } | null;
  backUp: () => Promise<void>;
  exportCsv: () => Promise<void>;
  sharePending: () => Promise<void>;
  downloaded: (kind: Kind) => Promise<void>;
}

export function useBackupActions(): BackupActions {
  const [busy, setBusy] = useState<Kind | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [downloads, setDownloads] = useState<BackupActions['downloads']>(null);

  // Free old download links.
  useEffect(() => () => downloads?.links.forEach((l) => URL.revokeObjectURL(l.url)), [downloads]);

  const finish = useCallback(async (kind: Kind, result: ShareResult, files: File[]) => {
    if (result === 'shared') {
      setPending(null);
      if (kind === 'backup') {
        await recordBackup();
        setMessage('Backup saved.');
      } else setMessage('CSV files shared.');
    } else if (result === 'cancelled') {
      setPending(null);
      setMessage(kind === 'backup' ? 'Backup not saved (share sheet closed).' : null);
    } else if (result === 'needs-tap') {
      setPending({ kind, files });
    } else {
      setPending(null);
      setDownloads({ kind, links: files.map((f) => ({ name: f.name, url: URL.createObjectURL(f) })) });
    }
  }, []);

  const run = useCallback(
    async (kind: Kind, make: () => Promise<File[]>, title: string) => {
      setBusy(kind);
      setMessage(null);
      setError(null);
      setPending(null);
      setDownloads(null);
      try {
        const files = await make();
        await finish(kind, await shareFiles(files, title), files);
      } catch (err) {
        setError(`${kind === 'backup' ? 'Backup' : 'CSV export'} failed: ${errorText(err)}`);
      } finally {
        setBusy(null);
      }
    },
    [finish],
  );

  const backUp = useCallback(
    () =>
      run(
        'backup',
        async () => {
          const b = await createBackup(db);
          return [shareableFile(backupFileName(new Date(b.exportedAt)), backupToJson(b), ['application/json', 'text/plain'])];
        },
        'Phred backup',
      ),
    [run],
  );

  const exportCsv = useCallback(
    () =>
      run(
        'csv',
        async () => {
          const [water, caffeine, sleep, daily, workouts, targets, checkins, tags, weights, supplementItems, supplementSchedules, supplementLogs, foods, foodLogs, labMarkers, labPanels, labResults, nutrientGoals, workoutSessions, workoutSets, programs, testResults, manualWorkouts, savedMeals] = await Promise.all([
            db.waterEntries.toArray(),
            db.caffeineEntries.toArray(),
            db.sleepNights.toArray(),
            db.dailyMetrics.toArray(),
            db.workouts.toArray(),
            db.targets.toArray(),
            db.checkins.toArray(),
            db.tags.toArray(),
            db.weights.toArray(),
            db.supplementItems.toArray(),
            db.supplementSchedules.toArray(),
            db.supplementLogs.toArray(),
            db.foods.toArray(),
            db.foodLogs.toArray(),
            db.labMarkers.toArray(),
            db.labPanels.toArray(),
            db.labResults.toArray(),
            db.nutrientGoals.toArray(),
            db.workoutSessions.toArray(),
            db.workoutSets.toArray(),
            db.programs.toArray(),
            db.testResults.toArray(),
            db.manualWorkouts.toArray(),
            db.savedMeals.toArray(),
          ]);
          return allCsvFiles({ water, caffeine, sleep, daily, workouts, targets, checkins, tags, weights, supplementItems, supplementSchedules, supplementLogs, foods, foodLogs, labMarkers, labPanels, labResults, nutrientGoals, workoutSessions, workoutSets, programs, testResults, manualWorkouts, savedMeals }).map((f) =>
            shareableFile(f.name, f.text, ['text/csv', 'text/plain']),
          );
        },
        'Phred CSV export',
      ),
    [run],
  );

  const sharePending = useCallback(async () => {
    if (!pending) return;
    try {
      await finish(pending.kind, await shareFiles(pending.files, pending.kind === 'backup' ? 'Phred backup' : 'Phred CSV export'), pending.files);
    } catch (err) {
      setError(errorText(err));
    }
  }, [pending, finish]);

  /** A download link was tapped: for a backup, that counts as backed up. */
  const downloaded = useCallback(async (kind: Kind) => {
    if (kind === 'backup') {
      await recordBackup();
      setMessage('Backup downloaded.');
    }
  }, []);

  return { busy, message, error, pending, downloads, backUp, exportCsv, sharePending, downloaded };
}
