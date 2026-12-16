import { describe, expect, it } from 'vitest';
import { ALLOWED_COROS_TOOLS, assertAllowedTool } from '../coros/allowlist';
import { callCorosTool } from '../coros/mcp';
import { HealthDB } from '../db';

describe('COROS read-only allowlist', () => {
  it('allows exactly the 11 read-only tools', () => {
    expect([...ALLOWED_COROS_TOOLS].sort()).toEqual(
      [
        'getActivityDetail',
        'queryActivityLapData',
        'queryAvgHeartRate',
        'queryDailyHealthData',
        'queryRecoveryStatus',
        'queryRestingHeartRate',
        'querySleepHrv',
        'querySleepOverview',
        'querySportRecords',
        'queryStressLevel',
        'queryTrainingLoadAssessment',
      ].sort(),
    );
    expect(() => assertAllowedTool('querySleepOverview')).not.toThrow();
  });

  it('throws for write tools and anything else', () => {
    for (const name of ['createTrainingPlan', 'updateTrainingPlan', 'downloadActivityFitFiles', 'querysleepoverview', '']) {
      expect(() => assertAllowedTool(name)).toThrow(/not allowed/);
    }
  });

  it('callCorosTool refuses before touching the network', async () => {
    await expect(callCorosTool(new HealthDB('allowlist-test'), 'createTrainingPlan', {})).rejects.toThrow(/not allowed/);
  });
});
