import { useCallback, useEffect, useState } from 'react';
import { db, type HealthSample, type ImportRecord } from './db';
import { deleteAllData, importPayload, type ImportOutcome } from './importer';
import { latestSleepNight, summarizeByType } from './summary';
import CorosSection from './coros/CorosSection';

const SHORTCUT_URL = 'shortcuts://run-shortcut?name=Health%20Sync%20Test';

function runningMode(): string {
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return standalone ? 'Home screen app' : 'Safari tab';
}

function formatBytes(n: number | undefined): string {
  if (n === undefined) return '?';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function formatTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

export default function App() {
  const [mode, setMode] = useState(runningMode);
  const [persist, setPersist] = useState('checking…');
  const [estimate, setEstimate] = useState('checking…');
  const [url, setUrl] = useState({ search: location.search, hash: location.hash });
  const [backHint, setBackHint] = useState(false);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [manualText, setManualText] = useState('');
  const [showManual, setShowManual] = useState(false);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const [samples, setSamples] = useState<HealthSample[]>([]);
  const [imports, setImports] = useState<ImportRecord[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const refreshStorage = useCallback(async () => {
    if (!navigator.storage?.estimate) {
      setEstimate('Not supported');
      return;
    }
    const e = await navigator.storage.estimate();
    setEstimate(`${formatBytes(e.usage)} used of ${formatBytes(e.quota)}`);
  }, []);

  const refreshData = useCallback(async () => {
    setSamples(await db.healthSamples.orderBy('id').toArray());
    setImports(await db.imports.orderBy('id').reverse().toArray());
    await refreshStorage();
  }, [refreshStorage]);

  // On launch: ask for persistent storage, load stored data.
  useEffect(() => {
    (async () => {
      if (!navigator.storage?.persist) {
        setPersist('Not supported');
      } else {
        try {
          const granted = await navigator.storage.persist();
          setPersist(granted ? 'Granted (persistent)' : 'Not granted (may be cleared)');
        } catch (err) {
          setPersist(`Error: ${String(err)}`);
        }
      }
      await refreshData();
    })();
  }, [refreshData]);

  // Coming back from the Shortcut: highlight the Paste button.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        setBackHint(true);
        setMode(runningMode());
        setUrl({ search: location.search, hash: location.hash });
      }
    };
    const onUrl = () => setUrl({ search: location.search, hash: location.hash });
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('hashchange', onUrl);
    window.addEventListener('popstate', onUrl);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('hashchange', onUrl);
      window.removeEventListener('popstate', onUrl);
    };
  }, []);

  async function runImport(text: string) {
    setBusy(true);
    try {
      const result = await importPayload(db, text);
      setOutcome(result);
      if (result.ok) {
        setManualText('');
        setShowManual(false);
      }
      await refreshData();
    } catch (err) {
      setOutcome({ ok: false, error: `Saving failed: ${String(err)}` });
    } finally {
      setBusy(false);
    }
  }

  // Must call readText() directly inside the tap handler (iOS requirement).
  function onPasteTap() {
    setBackHint(false);
    setPasteError(null);
    if (!navigator.clipboard?.readText) {
      setPasteError('This browser does not allow reading the clipboard.');
      setShowManual(true);
      return;
    }
    navigator.clipboard.readText().then(
      (text) => runImport(text),
      (err) => {
        setPasteError(`Couldn't read the clipboard: ${err?.name ?? ''} ${err?.message ?? String(err)}`.trim());
        setShowManual(true);
      },
    );
  }

  async function onDeleteAll() {
    await deleteAllData(db);
    setConfirmDelete(false);
    setOutcome(null);
    await refreshData();
  }

  const types = summarizeByType(samples);
  const night = latestSleepNight(samples);

  return (
    <main>
      <h1>Health Sync Test</h1>

      <section className="card">
        <dl>
          <dt>Running mode</dt>
          <dd>{mode}</dd>
          <dt>Storage</dt>
          <dd>
            {persist}
            <br />
            {estimate}
          </dd>
          <dt>URL query</dt>
          <dd className="mono">{url.search || '(none)'}</dd>
          <dt>URL hash</dt>
          <dd className="mono">{url.hash || '(none)'}</dd>
        </dl>
      </section>

      <a className="button secondary" href={SHORTCUT_URL}>
        Run Health Sync Test
      </a>

      <button
        className={`button primary big${backHint ? ' highlight' : ''}`}
        onClick={onPasteTap}
        disabled={busy}
      >
        {busy ? 'Importing…' : backHint ? 'Back from the Shortcut? Tap to paste.' : 'Paste from Shortcut'}
      </button>

      {pasteError && <p className="error">{pasteError}</p>}

      {showManual ? (
        <section className="card">
          <label htmlFor="manual">Paste the Shortcut's text here:</label>
          <textarea
            id="manual"
            rows={8}
            value={manualText}
            onChange={(e) => setManualText(e.target.value)}
            placeholder={'HSYNC1\ntype|start|end|value|unit|source'}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <button
            className="button primary"
            onClick={() => runImport(manualText)}
            disabled={busy || manualText.trim() === ''}
          >
            Import pasted text
          </button>
        </section>
      ) : (
        <button className="link" onClick={() => setShowManual(true)}>
          Paste manually instead
        </button>
      )}

      {outcome && <ImportResult outcome={outcome} />}

      <h2>Stored data by type</h2>
      {types.length === 0 && <p className="muted">No data yet.</p>}
      {types.map((t) => (
        <section className="card" key={t.type}>
          <h3>
            {t.type} <span className="muted">· {t.count}</span>
          </h3>
          <dl>
            <dt>Earliest start</dt>
            <dd>{formatTime(t.earliestStart)}</dd>
            <dt>Latest end</dt>
            <dd>{formatTime(t.latestEnd)}</dd>
            <dt>Sources</dt>
            <dd>{t.sources.join(', ')}</dd>
          </dl>
          <div className="rows">
            {t.firstRows.map((r) => (
              <div className="mono row" key={r.id}>
                {[r.type, r.start, r.end ?? '', r.value ?? '', r.unit, r.source, ...r.extra].join(' | ')}
              </div>
            ))}
          </div>
        </section>
      ))}

      {night && (
        <>
          <h2>Last night's sleep</h2>
          <section className="card">
            <p className="muted">
              Morning of {night.morning} · {night.sampleCount} samples
            </p>
            <dl>
              {night.stages.map((s) => (
                <div key={s.stage} className="pair">
                  <dt>{s.stage}</dt>
                  <dd>
                    {s.minutes} min ({Math.floor(s.minutes / 60)}h {s.minutes % 60}m)
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </>
      )}

      <h2>Import history</h2>
      {imports.length === 0 && <p className="muted">No imports yet.</p>}
      {imports.map((i) => (
        <section className="card small" key={i.id}>
          <strong>{formatTime(i.importedAt)}</strong>
          <div className="muted">
            {i.lineCount} lines · {i.addedCount} added · {i.duplicateCount} duplicates · {i.errorCount} errors
          </div>
        </section>
      ))}

      <h2>Danger zone</h2>
      {confirmDelete ? (
        <section className="card danger">
          <p>Delete all imports and health samples on this phone? This can't be undone. (COROS sign-in is kept.)</p>
          <button className="button destructive" onClick={onDeleteAll}>
            Yes, delete everything
          </button>
          <button className="button secondary" onClick={() => setConfirmDelete(false)}>
            Cancel
          </button>
        </section>
      ) : (
        <button className="button destructive-outline" onClick={() => setConfirmDelete(true)}>
          Delete all test data
        </button>
      )}

      <CorosSection />
    </main>
  );
}

function ImportResult({ outcome }: { outcome: ImportOutcome }) {
  if (!outcome.ok) {
    return (
      <section className="card danger">
        <h3>Import rejected</h3>
        <p>{outcome.error}</p>
      </section>
    );
  }
  const r = outcome.importRecord;
  return (
    <section className="card">
      <h3>Import finished</h3>
      <div className="stats">
        <div>
          <strong>{r.addedCount}</strong>
          <span>added</span>
        </div>
        <div>
          <strong>{r.duplicateCount}</strong>
          <span>duplicates</span>
        </div>
        <div>
          <strong>{r.errorCount}</strong>
          <span>errors</span>
        </div>
      </div>
      {outcome.badLines.length > 0 && (
        <>
          <h4>Bad lines</h4>
          {outcome.badLines.map((b) => (
            <div className="bad" key={b.lineNumber}>
              <div>
                Line {b.lineNumber}: {b.reason}
              </div>
              <div className="mono">{b.text}</div>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
