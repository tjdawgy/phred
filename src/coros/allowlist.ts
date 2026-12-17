// The ONLY COROS tools Phred may call. All are read-only. Anything else
// (including every tool that creates or changes data) throws.
export const ALLOWED_COROS_TOOLS: ReadonlySet<string> = new Set([
  // Current names (COROS tools list, Dec 17 2026).
  'querySleepOverview',
  'querySleepHrv',
  'queryDailyHealthData',
  'querySportRecords',
  'queryActivitySummary',
  'queryActivityDetail',
  'queryActivityLapData',
  'queryEvoLab',
  'queryHeartRateTimeSeries',
  // Older names. COROS dropped them from its published list on Dec 17 2026; the sync
  // calls one only while the server's own tools/list still offers it.
  'queryRestingHeartRate',
  'queryAvgHeartRate',
  'queryStressLevel',
  'queryRecoveryStatus',
  'queryTrainingLoadAssessment',
  'getActivityDetail',
]);

export function assertAllowedTool(name: string): void {
  if (!ALLOWED_COROS_TOOLS.has(name)) {
    throw new Error(`Phred is not allowed to call the COROS tool "${name}" (read-only allowlist).`);
  }
}
