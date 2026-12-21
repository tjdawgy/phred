// Hash routing with bottom tabs (D46). Works on GitHub Pages with no server rules.
//   #/today  #/food  #/supplements  #/training  #/health      tab roots
//   #/<tab>/<page>                                            a sub-page shown in that tab:
//     settings, goals, water, caffeine, weight, checkins,
//     checkin/morning[/YYYY-MM-DD], checkin/night[/YYYY-MM-DD], workout/ID,
//     items (supplements & meds list), item/new, item/ID (item editor),
//     add[/<meal>] (Add food), entry/ID (edit a food entry), custom/new, custom/ID
//     (create / edit your own food), estimate[/<meal>] (Quick estimate), library,
//     meals, meals/ID, meals/ID/add, meals/ID/estimate (saved meals, D72),
//     labs, labs/marker/ID, labs/panels, labs/panel/new|ID, labs/import, labs/next,
//     program, program/import, session/ID (lifting log), sessions, exercise/NAME,
//     day/<mon…sun>[/week/N] (read-only preview of a program day), program/goals (tests and consistency, D80),
//     manual/new|ID (a workout entered by hand, D74)
// A sub-page opens in the tab you're in (Goals from Water stays in Food).
// Old routes (#/, #/settings, #/water, #/workout/ID, …) still work: they map to
// their home tab (see HOME_TAB) and the address is rewritten.
// Each screen change is a real history entry (pushState), so back works.
// The Food tab can show another day (D70): any route may end in /on/YYYY-MM-DD
// (#/food/on/2026-12-18, #/food/add/lunch/on/2026-12-18); sub-pages opened in
// the same tab keep that day, other tabs start on today.
import { useEffect, useState } from 'react';
import type { Meal } from './db';

export const TABS = ['today', 'food', 'supplements', 'training', 'health'] as const;
export type Tab = (typeof TABS)[number];

export const TAB_LABEL: Record<Tab, string> = {
  today: 'Today',
  food: 'Food',
  supplements: 'Supplements',
  training: 'Training',
  health: 'Health',
};

export type Page =
  | { name: 'settings' }
  | { name: 'water' }
  | { name: 'caffeine' }
  | { name: 'goals' }
  | { name: 'weight' }
  | { name: 'checkins' }
  | { name: 'checkin'; kind: 'morning' | 'night'; date?: string }
  | { name: 'workout'; id: string }
  | { name: 'items' }
  | { name: 'item'; id: string } // 'new' or the item's id
  | { name: 'foodAdd'; meal?: Meal }
  | { name: 'foodEntry'; id: string }
  | { name: 'customFood'; id: string; forDrink?: string } // 'new' or the food's id; forDrink: then link that drink to it (D65)
  | { name: 'estimate'; meal?: Meal }
  | { name: 'library' }
  | { name: 'savedMeals' } // D72
  | { name: 'savedMeal'; id: string }
  | { name: 'savedMealAdd'; id: string } // add a food to that saved meal
  | { name: 'savedMealEstimate'; id: string } // add a quick estimate to it
  | { name: 'drinkLink'; id: string } // link a drink (its id) to a food (D65)
  | { name: 'labs' }
  | { name: 'labMarker'; id: string }
  | { name: 'labPanels' }
  | { name: 'labPanel'; id: string } // 'new' or the panel's id
  | { name: 'labImport' }
  | { name: 'labNext' }
  | { name: 'program' }
  | { name: 'programImport' }
  | { name: 'trainingGoals' }
  | { name: 'session'; id: string }
  | { name: 'sessions' }
  | { name: 'exercise'; id: string } // id = the exercise name
  | { name: 'dayPreview'; weekday: number; week?: number } // 0 = Sun; no week = the current program week
  | { name: 'manualWorkout'; id: string }; // 'new' or the manual workout's id (D74)

/** A tab, and the sub-page open in it (none = the tab's top page). */
export interface Route {
  tab: Tab;
  page?: Page;
  /** The day shown (YYYY-MM-DD, D70); none = today. Screens clamp it (no future days). */
  day?: string;
}

