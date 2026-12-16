// Supplements tab (D41–D45): today's doses grouped by label, Taken / Skip,
// "Take all", refill alerts, taper status, a date control for past days, and
// the Today tile. #/supplements always opens on today (an iPhone Reminder or
// Shortcut can link straight here).
import { useEffect, useState } from 'react';
import { db, type SupplementItem } from '../db';
import { goTab, navigate } from '../router';
import {
  markTaperAsked,
  refillItem,
  repeatTaperWeek,
  restoreDoseLog,
  restoreDoseLogAt,
  setDoseLog,
  setDoseLogTime,
  stopItem,
  takeAll,
  undoTakeAll,
  useSupplements,
  type SupplementData,
} from '../supplements/store';
import {
  addDays,
  amountText,
  clockText,
  daySummary,
  daysLeft,
  doseGroups,
  groupIsLate,
  isActiveOn,
  refillState,
  scheduleOn,
  shouldAskStopReplaced,
  takeAllRows,
  taperKey,
  taperStatusText,
  type DoseGroup,
  type DoseRow,
  type SupplementCtx,
} from '../supplements/supplements';
import { BORON_WARNING, hasBoron, ingredientsLine } from '../supplements/ingredients';
import { useToast } from '../ui/Toast';
import { clock12 } from '../logging/day';
import { ChevronLeft, ChevronRight } from '../ui/icons';
import { isoDate } from '../util/time';
import { nowHHMM, positive } from './logParts';
import { dayLabel } from './Weight';

/** Re-render every minute so "late" groups turn amber on time. */
function useMinute() {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), 60000);
    return () => clearInterval(t);
  }, []);
}

export function Supplements() {
  const today = isoDate(new Date());
  const [date, setDate] = useState(today);
  const data = useSupplements(db, today); // today's logs (refill math)
  const dayData = useSupplements(db, date);
  useMinute();
  if (!data || !dayData) return <main className="tab-page" />;
  const active = data.items.filter((i) => isActiveOn(i, today) || i.startDate > today);

  return (
    <main className="tab-page">
      <div className="page-head">
        <h1>Supplements</h1>
        <button className="text-link" onClick={() => navigate({ name: 'items' })}>
          Items
        </button>
      </div>
      {data.items.length === 0 ? (
        <section className="card">
          <p className="muted empty">No supplements or meds yet. Add what you take; the list builds from there.</p>
          <button className="button primary" onClick={() => navigate({ name: 'item', id: 'new' })}>
            + Add item
          </button>
        </section>
      ) : (
        <>
          <RefillAlerts data={data} today={today} />
          <LastWeekQuestions data={data} today={today} />
          <TaperCards ctx={data} items={active} today={today} />
          <DateControl date={date} today={today} onChange={setDate} />
          <DoseDay data={dayData} date={date} today={today} />
        </>
      )}
    </main>
  );
}

function DateControl({ date, today, onChange }: { date: string; today: string; onChange: (d: string) => void }) {
  return (
    <div className="date-control">
      <button className="icon-button" aria-label="Previous day" onClick={() => onChange(addDays(date, -1))}>
        <ChevronLeft />
      </button>
      <label className="date-label">
        <span>{dayLabel(date, today)}</span>
        <input type="date" value={date} max={today} onChange={(e) => e.target.value && onChange(e.target.value > today ? today : e.target.value)} aria-label="Date" />
      </label>
      <button className="icon-button" aria-label="Next day" disabled={date >= today} onClick={() => onChange(addDays(date, 1))}>
        <ChevronRight />
      </button>
    </div>
  );
}

function DoseDay({ data, date, today }: { data: SupplementData; date: string; today: string }) {
  const groups = doseGroups(data, data.logs, date, today);
  if (groups.length === 0)
    return (
      <section className="card">
        <p className="muted empty">Nothing due {date === today ? 'today' : 'this day'}.</p>
      </section>
    );
  const now = nowHHMM();
  return (
    <>
      {groups.map((g) => (
        <GroupCard key={g.label} g={g} date={date} late={groupIsLate(g, date, today, now)} />
      ))}
    </>
  );
}

function GroupCard({ g, date, late }: { g: DoseGroup; date: string; late: boolean }) {
  const toast = useToast();
  const pending = takeAllRows(g);
  return (
    <section className={`card dose-group${late ? ' late' : ''}`}>
      <div className="dose-group-head">
        <h2 className="card-title">
          {g.label}
          {g.time && <span className="muted"> · {clockText(g.time)}</span>}
        </h2>
        {pending.length > 1 && (
          <button
            className="button secondary small"
            onClick={async () => {
              const before = await takeAll(
                db,
                date,
                pending.map((r) => ({ itemId: r.item.id!, dose: r.dose })),
              );
              toast(`${g.label}: ${pending.length} taken`, () => undoTakeAll(db, date, before));
            }}
          >
            Take all
          </button>
        )}
      </div>
      <ul className="dose-list">
        {g.rows.map((r) => (
          <DoseRowView key={`${r.item.id}|${r.dose.id}`} r={r} date={date} />
        ))}
      </ul>
    </section>
  );
}

