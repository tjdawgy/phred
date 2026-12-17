// Import results (D54): paste the CSV made in the planning project → preview → import
// (one transaction, Undo). Same pattern as restore: nothing changes until Import.
import { useState } from 'react';
import { db } from '../db';
import { LAB_CSV_HEADER, parseLabCsv, planImport, type ImportPlan } from '../labs/import';
import { applyImport, loadLabs, undoImport } from '../labs/store';
import { goBack } from '../router';
import { useToast } from '../ui/Toast';
import { BackBar } from './BackBar';
import { longDay } from './LabParts';

type State = { step: 'start'; pasteBox: boolean; text: string } | { step: 'preview'; plan: ImportPlan } | { step: 'error'; message: string };

export function LabImportScreen() {
  const toast = useToast();
  const [s, setS] = useState<State>({ step: 'start', pasteBox: false, text: '' });
  const [busy, setBusy] = useState(false);

  const read = async (text: string) => {
    const parsed = parseLabCsv(text);
    if (parsed.error) return setS({ step: 'error', message: parsed.error });
    setS({ step: 'preview', plan: planImport(parsed, await loadLabs(db)) });
  };

  return (
    <main>
      <BackBar title="Import results" />
      {s.step === 'start' && (
        <>
          <section className="card">
            <p className="small-text">
              Copy the import text (CSV) made from your lab PDF in the planning project, then tap Paste. You'll see a preview before
              anything is saved.
            </p>
            <button
              className="button primary"
              onClick={async () => {
                // readText must be called directly in the tap (iOS).
                let text = '';
                try {
                  text = await navigator.clipboard.readText();
                } catch {
                  text = '';
                }
                if (text.trim()) read(text);
                else setS({ step: 'start', pasteBox: true, text: '' });
              }}
            >
              Paste from clipboard
            </button>
            {!s.pasteBox && (
              <button className="text-link" onClick={() => setS({ ...s, pasteBox: true })}>
                Paste into a box instead
              </button>
            )}
          </section>
          {s.pasteBox && (
            <section className="card">
              <p className="muted small-text">Couldn't read the clipboard. Long-press the box and choose Paste.</p>
              <textarea className="text lab-paste" value={s.text} onChange={(e) => setS({ ...s, text: e.target.value })} placeholder={LAB_CSV_HEADER.join(',')} />
              <button className="button primary" disabled={!s.text.trim()} onClick={() => read(s.text)}>
                Check
              </button>
            </section>
          )}
          <FormatHelp />
        </>
      )}

      {s.step === 'error' && (
        <section className="card">
          <p className="error">{s.message}</p>
          <button className="button secondary" onClick={() => setS({ step: 'start', pasteBox: false, text: '' })}>
            Try again
          </button>
          <FormatHelp />
        </section>
      )}

      {s.step === 'preview' && (
        <Preview
          plan={s.plan}
          busy={busy}
          onCancel={() => setS({ step: 'start', pasteBox: false, text: '' })}
          onImport={async () => {
            setBusy(true);
            try {
              const undo = await applyImport(db, s.plan);
              goBack();
              toast(`Imported ${s.plan.resultCount} result${s.plan.resultCount === 1 ? '' : 's'}`, () => undoImport(db, undo));
            } catch (err) {
              setS({ step: 'error', message: `Import failed, and nothing was changed. ${err instanceof Error ? err.message : String(err)}` });
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </main>
  );
}

function Preview({ plan, busy, onImport, onCancel }: { plan: ImportPlan; busy: boolean; onImport: () => void; onCancel: () => void }) {
  return (
    <>
      <section className="card restore-preview">
        <h3>
          {plan.panels.length} panel{plan.panels.length === 1 ? '' : 's'} · {plan.resultCount} result{plan.resultCount === 1 ? '' : 's'}
        </h3>
        <ul className="preview-list">
          {plan.panels.map((p) => (
            <li key={p.key}>
              <span>
                {longDay(p.date)}
                {p.lab && <span className="muted"> · {p.lab}</span>}
                {p.existingId != null && <span className="muted"> · adds to the panel you have</span>}
              </span>
              <span className="num">{p.rows.length}</span>
            </li>
          ))}
        </ul>
        {plan.newMarkers.length > 0 && (
          <>
            <h3>New markers ({plan.newMarkers.length})</h3>
            <p className="small-text muted">{plan.newMarkers.map((m) => m.name + (m.tracked ? ' ★' : '')).join(', ')}</p>
          </>
        )}
        {plan.replacements.length > 0 && (
          <>
            <h3>Replaces ({plan.replacements.length})</h3>
            <ul className="preview-list">
              {plan.replacements.map((r, i) => (
                <li key={i}>
                  <span>
                    {r.marker} <span className="muted">· {longDay(r.date)}</span>
                  </span>
                  <span className="num">
                    {r.oldValue} → {r.newValue}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        {plan.bad.length > 0 && (
          <>
            <h3 className="lab-bad-title">Couldn't read ({plan.bad.length}) · these rows are skipped</h3>
            <ul className="lab-bad">
              {plan.bad.map((b) => (
                <li key={b.line}>
                  <div className="small-text">
                    Line {b.line}: {b.reason}
                  </div>
                  <div className="mono muted one-line">{b.text}</div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <button className="button primary" disabled={busy || plan.resultCount === 0} onClick={onImport}>
        Import {plan.resultCount} result{plan.resultCount === 1 ? '' : 's'}
      </button>
      <button className="button secondary" onClick={onCancel}>
        Cancel
      </button>
    </>
  );
}

function FormatHelp() {
  return (
    <details className="card small lab-format">
      <summary className="muted small-text">Import format</summary>
      <p className="small-text">CSV with this header line:</p>
      <p className="mono small-text">{LAB_CSV_HEADER.join(',')}</p>
      <p className="muted small-text">
        date is YYYY-MM-DD. value is a number or text like "&lt;0.5" or "Negative". fasting and tracked are yes, no or blank. Ranges can be
        blank. Rows with the same date and lab form one panel. Settings → Export CSV gives labs.csv in this same format.
      </p>
    </details>
  );
}
