// US Nutrition Facts parser (D68): realistic label text as iPhone Live Text and
// on-device OCR give it: the 2016+ layout, a dual-column label, the old layout
// (with %DV-only vitamins and its footnote table), the side-by-side layout, names
// and numbers on separate lines, and OCR noise (O/0, l/1, "g" read as "9").
import { describe, expect, it } from 'vitest';
import { parseNutritionLabel, parseServingSize, parseServingsPer } from '../labels/parseNutrition';

const byKey = (p: ReturnType<typeof parseNutritionLabel>) => Object.fromEntries(p.rows.map((r) => [r.key, r.amount]));
const row = (p: ReturnType<typeof parseNutritionLabel>, key: string) => p.rows.find((r) => r.key === key)!;

const STANDARD = `Nutrition Facts
8 servings per container
Serving size 2/3 cup (55g)
Amount per serving
Calories 230
% Daily Value*
Total Fat 8g 10%
Saturated Fat 1g 5%
Trans Fat 0g
Cholesterol 0mg 0%
Sodium 160mg 7%
Total Carbohydrate 37g 13%
Dietary Fiber 4g 14%
Total Sugars 12g
Includes 10g Added Sugars 20%
Protein 3g
Vitamin D 2mcg 10%
Calcium 260mg 20%
Iron 8mg 45%
Potassium 240mg 6%
* The % Daily Value (DV) tells you how much a nutrient in a serving of food contributes to a daily diet. 2,000 calories a day is used for general nutrition advice.`;

describe('2016+ Nutrition Facts', () => {
  it('reads every row per serving, the serving size and servings per container', () => {
    const p = parseNutritionLabel(STANDARD);
    expect(byKey(p)).toEqual({
      energy_kcal: 230,
      fat: 8,
      sat_fat: 1,
      trans_fat: 0,
      cholesterol: 0,
      sodium: 160,
      carbs: 37,
      fiber: 4,
      sugars: 12,
      added_sugars: 10,
      protein: 3,
      vitamin_d: 2,
      calcium: 260,
      iron: 8,
      potassium: 240,
    });
    expect(p.serving).toEqual({ household: '2/3 cup', grams: 55, ml: null, low: false });
    expect(p.servingsPerContainer).toBe(8);
    expect(p.dualColumn).toBe(false);
    expect(p.notConverted).toEqual([]);
    expect(p.unrecognized).toEqual([]);
    expect(p.rows.every((r) => !r.low)).toBe(true);
  });

  it('ignores %DV when an amount is given', () => {
    const p = parseNutritionLabel(STANDARD);
    expect(row(p, 'iron')).toMatchObject({ amount: 8, unit: 'mg', note: '' });
  });

  it('reads Live Text that puts the big numbers and %DV on lines of their own', () => {
    const p = parseNutritionLabel(`Nutrition Facts
About 6 servings per container
Serving size
1 bar (40g)
Calories
190
% Daily Value*
Total Fat 7g
9%
Saturated Fat 1g
5%
Sodium
140mg
6%
Total Carbohydrate 29g
11%
Protein 3g`);
    expect(byKey(p)).toEqual({ energy_kcal: 190, fat: 7, sat_fat: 1, sodium: 140, carbs: 29, protein: 3 });
    expect(p.serving).toMatchObject({ household: '1 bar', grams: 40 });
    expect(p.servingsPerContainer).toBe(6);
    expect(p.unrecognized).toEqual([]);
  });

  it('converts units to the food units and keeps folate as DFE', () => {
    const p = parseNutritionLabel(`Nutrition Facts
Serving size 1 cup (30g)
Calories 110
Vitamin A 90mcg 10%
Vitamin D 400 IU 10%
Folate 400mcg DFE (240mcg folic acid) 100%
Vitamin B12 0.6mcg 25%
Thiamin 0.3mg 25%
Zinc 3mg 25%`);
    expect(byKey(p)).toEqual({ energy_kcal: 110, vitamin_a: 90, vitamin_d: 10, folate: 400, vitamin_b12: 0.6, thiamin: 0.3, zinc: 3 });
    expect(row(p, 'vitamin_d').note).toBe('400 IU on the label');
    expect(row(p, 'folate').note).toBe('');
  });

  it('reads "less than" amounts and flags them', () => {
    const p = parseNutritionLabel(`Nutrition Facts
Serving size 1 tbsp (15mL)
Calories 5
Total Fat 0g
Sodium 230mg 10%
Total Carbohydrate less than 1g 0%
Protein <1g`);
    expect(row(p, 'carbs')).toMatchObject({ amount: 1, low: true, note: 'label says less than 1 g' });
    expect(row(p, 'protein')).toMatchObject({ amount: 1, low: true });
    expect(p.serving).toMatchObject({ household: '1 tbsp', ml: 15, grams: null });
  });
});

