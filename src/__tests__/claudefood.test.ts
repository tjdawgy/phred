// "Paste from Claude" (D88): the phred-food v1 parser, adding several items at once,
// Save to my foods, totals / goals / upper limits, and the source.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { backupToJson, createBackup, migrateBackup, parseBackup, restoreRows } from '../backup/backup';
import { foodLogCsv } from '../backup/csv';
import { HealthDB } from '../db';
import { CLAUDE_COLUMNS, claudeFood, parseClaudeFood } from '../food/claudeImport';
import { defaultPortion, entryValues, foodDay, snapshotFood } from '../food/food';
import { createMeal, logMeal } from '../food/mealStore';
import { itemsFromLogs, resolveItems } from '../food/meals';
import { FOOD_NUTRIENTS } from '../food/nutrients';
import { loadFood, logClaudeItems, logEstimate, logFood, undoClaudeItems, updateLog } from '../food/store';
import { dayNutrition } from '../food/panel';
import { ensureGoals } from '../goals';

const HEAD = 'name,amount,unit,grams,energy_kcal,protein,fat,sat_fat,carbs,fiber,sodium,vitamin_d';
const BOWL = '"Chicken burrito bowl, no rice",1,bowl,520,640,45,28,9,48,14,"1,350",';
const TACOS = 'Fish taco,2,taco,,420,24,18,3.5,42,5,780,120';
const TEXT = ['phred-food v1', HEAD, BOWL, TACOS].join('\n');
const AT = '2026-12-23T18:30:00-07:00';
const one = (head: string, row: string) => parseClaudeFood(`phred-food v1\n${head}\n${row}`);

