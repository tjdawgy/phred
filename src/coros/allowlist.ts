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
  // Approved Dec 17 2026 (read-only): FIT files for the workout screen, and data to look at.
  'queryActivityFitFileDownloadUrls',
  'downloadActivityFitFiles',
  'queryStressTimeSeries',
  'queryHealthCheckTimeSeries',
  'querySleepStages',
  'queryPersonalRecords',
  // Approved Dec 18 2026 (read-only): the account profile, kept raw (looked at for heart-rate zones).
  'queryUserInfo',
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

/**
 * The server's own word wins: a tool its tools/list marks as changing data
 * (readOnlyHint false) is never called, even if it's on the allowlist.
 */
export function assertNotChangingData(tools: { name: string; readOnly: boolean | null }[] | null | undefined, name: string): void {
  if (tools?.some((t) => t.name === name && t.readOnly === false)) {
    throw new Error(`COROS marks "${name}" as a tool that changes data, so Phred won't call it.`);
  }
}
