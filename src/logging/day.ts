// A day = local midnight to midnight, in the phone's time zone for that date.
import { isoDate, isoWithOffset } from '../util/time';

/** Local YYYY-MM-DD of an ISO time. */
export const dayOf = (iso: string) => isoDate(new Date(iso));

/** "HH:mm" local clock time of an ISO time. */
export function hhmmOf(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Date + "HH:mm" (local) → ISO with that date's offset. */
export function atLocal(date: string, hhmm: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const [h, min] = hhmm.split(':').map(Number);
  return isoWithOffset(new Date(y, m - 1, d, h, min));
}

/** "9:05 AM" */
export function clock12(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours();
  return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Whole days from a to b (YYYY-MM-DD), ignoring daylight saving. */
export function daysBetween(a: string, b: string): number {
  const utc = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utc(b) - utc(a)) / 86400000);
}

/** The Monday on or before a date. */
export function mondayOnOrBefore(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const back = (dt.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
  dt.setUTCDate(dt.getUTCDate() - back);
  return dt.toISOString().slice(0, 10);
}
