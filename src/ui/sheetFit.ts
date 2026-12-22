// Where a bottom sheet goes so it always fits the area above the iPhone keyboard.
// Pure; used by Sheet (src/screens/AddSheets.tsx). Tested in sheetfit.test.ts.

/** The visible area (visualViewport), in the coordinates fixed elements use. */
export interface Visible {
  /** Full height, keyboard included (window.innerHeight). */
  screenHeight: number;
  /** visualViewport.offsetTop: how far iOS has pushed the page up. */
  top: number;
  /** visualViewport.height: what the keyboard leaves. */
  height: number;
  /** The status bar's height. */
  safeTop: number;
}

export interface SheetFit {
  bottom: number;
  top?: number;
  maxHeight: number | 'none';
}

/** Gap kept under the status bar. */
export const SHEET_GAP = 8;
/** Without a keyboard, a sheet is at most this share of the screen. */
export const SHEET_MAX_SHARE = 0.85;
/** With the keyboard up, a held sheet gets at least this much height (when there's room). */
export const SHEET_MIN_WITH_KEYBOARD = 220;

/**
 * `heldTop`: distance from the top of the visible area, held once the When row was opened (D70):
 * the top stays there and only the bottom moves. It gives way only when the keyboard would leave
 * the sheet too little room.
 */
export function fitSheet(v: Visible, heldTop: number | null): SheetFit {
  const visibleBottom = v.top + v.height;
  const bottom = Math.max(0, Math.round(v.screenHeight - visibleBottom));
  const highest = Math.round(v.top + v.safeTop + SHEET_GAP);
  if (heldTop == null)
    return { bottom, maxHeight: Math.max(0, Math.floor(Math.min(v.screenHeight * SHEET_MAX_SHARE, visibleBottom - highest))) };
  let top = Math.round(v.top + heldTop);
  if (bottom > 0) top = Math.max(highest, Math.min(top, Math.round(visibleBottom - SHEET_MIN_WITH_KEYBOARD)));
  return { bottom, top, maxHeight: 'none' };
}

/** The keyboard is fully away and iOS has put the page back (sub-pixel differences don't count). */
export const keyboardGone = (v: Pick<Visible, 'screenHeight' | 'top' | 'height'>) => v.height >= v.screenHeight - 2 && Math.abs(v.top) < 1;

/**
 * How far to scroll a box (viewTop..viewBottom) so an element is in view: negative = up, 0 when it
 * is already, or when it's taller than the box (a long text box scrolls by itself).
 */
export function scrollToShow(viewTop: number, viewBottom: number, elTop: number, elBottom: number, margin = 12): number {
  if (elBottom - elTop > viewBottom - viewTop - 2 * margin) return 0;
  if (elTop < viewTop + margin) return elTop - viewTop - margin;
  if (elBottom > viewBottom - margin) return elBottom + margin - viewBottom;
  return 0;
}
