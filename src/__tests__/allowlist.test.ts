import { describe, expect, it } from 'vitest';
import { ALLOWED_COROS_TOOLS, assertAllowedTool, assertNotChangingData } from '../coros/allowlist';
import { callCorosTool } from '../coros/mcp';
import { HealthDB } from '../db';

describe('COROS read-only allowlist', () => {
  it('allows exactly these read-only tools (current names + older ones)', () => {
    expect([...ALLOWED_COROS_TOOLS].sort()).toEqual(
      [
        'queryActivitySummary',
        'queryActivityDetail',
        'queryEvoLab',
        'queryHeartRateTimeSeries',
        'queryActivityFitFileDownloadUrls',
        'downloadActivityFitFiles',
        'queryStressTimeSeries',
        'queryHealthCheckTimeSeries',
        'querySleepStages',
        'queryPersonalRecords',
        'queryUserInfo',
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
    for (const name of ['createTrainingPlan', 'updateTrainingPlan', 'saveWeight', 'uploadActivityFile', 'uploadRouteFile', 'scheduleWorkout', 'createScheduledWorkout', 'updateScheduledWorkout', 'createSingleWorkout', 'updateWorkoutDetails', 'submitFeedback', 'querysleepoverview', '']) {
      expect(() => assertAllowedTool(name)).toThrow(/not allowed/);
    }
  });

  it("never calls a tool the server marks as changing data, even if allowlisted", () => {
    const list = [
      { name: 'downloadActivityFitFiles', readOnly: false },
      { name: 'queryEvoLab', readOnly: true },
      { name: 'querySleepStages', readOnly: null },
    ];
    expect(() => assertNotChangingData(list, 'downloadActivityFitFiles')).toThrow(/changes data/);
    expect(() => assertNotChangingData(list, 'queryEvoLab')).not.toThrow();
    expect(() => assertNotChangingData(list, 'querySleepStages')).not.toThrow(); // not marked: the allowlist decides
    expect(() => assertNotChangingData(null, 'queryEvoLab')).not.toThrow();
  });

  it('callCorosTool refuses before touching the network', async () => {
    await expect(callCorosTool(new HealthDB('allowlist-test'), 'createTrainingPlan', {})).rejects.toThrow(/not allowed/);
  });
});