/** Where a sub-page lives when the URL doesn't say (old links). */
export const HOME_TAB: Record<Page['name'], Tab> = {
  settings: 'today',
  goals: 'today',
  water: 'food',
  caffeine: 'food',
  weight: 'health',
  checkins: 'health',
  checkin: 'health',
  workout: 'training',
  items: 'supplements',
  item: 'supplements',
  foodAdd: 'food',
  foodEntry: 'food',
  customFood: 'food',
  estimate: 'food',
  library: 'food',
  savedMeals: 'food',
  savedMeal: 'food',
  savedMealAdd: 'food',
  savedMealEstimate: 'food',
  drinkLink: 'food',
  labs: 'health',
  labMarker: 'health',
  labPanels: 'health',
  labPanel: 'health',
  labImport: 'health',
  labNext: 'health',
  program: 'training',
  programImport: 'training',
  trainingGoals: 'training',
  session: 'training',
  sessions: 'training',
  exercise: 'training',
  dayPreview: 'training',
  manualWorkout: 'training',
};

const PAGE_TITLE: Record<Page['name'], string> = {
  settings: 'Settings',
  goals: 'Goals',
  water: 'Water',
  caffeine: 'Caffeine',
  weight: 'Weight',
  checkins: 'Check-ins',
  checkin: 'Check-in',
  workout: 'Workout',
  items: 'Supplements & meds',
  item: 'Item',
  foodAdd: 'Add food',
  foodEntry: 'Food entry',
  customFood: 'My food',
  estimate: 'Quick estimate',
  library: 'Food library',
  savedMeals: 'Saved meals',
  savedMeal: 'Saved meal',
  savedMealAdd: 'Add item',
  savedMealEstimate: 'Quick estimate',
  drinkLink: 'Link drink',
  labs: 'Labs',
  labMarker: 'Marker',
  labPanels: 'Panels',
  labPanel: 'Panel',
  labImport: 'Import results',
  labNext: 'Next labs',
  program: 'Program',
  programImport: 'Import program',
  trainingGoals: 'Training goals',
  session: 'Workout',
  sessions: 'Lifting sessions',
  exercise: 'Exercise',
  dayPreview: 'Workout day',
  manualWorkout: 'Workout',
};

const WEEKDAY_SLUGS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const MEAL_NAMES = ['breakfast', 'lunch', 'dinner', 'snack'];

const isTab = (s: string): s is Tab => (TABS as readonly string[]).includes(s);

function parsePage(path: string): Page | null {
  if (path === 'settings' || path === 'water' || path === 'caffeine' || path === 'goals' || path === 'weight' || path === 'checkins' || path === 'items')
    return { name: path };
  if (path === 'library') return { name: 'library' };
  if (path === 'meals') return { name: 'savedMeals' };
  const sm = path.match(/^meals\/(\d+)(?:\/(add|estimate))?$/);
  if (sm) return { name: sm[2] === 'add' ? 'savedMealAdd' : sm[2] === 'estimate' ? 'savedMealEstimate' : 'savedMeal', id: sm[1] };
  if (path === 'labs') return { name: 'labs' };
  if (path === 'labs/panels') return { name: 'labPanels' };
  if (path === 'labs/import') return { name: 'labImport' };
  if (path === 'labs/next') return { name: 'labNext' };
  if (path === 'program') return { name: 'program' };
  if (path === 'program/import') return { name: 'programImport' };
  if (path === 'program/goals') return { name: 'trainingGoals' };
  if (path === 'sessions') return { name: 'sessions' };
  const dp = path.match(/^day\/(sun|mon|tue|wed|thu|fri|sat)(?:\/week\/(\d+))?$/);
  if (dp && (!dp[2] || Number(dp[2]) >= 1))
    return { name: 'dayPreview', weekday: WEEKDAY_SLUGS.indexOf(dp[1]), ...(dp[2] ? { week: Number(dp[2]) } : {}) };
  const mw = path.match(/^manual\/(new|\d+)$/);
  if (mw) return { name: 'manualWorkout', id: mw[1] };
  const ss = path.match(/^session\/(\d+)$/);
  if (ss) return { name: 'session', id: ss[1] };
  const ex = path.match(/^exercise\/(.+)$/);
  if (ex) {
    try {
      return { name: 'exercise', id: decodeURIComponent(ex[1]) };
    } catch {
      return null;
    }
  }
  const lm = path.match(/^labs\/marker\/(\d+)$/);
  if (lm) return { name: 'labMarker', id: lm[1] };
  const lp = path.match(/^labs\/panel\/(new|\d+)$/);
  if (lp) return { name: 'labPanel', id: lp[1] };
  const fa = path.match(/^(add|estimate)(?:\/(\w+))?$/);
  if (fa && (!fa[2] || MEAL_NAMES.includes(fa[2])))
    return { name: fa[1] === 'add' ? 'foodAdd' : 'estimate', ...(fa[2] ? { meal: fa[2] as Meal } : {}) };
  const fe = path.match(/^entry\/(\d+)$/);
  if (fe) return { name: 'foodEntry', id: fe[1] };
  const dl = path.match(/^drink\/(\d+)\/link$/);
  if (dl) return { name: 'drinkLink', id: dl[1] };
  const cfd = path.match(/^custom\/new\/drink\/(\d+)$/);
  if (cfd) return { name: 'customFood', id: 'new', forDrink: cfd[1] };
  const cf = path.match(/^custom\/(new|\d+)$/);
  if (cf) return { name: 'customFood', id: cf[1] };
  const it = path.match(/^item\/(new|\d+)$/);
  if (it) return { name: 'item', id: it[1] };
  const c = path.match(/^checkin\/(morning|night)(?:\/(\d{4}-\d{2}-\d{2}))?$/);
  if (c) return { name: 'checkin', kind: c[1] as 'morning' | 'night', ...(c[2] ? { date: c[2] } : {}) };
  const m = path.match(/^workout\/([^/]+)$/);
  if (m) return { name: 'workout', id: decodeURIComponent(m[1]) };
  return null;
}