describe('parseClaudeFood', () => {
  it('reads items with quoted names, blanks as unknown and thousands commas', () => {
    const p = parseClaudeFood(TEXT);
    expect(p).toMatchObject({ error: null, bad: [], unknownColumns: [] });
    expect(p.items).toEqual([
      {
        line: 3,
        name: 'Chicken burrito bowl, no rice',
        amount: 1,
        unit: 'bowl',
        grams: 520,
        nutrients: { energy_kcal: 640, protein: 45, fat: 28, sat_fat: 9, carbs: 48, fiber: 14, sodium: 1350 },
        notes: [],
      },
      expect.objectContaining({ line: 4, name: 'Fish taco', amount: 2, unit: 'taco', grams: null, nutrients: expect.objectContaining({ energy_kcal: 420, vitamin_d: 120 }) }),
    ]);
  });

  it('accepts every nutrient key, 0 values, Windows line endings, a BOM and a code block', () => {
    const p = parseClaudeFood(`\uFEFF\`\`\`csv\r\nPhred-Food v1\r\n\r\n${CLAUDE_COLUMNS.join(',')}\r\nX,1,cup,10,${FOOD_NUTRIENTS.map(() => '0').join(',')}\r\n\`\`\`\r\n`);
    expect(p).toMatchObject({ error: null, bad: [], unknownColumns: [] });
    expect(Object.keys(p.items[0].nutrients)).toEqual(FOOD_NUTRIENTS.map((n) => n.key));
    expect(p.items[0].line).toBe(5);
  });

  it('the example in CLAUDE.md (the format Claude follows) reads cleanly', () => {
    const md = readFileSync(new URL('../../CLAUDE.md', import.meta.url), 'utf8');
    const example = md.match(/```\n(phred-food v1\n[\s\S]*?)```/)![1];
    const p = parseClaudeFood(example);
    expect(p).toMatchObject({ error: null, bad: [], unknownColumns: [] });
    expect(p.items).toHaveLength(2);
    expect(example.split('\n')[1].split(',')).toEqual(CLAUDE_COLUMNS);
  });

  it("accepts Phred's own names for the keys", () => {
    expect(one('Name,Amount,Unit,Calories,Saturated fat,Added sugars', 'X,1,cup,10,2,3').items[0].nutrients).toEqual({ energy_kcal: 10, sat_fat: 2, added_sugars: 3 });
  });

  it('refuses other text, other versions and unusable headers', () => {
    expect(parseClaudeFood('hello').error).toMatch(/first line must be exactly "phred-food v1"/);
    expect(parseClaudeFood(`${HEAD}\n${TACOS}`).error).toMatch(/first line/);
    expect(parseClaudeFood(TEXT.replace('v1', 'v2')).error).toMatch(/"phred-food v2"/);
    expect(parseClaudeFood('phred-food v1').error).toMatch(/no header/);
    expect(parseClaudeFood(`phred-food v1\n${HEAD}`).error).toMatch(/no items/);
    expect(one('name,energy_kcal', 'X,1').error).toMatch(/no "amount", "unit" column/);
    expect(one('name,amount,unit,calories,energy_kcal', 'X,1,cup,1,2').error).toMatch(/"energy_kcal" column twice/);
  });

  it('names unknown columns on each row that uses them, and never counts them', () => {
    const p = parseClaudeFood('phred-food v1\nname,amount,unit,energy_kcal,fibre,vitamin_q\nA,1,cup,100,5,\nB,1,cup,50,,');
    expect(p.unknownColumns).toEqual(['fibre', 'vitamin_q']);
    expect(p.items[0].nutrients).toEqual({ energy_kcal: 100 });
    expect(p.items[0].notes).toEqual(['Unknown column "fibre": 5 isn\'t counted']);
    expect(p.items[1].notes).toEqual([]);
  });

  it('lists a bad row with every reason and keeps the good ones', () => {
    const p = parseClaudeFood(['phred-food v1', 'name,amount,unit,grams,energy_kcal,protein', 'Good,1,cup,,10,1', ',0,,~50,about 300,12 g', 'Minus,1,cup,,-5,1', 'Comma,1,cup,,"1,5",1'].join('\n'));
    expect(p.items.map((i) => i.name)).toEqual(['Good']);
    expect(p.bad[0]).toEqual({
      line: 4,
      name: '',
      reasons: [
        'no name',
        'no unit',
        'amount "0" isn\'t a number above 0',
        'grams "~50" isn\'t a number above 0',
        'energy_kcal "about 300" isn\'t a plain number (kcal)',
        'protein "12 g" isn\'t a plain number (g)',
      ],
    });
    expect(p.bad.slice(1).map((b) => b.name)).toEqual(['Minus', 'Comma']);
  });

  it("doesn't read a row whose columns don't line up, or one with no nutrients", () => {
    const head = 'name,amount,unit,energy_kcal,protein';
    expect(one(head, 'Bowl, no rice,1,bowl,640,45').bad[0].reasons[0]).toMatch(/6 values for 5 columns/);
    expect(one(head, 'Bowl,1,bowl,640').bad[0].reasons[0]).toMatch(/4 values for 5 columns/);
    expect(one(head, 'Bowl,1,bowl,,').bad[0].reasons).toEqual(['no nutrient values']);
  });

  it('a "g" amount is its own weight, and must agree with grams', () => {
    const head = 'name,amount,unit,grams,energy_kcal';
    expect(one(head, 'Rice,150,g,,195').items[0].grams).toBe(150);
    expect(one(head, 'Rice,150,g,90,195').bad[0].reasons[0]).toMatch(/grams says 90/);
  });
});

