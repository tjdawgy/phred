// Check-ins: the prompt cards (Today), the one-line summaries + "Check-ins" row (Health), and the
// "Check-ins" screen listing the last 14 days (tap any entry to edit or add).
import { useEffect, useState } from 'react';
import { db, type Checkin, type CheckinKind } from '../db';
import { checkinDateFor, checkinStatusText, gratefulPreview, KIND_TITLE, promptDue, summaryText } from '../checkins/checkins';
import { checkinsOn, useCheckinsVersion } from '../checkins/store';
import { navigate } from '../router';
import { ChevronRight } from '../ui/icons';
import { daysAgo, isoDate } from '../util/time';
import { BackBar } from './BackBar';
import { dayLabel } from './CheckinScreen';

const KINDS: CheckinKind[] = ['morning', 'night'];

/** Check-ins on the given dates, reloaded when any check-in changes. */
function useCheckins(dates: string[], version = 0): Checkin[] | null {
  const v = useCheckinsVersion();
  const [rows, setRows] = useState<Checkin[] | null>(null);
  const key = dates.join(',');
  useEffect(() => {
    checkinsOn(db, key.split(',')).then(setRows);
  }, [key, v, version]);
  return rows;
}

const find = (rows: Checkin[], date: string, kind: CheckinKind) => rows.find((c) => c.date === date && c.kind === kind);

/** The current morning and night check-ins (null while loading). */
function useCurrentCheckins(version: number) {
  const now = new Date();
  const morningDate = checkinDateFor('morning', now);
  const nightDate = checkinDateFor('night', now);
  const rows = useCheckins([...new Set([morningDate, nightDate])], version);
  if (!rows) return null;
  return { now, morningDate, nightDate, morning: find(rows, morningDate, 'morning'), night: find(rows, nightDate, 'night') };
}

/** Today: a prompt card while a check-in is due and not done; otherwise a slim status row (→ Check-ins). */
export function CheckinPrompts({ version }: { version: number }) {
  const c = useCurrentCheckins(version);
  if (!c) return null;
  const status = checkinStatusText(c.now, !!c.morning, !!c.night);
  if (status)
    return (
      <section className="card small status-row">
        <button className="workout" onClick={() => navigate({ name: 'checkins' })}>
          <span className="one-line">
            <span className="label">Check-ins</span> <span className="status-text">{status}</span>
          </span>
          <span className="chevron">
            <ChevronRight />
          </span>
        </button>
      </section>
    );
  return (
    <>
      {!c.morning && promptDue('morning', c.now) && (
        <PromptCard kind="morning" date={c.morningDate} text="How did you wake up? Under 30 seconds." />
      )}
      {!c.night && promptDue('night', c.now) && <PromptCard kind="night" date={c.nightDate} text="How was today? Under 30 seconds." />}
    </>
  );
}

/** Health: a one-line summary of each check-in done, and the "Check-ins" row (→ the 14-day list). */
export function CheckinSummaries({ version }: { version: number }) {
  const c = useCurrentCheckins(version);
  if (!c) return null;
  return (
    <>
      {c.morning && <SummaryCard c={c.morning} />}
      {c.night && <SummaryCard c={c.night} />}
      <section className="card small">
        <button className="workout" onClick={() => navigate({ name: 'checkins' })}>
          <span>
            <strong>Check-ins</strong>
            <span className="muted block">Morning and night, last 14 days</span>
          </span>
          <span className="chevron">
            <ChevronRight />
          </span>
        </button>
      </section>
    </>
  );
}

function PromptCard({ kind, date, text }: { kind: CheckinKind; date: string; text: string }) {
  return (
    <section className="card checkin-prompt">
      <h2 className="card-title">{KIND_TITLE[kind]}</h2>
      <p className="muted small-text">{text}</p>
      <button className="button primary" onClick={() => navigate({ name: 'checkin', kind, date })}>
        Start
      </button>
    </section>
  );
}

function SummaryCard({ c }: { c: Checkin }) {
  return (
    <section className="card small">
      <button className="workout" onClick={() => navigate({ name: 'checkin', kind: c.kind, date: c.date })}>
        <span className="one-line">
          <strong>{c.kind === 'morning' ? 'Morning' : 'Night'} ✓</strong> <span className="muted">{summaryText(c)}</span>
        </span>
        <span className="chevron">
          <ChevronRight />
        </span>
      </button>
    </section>
  );
}

export const LIST_DAYS = 14;

/** The Check-ins screen. */
export function CheckinsScreen() {
  const [now] = useState(() => new Date());
  const dates = Array.from({ length: LIST_DAYS }, (_, i) => isoDate(daysAgo(i, now)));
  const rows = useCheckins(dates);
  const today = isoDate(now);

  return (
    <main>
      <BackBar title="Check-ins" />
      <button className="button primary" onClick={() => navigate({ name: 'checkin', kind: 'morning', date: checkinDateFor('morning', now) })}>
        Morning check-in
      </button>
      <button className="button secondary" onClick={() => navigate({ name: 'checkin', kind: 'night', date: checkinDateFor('night', now) })}>
        Night check-in
      </button>

      <h2>Last {LIST_DAYS} days</h2>
      {rows &&
        dates.map((date) => (
          <section className="card small checkin-day" key={date}>
            <div className="checkin-day-title">{dayLabel(date, today)}</div>
            {KINDS.map((kind) => {
              const c = find(rows, date, kind);
              const grateful = c ? gratefulPreview(c) : null;
              return (
                <button key={kind} className="workout" onClick={() => navigate({ name: 'checkin', kind, date })}>
                  <span className="row-text">
                    <span className="one-line block">
                      <span className="checkin-kind">{kind === 'morning' ? 'Morning' : 'Night'}</span>{' '}
                      <span className={c ? '' : 'muted'}>{c ? summaryText(c) : 'Add'}</span>
                    </span>
                    {grateful && <span className="one-line block muted grateful-preview">Grateful: {grateful}</span>}
                  </span>
                  <span className="chevron">
                    <ChevronRight />
                  </span>
                </button>
              );
            })}
          </section>
        ))}
    </main>
  );
}
