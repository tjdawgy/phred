/** Local time as ISO 8601 with offset, e.g. 2026-12-15T06:42:00-07:00 */
export function isoWithOffset(d = new Date()): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
  );
}

/** Local date as yyyyMMdd, the format COROS tools take. */
export function yyyymmdd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

/** Local date as YYYY-MM-DD. */
export function isoDate(d: Date): string {
  const s = yyyymmdd(d);
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}`;
}

export function daysAgo(n: number, from = new Date()): Date {
  return new Date(from.getFullYear(), from.getMonth(), from.getDate() - n);
}

/**
 * "YYYY-MM-DDTHH:mm" local time (no offset, as COROS gives sleep windows) →
 * ISO 8601 with the phone's offset FOR THAT DATE, so daylight saving is right
 * (e.g. -06:00 in September, -07:00 in December in Denver). Never hardcoded.
 */
export function localToIso(local: string): string | null {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) return null;
  return isoWithOffset(new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
}
