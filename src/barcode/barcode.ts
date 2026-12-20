// Barcode numbers (D66): UPC-A, UPC-E, EAN-13, EAN-8 (and GTIN-14 with leading
// zeros). Pure; tested in barcode.test.ts. Reused by Food v2.
//
// One canonical form per product, so a code scanned or typed any way finds the
// same item: UPC-E is expanded to UPC-A, and an EAN-13 (or GTIN-14) that is
// really a UPC-A (leading zero) becomes the 12-digit UPC-A. Other EAN-13s stay
// 13 digits; EAN-8 stays 8.

export type BarcodeKind = 'UPC-A' | 'EAN-13' | 'EAN-8';

export interface Barcode {
  /** Canonical digits: 12 (UPC-A), 13 (EAN-13) or 8 (EAN-8). Stored on items. */
  code: string;
  kind: BarcodeKind;
  /** The same product as EAN-13 / GTIN-13 (UPC-A with a leading 0; EAN-8 has none). */
  gtin13: string | null;
}

export type BarcodeResult = { ok: true; barcode: Barcode } | { ok: false; error: string };

/** Formats the scanner can report; anything else is read from the digits alone. */
export type ScanFormat = 'UPC-A' | 'UPC-E' | 'EAN-13' | 'EAN-8' | string;

/** GTIN check digit for the digits before it (weights 3,1,3,… from the right). */
export function checkDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = body.charCodeAt(body.length - 1 - i) - 48;
    sum += d * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

export const hasValidCheck = (digits: string) => /^\d{2,}$/.test(digits) && checkDigit(digits.slice(0, -1)) === Number(digits[digits.length - 1]);

/**
 * UPC-E → UPC-A (without the check digit's validation). `upce` is 8 digits
 * (number system 0/1, six digits, check), 7 (no check) or 6 (number system 0, no check).
 * Returns the 12-digit UPC-A, with the check digit computed.
 */
export function expandUpcE(upce: string): string | null {
  let ns = '0';
  let six: string;
  if (/^\d{6}$/.test(upce)) six = upce;
  else if (/^[01]\d{6,7}$/.test(upce)) {
    ns = upce[0];
    six = upce.slice(1, 7);
  } else return null;
  const [d1, d2, d3, d4, d5, d6] = six;
  let body: string;
  if (d6 === '0' || d6 === '1' || d6 === '2') body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  else if (d6 === '3') body = `${d1}${d2}${d3}00000${d4}${d5}`;
  else if (d6 === '4') body = `${d1}${d2}${d3}${d4}00000${d5}`;
  else body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  const a = ns + body;
  return a + checkDigit(a);
}

const fromThirteen = (d: string): Barcode =>
  d.startsWith('0') ? { code: d.slice(1), kind: 'UPC-A', gtin13: d } : { code: d, kind: 'EAN-13', gtin13: d };

const BAD_CHECK = "The last digit (check digit) doesn't match. Check the number.";

/**
 * Reads a barcode number, scanned or typed. Spaces and dashes are ignored.
 * `format` (from the scanner) settles 8-digit codes; typed 8-digit codes are
 * read as UPC-E when they start with 0 or 1 and their check digit fits, else EAN-8.
 * A missing check digit (11-digit UPC-A, 6/7-digit UPC-E) is computed.
 */
export function normalizeBarcode(input: string, format?: ScanFormat): BarcodeResult {
  const d = input.replace(/[\s-]/g, '');
  if (!d) return { ok: false, error: 'Type the numbers under the barcode.' };
  if (!/^\d+$/.test(d)) return { ok: false, error: 'A barcode has only digits.' };

  if (format === 'UPC-E' || ((d.length === 6 || d.length === 7) && !format)) {
    const a = expandUpcE(d);
    if (!a) return { ok: false, error: 'Not a UPC-E code.' };
    if (d.length === 8 && a[11] !== d[7]) return { ok: false, error: BAD_CHECK };
    return { ok: true, barcode: { code: a, kind: 'UPC-A', gtin13: `0${a}` } };
  }

  switch (d.length) {
    case 8: {
      if (format !== 'EAN-8' && /^[01]/.test(d)) {
        const a = expandUpcE(d);
        if (a && a[11] === d[7]) return { ok: true, barcode: { code: a, kind: 'UPC-A', gtin13: `0${a}` } };
      }
      if (!hasValidCheck(d)) return { ok: false, error: BAD_CHECK };
      return { ok: true, barcode: { code: d, kind: 'EAN-8', gtin13: null } };
    }
    case 11:
      return { ok: true, barcode: { code: d + checkDigit(d), kind: 'UPC-A', gtin13: `0${d}${checkDigit(d)}` } };
    case 12:
      if (!hasValidCheck(d)) return { ok: false, error: BAD_CHECK };
      return { ok: true, barcode: { code: d, kind: 'UPC-A', gtin13: `0${d}` } };
    case 13:
      if (!hasValidCheck(d)) return { ok: false, error: BAD_CHECK };
      return { ok: true, barcode: fromThirteen(d) };
    case 14:
      if (!hasValidCheck(d)) return { ok: false, error: BAD_CHECK };
      if (!d.startsWith('0')) return { ok: false, error: 'This is a case or carton code (GTIN-14). Scan the bottle itself.' };
      if (d.startsWith('000000')) {
        const eight = d.slice(6);
        // GTIN-14 of an EAN-8 is 000000 + the 8 digits.
        return { ok: true, barcode: { code: eight, kind: 'EAN-8', gtin13: null } };
      }
      return { ok: true, barcode: fromThirteen(d.slice(1)) };
    default:
      return { ok: false, error: 'A barcode has 8, 12 or 13 digits.' };
  }
}

/** "0 31604 02616 5" for UPC-A (as printed under the bars); EAN as plain digits. */
export function formatBarcode(code: string): string {
  if (/^\d{12}$/.test(code)) return `${code[0]} ${code.slice(1, 6)} ${code.slice(6, 11)} ${code[11]}`;
  return code;
}

/** Two codes name the same product (both normalized; unreadable codes never match). */
export function sameBarcode(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = normalizeBarcode(a);
  const y = normalizeBarcode(b);
  return x.ok && y.ok && x.barcode.code === y.barcode.code;
}

/** A stored or received barcode ("0016000160583", "00070847020912") in canonical form, or null (never throws). */
export function canonicalBarcode(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const n = normalizeBarcode(raw);
  return n.ok ? n.barcode.code : null;
}
