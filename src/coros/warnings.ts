import type { SyncWarning } from './sync';

const TOOL_NAMES: Record<string, string> = {
  querySleepOverview: 'Sleep',
  querySleepHrv: 'HRV',
  queryRestingHeartRate: 'Resting HR',
  queryStressLevel: 'Stress',
  queryDailyHealthData: 'Daily summary',
  queryRecoveryStatus: 'Recovery',
  querySportRecords: 'Workouts',
  getActivityDetail: 'Workout detail',
  queryActivityLapData: 'Strength sets',
};

export const toolLabel = (tool: string) => TOOL_NAMES[tool] ?? tool;

export interface WarningGroup {
  label: string; // e.g. "HRV: Couldn't read this HRV entry"
  count: number;
  items: SyncWarning[];
}

/** Group identical warning types (same tool + reason), biggest group first. */
export function groupWarnings(warnings: SyncWarning[]): WarningGroup[] {
  const groups = new Map<string, WarningGroup>();
  for (const w of warnings) {
    const label = `${toolLabel(w.tool)}: ${w.reason}`;
    const g = groups.get(label) ?? { label, count: 0, items: [] };
    g.count++;
    g.items.push(w);
    groups.set(label, g);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** Plain text of every warning, for "Copy all warnings". */
export function warningsToText(warnings: SyncWarning[]): string {
  const lines = [`Phred sync warnings (${warnings.length})`];
  for (const g of groupWarnings(warnings)) {
    lines.push('', `== ${g.label} ×${g.count} (${g.items[0].tool})`);
    for (const w of g.items) lines.push(`-- ${w.date ?? 'no date'}`, w.raw);
  }
  return lines.join('\n');
}