describe('dual-column labels', () => {
  const DUAL = `Nutrition Facts
2 servings per container
Serving size 1 cup (228g)
Per serving Per container
Calories 250 500
%DV* %DV*
Total Fat 12g 15% 24g 31%
Saturated Fat 3g 15% 6g 30%
Trans Fat 0g 0g
Cholesterol 30mg 10% 60mg 20%
Sodium 470mg 20% 940mg 41%
Total Carb. 31g 11% 62g 23%
Dietary Fiber 0g 0% 0g 0%
Total Sugars 5g 10g
Incl. 0g Added Sugars 0% 0g 0%
Protein 5g 10g
Vitamin D 1mcg 6% 2mcg 10%
Calcium 100mg 8% 200mg 15%`;

  it('uses the first (per serving) column and notes the second', () => {
    const p = parseNutritionLabel(DUAL);
    expect(byKey(p)).toEqual({
      energy_kcal: 250,
      fat: 12,
      sat_fat: 3,
      trans_fat: 0,
      cholesterol: 30,
      sodium: 470,
      carbs: 31,
      fiber: 0,
      sugars: 5,
      added_sugars: 0,
      protein: 5,
      vitamin_d: 1,
      calcium: 100,
    });
    expect(p.dualColumn).toBe(true);
    expect(row(p, 'fat').note).toBe('also 24 g in the next column');
    expect(row(p, 'energy_kcal').note).toBe('also 500 in the next column');
    expect(p.serving).toMatchObject({ household: '1 cup', grams: 228 });
    expect(p.servingsPerContainer).toBe(2);
    expect(p.unrecognized).toEqual([]);
  });

  it('keeps the first column when Live Text puts the second column on its own lines', () => {
    const p = parseNutritionLabel(`Nutrition Facts
Serving size 1 can (355mL)
Per serving
Per container
Calories 140
280
Total Fat 0g 0%
0g 0%
Sodium 45mg 2%
90mg 4%
Total Carbohydrate 39g 14%
78g 28%`);
    expect(byKey(p)).toEqual({ energy_kcal: 140, fat: 0, sodium: 45, carbs: 39 });
    expect(row(p, 'sodium').note).toBe('also 90 mg in the next column');
    expect(p.serving).toMatchObject({ household: '1 can', ml: 355 });
  });
});

describe('older labels', () => {
  const OLD = `Nutrition Facts
Serving Size 1 cup (240 mL)
Servings Per Container about 4
Amount Per Serving
Calories 130 Calories from Fat 45
% Daily Value*
Total Fat 5g 8%
Saturated Fat 3g 15%
Trans Fat 0g
Polyunsaturated Fat 0.5g
Cholesterol 20mg 7%
Sodium 125mg 5%
Total Carbohydrate 12g 4%
Dietary Fiber 0g 0%
Sugars 12g
Protein 8g
Vitamin A 10% • Vitamin C 4%
Calcium 30% • Iron 0%
Vitamin D 25%
* Percent Daily Values are based on a 2,000 calorie diet. Your daily values may be higher or lower depending on your calorie needs:
Calories: 2,000 2,500
Total Fat Less than 65g 80g
Sat Fat Less than 20g 25g
Cholesterol Less than 300mg 300mg
Sodium Less than 2,400mg 2,400mg
Total Carbohydrate 300g 375g
Dietary Fiber 25g 30g`;

  it('reads amounts, lists %DV-only nutrients as not converted, and stops at the footnote table', () => {
    const p = parseNutritionLabel(OLD);
    expect(byKey(p)).toEqual({ energy_kcal: 130, fat: 5, sat_fat: 3, trans_fat: 0, cholesterol: 20, sodium: 125, carbs: 12, fiber: 0, sugars: 12, protein: 8 });
    expect(p.notConverted.map((n) => [n.key, n.reason])).toEqual([
      ['vitamin_a', '10% DV only'],
      ['vitamin_c', '4% DV only'],
      ['calcium', '30% DV only'],
      ['iron', '0% DV only'],
      ['vitamin_d', '25% DV only'],
    ]);
    expect(p.servingsPerContainer).toBe(4);
    expect(p.serving).toMatchObject({ household: '1 cup', ml: 240 });
    // "Calories from Fat" is not a nutrient; polyunsaturated fat isn't on our list (and isn't read as fat).
    expect(p.unrecognized).toEqual(['Polyunsaturated Fat 0.5g']);
  });

  it('reads the side-by-side (tabular) layout', () => {
    const p = parseNutritionLabel(`Nutrition Facts Serv. Size 1 bar (40g) Servings 6
Amount/serving %DV* Amount/serving %DV*
Total Fat 4.5g 7% Total Carb. 29g 10%
Sat. Fat 0.5g 3% Dietary Fiber 2g 8%
Trans Fat 0g Sugars 12g
Cholesterol 0mg 0% Protein 2g
Sodium 160mg 7%`);
    expect(byKey(p)).toEqual({ fat: 4.5, carbs: 29, sat_fat: 0.5, fiber: 2, trans_fat: 0, sugars: 12, cholesterol: 0, protein: 2, sodium: 160 });
    expect(p.serving).toMatchObject({ household: '1 bar', grams: 40 });
  });
});