/** "HH:mm" (24 h) of an ISO time, for a time input. */
const hhmmOf = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function DoseRowView({ r, date }: { r: DoseRow; date: string }) {
  const toast = useToast();
  const [editTime, setEditTime] = useState<string | null>(null);
  const set = async (status: 'taken' | 'skipped') => {
    setEditTime(null);
    const next = r.status === status ? null : status; // tap again to undo
    const before = await setDoseLog(db, date, r.item.id!, r.dose, next);
    const what = next === 'taken' ? 'Taken' : next === 'skipped' ? 'Skipped' : 'Cleared';
    toast(`${r.item.name}: ${what}`, () => restoreDoseLog(db, date, r.item.id!, r.dose.id, before));
  };
  const saveTime = async () => {
    if (!editTime) return;
    const old = await setDoseLogTime(db, date, r.item.id!, r.dose.id, editTime);
    setEditTime(null);
    if (old) toast(`${r.item.name}: time changed`, () => restoreDoseLogAt(db, date, r.item.id!, r.dose.id, old));
  };
  const log = r.log && (r.status === 'taken' || r.status === 'skipped') ? r.log : null;
  return (
    <li className="dose-row">
      <div className="dose-main">
        <strong className="one-line">{r.item.name}</strong>
        <span className="muted small-text">
          {[r.item.strength, amountText(r.dose.amount, r.item.unit)].filter(Boolean).join(' · ')}
          {r.dose.asNeeded && <span className="tag">as needed</span>}
          {r.status === 'missed' && <span className="tag missed">Missed</span>}
        </span>
        {(r.item.ingredients ?? []).length > 0 && <span className="muted small-text one-line ingredients-line">{ingredientsLine(r.item.ingredients)}</span>}
        {hasBoron(r.item.ingredients) && <span className="small-text one-line boron-text">{BORON_WARNING}</span>}
        {log && editTime == null && (
          <button className="text-link dose-time" onClick={() => setEditTime(hhmmOf(log.at))} aria-label="Change time">
            {log.status === 'taken' ? 'Taken' : 'Skipped'} {clock12(log.at)} · Edit time
          </button>
        )}
      </div>
      <div className="dose-actions">
        <button className={`pill${r.status === 'taken' ? ' on' : ''}`} aria-pressed={r.status === 'taken'} onClick={() => set('taken')}>
          {r.status === 'taken' ? 'Taken ✓' : 'Taken'}
        </button>
        <button className={`pill${r.status === 'skipped' ? ' on skip' : ''}`} aria-pressed={r.status === 'skipped'} onClick={() => set('skipped')}>
          {r.status === 'skipped' ? 'Skipped' : 'Skip'}
        </button>
      </div>
      {log && editTime != null && (
        <div className="dose-time-edit">
          <input className="text" type="time" value={editTime} onChange={(e) => setEditTime(e.target.value)} aria-label="Time" />
          <button className="button primary small" disabled={!editTime} onClick={saveTime}>
            Save
          </button>
          <button className="button secondary small" onClick={() => setEditTime(null)}>
            Cancel
          </button>
        </div>
      )}
    </li>
  );
}

/** Low supply and "Refill or stop?" at 0 (D45). */
function RefillAlerts({ data, today }: { data: SupplementData; today: string }) {
  const alerts = data.items
    .filter((i) => isActiveOn(i, today))
    .map((item) => {
      const left = daysLeft(data, data.logs, item, today);
      return { item, left, state: refillState(item, left) };
    })
    .filter((a) => a.state);
  return (
    <>
      {alerts.map((a) => (
        <RefillCard key={a.item.id} item={a.item} left={a.left} empty={a.state === 'empty'} today={today} />
      ))}
    </>
  );
}

function RefillCard({ item, left, empty, today }: { item: SupplementItem; left: number | null; empty: boolean; today: string }) {
  const [amount, setAmount] = useState('');
  const toast = useToast();
  const n = positive(amount);
  return (
    <section className="card banner">
      <p>
        <strong>{item.name}</strong>{' '}
        {empty ? (
          <>is out. Refill or stop?</>
        ) : (
          <span className="muted">
            · {amountText(item.onHand ?? 0, item.unit)} left, about {left} day{left === 1 ? '' : 's'}
          </span>
        )}
      </p>
      <div className="refill-row">
        <input className="text" inputMode="decimal" placeholder={`+ ${item.unit || 'amount'}`} value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Refill amount" />
        <button
          className="button primary small"
          disabled={n == null}
          onClick={async () => {
            await refillItem(db, item.id!, n!);
            setAmount('');
            toast(`${item.name}: +${n} added`);
          }}
        >
          Refill
        </button>
        {empty && (
          <button
            className="button secondary small"
            onClick={async () => {
              await stopItem(db, item.id!, today);
              toast(`${item.name} stopped`, () => stopItem(db, item.id!, null));
            }}
          >
            Stop
          </button>
        )}
      </div>
    </section>
  );
}

