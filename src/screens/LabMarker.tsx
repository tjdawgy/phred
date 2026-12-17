// Marker detail (D55): latest value, the range band, every result, star/unstar,
// edit/delete a result, and "Changed between draws".
import { useEffect, useState } from 'react';
import { db, type LabResult, type NutrientGoal, type SupplementItem, type Target } from '../db';
import { GOALS_EVENT } from '../goals';
import {
  changesBetweenDraws,
  changeSinceLast,
  changeText,
  markerHistory,
  optimalRange,
  PROVIDER_NOTE,
  rangeText,
  referenceRange,
  resultStatus,
  valueLabel,
} from '../labs/labs';
import { deleteMarker, restoreMarker, setTracked, updateMarker, useLabs } from '../labs/store';
import { goBack, navigate } from '../router';
import { Sparkline } from '../ui/Sparkline';
import { useToast } from '../ui/Toast';
import { BackBar } from './BackBar';
import { longDay, RangeBand, ResultSheet, shortDay, StatusChip } from './LabParts';

/** Supplement items and every goal version, for "Changed between draws". */
function useChangeSources(): { items: SupplementItem[]; targets: Target[]; nutrientGoals: NutrientGoal[] } | null {
  const [data, setData] = useState<{ items: SupplementItem[]; targets: Target[]; nutrientGoals: NutrientGoal[] } | null>(null);
  useEffect(() => {
    const load = () =>
      Promise.all([db.supplementItems.toArray(), db.targets.toArray(), db.nutrientGoals.toArray()]).then(([items, targets, nutrientGoals]) =>
        setData({ items, targets, nutrientGoals }),
      );
    load();
    window.addEventListener(GOALS_EVENT, load);
    return () => window.removeEventListener(GOALS_EVENT, load);
  }, []);
  return data;
}

