// The weight calculator sheet holds still (D86). The real layout is measured in a browser by
// `npm run check:calc`; these keep the rules it depends on.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WeightCalc } from '../screens/WeightCalc';
import { Sheet } from '../screens/AddSheets';
import { keyboardGone } from '../ui/sheetFit';
import { pressBarKey } from '../workouts/calc';

const render = (initial: string, barbell = true) =>
  renderToStaticMarkup(
    createElement(Sheet, { title: 'Back squat', onClose: () => {}, still: true, children: createElement(WeightCalc, { exercise: 'Back squat', initial, unit: 'lb', barbell, onUse: () => {} }) }),
  );
/** The tags and classes, without texts, enabled/disabled or styles. */
const shape = (html: string) => [...html.matchAll(/<(\w+)(?:[^>]*?class="([^"]*)")?/g)].map((m) => `${m[1]}.${m[2] ?? ''}`).filter((t) => !t.startsWith('span'));

describe('the calculator sheet', () => {
  it('has no field that could open the iPhone keyboard', () => {
    for (const html of [render(''), render('135'), render('30', false)]) expect(html).not.toMatch(/<(input|textarea|select)|contenteditable/i);
  });

  it('has the same parts from the start, empty or with a weight', () => {
    expect(shape(render(''))).toEqual(shape(render('225')));
    expect(render('')).toContain('class="plate-info"');
  });

  it('is placed by CSS alone (no keyboard-following position)', () => {
    expect(render('135')).toContain('class="sheet still"');
    expect(render('135')).not.toContain('style=');
  });
});

describe('opening it', () => {
  it('waits until the keyboard is away and the page is back in place', () => {
    expect(keyboardGone({ screenHeight: 932, top: 0, height: 552 })).toBe(false);
    expect(keyboardGone({ screenHeight: 932, top: 120, height: 932 })).toBe(false);
    expect(keyboardGone({ screenHeight: 932, top: 0, height: 931.6 })).toBe(true);
  });
});

describe('a custom bar on the same keypad', () => {
  const type = (keys: string[]) => keys.reduce(pressBarKey, '');
  it('takes digits, one point, delete and clear; operators do nothing', () => {
    expect(type(['2', '2', '.', '.', '5'])).toBe('22.5');
    expect(type(['2', '+', '2', '×', 'back'])).toBe('2');
    expect(type(['2', '2', 'clear'])).toBe('');
    expect(type([...'12345678'])).toBe('123456');
  });
});
