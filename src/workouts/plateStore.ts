// Weight calculator settings (D86): the plates you have, and the bar last used per exercise.
import type { HealthDB } from '../db';
import { getSetting, setSetting } from '../coros/tokens';
import { DEFAULT_PLATES, defaultBar, tidyPlates } from './calc';
import { exerciseKey } from './program';

export const PLATES_KEY = 'lifting.plates';
export const BARS_KEY = 'lifting.bars';

export const getPlates = async (db: HealthDB): Promise<number[]> => (await getSetting<number[]>(db, PLATES_KEY)) ?? DEFAULT_PLATES;
export const savePlates = (db: HealthDB, plates: number[]) => setSetting(db, PLATES_KEY, tidyPlates(plates));

export const getBar = async (db: HealthDB, exercise: string): Promise<number> => (await getSetting<Record<string, number>>(db, BARS_KEY))?.[exerciseKey(exercise)] ?? defaultBar(exercise);

export async function saveBar(db: HealthDB, exercise: string, lb: number): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const bars = (await getSetting<Record<string, number>>(db, BARS_KEY)) ?? {};
    await setSetting(db, BARS_KEY, { ...bars, [exerciseKey(exercise)]: lb });
  });
}
