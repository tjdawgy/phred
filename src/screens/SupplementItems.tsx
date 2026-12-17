// Supplements & meds list (#/supplements/items): active, then upcoming, then
// stopped. Each shows 7- and 30-day adherence; tap → the item editor.
import { db, type SupplementItem } from '../db';
import { navigate } from '../router';
import { useSupplements } from '../supplements/store';
import { addDays, isActiveOn, KIND_LABEL, pct, recentAdherence, shortDate, type SupplementCtx } from '../supplements/supplements';
import type { SupplementLog } from '../db';
import { BORON_WARNING, hasBoron, itemLabel } from '../supplements/ingredients';
import { ChevronRight } from '../ui/icons';
import { isoDate } from '../util/time';
import { BackBar } from './BackBar';

export function SupplementItems() {
  const today = isoDate(new Date());
  const data = useSupplements(db, addDays(today, -29));
  if (!data) return <main />;
  const byName = (a: SupplementItem, b: SupplementItem) => a.name.localeCompare(b.name);
  const active = data.items.filter((i) => isActiveOn(i, today)).sort(byName);
  const upcoming = data.items.filter((i) => i.startDate > today && (i.stopDate == null || i.stopDate > i.startDate)).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const stopped = data.items.filter((i) => i.stopDate != null && i.stopDate <= today).sort((a, b) => b.stopDate!.localeCompare(a.stopDate!));

  return (
    <main>
      <BackBar title="Supplements & meds" />
      <button className="button primary" onClick={() => navigate({ name: 'item', id: 'new' })}>
        + Add item
      </button>
      {data.items.length === 0 && <p className="muted empty">Nothing yet. Add a supplement, med or Rx.</p>}
      <ItemSection title="Active" items={active} ctx={data} logs={data.logs} today={today} />
      <ItemSection title="Upcoming" items={upcoming} ctx={data} logs={data.logs} today={today} />
      <ItemSection title="Stopped" items={stopped} ctx={data} logs={data.logs} today={today} />
    </main>
  );
}

function ItemSection(props: { title: string; items: SupplementItem[]; ctx: SupplementCtx; logs: SupplementLog[]; today: string }) {
  const { items, ctx, logs, today } = props;
  if (!items.length) return null;
  return (
    <>
      <h2>{props.title}</h2>
      <section className="card small">
        {items.map((item) => (
          <button key={item.id} className="workout" onClick={() => navigate({ name: 'item', id: String(item.id) })}>
            <span className="row-text">
              <span className="clamp-2">
                <strong>{item.name}</strong>
                <span className="muted"> {[itemLabel(item), KIND_LABEL[item.kind]].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="muted block small-text">{itemNote(item, ctx, logs, today)}</span>
              {hasBoron(item.ingredients) && <span className="block small-text boron-text">{BORON_WARNING}</span>}
            </span>
            <span className="chevron">
              <ChevronRight />
            </span>
          </button>
        ))}
      </section>
    </>
  );
}

function itemNote(item: SupplementItem, ctx: SupplementCtx, logs: SupplementLog[], today: string): string {
  const ad = `7d ${pct(recentAdherence(ctx, logs, today, 7, item.id))} · 30d ${pct(recentAdherence(ctx, logs, today, 30, item.id))}`;
  if (item.startDate > today) return `Starts ${shortDate(item.startDate)}`;
  if (item.stopDate != null && item.stopDate <= today) return `Stopped ${shortDate(item.stopDate, item.stopDate.slice(0, 4) !== today.slice(0, 4))} · ${ad}`;
  return ad;
}
