import { describe, expect, it, vi } from 'vitest';
import { dragCrop, FULL_CROP, grayscaleStretch, MIN_CROP, ocrScale } from '../labels/image';
import { ocrBase, ocrPaths, type OcrEngine } from '../labels/ocr';
import { LOW_CONFIDENCE, otherRowFrom, parseLabel, parseServing, perUnit, singular } from '../labels/parseLabel';

const pick = (text: Parameters<typeof parseLabel>[0]) => {
  const p = parseLabel(text);
  return { ...p, simple: p.rows.map((r) => [r.key, r.amount, r.unit]) };
};

describe('label parser', () => {
  it('D3/K2 label: first amount as printed, the other kept as a note; K2 as MK-7', () => {
    const p = pick(`Supplement Facts
Serving Size 1 Softgel
Amount Per Serving     % Daily Value
Vitamin D3 (as cholecalciferol) 125 mcg (5,000 IU) 625%
Vitamin K2 (as MK-7) 100 mcg 83%
Other ingredients: Olive oil, gelatin, glycerin, water.`);
    expect(p.simple).toEqual([
      ['vitamin_d', 125, 'mcg'],
      ['vitamin_k2', 100, 'mcg'],
    ]);
    expect(p.rows[0].note).toBe('also 5,000 IU on the label');
    expect(p.rows[0].name).toBe('Vitamin D');
    expect(p.serving).toEqual({ count: 1, word: 'softgel' });
    expect(p.unrecognized).toEqual([]); // header, %DV and "Other ingredients" are ignored
    expect(p.rows.every((r) => !r.lowConfidence)).toBe(true);
  });

  it('real Sports Research D3 + K2 scan: K3 misread, continuation lines, mangled DV footnote', () => {
    const p = pick(`Vitamin D (as D3, Cholecalciferol) 125 mcg (5000 IU) 625%
fom Lichen) (VEGADELIGHT®)
Vitamin K3 (as Menaquinone-7) 100 mcg †
MK=7 from Chickpea) 2
20ly Value (DV) not established.`);
    expect(p.simple).toEqual([
      ['vitamin_d', 125, 'mcg'],
      ['vitamin_k2', 100, 'mcg'],
    ]);
    expect(p.rows[0].note).toBe('also 5000 IU on the label');
    expect(p.unrecognized).toEqual([]);
  });

  it('MK-7 / menaquinone forces K2; continuation lines starting with "(" or "from" attach to the row above', () => {
    expect(pick('Vitamin K 2 (as MK 7) 100 mcg').simple).toEqual([['vitamin_k2', 100, 'mcg']]);
    expect(pick('Vitamin K 100 mcg\n(MK-7 from Chickpea)').simple).toEqual([['vitamin_k2', 100, 'mcg']]);
    expect(pick('Menaquinone-7 100 mcg').simple).toEqual([['vitamin_k2', 100, 'mcg']]);
    expect(pick('Vitamin K1 90 mcg Vitamin K2 (as MK-7) 100 mcg').simple).toEqual([
      ['vitamin_k1', 90, 'mcg'],
      ['vitamin_k2', 100, 'mcg'],
    ]);
    const p = pick('Vitamin D3 125 mcg\n(from Lichen) (VEGADELIGHT®)\nfrom organic chickpea\n† Daily Value (DV) not established\nDaily Value not established');
    expect(p.simple).toEqual([['vitamin_d', 125, 'mcg']]);
    expect(p.rows[0].source).toContain('Lichen');
    expect(p.unrecognized).toEqual([]);
    // A name alone, its "(as …)" on the next line, the amount on the line after.
    expect(pick('Vitamin K\n(as Menaquinone-7)\n100 mcg').simple).toEqual([['vitamin_k2', 100, 'mcg']]);
  });

  it('multivitamin: serving size 2 capsules (the review halves it), commas, %DV ignored, a blend under Not recognized', () => {
    const p = pick(`Supplement Facts
Serving Size 2 Capsules
Servings Per Container 30
Amount Per Serving %DV
Vitamin A (as beta-carotene) 1,500 mcg RAE 167%
Vitamin C (as ascorbic acid) 250 mg 278%
Vitamin E (as d-alpha tocopheryl succinate) 30 mg 200%
Thiamin (as thiamine HCl) 25 mg 2083%
Riboflavin 25 mg 1923%
Niacin (as niacinamide) 50 mg 313%
Vitamin B6 (as pyridoxal-5-phosphate) 10 mg 588%
Folate 680 mcg DFE (400 mcg folic acid) 170%
Vitamin B12 (as methylcobalamin) 500 mcg 20,833%
Biotin 300 mcg 1,000%
Magnesium (as magnesium bisglycinate) 100 mg 24%
Zinc (as zinc picolinate) 15 mg 136%
Selenium (as L-selenomethionine) 70 mcg 127%
Boron (as boron citrate) 2 mg *
Proprietary Blend 250 mg *
  Ashwagandha root, Rhodiola rosea, Green tea extract
*Daily Value not established.
Other ingredients: Hypromellose (capsule), rice flour.`);
    expect(p.serving).toEqual({ count: 2, word: 'capsules' });
    expect(p.simple).toEqual([
      ['vitamin_a', 1500, 'mcg'],
      ['vitamin_c', 250, 'mg'],
      ['vitamin_e', 30, 'mg'],
      ['thiamin', 25, 'mg'],
      ['riboflavin', 25, 'mg'],
      ['niacin', 50, 'mg'],
      ['vitamin_b6', 10, 'mg'],
      ['folate', 680, 'mcg DFE'], // kept as its own unit (D59)
      ['vitamin_b12', 500, 'mcg'],
      ['biotin', 300, 'mcg'],
      ['magnesium', 100, 'mg'],
      ['zinc', 15, 'mg'],
      ['selenium', 70, 'mcg'],
      ['boron', 2, 'mg'],
    ]);
    expect(p.rows.find((r) => r.key === 'folate')!.note).toBe('also 400 mcg on the label');
    expect(p.unrecognized).toEqual(['Proprietary Blend 250 mg *', 'Ashwagandha root, Rhodiola rosea, Green tea extract']);
    // Per one capsule:
    expect(perUnit(250, p.serving!.count)).toBe(125);
    expect(perUnit(15, p.serving!.count)).toBe(7.5);
    expect(singular(p.serving!.word)).toBe('capsule');
  });

  it('boron detected', () => {
    expect(pick('Boron (as boron glycinate) 3 mg').simple).toEqual([['boron', 3, 'mg']]);
  });

  it('CFU in billions', () => {
    const p = pick(`Supplement Facts
Serving Size 1 Capsule
Probiotic Blend 10 Billion CFU
Lactobacillus acidophilus`);
    expect(p.simple).toEqual([]); // a blend isn't a listed nutrient: not guessed
    expect(p.unrecognized).toEqual(['Probiotic Blend 10 Billion CFU', 'Lactobacillus acidophilus']);
    expect(otherRowFrom('Probiotic Blend 10 Billion CFU')).toEqual({ name: 'Probiotic Blend', amount: 10e9, unit: 'CFU' });
  });

  it('name and amount on separate lines (OCR splits columns)', () => {
    const p = pick(`Vitamin K2 (as MK-7)
100 mcg 83%
Vitamin D3
50 mcg (2,000 IU)`);
    expect(p.simple).toEqual([
      ['vitamin_k2', 100, 'mcg'],
      ['vitamin_d', 50, 'mcg'],
    ]);
    expect(p.rows[1].note).toBe('also 2,000 IU on the label');
    expect(p.unrecognized).toEqual([]);
  });

  it('a name with no amount anywhere is listed, not guessed', () => {
    const p = pick(`Vitamin C
Zinc 10 mg`);
    expect(p.simple).toEqual([['zinc', 10, 'mg']]);
    expect(p.unrecognized).toEqual(['Vitamin C']);
  });

  it('OCR errors: "meg", "rncg", O for 0, l for 1, stray symbols; such rows are marked for checking', () => {
    const p = pick(`Supp|ement Facts
Serving Size l Tablet
Vitamin D3 (as cholecalciferol) 25 meg (1,0O0 lU)
Vitamin B12 (as cyanocobalamin) l00 rncg
Magnesium (as oxide) | 2OO rng
Zinc • 15 mg ¦`);
    expect(p.simple).toEqual([
      ['vitamin_d', 25, 'mcg'],
      ['vitamin_b12', 100, 'mcg'],
      ['magnesium', 200, 'mg'],
      ['zinc', 15, 'mg'],
    ]);
    expect(p.rows[0].note).toBe('also 1,000 IU on the label');
    expect(p.rows.map((r) => r.lowConfidence)).toEqual([true, true, true, false]);
    expect(p.serving).toEqual({ count: 1, word: 'tablet' });
    expect(p.unrecognized).toEqual([]); // "Supp|ement Facts" is still the header
  });

  it('low OCR confidence marks the row', () => {
    const p = parseLabel([
      { text: 'Vitamin C 500 mg', confidence: 91 },
      { text: 'Iron 18 mg', confidence: LOW_CONFIDENCE - 1 },
    ]);
    expect(p.rows.map((r) => [r.key, r.lowConfidence])).toEqual([
      ['vitamin_c', false],
      ['iron', true],
    ]);
  });

  it('omega-3 label: total, EPA, DHA; glued units; decimals', () => {
    const p = pick(`Serving Size 2 Softgels
Total Omega-3s 1,280mg
EPA (Eicosapentaenoic Acid) 650 mg
DHA (Docosahexaenoic Acid) 450 mg
Vitamin E 1.2mg`);
    expect(p.simple).toEqual([
      ['omega_3', 1280, 'mg'],
      ['epa', 650, 'mg'],
      ['dha', 450, 'mg'],
      ['vitamin_e', 1.2, 'mg'],
    ]);
  });

  it('a blend that lists a nutrient inside its parentheses is not read as that nutrient', () => {
    const p = pick('Energy Blend (Green Tea Extract, Caffeine) 200 mg');
    expect(p.rows).toEqual([]);
    expect(p.unrecognized).toEqual(['Energy Blend (Green Tea Extract, Caffeine) 200 mg']);
    expect(pick('Caffeine (from green tea) 80 mg').simple).toEqual([['caffeine', 80, 'mg']]);
  });

  it('"Vitamin K (as MK-7)" is K2; plain "Vitamin K" is K1', () => {
    expect(pick('Vitamin K (as MK-7) 90 mcg').simple).toEqual([['vitamin_k2', 90, 'mcg']]);
    expect(pick('Vitamin K (as phylloquinone) 90 mcg').simple).toEqual([['vitamin_k1', 90, 'mcg']]);
  });

  it('two nutrients on one line', () => {
    expect(pick('Vitamin C 60 mg 100% Vitamin D 10 mcg 50%').simple).toEqual([
      ['vitamin_c', 60, 'mg'],
      ['vitamin_d', 10, 'mcg'],
    ]);
  });

  it('two scans: a second panel header starts reading again', () => {
    const p = pick(`Supplement Facts
Zinc 15 mg
Other ingredients: cellulose
Supplement Facts
Copper 2 mg`);
    expect(p.simple).toEqual([
      ['zinc', 15, 'mg'],
      ['copper', 2, 'mg'],
    ]);
  });

  it('serving size words and numbers', () => {
    expect(parseServing('Serving Size: 2 Gummies')).toEqual({ count: 2, word: 'gummies' });
    expect(parseServing('Serving size two tablets')).toEqual({ count: 2, word: 'tablets' });
    expect(parseServing('Serving size 1 scoop (5 g)')).toEqual({ count: 1, word: 'scoop' });
    expect(parseServing('Serving size')).toBeNull();
    expect(singular('gummies')).toBe('gummy');
    expect(singular('softgels')).toBe('softgel');
  });

  it('Live Text paste with CRLF and blank lines', () => {
    expect(pick('Supplement Facts\r\n\r\nMagnesium 120 mg\r\n').simple).toEqual([['magnesium', 120, 'mg']]);
  });
});

