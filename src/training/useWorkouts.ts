import { useEffect, useState } from 'react';
import type { HealthDB, Workout } from '../db';
import { newestFirst } from './training';

/** Every stored workout, newest first; reloads after a sync (`version`). */
export function useWorkouts(db: HealthDB, version = 0): Workout[] | null {
  const [rows, setRows] = useState<Workout[] | null>(null);
  useEffect(() => {
    db.workouts.toArray().then((all) => setRows(all.sort(newestFirst)));
  }, [db, version]);
  return rows;
}
