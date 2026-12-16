// COROS data is stored metric, as received. These convert for display only.

export const kmToMiles = (km: number) => km * 0.621371;
export const kmhToMph = (kmh: number) => kmh * 0.621371;
export const metersToFeet = (m: number) => m * 3.28084;
/** Pace in seconds per km → seconds per mile. */
export const paceKmToMile = (secPerKm: number) => secPerKm / 0.621371;

/** Seconds → "49:26" or "1:02:03". */
export function formatDuration(sec: number): string {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