describe('crop box and preprocessing', () => {
  it('drag corners and move, kept inside the image', () => {
    expect(dragCrop(FULL_CROP, 'nw', 0.1, 0.2)).toEqual({ x: 0.1, y: 0.2, w: 0.9, h: 0.8 });
    expect(dragCrop(FULL_CROP, 'se', -0.25, -0.5)).toEqual({ x: 0, y: 0, w: 0.75, h: 0.5 });
    expect(dragCrop(FULL_CROP, 'se', 0.5, 0.5)).toEqual(FULL_CROP);
    expect(dragCrop({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, 'move', 0.6, -0.6)).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
    const tiny = dragCrop(FULL_CROP, 'ne', -2, 2);
    expect(tiny.w).toBeCloseTo(MIN_CROP);
    expect(tiny.h).toBeCloseTo(MIN_CROP);
  });

  it('upscales small crops, shrinks huge ones', () => {
    expect(ocrScale(600, 400)).toBe(3);
    expect(ocrScale(1200, 800)).toBe(1.5);
    expect(ocrScale(2400, 1800)).toBe(1);
    expect(ocrScale(6400, 4800)).toBe(0.5);
  });

  it('grayscale and contrast stretch', () => {
    // 100 pixels from gray 100 to 199.
    const px = new Uint8ClampedArray(400);
    for (let i = 0; i < 100; i++) px.set([100 + i, 100 + i, 100 + i, 255], i * 4);
    grayscaleStretch(px);
    expect(px[0]).toBe(0);
    expect(px[99 * 4]).toBe(255);
    expect(px[3]).toBe(255); // alpha untouched
    // A color pixel becomes gray.
    const c = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
    grayscaleStretch(c);
    expect(c[0]).toBe(c[1]);
    expect(c[1]).toBe(c[2]);
  });
});

describe('OCR interface', () => {
  it('self-hosted paths, under our own base path', () => {
    expect(ocrBase('/phred/')).toBe(`/phred/ocr/${__OCR_VERSION__}/`);
    const p = ocrPaths('/phred/');
    expect(p.workerPath).toBe(`/phred/ocr/${__OCR_VERSION__}/worker.min.js`);
    expect(p.corePath).toBe(`/phred/ocr/${__OCR_VERSION__}/`);
    expect(p.langPath).toBe(`/phred/ocr/${__OCR_VERSION__}/`);
    expect(Object.values(p).every((u) => u.startsWith('/') && !u.startsWith('//'))).toBe(true);
  });

  it('a mocked engine feeds the parser (image in → text out)', async () => {
    const engine: OcrEngine = {
      recognize: vi.fn(async (_img, onProgress) => {
        onProgress?.({ status: 'Reading label…', progress: 0.5 });
        return { text: 'Vitamin D3 50 mcg\nZinc 1O mg', lines: [{ text: 'Vitamin D3 50 mcg', confidence: 88 }, { text: 'Zinc 1O mg', confidence: 64 }] };
      }),
    };
    const progress: string[] = [];
    const out = await engine.recognize(new Blob(), (p) => progress.push(p.status));
    const parsed = parseLabel(out.lines);
    expect(progress).toEqual(['Reading label…']);
    expect(parsed.rows.map((r) => [r.key, r.amount, r.lowConfidence])).toEqual([
      ['vitamin_d', 50, false],
      ['zinc', 10, true],
    ]);
  });
});
