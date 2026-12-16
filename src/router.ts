// Simple hash routing (works on GitHub Pages with no server rules):
//   #/            Today
//   #/settings    Settings / Sync
//   #/workout/ID  Workout detail
//   #/water, #/caffeine  Logging detail screens
//   #/weight      Weight (trend, entries)
//   #/goals       Goals (from Settings and the detail screens)
//   #/checkins    Check-ins (last 14 days)
//   #/checkin/morning[/YYYY-MM-DD], #/checkin/night[/YYYY-MM-DD]  One check-in (no date = the current one)
// Each screen change is a real browser history entry, so back works.
import { useEffect, useState } from 'react';

export type Route =
  | { name: 'today' }
  | { name: 'settings' }
  | { name: 'water' }
  | { name: 'caffeine' }
  | { name: 'goals' }
  | { name: 'weight' }
  | { name: 'checkins' }
  | { name: 'checkin'; kind: 'morning' | 'night'; date?: string }
  | { name: 'workout'; id: string };

export function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, '');
  if (path === '/settings') return { name: 'settings' };
  if (path === '/water') return { name: 'water' };
  if (path === '/caffeine') return { name: 'caffeine' };
  if (path === '/goals') return { name: 'goals' };
  if (path === '/weight') return { name: 'weight' };
  if (path === '/checkins') return { name: 'checkins' };
  const c = path.match(/^\/checkin\/(morning|night)(?:\/(\d{4}-\d{2}-\d{2}))?$/);
  if (c) return { name: 'checkin', kind: c[1] as 'morning' | 'night', ...(c[2] ? { date: c[2] } : {}) };
  const m = path.match(/^\/workout\/([^/]+)$/);
  if (m) return { name: 'workout', id: decodeURIComponent(m[1]) };
  return { name: 'today' };
}

export function hrefFor(r: Route): string {
  if (r.name === 'workout') return `#/workout/${encodeURIComponent(r.id)}`;
  if (r.name === 'checkin') return `#/checkin/${r.kind}${r.date ? `/${r.date}` : ''}`;
  return r.name === 'today' ? '#/' : `#/${r.name}`;
}

const EVENT = 'phred:route';

/** Go to a screen (adds a history entry). */
export function navigate(r: Route) {
  history.pushState({ phred: true }, '', hrefFor(r));
  window.dispatchEvent(new Event(EVENT));
}

/** Back button: previous screen, or Today if the app was opened on this screen. */
export function goBack() {
  if (history.state?.phred) history.back();
  else {
    history.replaceState(null, '', '#/');
    window.dispatchEvent(new Event(EVENT));
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(location.hash));
  useEffect(() => {
    const update = () => {
      setRoute(parseHash(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('popstate', update);
    window.addEventListener('hashchange', update);
    window.addEventListener(EVENT, update);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener('hashchange', update);
      window.removeEventListener(EVENT, update);
    };
  }, []);
  return route;
}
