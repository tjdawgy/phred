// The newest successful raw reply of each account-level COROS tool, as one text to
// copy (Settings), so new reply formats can be read before parsers are written.
// Per-workout tools are left out: each workout screen has its own "Copy raw data".
import type { CorosRaw } from '../db';
import { decodeText } from './parsers';

const PER_WORKOUT = new Set(['querySportRecords', 'queryActivitySummary', 'queryActivityDetail', 'getActivityDetail', 'queryActivityLapData']);

const argsText = (args: Record<string, unknown>) =>
  Object.entries(args)
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(', ');

/** One section per tool (sorted by name): "=== tool (args) · fetchedAt ===" then the reply. */
export function latestRawReport(rows: CorosRaw[]): string {
  const latest = new Map<string, CorosRaw>();
  for (const r of rows) {
    if (r.isError || PER_WORKOUT.has(r.tool)) continue;
    // Each distinct call shape (e.g. queryEvoLab recovery vs trainingLoad) gets its own section.
    const key = r.tool === 'queryEvoLab' ? `${r.tool}|${String(r.args.section ?? '')}` : r.tool;
    const prev = latest.get(key);
    if (!prev || (r.id ?? 0) > (prev.id ?? 0)) latest.set(key, r);
  }
  if (latest.size === 0) return 'No COROS replies stored yet. Sync first.';
  return [...latest.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, r]) => `=== ${r.tool} (${argsText(r.args)}) · ${r.fetchedAt} ===\n${decodeText(r.rawText).trim()}`)
    .join('\n\n');
}
