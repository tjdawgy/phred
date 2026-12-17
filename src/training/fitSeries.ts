// Pure: FIT samples → the workout screen's "over time" charts (US units, D14).
import type { FitRecord } from './fit';

export const MAX_CHART_POINTS = 600;
/** Slower than this (m/s, ~33 min/mi) counts as stopped: no pace point (a gap). */
export const STOPPED_SPEED_MS = 0.8;

const M_PER_MI = 1609.344;
const FT_PER_M = 3.28084;

export interface TimeSeries {
  /** Minutes since the first sample. */
  minutes: number[];
  hr: (number | null)[];
  /** Minutes per mile. */
  pace: (number | null)[];
  elevationFt: (number | null)[];
  has: { hr: boolean; pace: boolean; elevation: boolean };
}

const avg = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

/** Pace (min/mi) from speed (m/s); null when stopped or unknown. */
export function paceMinPerMile(speedMs: number | null): number | null {
  if (speedMs === null || speedMs < STOPPED_SPEED_MS) return null;
  return M_PER_MI / speedMs / 60;
}

/**
 * Samples in time order, averaged into at most MAX_CHART_POINTS buckets of equal
 * sample count. Pace is averaged from speed (then converted), so stops don't make spikes.
 */
export function timeSeries(records: FitRecord[], maxPoints = MAX_CHART_POINTS): TimeSeries {
  const rs = [...records].sort((a, b) => a.ts - b.ts);
  const out: TimeSeries = { minutes: [], hr: [], pace: [], elevationFt: [], has: { hr: false, pace: false, elevation: false } };
  if (rs.length === 0) return out;
  const t0 = rs[0].ts;
  const size = Math.max(1, Math.ceil(rs.length / maxPoints));
  for (let i = 0; i < rs.length; i += size) {
    const b = rs.slice(i, i + size);
    const hr = avg(b.map((r) => r.hr));
    const moving = b.map((r) => r.speedMs).filter((s): s is number => s !== null && s >= STOPPED_SPEED_MS);
    const speed = moving.length * 2 >= b.length ? avg(moving) : null; // mostly stopped → gap
    const alt = avg(b.map((r) => r.altitudeM));
    out.minutes.push(Math.round(((avg(b.map((r) => r.ts))! - t0) / 60) * 100) / 100);
    out.hr.push(hr === null ? null : Math.round(hr));
    out.pace.push(speed === null ? null : Math.round(paceMinPerMile(speed)! * 100) / 100);
    out.elevationFt.push(alt === null ? null : Math.round(alt * FT_PER_M));
  }
  out.has = { hr: out.hr.some((v) => v !== null), pace: out.pace.some((v) => v !== null), elevation: out.elevationFt.some((v) => v !== null) };
  return out;
}

/** "8:05" for 8.083 min/mi. */
export function paceText(minPerMile: number): string {
  let m = Math.floor(minPerMile);
  let s = Math.round((minPerMile - m) * 60);
  if (s === 60) {
    m += 1;
    s = 0;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Elevation gain and loss (ft) from the samples, ignoring changes under 1 m (GPS noise). */
export function elevationGainFt(records: FitRecord[]): { gainFt: number; lossFt: number } | null {
  const alts = [...records].sort((a, b) => a.ts - b.ts).map((r) => r.altitudeM).filter((a): a is number => a !== null);
  if (alts.length < 2) return null;
  let gain = 0;
  let loss = 0;
  let ref = alts[0];
  for (const a of alts.slice(1)) {
    const d = a - ref;
    if (Math.abs(d) >= 1) {
      if (d > 0) gain += d;
      else loss -= d;
      ref = a;
    }
  }
  return { gainFt: Math.round(gain * FT_PER_M), lossFt: Math.round(loss * FT_PER_M) };
}

/** A sample counts the time until the next one, but at most this many seconds (a longer gap = paused or no signal). */
export const MAX_SAMPLE_GAP_SEC = 5;

/**
 * Seconds spent at each heart rate (whole bpm → seconds), for time-in-zone with any zone limits.
 * Each sample with a heart rate counts the time until the next sample, capped at MAX_SAMPLE_GAP_SEC;
 * the last sample counts 1 s.
 */
export function hrSeconds(records: FitRecord[]): Record<number, number> {
  const rs = [...records].sort((a, b) => a.ts - b.ts);
  const out: Record<number, number> = {};
  rs.forEach((r, i) => {
    if (r.hr === null || r.hr <= 0) return;
    const dt = i + 1 < rs.length ? Math.min(Math.max(rs[i + 1].ts - r.ts, 0), MAX_SAMPLE_GAP_SEC) : 1;
    if (dt <= 0) return;
    const bpm = Math.round(r.hr);
    out[bpm] = (out[bpm] ?? 0) + dt;
  });
  return out;
}