export function LabMarkerScreen({ id }: { id: string }) {
  const d = useLabs(db);
  const sources = useChangeSources();
  const toast = useToast();
  const [editing, setEditing] = useState<LabResult | null>(null);
  const [editMarker, setEditMarker] = useState<{ name: string; category: string; unit: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!d) return <main />;
  const marker = d.markers.find((m) => m.id === Number(id));
  if (!marker)
    return (
      <main>
        <BackBar title="Marker" />
        <p className="muted">This marker no longer exists.</p>
      </main>
    );
  const history = markerHistory(marker.id!, d.panels, d.results);
  const latest = history.at(-1);
  const status = latest ? resultStatus(latest.result) : null;
  const change = changeSinceLast(history);
  const ref = latest ? rangeText(referenceRange(latest.result)) : '';
  const opt = latest ? rangeText(optimalRange(latest.result)) : '';
  const between = sources ? changesBetweenDraws(history.map((h) => h.panel), sources.items, sources.targets, sources.nutrientGoals) : [];

  return (
    <main>
      <BackBar title={marker.name} />
      <section className="card">
        <div className="split">
          <div>
            <div className="big-value">
              {latest ? valueLabel(latest.result) : '—'} <span className="unit">{latest?.result.unit || marker.unit}</span>
            </div>
            <div className="label">{latest ? longDay(latest.panel.date) : 'No results yet'}</div>
          </div>
          <div className="right">
            <button className={`button small ${marker.tracked ? 'primary' : 'secondary'}`} onClick={() => setTracked(db, marker.id!, !marker.tracked)}>
              {marker.tracked ? '★ Tracked' : '☆ Track'}
            </button>
          </div>
        </div>
        {status && (
          <div className="lab-status-line">
            <StatusChip s={status} />
            {change && (
              <span className="muted small-text">
                {changeText(change)} since {shortDay(change.previous.panel.date)}
              </span>
            )}
          </div>
        )}
        {status?.status === 'outside' && <p className="lab-provider small-text">{PROVIDER_NOTE}</p>}
        {status?.status === 'outsideOptimal' && <p className="muted small-text">Inside the reference range, outside your optimal range.</p>}
        {status?.approximate && <p className="muted small-text">≈ The result is printed as a limit ({latest!.result.valueText}), so the status is an estimate.</p>}
        {latest && <RangeBand r={latest.result} />}
        {latest && (ref || opt) && (
          <div className="muted small-text">
            {ref && <>Reference {ref}</>}
            {latest.result.refText && latest.result.refText !== ref && <> (printed “{latest.result.refText}”)</>}
            {ref && opt && ' · '}
            {opt && <>Optimal {opt}</>}
          </div>
        )}
        {history.filter((h) => h.result.value != null).length >= 2 && (
          <div className="spark-row">
            <span className="label">{history.length} results</span>
            <Sparkline values={history.map((h) => h.result.value)} label={`${marker.name} across panels`} />
          </div>
        )}
      </section>

      <h2>Results</h2>
      <section className="card">
        {history.length === 0 && <p className="muted">No results.</p>}
        <ul className="entries">
          {[...history].reverse().map((h) => (
            <li key={h.result.id}>
              <button className="entry lab-entry" onClick={() => setEditing(h.result)}>
                <span className="entry-time">{shortDay(h.panel.date)}</span>
                <span className="entry-amount">
                  {valueLabel(h.result)} <span className="unit">{h.result.unit}</span>
                </span>
                <StatusChip s={resultStatus(h.result)} />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {between.length > 0 && (
        <>
          <h2>Changed between draws</h2>
          {[...between].reverse().map((b) => {
            const c = changeSinceLast(history, b.to.id);
            return (
              <section className="card small" key={`${b.from.id}-${b.to.id}`}>
                <div className="lab-between-head">
                  <strong>
                    {shortDay(b.from.date)} → {shortDay(b.to.date)}
                  </strong>
                  {c && <span className="muted small-text">{changeText(c)}</span>}
                </div>
                {b.changes.length === 0 ? (
                  <p className="muted small-text">No supplement or goal changes logged.</p>
                ) : (
                  <ul className="lab-changes">
                    {b.changes.map((x, i) => (
                      <li key={i}>
                        <span className="muted">{shortDay(x.date)}</span> {x.text}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </>
      )}

      <h2>Marker</h2>
      <section className="card">
        {!editMarker ? (
          <>
            <div className="muted small-text">
              {marker.category || 'Other'}
              {marker.unit && ` · ${marker.unit}`}
            </div>
            <div className="button-row">
              <button className="button secondary small" onClick={() => setEditMarker({ name: marker.name, category: marker.category, unit: marker.unit })}>
                Edit marker
              </button>
              {history.length === 0 && (
                <button
                  className="button danger-text small"
                  onClick={async () => {
                    const row = await deleteMarker(db, marker.id!);
                    goBack();
                    if (row) toast(`Deleted ${row.name}`, () => restoreMarker(db, row));
                  }}
                >
                  Delete marker
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <label className="field">
              <span className="label">Name</span>
              <input className="text" value={editMarker.name} onChange={(e) => setEditMarker({ ...editMarker, name: e.target.value })} />
            </label>
            <div className="field-row">
              <label className="field">
                <span className="label">Category</span>
                <input className="text" value={editMarker.category} onChange={(e) => setEditMarker({ ...editMarker, category: e.target.value })} />
              </label>
              <label className="field">
                <span className="label">Usual unit</span>
                <input className="text" value={editMarker.unit} onChange={(e) => setEditMarker({ ...editMarker, unit: e.target.value })} />
              </label>
            </div>
            {error && <p className="error small-text">{error}</p>}
            <div className="button-row">
              <button
                className="button primary small"
                onClick={async () => {
                  try {
                    await updateMarker(db, marker.id!, editMarker);
                    setEditMarker(null);
                    setError(null);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                Save
              </button>
              <button
                className="button secondary small"
                onClick={() => {
                  setEditMarker(null);
                  setError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </>
        )}
      </section>
      <button className="text-link" onClick={() => navigate({ name: 'labPanels' })}>
        All panels
      </button>

      {editing && <ResultSheet panelId={editing.panelId} result={editing} markers={d.markers} results={d.results} onClose={() => setEditing(null)} />}
    </main>
  );
}
