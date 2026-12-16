// Settings → "Backup & restore", plus the reminder banner on Today.
import { useEffect, useRef, useState } from 'react';
import { db } from '../db';
import { backupIsDue, BackupError, BANNER_DISMISSED_KEY, hasManualData, migrateBackup, parseBackup, previewRows, restoreRows, type BackupFile, type PreviewRow, type Rows } from '../backup/backup';
import { BACKUP_EVENT, useBackupActions, useLastBackupAt, type BackupActions } from '../backup/useBackup';
import { resetConnection } from '../coros/mcp';
import { errorText } from '../coros/oauth';
import type { SyncController } from '../coros/useSync';
import { GOALS_EVENT } from '../goals';
import { notifyChanged } from '../logging/store';
import { isoDate } from '../util/time';

const longDate = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const shortDay = (d: string) => {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(y, m - 1, dd).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

/** "3 days ago", "today", "Never". */
export function lastBackupText(at: string | null | undefined, now = new Date()): string {
  if (!at) return 'Never';
  const days = Math.floor((new Date(isoDate(now)).getTime() - new Date(isoDate(new Date(at))).getTime()) / 86400000);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : `${days} days ago`;
}

/** Status, "tap to share" retry, and download-link fallback for backup/CSV. */
function ActionStatus({ a }: { a: BackupActions }) {
  return (
    <>
      {a.busy && <p className="muted small-text">{a.busy === 'backup' ? 'Preparing backup…' : 'Preparing CSV files…'}</p>}
      {a.error && <p className="error small-text">{a.error}</p>}
      {a.message && !a.busy && <p className="muted small-text">{a.message}</p>}
      {a.pending && (
        <button className="button primary" onClick={a.sharePending}>
          {a.pending.kind === 'backup' ? 'Backup ready: tap to save' : 'CSV files ready: tap to share'}
        </button>
      )}
      {a.downloads && (
        <div className="downloads">
          <p className="muted small-text">Sharing files isn't available here. Download instead:</p>
          {a.downloads.links.map((l) => (
            <a key={l.name} className="button secondary" href={l.url} download={l.name} onClick={() => a.downloaded(a.downloads!.kind)}>
              Download {l.name}
            </a>
          ))}
        </div>
      )}
    </>
  );
}

type RestoreState =
  | { step: 'idle' }
  | { step: 'checking' }
  | { step: 'preview'; file: BackupFile; rows: Rows; preview: PreviewRow[] }
  | { step: 'restoring' }
  | { step: 'done' }
  | { step: 'error'; message: string };

export function BackupSection({ s }: { s: SyncController }) {
  const a = useBackupActions();
  const lastAt = useLastBackupAt();
  const [r, setR] = useState<RestoreState>({ step: 'idle' });
  const picker = useRef<HTMLInputElement>(null);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setR({ step: 'checking' });
    try {
      const parsed = parseBackup(await file.text());
      const rows = await migrateBackup(parsed);
      setR({ step: 'preview', file: parsed, rows, preview: previewRows(rows) });
    } catch (err) {
      setR({ step: 'error', message: err instanceof BackupError ? err.message : `Couldn't read that file: ${errorText(err)}` });
    } finally {
      if (picker.current) picker.current.value = '';
    }
  }

  async function onRestore(file: BackupFile, rows: Rows) {
    setR({ step: 'restoring' });
    try {
      await restoreRows(db, rows, file.exportedAt);
      await resetConnection();
      notifyChanged();
      window.dispatchEvent(new Event(GOALS_EVENT));
      window.dispatchEvent(new Event(BACKUP_EVENT));
      await s.refresh();
      setR({ step: 'done' });
    } catch (err) {
      setR({ step: 'error', message: `Restore failed, and nothing on this phone was changed. ${errorText(err)}` });
    }
  }

  return (
    <>
      <h2>Backup & restore</h2>
      <section className="card">
        <dl>
          <dt>Last backup</dt>
          <dd>{lastAt === undefined ? '…' : lastBackupText(lastAt)}</dd>
        </dl>
        <p className="muted small-text">
          One file with all Phred data (COROS sign-in is never included). Save it to iCloud Drive. COROS only keeps 90 days,
          so this file is the only copy of older history.
        </p>
        <button className="button primary" onClick={a.backUp} disabled={!!a.busy}>
          Back up now
        </button>
        <button className="button secondary" onClick={a.exportCsv} disabled={!!a.busy}>
          Export CSV
        </button>
        {r.step !== 'preview' && <ActionStatus a={a} />}

        <button
          className="button secondary"
          onClick={() => picker.current?.click()}
          disabled={r.step === 'checking' || r.step === 'restoring'}
        >
          Restore from backup
        </button>
        <input
          ref={picker}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => onFile(e.target.files?.[0])}
        />

        {r.step === 'checking' && <p className="muted small-text">Checking the backup…</p>}
        {r.step === 'restoring' && <p className="muted small-text">Restoring…</p>}
        {r.step === 'error' && <p className="error small-text">{r.message}</p>}
        {r.step === 'done' && <p className="success small-text">Restored. Reconnect COROS to resume syncing.</p>}
        {r.step === 'preview' && (
          <div className="restore-preview">
            <h3>Backup from {longDate(r.file.exportedAt)}</h3>
            {r.file.schemaVersion < db.verno && (
              <p className="muted small-text">Made by an older version of Phred. It will be updated as it's restored.</p>
            )}
            <ul className="preview-list">
              {r.preview.map((p) => (
                <li key={p.table}>
                  <span>{p.label}</span>
                  <span className="num">{p.count.toLocaleString('en-US')}</span>
                  {p.from && (
                    <span className="muted small-text preview-range">
                      {p.from === p.to ? shortDay(p.from) : `${shortDay(p.from)} – ${shortDay(p.to!)}`}
                    </span>
                  )}
                </li>
              ))}
              {r.preview.length === 0 && <li className="muted">This backup is empty.</li>}
            </ul>
            <div className="confirm-box">
              <p>
                <strong>This replaces ALL data on this phone with the backup.</strong> Anything logged since this backup will be
                lost. COROS will be disconnected.
              </p>
              <button className="button secondary" onClick={a.backUp} disabled={!!a.busy}>
                Back up current data first
              </button>
              <ActionStatus a={a} />
              <button className="button destructive" onClick={() => onRestore(r.file, r.rows)}>
                Replace all data
              </button>
              <button className="button secondary" onClick={() => setR({ step: 'idle' })}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}

/** Today: "Back up your Phred data", if the last backup is over 7 days old (or never) and there's logged data. */
export function BackupBanner() {
  const lastAt = useLastBackupAt();
  const a = useBackupActions();
  const [show, setShow] = useState(false);
  const today = isoDate(new Date());

  useEffect(() => {
    if (lastAt === undefined) return;
    (async () => {
      const dismissed = (await db.settings.get(BANNER_DISMISSED_KEY))?.value;
      setShow(backupIsDue(lastAt) && dismissed !== today && (await hasManualData(db)));
    })();
  }, [lastAt, today]);

  if (!show && !a.pending && !a.downloads) return null;
  return (
    <section className="card banner">
      <div className="banner-row">
        <strong>Back up your Phred data</strong>
        <button
          className="sheet-close"
          aria-label="Dismiss until tomorrow"
          onClick={async () => {
            await db.settings.put({ key: BANNER_DISMISSED_KEY, value: today });
            setShow(false);
          }}
        >
          ✕
        </button>
      </div>
      <p className="muted small-text">Last backup: {lastBackupText(lastAt)}. Save a copy to iCloud Drive.</p>
      <button className="button primary" onClick={a.backUp} disabled={!!a.busy}>
        Back up now
      </button>
      <ActionStatus a={a} />
    </section>
  );
}
