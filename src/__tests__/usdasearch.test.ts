// "USDA answered 400" hid every result (Dec 22 2026). USDA rejects search-syntax characters in the
// typed text, and sometimes a request at random; one failed part must not hide the others.
import { describe, expect, it } from 'vitest';
import type { Food } from '../db';
import { failedText, searchFoods } from '../food/search';
import { cleanQuery, searchUsda, UsdaError } from '../food/usda';

type Body = { query: string; dataType: string[] };
const hit = (b: Body) => ({ foods: [{ fdcId: b.dataType[0].length, description: `${b.query} ${b.dataType[0]}`, dataType: b.dataType[0], foodNutrients: [] }] });

/** Answers like the real server did when checked (statuses recorded with live requests). */
function usdaServer(fail: (b: Body, nth: number) => number | null = () => null) {
  const sent: Body[] = [];
  const tries = new Map<string, number>();
  const fetchFn = async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const b: Body = init?.body
      ? JSON.parse(String(init.body))
      : { query: u.searchParams.get('query')!, dataType: u.searchParams.get('dataType')!.split(',') };
    sent.push(b);
    const nth = (tries.get(b.dataType[0]) ?? 0) + 1;
    tries.set(b.dataType[0], nth);
    const syntax = /[!:\\/[\]{}^]|[("~]$|^[~("][^)"]*$|(^|\s)(AND|OR|NOT)$|^(AND|OR)\s/.test(b.query);
    const status = syntax ? 400 : (fail(b, nth) ?? 200);
    return new Response(status === 200 ? JSON.stringify(hit(b)) : '<html>400 Bad Request</html>', { status });
  };
  return { sent, fetchFn };
}
const lib = [{ id: 1, name: 'Apple pie', brand: null, hidden: false, useCount: 1, lastUsedAt: '', createdAt: '', fdcId: null } as unknown as Food];
const search = (q: string, fetchFn: ReturnType<typeof usdaServer>['fetchFn']) =>
  searchFoods(q, lib, { key: 'KEY', online: true, usda: (a, k, o) => searchUsda(a, k, { ...o, fetchFn }) });

describe('USDA search never fails on what was typed', () => {
  it('the exact failing request: "1/2 cup oats" was a 400, now all three parts load', async () => {
    const { sent, fetchFn } = usdaServer();
    // What the app used to send.
    const old = await fetchFn('https://api.nal.usda.gov/fdc/v1/foods/search?api_key=K&query=1%2F2%20cup%20oats&dataType=Foundation%2CSR%20Legacy&pageSize=15');
    expect(old.status).toBe(400);
    sent.length = 0;
    const r = await search('1/2 cup oats', fetchFn);
    expect(r).toMatchObject({ note: null, message: null, failed: [] });
    expect([r.whole.length, r.dishes.length, r.branded.length]).toEqual([1, 1, 1]);
    expect(sent.map((b) => b.query)).toEqual(['1 2 cup oats', '1 2 cup oats', '1 2 cup oats']);
  });

  it.each(['egg!', 'egg:', 'rice (', 'rice (white)', '"egg', 'egg/', 'half/half', '[egg', 'egg\\', '~egg', 'AND', 'egg OR', 'NOT egg'])('%s loads', async (q) => {
    const { fetchFn } = usdaServer();
    expect(await search(q, fetchFn)).toMatchObject({ note: null, failed: [] });
  });

  it('ordinary text is sent as typed; nothing but symbols sends nothing', async () => {
    for (const q of ["m&m's", '2% milk', 'sugar-free syrup', 'jalapeño', 'mac and cheese', 'mcdonald’s', 'rice & beans']) expect(cleanQuery(q)).toBe(q);
    expect(cleanQuery(' -egg  +ham ')).toBe('egg ham');
    const { sent, fetchFn } = usdaServer();
    expect(await search('(/', fetchFn)).toMatchObject({ note: null, whole: [], failed: [] });
    expect(sent).toHaveLength(0);
  });
});

describe('one failed USDA part', () => {
  it('is tried once more, so a passing hiccup is never seen', async () => {
    const { sent, fetchFn } = usdaServer((b, nth) => (b.dataType[0] === 'Branded' && nth === 1 ? 400 : null));
    const r = await search('apple', fetchFn);
    expect(r).toMatchObject({ failed: [], note: null });
    expect(r.branded).toHaveLength(1);
    expect(sent).toHaveLength(4);
  });

  it.each([
    ['Foundation', 'whole', 'Whole foods'],
    ['Survey (FNDDS)', 'dish', 'Dishes'],
    ['Branded', 'branded', 'Branded'],
  ] as const)('%s failing twice keeps your foods and the other parts, with a note', async (type, part, label) => {
    const { sent, fetchFn } = usdaServer((b) => (b.dataType[0] === type ? 503 : null));
    const r = await search('apple', fetchFn);
    expect(r.library).toHaveLength(1);
    expect(r.whole.length + r.dishes.length + r.branded.length).toBe(2);
    expect(r).toMatchObject({ note: null, failed: [{ part, message: 'USDA answered 503.' }] });
    expect(sent).toHaveLength(4);
    expect(failedText(r.failed, 'all')).toBe(`${label} didn't load: USDA answered 503.`);
    expect(failedText(r.failed, part)).not.toBeNull();
    expect(failedText(r.failed, part === 'dish' ? 'whole' : 'dish')).toBeNull();
  });

  it('all three failing still shows your foods; a refused key is not retried', async () => {
    const down = usdaServer(() => 503);
    const r = await search('apple', down.fetchFn);
    expect(r).toMatchObject({ note: 'error', message: 'USDA answered 503. Showing your foods only.' });
    expect(r.library).toHaveLength(1);
    const refused = usdaServer(() => 403);
    await expect(searchUsda('apple', 'BAD', { fetchFn: refused.fetchFn })).rejects.toBeInstanceOf(UsdaError);
    expect(refused.sent).toHaveLength(3);
  });

  it('typing on cancels the retry', async () => {
    const { sent, fetchFn } = usdaServer(() => 503);
    const ctrl = new AbortController();
    const p = searchUsda('apple', 'K', { fetchFn, signal: ctrl.signal });
    ctrl.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
    expect(sent).toHaveLength(3);
  });
});
