// Panels (D53, D54): every panel with its date and count; one panel's results
// (see / edit / add by hand), its details, and Delete panel (confirm + Undo).
import { useState } from 'react';
import { db, type LabPanel, type LabResult } from '../db';
import { byMarkerOrder, byPanelDate, categoryOf, resultStatus, valueLabel } from '../labs/labs';
import { deletePanel, restorePanel, savePanel, useLabs, type PanelInput } from '../labs/store';
import { goBack, navigate, replacePage } from '../router';
import { ChevronRight } from '../ui/icons';
import { useToast } from '../ui/Toast';
import { isoDate } from '../util/time';
import { BackBar } from './BackBar';
import { longDay, ResultSheet, StatusChip } from './LabParts';

export function LabPanelsScreen() {
  const d = useLabs(db);
  if (!d) return <main />;
  const panels = [...d.panels].sort(byPanelDate).reverse();
  return (
    <main>
      <BackBar title="Panels" />
      <div className="button-row">
        <button className="button primary small" onClick={() => navigate({ name: 'labPanel', id: 'new' })}>
          + Add panel
        </button>
        <button className="button secondary small" onClick={() => navigate({ name: 'labImport' })}>
          Import results
        </button>
      </div>
      {panels.length === 0 && <p className="muted">No panels yet.</p>}
      {panels.map((p) => {
        const rs = d.results.filter((r) => r.panelId === p.id);
        const outside = rs.filter((r) => resultStatus(r).status === 'outside').length;
        return (
          <section className="card small" key={p.id}>
            <button className="workout" onClick={() => navigate({ name: 'labPanel', id: String(p.id) })}>
              <span className="row-text">
                <strong>{longDay(p.date)}</strong>
                <span className="muted block">
                  {[p.lab, `${rs.length} result${rs.length === 1 ? '' : 's'}`, outside ? `${outside} outside range` : null].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="chevron">
                <ChevronRight />
              </span>
            </button>
          </section>
        );
      })}
    </main>
  );
}

const emptyPanel = (): PanelInput => ({ date: isoDate(new Date()), lab: '', orderedBy: '', fasting: null, notes: '' });

function PanelForm({ initial, onSave, onCancel, saveLabel }: { initial: PanelInput; onSave: (p: PanelInput) => Promise<void>; onCancel?: () => void; saveLabel: string }) {
  const [p, setP] = useState(initial);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(p.date);
  return (
    <section className="card">
      <label className="field inline-field">
        <span className="label">Draw date</span>
        <input className="text" type="date" value={p.date} onChange={(e) => setP({ ...p, date: e.target.value })} />
      </label>
      <div className="field-row">
        <label className="field">
          <span className="label">Lab</span>
          <input className="text" value={p.lab} onChange={(e) => setP({ ...p, lab: e.target.value })} placeholder="e.g. Quest" />
        </label>
        <label className="field">
          <span className="label">Ordered by</span>
          <input className="text" value={p.orderedBy} onChange={(e) => setP({ ...p, orderedBy: e.target.value })} />
        </label>
      </div>
      <div className="field">
        <span className="label">Fasting</span>
        <div className="segmented three">
          {([
            [true, 'Yes'],
            [false, 'No'],
            [null, 'Not noted'],
          ] as const).map(([v, label]) => (
            <button key={label} type="button" className={p.fasting === v ? 'on' : ''} onClick={() => setP({ ...p, fasting: v })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span className="label">Notes</span>
        <textarea className="text note" value={p.notes} onChange={(e) => setP({ ...p, notes: e.target.value })} />
      </label>
      <div className="button-row">
        <button className="button primary small" disabled={!valid} onClick={() => onSave({ ...p, lab: p.lab.trim(), orderedBy: p.orderedBy.trim(), notes: p.notes.trim() })}>
          {saveLabel}
        </button>
        {onCancel && (
          <button className="button secondary small" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </section>
  );
}

export function LabPanelScreen({ id }: { id: string }) {
  const d = useLabs(db);
  const toast = useToast();
  const [editingDetails, setEditingDetails] = useState(false);
  const [sheet, setSheet] = useState<{ result?: LabResult } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  if (!d) return <main />;

  if (id === 'new')
    return (
      <main>
        <BackBar title="Add panel" />
        <PanelForm
          initial={emptyPanel()}
          saveLabel="Save panel"
          onSave={async (p) => {
            const newId = await savePanel(db, null, p);
            replacePage({ name: 'labPanel', id: String(newId) });
          }}
        />
      </main>
    );

  const panel = d.panels.find((p) => p.id === Number(id));
  if (!panel)
    return (
      <main>
        <BackBar title="Panel" />
        <p className="muted">This panel no longer exists.</p>
      </main>
    );
  const markers = new Map(d.markers.map((m) => [m.id!, m]));
  const rs = d.results
    .filter((r) => r.panelId === panel.id && markers.has(r.markerId))
    .sort((a, b) => categoryOf(markers.get(a.markerId)!).localeCompare(categoryOf(markers.get(b.markerId)!)) || byMarkerOrder(markers.get(a.markerId)!, markers.get(b.markerId)!));

  return (
    <main>
      <BackBar title={longDay(panel.date)} />
      {editingDetails ? (
        <PanelForm
          initial={pick(panel)}
          saveLabel="Save"
          onCancel={() => setEditingDetails(false)}
          onSave={async (p) => {
            await savePanel(db, panel.id!, p);
            setEditingDetails(false);
          }}
        />
      ) : (
        <section className="card">
          <div className="muted small-text">
            {[panel.lab || 'Lab not noted', panel.orderedBy && `ordered by ${panel.orderedBy}`, panel.fasting == null ? null : panel.fasting ? 'fasting' : 'not fasting']
              .filter(Boolean)
              .join(' · ')}
          </div>
          {panel.notes && <p className="small-text">{panel.notes}</p>}
          <button className="text-link" onClick={() => setEditingDetails(true)}>
            Edit details
          </button>
        </section>
      )}

      <h2>Results ({rs.length})</h2>
      <section className="card">
        {rs.length === 0 && <p className="muted">No results yet.</p>}
        <ul className="entries">
          {rs.map((r) => {
            const m = markers.get(r.markerId)!;
            return (
              <li key={r.id}>
                <button className="entry lab-entry" onClick={() => setSheet({ result: r })}>
                  <span className="row-text clamp-2">{m.name}</span>
                  <span className="row-nums wide">
                    {valueLabel(r)} <span className="unit">{r.unit}</span>
                  </span>
                  <StatusChip s={resultStatus(r)} />
                </button>
              </li>
            );
          })}
        </ul>
        <button className="button primary" onClick={() => setSheet({})}>
          + Add result
        </button>
      </section>

      {!confirmDelete ? (
        <button className="button danger-text" onClick={() => setConfirmDelete(true)}>
          Delete panel
        </button>
      ) : (
        <div className="confirm-box">
          <p>
            Delete the {longDay(panel.date)} panel and its {rs.length} result{rs.length === 1 ? '' : 's'}?
          </p>
          <div className="button-row">
            <button
              className="button destructive small"
              onClick={async () => {
                const deleted = await deletePanel(db, panel.id!);
                goBack();
                if (deleted) toast(`Deleted the ${longDay(panel.date)} panel`, () => restorePanel(db, deleted));
              }}
            >
              Delete
            </button>
            <button className="button secondary small" onClick={() => setConfirmDelete(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {sheet && <ResultSheet panelId={panel.id!} result={sheet.result} markers={d.markers} results={d.results} onClose={() => setSheet(null)} />}
    </main>
  );
}

const pick = (p: LabPanel): PanelInput => ({ date: p.date, lab: p.lab, orderedBy: p.orderedBy, fasting: p.fasting, notes: p.notes });
