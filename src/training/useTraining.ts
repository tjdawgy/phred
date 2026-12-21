import { useEffect, useState } from 'react';
import type { HealthDB, LinkDismissal, ManualWorkout, Workout, WorkoutSession } from '../db';
import { linkSuggestions, type LinkSuggestion } from '../workouts/links';
import { LIFTING_EVENT } from '../workouts/store';
import { trainingEntries, type TrainingEntry } from './entries';
import { newestFirst } from './training';

export interface TrainingData {
  /** COROS workouts, newest first (Zone 2 and training load keep using all of them, linked or not). */
  workouts: Workout[];
  manual: ManualWorkout[];
  sessions: WorkoutSession[];
  dismissed: LinkDismissal[];
  /** The one list (D74, D81): linked sets once. */
  entries: TrainingEntry[];
  /** Link suggestions still to answer (D81). */
  suggestions: LinkSuggestion[];
}

export async function loadTraining(db: HealthDB): Promise<TrainingData> {
  const [workouts, manual, sessions, sets, dismissed] = await Promise.all([db.workouts.toArray(), db.manualWorkouts.toArray(), db.workoutSessions.toArray(), db.workoutSets.toArray(), db.linkDismissals.toArray()]);
  workouts.sort(newestFirst);
  return { workouts, manual, sessions, dismissed, entries: trainingEntries(workouts, manual, sessions, sets), suggestions: linkSuggestions(sessions, workouts, dismissed) };
}

/** Everything trained; reloads after a sync (`version`) and on any lifting / manual / link change. */
export function useTraining(db: HealthDB, version = 0): TrainingData | null {
  const [data, setData] = useState<TrainingData | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => loadTraining(db).then((d) => live && setData(d));
    load();
    window.addEventListener(LIFTING_EVENT, load);
    return () => {
      live = false;
      window.removeEventListener(LIFTING_EVENT, load);
    };
  }, [db, version]);
  return data;
}