/** D44: when a taper's last week starts, ask once whether to stop the item it replaces. */
function LastWeekQuestions({ data, today }: { data: SupplementCtx; today: string }) {
  const toast = useToast();
  return (
    <>
      {data.items.map((item) => {
        const replaced = shouldAskStopReplaced(data, item, today);
        const taper = item.id != null ? scheduleOn(data.schedules, item.id, today)?.taper : null;
        if (!replaced || !taper) return null;
        const key = taperKey(taper);
        return (
          <section className="card banner" key={item.id}>
            <p>
              The last week of the {item.name} taper has started. Stop {replaced.name} now?
            </p>
            <div className="button-row">
              <button
                className="button primary small"
                onClick={async () => {
                  await stopItem(db, replaced.id!, today);
                  await markTaperAsked(db, item.id!, key);
                  toast(`${replaced.name} stopped`, () => stopItem(db, replaced.id!, null));
                }}
              >
                Stop {replaced.name}
              </button>
              <button className="button secondary small" onClick={() => markTaperAsked(db, item.id!, key)}>
                Keep it
              </button>
            </div>
          </section>
        );
      })}
    </>
  );
}

/** Taper status with "Repeat this week" and "Stop taper" (both confirm first). */
export function TaperCards({ ctx, items, today }: { ctx: SupplementCtx; items: SupplementItem[]; today: string }) {
  return (
    <>
      {items.map((item) => {
        const taper = item.id != null ? scheduleOn(ctx.schedules, item.id, today)?.taper : null;
        if (!taper || !isActiveOn(item, today)) return null;
        return <TaperStatusCard key={item.id} ctx={ctx} item={item} today={today} />;
      })}
    </>
  );
}

export function TaperStatusCard({ ctx, item, today }: { ctx: SupplementCtx; item: SupplementItem; today: string }) {
  const [ask, setAsk] = useState<'repeat' | 'stop' | null>(null);
  const toast = useToast();
  const taper = scheduleOn(ctx.schedules, item.id!, today)?.taper;
  if (!taper) return null;
  const replaced = taper.replacesItemId != null ? ctx.items.find((i) => i.id === taper.replacesItemId) ?? null : null;
  return (
    <section className="card small taper-card">
      <h2 className="card-title">{item.name} taper</h2>
      <p className="taper-status">{taperStatusText(taper, item, replaced, today)}</p>
      {ask == null && (
        <div className="button-row">
          <button className="button secondary small" onClick={() => setAsk('repeat')}>
            Repeat this week
          </button>
          <button className="button secondary small" onClick={() => setAsk('stop')}>
            Stop taper
          </button>
        </div>
      )}
      {ask && (
        <div className="confirm-box">
          <p>
            {ask === 'repeat'
              ? 'Add a copy of this week right after it? Later weeks move back a week.'
              : `Stop ${item.name} from today?${replaced ? ` ${replaced.name} goes back to its normal schedule.` : ''}`}
          </p>
          <div className="button-row">
            <button
              className="button primary small"
              onClick={async () => {
                setAsk(null);
                if (ask === 'repeat') {
                  await repeatTaperWeek(db, item.id!, today);
                  toast('Week repeated');
                } else {
                  await stopItem(db, item.id!, today);
                  toast(`${item.name} taper stopped`, () => stopItem(db, item.id!, null));
                }
              }}
            >
              {ask === 'repeat' ? 'Repeat week' : 'Stop taper'}
            </button>
            <button className="button secondary small" onClick={() => setAsk(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** Today: full-width tile, "4 of 9 taken" and the next group due. Opens the Supplements tab. */
export function SupplementsTile({ version }: { version: number }) {
  const today = isoDate(new Date());
  const data = useSupplements(db, today, version);
  useMinute();
  if (!data || data.items.length === 0) return null;
  const s = daySummary(doseGroups(data, data.logs, today, today));
  const note =
    s.total === 0 ? 'Nothing due today' : s.next ? `Next: ${s.next.label}${s.next.time ? ` · ${clockText(s.next.time)}` : ''}` : 'All done for today';
  const late = s.next ? groupIsLate(s.next, today, today, nowHHMM()) : false;
  return (
    <section className="card tile wide-tile">
      <button className="card-button" onClick={() => goTab('supplements')}>
        <h2 className="card-title">Supplements</h2>
        <div className="log-value">
          {s.taken} <span className="unit">of {s.total} taken</span>
        </div>
        <div className="log-note one-line" style={late ? { color: 'var(--c-moderate)' } : undefined}>
          {note}
        </div>
      </button>
    </section>
  );
}