/** Any hash → a route. Unknown → Today. */
export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '').replace(/\/$/, '');
  const on = raw.match(/^(.*?)\/?on\/(\d{4}-\d{2}-\d{2})$/);
  const r = parseRoute(on ? on[1] : raw);
  return on ? { ...r, day: on[2] } : r;
}

function parseRoute(path: string): Route {
  const [first, ...rest] = path.split('/');
  if (isTab(first)) {
    if (rest.length === 0) return { tab: first };
    const page = parsePage(rest.join('/'));
    return page ? { tab: first, page } : { tab: first };
  }
  const page = parsePage(path);
  if (page) return { tab: HOME_TAB[page.name], page };
  return { tab: 'today' };
}

function pagePath(p: Page): string {
  if (p.name === 'workout') return `workout/${encodeURIComponent(p.id)}`;
  if (p.name === 'item') return `item/${p.id}`;
  if (p.name === 'foodAdd') return `add${p.meal ? `/${p.meal}` : ''}`;
  if (p.name === 'estimate') return `estimate${p.meal ? `/${p.meal}` : ''}`;
  if (p.name === 'foodEntry') return `entry/${p.id}`;
  if (p.name === 'customFood') return `custom/${p.id}${p.forDrink && p.id === 'new' ? `/drink/${p.forDrink}` : ''}`;
  if (p.name === 'savedMeals') return 'meals';
  if (p.name === 'savedMeal') return `meals/${p.id}`;
  if (p.name === 'savedMealAdd') return `meals/${p.id}/add`;
  if (p.name === 'savedMealEstimate') return `meals/${p.id}/estimate`;
  if (p.name === 'drinkLink') return `drink/${p.id}/link`;
  if (p.name === 'labs') return 'labs';
  if (p.name === 'labPanels') return 'labs/panels';
  if (p.name === 'labImport') return 'labs/import';
  if (p.name === 'labNext') return 'labs/next';
  if (p.name === 'programImport') return 'program/import';
  if (p.name === 'trainingGoals') return 'program/goals';
  if (p.name === 'session') return `session/${p.id}`;
  if (p.name === 'manualWorkout') return `manual/${p.id}`;
  if (p.name === 'dayPreview') return `day/${WEEKDAY_SLUGS[p.weekday]}${p.week != null ? `/week/${p.week}` : ''}`;
  if (p.name === 'exercise') return `exercise/${encodeURIComponent(p.id)}`;
  if (p.name === 'labMarker') return `labs/marker/${p.id}`;
  if (p.name === 'labPanel') return `labs/panel/${p.id}`;
  if (p.name === 'checkin') return `checkin/${p.kind}${p.date ? `/${p.date}` : ''}`;
  return p.name;
}

export function hrefFor(r: Route): string {
  const on = r.day ? `/on/${r.day}` : '';
  return r.page ? `#/${r.tab}/${pagePath(r.page)}${on}` : `#/${r.tab}${on}`;
}

export function titleOf(r: Route): string {
  return r.page ? PAGE_TITLE[r.page.name] : TAB_LABEL[r.tab];
}

