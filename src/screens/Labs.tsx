// Labs (D53–D56): the Health tab's Labs row, the Labs screen (Next labs card, tracked
// markers, then every marker by category), the Next labs page (date + prep checklist)
// and Today's Labs prep card.
import { useState } from 'react';
import { db, type LabMarker, type PrepItem, type PrepLeadTime } from '../db';
import {
  byPanelDate,
  changeSinceLast,
  changeText,
  daysUntil,
  groupByCategory,
  isPrepDone,
  LEAD_LABEL,
  LEAD_TIMES,
  markerHistory,
  nextDrawDate,
  NEXT_DRAW_MONTHS,
  PREP_CARD_DAYS,
  prepCardShown,
  prepDue,
  resultStatus,
  valueLabel,
} from '../labs/labs';
import { saveLabSettings, setPrepDone, useLabs, type LabsData } from '../labs/store';
import { navigate } from '../router';
import { ChevronRight } from '../ui/icons';
import { Sparkline } from '../ui/Sparkline';
import { isoDate } from '../util/time';
import { BackBar } from './BackBar';
import { daysAwayText, longDay, shortDay, StatusChip, weekdayDay } from './LabParts';

const today = () => isoDate(new Date());

/** Results outside the reference range in the latest panel. */
function latestPanelSummary(d: LabsData) {
  const latest = [...d.panels].sort(byPanelDate).at(-1);
  if (!latest) return null;
  const outside = d.results.filter((r) => r.panelId === latest.id && resultStatus(r).status === 'outside').length;
  return { latest, outside };
}

/** Health tab: "Last panel Nov 25, 2026 · 5 outside range · next ~May 25" → Labs. */
export function LabsRow({ version }: { version: number }) {
  const d = useLabs(db, version);
  if (!d) return null;
  const s = latestPanelSummary(d);
  const next = nextDrawDate(d.settings.nextDrawDate, d.panels);
  const parts = s
    ? [`Last panel ${longDay(s.latest.date)}`, `${s.outside} outside range`, next ? `next ${d.settings.nextDrawDate ? '' : '~'}${shortDay(next)}` : null]
    : ['No results yet · import or add a panel'];
  return (
    <section className="card small">
      <button className="workout" onClick={() => navigate({ name: 'labs' })}>
        <span>
          <strong>Labs</strong>
          <span className="muted block">{parts.filter(Boolean).join(' · ')}</span>
        </span>
        <span className="chevron">
          <ChevronRight />
        </span>
      </button>
    </section>
  );
}

/** The Labs screen. */
export function LabsScreen() {
  const d = useLabs(db);
  if (!d) return <main />;
  const tracked = d.markers.filter((m) => m.tracked).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const groups = groupByCategory(d.markers);
  return (
    <main>
      <BackBar title="Labs" />
      <NextLabsCard d={d} />
      <div className="button-row">
        <button className="button primary small" onClick={() => navigate({ name: 'labImport' })}>
          Import results
        </button>
        <button className="button secondary small" onClick={() => navigate({ name: 'labPanels' })}>
          Panels ({d.panels.length})
        </button>
      </div>
      {d.markers.length === 0 && (
        <p className="muted">No lab results yet. Import the CSV from your planning project, or open Panels to add one by hand.</p>
      )}
      {tracked.length > 0 && (
        <>
          <h2>Tracked</h2>
          <section className="card lab-list">
            {tracked.map((m) => (
              <MarkerRow key={m.id} m={m} d={d} />
            ))}
          </section>
        </>
      )}
      {groups.map((g) => (
        <details className="card lab-group" key={g.category} open>
          <summary>
            <span className="card-title">{g.category}</span>
            <span className="muted small-text">{g.markers.length}</span>
          </summary>
          <div className="lab-list">
            {g.markers.map((m) => (
              <MarkerRow key={m.id} m={m} d={d} />
            ))}
          </div>
        </details>
      ))}
    </main>
  );
}

function MarkerRow({ m, d }: { m: LabMarker; d: LabsData }) {
  const history = markerHistory(m.id!, d.panels, d.results);
  const latest = history.at(-1);
  const change = changeSinceLast(history);
  const values = history.map((h) => h.result.value);
  return (
    <button className="lab-row" onClick={() => navigate({ name: 'labMarker', id: String(m.id) })}>
      <span className="lab-row-main">
        <span className="lab-name one-line">
          {m.tracked && <span className="star on">★</span>}
          {m.name}
        </span>
        <span className="lab-value">
          {latest ? valueLabel(latest.result) : '—'} <span className="unit">{latest?.result.unit || m.unit}</span>
        </span>
      </span>
      <span className="lab-row-side">
        {latest && <StatusChip s={resultStatus(latest.result)} />}
        {change && <span className="lab-change muted small-text">{changeText(change)}</span>}
      </span>
      <span className="lab-row-spark">{values.filter((v) => v != null).length >= 2 && <Sparkline values={values} label={`${m.name} across panels`} />}</span>
    </button>
  );
}