describe('adding them', () => {
  let db: HealthDB;
  beforeEach(async () => {
    db = new HealthDB(`claude-${Math.random()}`);
    await ensureGoals(db);
  });
  const items = () => parseClaudeFood(TEXT).items;
  const add = (saves = [false, false]) => logClaudeItems(db, items().map((item, i) => ({ item, save: saves[i] })), { meal: 'dinner', at: AT });

  it('makes one normal entry per item, with its snapshot and source; Undo removes them', async () => {
    const r = await add();
    const logs = await db.foodLogs.toArray();
    expect(logs).toHaveLength(2);
    expect(logs[1]).toMatchObject({
      date: '2026-12-23',
      at: AT,
      meal: 'dinner',
      foodId: null,
      foodName: 'Fish taco',
      kind: 'estimate',
      source: 'Claude estimate',
      amount: 2,
      portionLabel: 'taco',
      grams: null,
      nutrients: items()[1].nutrients,
    });
    expect(await db.foods.count()).toBe(0);
    await undoClaudeItems(db, r);
    expect(await db.foodLogs.count()).toBe(0);
  });

  it('an entry edits like any other (3 tacos), keeping its source', async () => {
    const [, taco] = await add();
    const log = (await db.foodLogs.get(taco.logId))!;
    const base = snapshotFood(log, null);
    const v = entryValues(base, base.portions[0], 3)!;
    expect(v.nutrients.energy_kcal).toBeCloseTo(630);
    await updateLog(db, taco.logId, v);
    expect((await db.foodLogs.get(taco.logId))!.source).toBe('Claude estimate');
  });

  it('Save to my foods saves only the ticked item, as a custom food that can be logged again', async () => {
    const r = await add([false, true]);
    const foods = await db.foods.toArray();
    expect(foods).toHaveLength(1);
    expect(foods[0]).toMatchObject({ name: 'Fish taco', kind: 'custom', source: 'Claude estimate', useCount: 1, hidden: false });
    expect((await db.foodLogs.toArray()).map((l) => l.foodId)).toEqual([null, foods[0].id]);
    // The default is what Claude gave; one taco is half of it.
    const d = defaultPortion(foods[0]);
    expect([d.portion.label, d.amount]).toEqual(['2 taco', 1]);
    const taco = foods[0].portions.find((p) => p.label === 'taco')!;
    const again = await logFood(db, { food: foods[0], portion: taco, amount: 1, meal: 'lunch', at: AT });
    const log = (await db.foodLogs.get(again.logId))!;
    expect(log.nutrients.energy_kcal).toBeCloseTo(210);
    expect(log.kind).toBe('estimate'); // still tagged
    await undoClaudeItems(db, r); // the food stays: the lunch entry uses it
    expect(await db.foods.count()).toBe(1);
    expect(await db.foodLogs.count()).toBe(1);
  });

  it('Undo also removes a food it saved', async () => {
    await undoClaudeItems(db, await add([true, true]));
    expect([await db.foods.count(), await db.foodLogs.count()]).toEqual([0, 0]);
  });

  it('portions: grams and oz with a weight, no label twice', () => {
    const food = (row: string) => claudeFood(one('name,amount,unit,grams,energy_kcal', row).items[0]);
    expect(food('Bowl,1,bowl,500,600').portions.map((p) => p.label)).toEqual(['bowl', 'g', 'oz']);
    const steak = food('Steak,6,oz,170,400');
    expect(steak.portions.map((p) => p.label)).toEqual(['6 oz', 'oz', 'g']);
    expect(entryValues(steak, steak.portions[1], 3)!.nutrients.energy_kcal).toBeCloseTo(200);
    expect(entryValues(steak, steak.portions[2], 85)!.nutrients.energy_kcal).toBeCloseTo(200);
  });

  it('counts in the day totals, meal goals and upper limits', async () => {
    await add();
    await logEstimate(db, { name: 'Salad', nutrients: { energy_kcal: 100, carbs: 10 }, meal: 'lunch', at: AT, saveToLibrary: false });
    const data = await loadFood(db, new Date('2026-12-23T20:00:00-07:00'), '2026-12-23');
    const day = foodDay('2026-12-23', data.logs, data.goals);
    expect(day.totals).toMatchObject({ energy_kcal: 1160, carbs: 100, fiber: 19 });
    expect(day.meals.dinner.goals[0]).toMatchObject({ value: 90, status: 'over' }); // carbs ≤ 50 g per meal
    const n = dayNutrition(data.logs, [], [], '2026-12-23', { includeSupplements: true });
    expect(n.rows.find((x) => x.key === 'vitamin_d')!.upper!.above).toBe(true); // 120 mcg, limit 100
  });

  it('works in a saved meal, the CSV and a backup', async () => {
    await add([true, false]);
    const { items: saved } = itemsFromLogs(await db.foodLogs.toArray(), await db.foods.toArray());
    const id = await createMeal(db, 'Usual', saved);
    const picks = resolveItems((await db.savedMeals.get(id))!, await db.foods.toArray()).map((r) => ({ itemId: r.item.id, amount: r.item.amount, portion: r.portion }));
    await logMeal(db, id, picks, { meal: 'lunch', at: AT });
    const again = (await db.foodLogs.toArray()).slice(2);
    expect(again.map((l) => [l.kind, Math.round(l.nutrients.energy_kcal)])).toEqual([
      ['estimate', 640],
      ['estimate', 420],
    ]);
    expect(foodLogCsv(await db.foodLogs.toArray())).toContain(',Claude estimate');
    const file = parseBackup(backupToJson(await createBackup(db)));
    const other = new HealthDB(`claude-restore-${Math.random()}`);
    await restoreRows(other, await migrateBackup(file), file.exportedAt);
    expect((await other.foodLogs.toArray()).filter((l) => l.source === 'Claude estimate')).toHaveLength(2);
    expect((await other.foods.toArray())[0].source).toBe('Claude estimate');
  });
});
