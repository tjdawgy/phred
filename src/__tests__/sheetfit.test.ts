import { describe, expect, it } from 'vitest';
import { fitSheet, scrollToShow, SHEET_GAP, SHEET_MIN_WITH_KEYBOARD, type Visible } from '../ui/sheetFit';

// iPhone 15 Pro Max: 430 × 932, status bar 59, keyboard with its bar about 380.
const full: Visible = { screenHeight: 932, top: 0, height: 932, safeTop: 59 };
const typing: Visible = { ...full, height: 552 };

describe('a bottom sheet fits the area above the keyboard', () => {
  it('no keyboard: at the bottom, at most 85% of the screen', () => {
    expect(fitSheet(full, null)).toEqual({ bottom: 0, maxHeight: 792 });
  });

  it('keyboard up: the tallest sheet still starts below the status bar (was 85vh = 240 px above the screen)', () => {
    const f = fitSheet(typing, null);
    expect(f).toEqual({ bottom: 380, maxHeight: 552 - 59 - SHEET_GAP });
    expect(932 - f.bottom - (f.maxHeight as number)).toBe(59 + SHEET_GAP);
  });

  it('also when iOS has pushed the page up to show the field', () => {
    const f = fitSheet({ ...typing, top: 120 }, null);
    expect(f.bottom).toBe(260);
    expect(932 - f.bottom - (f.maxHeight as number)).toBe(120 + 59 + SHEET_GAP);
  });

  it('When → Change: the top stays put on screen while the keyboard goes down (D70)', () => {
    expect(fitSheet(typing, 200)).toMatchObject({ top: 200, bottom: 380 });
    expect(fitSheet(full, 200)).toMatchObject({ top: 200, bottom: 0 });
    expect(fitSheet({ ...typing, top: 120 }, 200).top! - 120).toBe(200);
  });

  it('a held short sheet moves up only when the keyboard comes back over it', () => {
    expect(fitSheet(full, 600).top).toBe(600);
    expect(fitSheet(typing, 600)).toMatchObject({ top: 552 - SHEET_MIN_WITH_KEYBOARD, bottom: 380 });
    expect(fitSheet({ ...typing, height: 200 }, 600).top).toBe(59 + SHEET_GAP);
  });
});

describe('the focused field stays in view', () => {
  it('scrolls up or down just enough, and not at all when it is visible', () => {
    expect(scrollToShow(100, 500, 200, 260)).toBe(0);
    expect(scrollToShow(100, 500, 60, 120)).toBe(-52);
    expect(scrollToShow(100, 500, 470, 530)).toBe(42);
    expect(scrollToShow(100, 500, 90, 600)).toBe(0); // a long text box
  });
});