/** Next labs: date, days away, Edit, Prep checklist. */
function NextLabsCard({ d }: { d: LabsData }) {
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState('');
  const next = nextDrawDate(d.settings.nextDrawDate, d.panels);
  const isDefault = !d.settings.nextDrawDate;
  const now = today();
  return (
    <section className="card">
      <h2 className="card-title">Next labs</h2>
      {!editing && (
        <>
          {next ? (
            <div className="split">
              <div>
                <div className="log-value">{weekdayDay(next)}</div>
                <div className="label">
                  {daysAwayText(daysUntil(now, next))}
                  {isDefault ? ` · ${NEXT_DRAW_MONTHS} months after the last panel` : ''}
                </div>
              </div>
            </div>
          ) : (
            <p className="muted">No date yet. It's set 6 months after your latest panel, or pick one.</p>
          )}
          <div className="button-row">
            <button
              className="button secondary small"
              onClick={() => {
                setDate(next ?? now);
                setEditing(true);
              }}
            >
              Edit
            </button>
            <button className="button secondary small" onClick={() => navigate({ name: 'labNext' })}>
              Prep checklist
            </button>
          </div>
        </>
      )}
      {editing && (
        <>
          <label className="field inline-field">
            <span className="label">Draw date</span>
            <input className="text" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <div className="button-row">
            <button
              className="button primary small"
              disabled={!/^\d{4}-\d{2}-\d{2}$/.test(date)}
              onClick={async () => {
                await saveLabSettings(db, { nextDrawDate: date });
                setEditing(false);
              }}
            >
              Save
            </button>
            <button className="button secondary small" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
          {!isDefault && (
            <button
              className="text-link"
              onClick={async () => {
                await saveLabSettings(db, { nextDrawDate: null });
                setEditing(false);
              }}
            >
              Use the default ({NEXT_DRAW_MONTHS} months after the last panel)
            </button>
          )}
        </>
      )}
    </section>
  );
}

const newPrepId = () => `prep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** Next labs page: the draw date and the whole prep checklist (check off, edit, add, remove). */
export function NextLabsScreen() {
  const d = useLabs(db);
  const [editing, setEditing] = useState<PrepItem[] | null>(null);
  if (!d) return <main />;
  const next = nextDrawDate(d.settings.nextDrawDate, d.panels);
  const now = today();
  return (
    <main>
      <BackBar title="Next labs" />
      <NextLabsCard d={d} />
      <h2>Prep checklist</h2>
      {!editing && (
        <>
          {LEAD_TIMES.map((lt) => {
            const items = d.settings.prepItems.filter((i) => i.leadTime === lt);
            if (!items.length) return null;
            return (
              <section className="card" key={lt}>
                <h2 className="card-title">{LEAD_LABEL[lt]}</h2>
                <PrepChecks items={items} draw={next} />
              </section>
            );
          })}
          {d.settings.prepItems.length === 0 && <p className="muted">No prep items.</p>}
          {next && daysUntil(now, next) > PREP_CARD_DAYS && <p className="muted small-text">Today shows the items due from {PREP_CARD_DAYS} days before the draw.</p>}
          <button className="button secondary" onClick={() => setEditing(d.settings.prepItems.map((i) => ({ ...i })))}>
            Edit list
          </button>
        </>
      )}
      {editing && (
        <section className="card">
          <ul className="prep-edit">
            {editing.map((item, i) => (
              <li key={item.id}>
                <input
                  className="text"
                  value={item.text}
                  aria-label="Prep item"
                  onChange={(e) => setEditing(editing.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                />
                <select
                  className="text"
                  value={item.leadTime}
                  aria-label="When"
                  onChange={(e) => setEditing(editing.map((x, j) => (j === i ? { ...x, leadTime: e.target.value as PrepLeadTime } : x)))}
                >
                  {LEAD_TIMES.map((lt) => (
                    <option key={lt} value={lt}>
                      {LEAD_LABEL[lt]}
                    </option>
                  ))}
                </select>
                <button className="icon-button small-x" aria-label="Remove" onClick={() => setEditing(editing.filter((_, j) => j !== i))}>
                  ✕
                </button>
              </li>
            ))}
          </ul>
          <button className="button secondary small" onClick={() => setEditing([...editing, { id: newPrepId(), text: '', leadTime: 'morning', doneFor: null }])}>
            + Add item
          </button>
          <div className="button-row">
            <button
              className="button primary small"
              onClick={async () => {
                await saveLabSettings(db, { prepItems: editing.map((i) => ({ ...i, text: i.text.trim() })).filter((i) => i.text) });
                setEditing(null);
              }}
            >
              Save
            </button>
            <button className="button secondary small" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </section>
      )}
    </main>
  );
}

function PrepChecks({ items, draw }: { items: PrepItem[]; draw: string | null }) {
  return (
    <ul className="prep-list">
      {items.map((i) => (
        <li key={i.id}>
          <label className="toggle">
            <input type="checkbox" checked={isPrepDone(i, draw)} disabled={!draw} onChange={(e) => draw && setPrepDone(db, i.id, draw, e.target.checked)} />
            <span className={isPrepDone(i, draw) ? 'muted' : ''}>{i.text}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}

/** Today: from 14 days before the next draw, the prep items due now (by lead time). Hidden otherwise. */
export function LabsPrepCard({ version }: { version: number }) {
  const d = useLabs(db, version);
  if (!d) return null;
  const now = today();
  const next = nextDrawDate(d.settings.nextDrawDate, d.panels);
  if (!prepCardShown(next, now)) return null;
  const due = prepDue(d.settings.prepItems, next, now);
  const groups = LEAD_TIMES.map((lt) => ({ lt, items: due.filter((i) => i.leadTime === lt) })).filter((g) => g.items.length);
  return (
    <section className="card">
      <h2 className="card-title">Labs prep</h2>
      <div className="label">
        Draw {weekdayDay(next!)} · {daysAwayText(daysUntil(now, next!))}
      </div>
      {groups.length === 0 && <p className="muted small-text">Nothing to do yet.</p>}
      {groups.map((g) => (
        <div key={g.lt} className="prep-group">
          <div className="label">{LEAD_LABEL[g.lt]}</div>
          <PrepChecks items={g.items} draw={next} />
        </div>
      ))}
      <button className="text-link" onClick={() => navigate({ name: 'labNext' })}>
        Full checklist
      </button>
    </section>
  );
}