const EVENT = 'phred:route';
const fire = () => window.dispatchEvent(new Event(EVENT));

export const currentRoute = (): Route => parseHash(location.hash);

function push(r: Route) {
  // backLabel: the screen we came from, for the ‹ Back button's text.
  history.pushState({ phred: true, backLabel: titleOf(currentRoute()) }, '', hrefFor(r));
  fire();
}

/** Open a sub-page in the current tab (or the given one). Adds a history entry. */
export function navigate(page: Page, tab: Tab = currentRoute().tab) {
  const r = currentRoute();
  push({ tab, page, ...(tab === r.tab && r.day ? { day: r.day } : {}) });
}

/** Show another sub-page in place of this one (no new history entry), e.g. a saved "new" form. */
export function replacePage(page: Page) {
  const r = currentRoute();
  history.replaceState(history.state, '', hrefFor({ tab: r.tab, page, ...(r.day ? { day: r.day } : {}) }));
  fire();
}

/** Show another day on this screen (D70; null = today). Replaces the address, so Back still leaves the screen. */
export function setDay(day: string | null) {
  const r = currentRoute();
  const next: Route = { tab: r.tab, ...(r.page ? { page: r.page } : {}), ...(day ? { day } : {}) };
  history.replaceState(history.state, '', hrefFor(next));
  fire();
}

/** Go to a tab's top page. */
export function goTab(tab: Tab) {
  push({ tab });
}

/**
 * Tab bar tap. Another tab → its top page. The tab you're in → its top page
 * (from a sub-page), or scroll to the top (already there). Returns what it did.
 */
export function tapTab(tab: Tab): 'switch' | 'top' | 'scroll' {
  const r = currentRoute();
  if (r.tab !== tab) {
    goTab(tab);
    return 'switch';
  }
  if (r.page) {
    push({ tab, ...(r.day ? { day: r.day } : {}) }); // the tab's top page, same day
    return 'top';
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
  return 'scroll';
}

/** Back button: the previous screen, or this tab's top page if the app was opened here. */
export function goBack() {
  if (history.state?.phred) history.back();
  else {
    const r = currentRoute();
    history.replaceState(null, '', hrefFor({ tab: r.tab, ...(r.day ? { day: r.day } : {}) }));
    fire();
  }
}

/** Text for the ‹ Back button: where back goes. */
export function backLabel(): string {
  const s = history.state;
  if (s?.phred && typeof s.backLabel === 'string') return s.backLabel;
  return TAB_LABEL[currentRoute().tab];
}

/**
 * At launch: every launch opens Today, unless the app was opened with an
 * explicit deep link. A page the app itself navigated to (it has our history
 * state, e.g. iOS reloading the app, or an update) is not a deep link.
 * Old routes are rewritten to their new address. Returns the route to show.
 * A lifting session in progress (D76, `activeWorkout` = its id) reopens instead of Today,
 * so a workout survives iOS closing the app; an explicit deep link still wins.
 */
export function launchRoute(hash: string, state: unknown, activeWorkout: string | null = null): { route: Route; href: string } {
  const fromApp = !!(state && typeof state === 'object' && (state as { phred?: boolean }).phred);
  const deep = !fromApp && hash.replace(/^#\/?/, '').replace(/\/$/, '') !== '' ? parseHash(hash) : null;
  const explicit = deep && (deep.tab !== 'today' || deep.page);
  const route: Route = explicit
    ? deep
    : activeWorkout && /^\d+$/.test(activeWorkout)
      ? { tab: 'training', page: { name: 'session', id: activeWorkout } }
      : fromApp
        ? { tab: 'today' }
        : parseHash(hash);
  return { route, href: hrefFor(route) };
}

/** Run once before the first render. */
export function initRoute() {
  let active: string | null = null;
  try {
    active = localStorage.getItem('phred.activeWorkout');
  } catch {
    active = null;
  }
  const { href } = launchRoute(location.hash, history.state, active);
  if (location.hash !== href || history.state != null) history.replaceState(null, '', href);
}

export function useRoute(): Route {
  const [route, setRoute] = useState(currentRoute);
  useEffect(() => {
    const update = () => {
      const r = currentRoute();
      // Old links typed or bookmarked while running: rewrite the address too.
      const href = hrefFor(r);
      if (location.hash !== href) history.replaceState(history.state, '', href);
      setRoute(r);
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
