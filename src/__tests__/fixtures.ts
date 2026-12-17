import { readFileSync } from 'node:fs';
// Shared COROS response fixtures (real formats).

export const HRV_TWO_SECTIONS = [
  'HRV Assessment',
  '====',
  '2026-12-15:',
  '  HRV Avg: 27 ms — Below normal',
  '  Normal Range: 33 - 43 ms',
  '  Baseline: 38 ms',
  '2026-12-13:',
  '  No data',
  '2026-12-12: no official sleep HRV value for this day; raw HRV points omitted.',
  '',
  'Sleep HRV Time Series — Last 7 days',
  '====',
  '2026-12-15:',
  '  timestamp=1797310800, timezone=-28, hrv=31 ms, status=4, confidence=0.92',
  '  timestamp=1797311100, timezone=-28, hrv=29 ms, status=4, confidence=0.88',
  '2026-12-14:',
  '  timestamp=1797224400, timezone=-28, hrv=35 ms, status=4, confidence=0.90',
].join('\n');

export const DAILY_HEALTH = [
  'Daily Health Data — Last 90 days | Resting HR: 78 bpm | HRV Baseline: 42 ms',
  'Note: sleep entries are dated by their wake-up day.',
  '',
  '--- 20261214 ---',
  'Steps: 14,591 | Calories: 1,357 kcal | Exercise: 2h 27min',
  'Stress: Avg 47',
  'Sleep Summary:',
  '  Total: 6h 52min | Deep: 1h 39min | Light: 3h 43min | REM: 1h 22min | Awake: 8 min',
  '  Sleep HR: Avg 72 bpm | Min 64 bpm | Max 85 bpm',
  '',
  '--- 20261212 ---',
  'Steps: 2,132 | Calories: 304 kcal | Exercise: 0 min',
  'Stress: Avg 39',
].join('\n');

/** The owner's real strength workout (Dec 14 2026, labelId 482457443641622531): queryActivityLapData. */
export const STRENGTH_LAPS: { lapGroups: { laps: Record<string, unknown>[] }[] } = JSON.parse(
  readFileSync(new URL('./fixtures/strength-laps-2026-12-14.json', import.meta.url), 'utf8'),
);
