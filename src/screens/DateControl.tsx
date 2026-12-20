// ‹ date › control (Supplements tab, Food tab's day switcher, D70). Past days only.
import { addDays } from '../weight/weight';
import { ChevronLeft, ChevronRight } from '../ui/icons';
import { dayLabel } from './Weight';

export function DateControl({ date, today, onChange }: { date: string; today: string; onChange: (d: string) => void }) {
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
