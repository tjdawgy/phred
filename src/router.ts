// Simple hash routing (works on GitHub Pages with no server rules):
//   #/            Today
//   #/settings    Settings / Sync
//   #/workout/ID  Workout detail
// Each screen change is a real browser history entry, so back works.
import { useEffect, useState } from 'react';

export type Route = { name: 'today' } | { name: 'settings' } | { name: 'workout'; id: string };

export function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, '');
  if (path === '/settings') return { name: 'settings' };
  const m = path.match(/^\/workout\/([^/]+)$/);
  if (m) return { name: 'workout', id: decodeURIComponent(m[1]) };
  return { name: 'today' };
}

export const hrefFor = (r: Route) =>
  r.name === 'settings' ? '#/settings' : r.name === 'workout' ? `#/workout/${encodeURIComponent(r.id)}` : '#/';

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