describe('OCR noise', () => {
  it('fixes O/0 and l/1 in numbers, "g" read as "9", "m9" for mg, and flags the rows', () => {
    const p = parseNutritionLabel([
      { text: 'Nutrition Facts', confidence: 91 },
      { text: '1O servings per container', confidence: 80 },
      { text: 'Serving size 1 cup (559)', confidence: 72 },
      { text: 'Calories 23O', confidence: 88 },
      { text: 'Total Fat 89 10%', confidence: 85 },
      { text: 'Saturated Fat l.5g 8%', confidence: 90 },
      { text: 'Trans Fat Og', confidence: 90 },
      { text: 'Cholesterol Omg 0%', confidence: 90 },
      { text: 'Sodium 160m9 7%', confidence: 90 },
      { text: 'Total Carbohydrate 37g 13%', confidence: 55 },
      { text: 'Dietary Fiber 4g 14%', confidence: 92 },
      { text: 'Includes 109 Added Sugars 20%', confidence: 80 },
      { text: 'Protein 39', confidence: 82 },
      { text: 'lron 8mg 45%', confidence: 70 },
    ]);
    expect(byKey(p)).toMatchObject({ energy_kcal: 230, fat: 8, sat_fat: 1.5, trans_fat: 0, cholesterol: 0, sodium: 160, carbs: 37, fiber: 4, added_sugars: 10, protein: 3 });
    expect(p.servingsPerContainer).toBe(10);
    expect(p.serving).toEqual({ household: '1 cup', grams: 55, ml: null, low: true });
    expect(row(p, 'fat')).toMatchObject({ low: true, note: 'read “89” as 8 g' });
    expect(row(p, 'energy_kcal').low).toBe(true); // O → 0
    expect(row(p, 'carbs').low).toBe(true); // OCR confidence 55
    expect(row(p, 'fiber').low).toBe(false);
    expect(row(p, 'sodium').low).toBe(true);
  });

  it('never reads %DV-only rows as amounts, and lists lines it can\'t place', () => {
    const p = parseNutritionLabel(`Nutrition Facts
Serving size 2 Tbsp. (32g)
Calories 190
Total Fat 16g 21%
Sugar Alcohol 2g
Net Carbs 3g
Made with real peanuts
Vitamin E 15%`);
    expect(byKey(p)).toEqual({ energy_kcal: 190, fat: 16 });
    expect(p.notConverted).toEqual([{ key: 'vitamin_e', name: 'Vitamin E', reason: '15% DV only', source: 'Vitamin E 15%' }]);
    expect(p.unrecognized).toEqual(['Sugar Alcohol 2g', 'Net Carbs 3g', 'Made with real peanuts']);
  });

  it('lists vitamin A or E in IU and folate in plain mcg as not converted', () => {
    const p = parseNutritionLabel(`Nutrition Facts
Vitamin A 500 IU 10%
Vitamin E 3 IU 10%
Folate 100mcg 25%`);
    expect(p.rows).toEqual([]);
    expect(p.notConverted.map((n) => n.reason)).toEqual(["500 IU (can't convert)", "3 IU (can't convert)", '100 mcg (not DFE)']);
  });
});

describe('serving lines', () => {
  it('reads the household measure and the weight', () => {
    expect(parseServingSize('Serving size 3 cookies (34g)')).toEqual({ household: '3 cookies', grams: 34, ml: null, low: false });
    expect(parseServingSize('Serving size 1 1/2 cups (85 g)')).toEqual({ household: '1 1/2 cups', grams: 85, ml: null, low: false });
    expect(parseServingSize('Serving Size 55 g')).toEqual({ household: null, grams: 55, ml: null, low: false });
    expect(parseServingSize('Serving size 1 can (12 fl oz / 355 ml)')).toMatchObject({ household: '1 can', ml: 355 });
  });
  it('reads servings per container in either order', () => {
    expect(parseServingsPer('About 2.5 servings per container')).toBe(2.5);
    expect(parseServingsPer('Servings Per Container about 4')).toBe(4);
    expect(parseServingsPer('Calories 230')).toBeNull();
  });
});
