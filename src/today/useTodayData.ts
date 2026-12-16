// Loads Today's data (loadToday) and reloads it after a sync, a goal edit or a check-in change.
import { useEffect, useState } from 'react';
import { db } from '../db';
import { CHECKINS_EVENT } from '../checkins/store';
import { GOALS_EVENT } from '../goals';
import { loadToday, type TodayData } from './model';

export function useTodayData(version: number): TodayData | null {
  const [data, setData] = useState<TodayData | null>(null);
  useEffect(() => {
    const load = () => loadToday(db).then(setData);
    load();
    window.addEventListener(GOALS_EVENT, load); // sleep goal edited
    window.addEventListener(CHECKINS_EVENT, load); // morning check-in changes Readiness
    return () => {
      window.removeEventListener(GOALS_EVENT, load);
      window.removeEventListener(CHECKINS_EVENT, load);
    };
  }, [version]);
  return data;
}
