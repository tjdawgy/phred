// Program test results and consistency goals, Dexie side (D80). Uses the lifting change event,
// so every Training screen reloads together.
import { useCallback, useEffect, useState } from 'react';
import type { HealthDB, TestResult } from '../db';
import { dayOf } from '../logging/day';
import { isoWithOffset } from '../util/time';
import type { TestMeasure } from './program';
import { LIFTING_EVENT } from './store';
import { DEFAULT_CONSISTENCY, testKeyOf, type ConsistencyGoal } from './tests';

const notify = () => typeof window !== 'undefined' && window.dispatchEvent(new Event(LIFTING_EVENT));

export interface NewResult {
  programId: number;
  testKey: string;
  role: 'baseline' | 'retest';
  name: string;
  measure: TestMeasure;
  value: number;
  /** ISO with offset; the date follows it. */
  at: string;
  sessionId?: number | null;
}

/**
 * Enter (or replace) a result. Returns what it replaced (null = nothing) so Undo can put it back.
 */
export async function saveTestResult(db: HealthDB, r: NewResult, now = new Date()): Promise<{ id: number; before: TestResult | null }> {
  const stamp = isoWithOffset(now);
  const testKey = testKeyOf(r.testKey);
  const out = await db.transaction('rw', db.testResults, async () => {
    const old = await db.testResults.where('[programId+testKey+role]').equals([r.programId, testKey, r.role]).first();
    const row: TestResult = {
      ...(old?.id != null ? { id: old.id } : {}),
      programId: r.programId,
      testKey,
      role: r.role,
      name: r.name,
      measure: r.measure,
      value: r.value,
      date: dayOf(r.at),
      at: r.at,
      sessionId: r.sessionId ?? old?.sessionId ?? null,
      source: 'manual',
      createdAt: old?.createdAt ?? stamp,
      updatedAt: stamp,
    };
    const id = (await db.testResults.put(row)) as number;
    return { id, before: old ?? null };
  });
  notify();
  return out;
}

/** Undo of a save: the old row back, or the new one removed. */
export async function undoTestSave(db: HealthDB, id: number, before: TestResult | null) {
  if (before) await db.testResults.put(before);
  else await db.testResults.delete(id);
  notify();
}

export async function deleteTestResult(db: HealthDB, id: number): Promise<TestResult | null> {
  const row = (await db.testResults.get(id)) ?? null;
  await db.testResults.delete(id);
  notify();
  return row;
}

export async function restoreTestResult(db: HealthDB, row: TestResult) {
  await db.testResults.put(row);
  notify();
}

export const consistencyOf = (p: { consistency?: ConsistencyGoal } | null | undefined): ConsistencyGoal => ({ ...DEFAULT_CONSISTENCY, ...(p?.consistency ?? {}) });

export async function saveConsistency(db: HealthDB, programId: number, goal: ConsistencyGoal) {
  await db.programs.update(programId, { consistency: goal, updatedAt: isoWithOffset() });
  notify();
}

/** A program's results (all of them; null id = none). */
export function useTestResults(db: HealthDB, programId: number | null | undefined): TestResult[] | null {
  const [rows, setRows] = useState<TestResult[] | null>(null);
  const load = useCallback(() => {
    if (programId == null) setRows([]);
    else db.testResults.where('programId').equals(programId).toArray().then(setRows);
  }, [db, programId]);
  useEffect(() => {
    load();
    window.addEventListener(LIFTING_EVENT, load);
    return () => window.removeEventListener(LIFTING_EVENT, load);
  }, [load]);
  return rows;
}
