import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backLabel, goBack, goTab, hrefFor, launchRoute, navigate, parseHash, tapTab, TABS, type Route } from '../router';

/** A tiny browser: location.hash + a history stack (enough for the router). */
function fakeBrowser(startHash: string, startState: unknown = null) {
  const stack: { hash: string; state: unknown }[] = [{ hash: startHash, state: startState }];
  let i = 0;
  const location = {
    get hash() {
      return stack[i].hash;
    },
  };
  const set = (url: string) => url.replace(/^[^#]*/, '');
  const history = {
    get state() {
      return stack[i].state;
    },
    pushState(state: unknown, _t: string, url: string) {
      stack.splice(i + 1);
      stack.push({ hash: set(url), state });
      i++;
    },
    replaceState(state: unknown, _t: string, url: string) {
      stack[i] = { hash: set(url), state };
    },
    back() {
      if (i > 0) i--;
    },
  };
  const window = { dispatchEvent: vi.fn(), scrollTo: vi.fn() };
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', history);
  vi.stubGlobal('window', window);
  return { stack, window, index: () => i };
}

afterEach(() => vi.unstubAllGlobals());

describe('tab routes', () => {
  it('each tab root has its own address', () => {
    for (const tab of TABS) {
      expect(hrefFor({ tab })).toBe(`#/${tab}`);
      expect(parseHash(`#/${tab}`)).toEqual({ tab });
    }
  });

  it('sub-pages live under a tab', () => {
    const cases: [string, Route][] = [
      ['#/health/weight', { tab: 'health', page: { name: 'weight' } }],
      ['#/health/checkins', { tab: 'health', page: { name: 'checkins' } }],
      ['#/health/checkin/night/2026-12-15', { tab: 'health', page: { name: 'checkin', kind: 'night', date: '2026-12-15' } }],
      ['#/today/checkin/morning', { tab: 'today', page: { name: 'checkin', kind: 'morning' } }],
      ['#/food/water', { tab: 'food', page: { name: 'water' } }],
      ['#/food/goals', { tab: 'food', page: { name: 'goals' } }],
      ['#/training/workout/476123456789012345', { tab: 'training', page: { name: 'workout', id: '476123456789012345' } }],
      ['#/today/settings', { tab: 'today', page: { name: 'settings' } }],
    ];
    for (const [hash, route] of cases) {
      expect(parseHash(hash)).toEqual(route);
      expect(hrefFor(route)).toBe(hash);
    }
  });

  it('an unknown sub-page shows the tab top; an unknown path shows Today', () => {
    expect(parseHash('#/food/nope')).toEqual({ tab: 'food' });
    expect(parseHash('#/nope/water')).toEqual({ tab: 'today' });
  });

  it('old routes still work (mapped to their home tab)', () => {
    expect(parseHash('#/')).toEqual({ tab: 'today' });
    expect(parseHash('#/settings')).toEqual({ tab: 'today', page: { name: 'settings' } });
    expect(parseHash('#/goals')).toEqual({ tab: 'today', page: { name: 'goals' } });
    expect(parseHash('#/water')).toEqual({ tab: 'food', page: { name: 'water' } });
    expect(parseHash('#/caffeine')).toEqual({ tab: 'food', page: { name: 'caffeine' } });
    expect(parseHash('#/weight')).toEqual({ tab: 'health', page: { name: 'weight' } });
    expect(parseHash('#/checkins')).toEqual({ tab: 'health', page: { name: 'checkins' } });
    expect(parseHash('#/checkin/morning/2026-12-16')).toEqual({ tab: 'health', page: { name: 'checkin', kind: 'morning', date: '2026-12-16' } });
    expect(parseHash('#/workout/42')).toEqual({ tab: 'training', page: { name: 'workout', id: '42' } });
  });
});

describe('supplements sub-pages', () => {
  it('items list and item editor live in the Supplements tab', () => {
    const cases: [string, Route][] = [
      ['#/supplements/items', { tab: 'supplements', page: { name: 'items' } }],
      ['#/supplements/item/new', { tab: 'supplements', page: { name: 'item', id: 'new' } }],
      ['#/supplements/item/12', { tab: 'supplements', page: { name: 'item', id: '12' } }],
    ];
    for (const [hash, route] of cases) {
      expect(parseHash(hash)).toEqual(route);
      expect(hrefFor(route)).toBe(hash);
    }
    expect(parseHash('#/supplements/item/abc')).toEqual({ tab: 'supplements' });
    expect(parseHash('#/items')).toEqual({ tab: 'supplements', page: { name: 'items' } });
  });

  it('#/supplements is a deep link that opens straight to today\'s doses', () => {
    expect(launchRoute('#/supplements', null)).toEqual({ route: { tab: 'supplements' }, href: '#/supplements' });
  });

  it('item editor opens from the list; back returns to the list', () => {
    const b = fakeBrowser('#/supplements');
    navigate({ name: 'items' });
    navigate({ name: 'item', id: '3' });
    expect(b.stack.map((e) => e.hash)).toEqual(['#/supplements', '#/supplements/items', '#/supplements/item/3']);
    expect(backLabel()).toBe('Supplements & meds');
    goBack();
    expect(location.hash).toBe('#/supplements/items');
  });
});

describe('launch', () => {
  it('a plain launch opens Today', () => {
    expect(launchRoute('', null)).toEqual({ route: { tab: 'today' }, href: '#/today' });
    expect(launchRoute('#/', null).href).toBe('#/today');
  });

  it('a deep link opens its tab', () => {
    expect(launchRoute('#/supplements', null).href).toBe('#/supplements');
    expect(launchRoute('#/health/weight', null).href).toBe('#/health/weight');
    expect(launchRoute('#/settings', null).href).toBe('#/today/settings'); // COROS sign-in page link
  });

  it('a page the app navigated to itself (reload / relaunch) opens Today', () => {
    expect(launchRoute('#/health/weight', { phred: true, backLabel: 'Health' }).href).toBe('#/today');
  });

  it('a lifting session in progress reopens (D76); an explicit deep link still wins', () => {
    expect(launchRoute('', null, '7').href).toBe('#/training/session/7');
    expect(launchRoute('#/today', null, '7').href).toBe('#/training/session/7');
    expect(launchRoute('#/health/weight', { phred: true }, '7').href).toBe('#/training/session/7');
    expect(launchRoute('#/supplements', null, '7').href).toBe('#/supplements');
  });
});

describe('navigation', () => {
  beforeEach(() => fakeBrowser('#/today'));

  it('a sub-page opens in the current tab; back returns', () => {
    goTab('food');
    navigate({ name: 'water' });
    expect(location.hash).toBe('#/food/water');
    expect(backLabel()).toBe('Food');
    navigate({ name: 'goals' });
    expect(location.hash).toBe('#/food/goals');
    expect(backLabel()).toBe('Water');
    goBack();
    expect(location.hash).toBe('#/food/water');
  });

  it('tapping another tab opens its top page', () => {
    navigate({ name: 'settings' });
    expect(tapTab('health')).toBe('switch');
    expect(location.hash).toBe('#/health');
  });

  it('tapping the active tab on a sub-page returns to its top page', () => {
    goTab('health');
    navigate({ name: 'weight' });
    expect(tapTab('health')).toBe('top');
    expect(location.hash).toBe('#/health');
  });

  it('tapping the active tab on its top page scrolls to the top', () => {
    goTab('training');
    expect(tapTab('training')).toBe('scroll');
    expect(location.hash).toBe('#/training');
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });
});

describe('back from a deep link', () => {
  it("goes to the tab's top page", () => {
    fakeBrowser('#/health/weight');
    expect(backLabel()).toBe('Health');
    goBack();
    expect(location.hash).toBe('#/health');
  });
});

describe('food pages (D49–D52)', () => {
  it('parse and round-trip in the Food tab', () => {
    const cases: [string, Route][] = [
      ['#/food/add', { tab: 'food', page: { name: 'foodAdd' } }],
      ['#/food/add/lunch', { tab: 'food', page: { name: 'foodAdd', meal: 'lunch' } }],
      ['#/food/estimate/dinner', { tab: 'food', page: { name: 'estimate', meal: 'dinner' } }],
      ['#/food/estimate', { tab: 'food', page: { name: 'estimate' } }],
      ['#/food/entry/12', { tab: 'food', page: { name: 'foodEntry', id: '12' } }],
      ['#/food/custom/new', { tab: 'food', page: { name: 'customFood', id: 'new' } }],
      ['#/food/custom/7', { tab: 'food', page: { name: 'customFood', id: '7' } }],
      ['#/food/meals', { tab: 'food', page: { name: 'savedMeals' } }],
      ['#/food/meals/3', { tab: 'food', page: { name: 'savedMeal', id: '3' } }],
      ['#/food/meals/3/add', { tab: 'food', page: { name: 'savedMealAdd', id: '3' } }],
      ['#/food/meals/3/estimate', { tab: 'food', page: { name: 'savedMealEstimate', id: '3' } }],
      ['#/food/library', { tab: 'food', page: { name: 'library' } }],
    ];
    for (const [hash, route] of cases) {
      expect(parseHash(hash)).toEqual(route);
      expect(hrefFor(route)).toBe(hash);
    }
  });

  it('old-style links open in the Food tab; unknown meals are not pages', () => {
    expect(parseHash('#/library')).toEqual({ tab: 'food', page: { name: 'library' } });
    expect(parseHash('#/add/breakfast')).toEqual({ tab: 'food', page: { name: 'foodAdd', meal: 'breakfast' } });
    expect(parseHash('#/food/add/brunch')).toEqual({ tab: 'food' });
  });
});

describe('Create food for a drink link (D65)', () => {
  it('round-trips custom/new/drink/<id> in the Food tab', () => {
    const r = parseHash('#/food/custom/new/drink/7');
    expect(r).toEqual({ tab: 'food', page: { name: 'customFood', id: 'new', forDrink: '7' } });
    expect(hrefFor(r)).toBe('#/food/custom/new/drink/7');
    expect(parseHash('#/food/drink/7/link')).toEqual({ tab: 'food', page: { name: 'drinkLink', id: '7' } });
  });
});
