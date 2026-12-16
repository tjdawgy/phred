// The ONLY COROS tools Phred may call. All are read-only. Anything else
// (including every tool that creates or changes data) throws.
export const ALLOWED_COROS_TOOLS: ReadonlySet<string> = new Set([
  'querySleepOverview',
  'querySleepHrv',
  'queryRestingHeartRate',
  'queryAvgHeartRate',
  'queryStressLevel',
  'queryDailyHealthData',
  'queryRecoveryStatus',
  'queryTrainingLoadAssessment',
  'querySportRecords',
  'getActivityDetail',
  'queryActivityLapData',
]);

export function assertAllowedTool(name: string): void {
  if (!ALLOWED_COROS_TOOLS.has(name)) {
    throw new Error(`Phred is not allowed to call the COROS tool "${name}" (read-only allowlist).`);
  }
}
