// Barcode numbers (D66): UPC-A / UPC-E / EAN-13 / EAN-8, check digits, one canonical form.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { checkDigit, expandUpcE, formatBarcode, hasValidCheck, normalizeBarcode, sameBarcode } from '../barcode/barcode';
import { createZxingEngine } from '../barcode/engine';

const code = (input: string, format?: string) => {
  const r = normalizeBarcode(input, format);
  if (!r.ok) throw new Error(r.error);
  return r.barcode;
};
const error = (input: string, format?: string) => {
  const r = normalizeBarcode(input, format);
  if (r.ok) throw new Error(`expected an error for ${input}`);
  return r.error;
};

describe('check digits', () => {
  it('computes GTIN check digits (weights 3,1,3… from the right)', () => {
    expect(checkDigit('03160402616')).toBe(5); // Nature Made CoQ10, UPC-A
    expect(checkDigit('85225300782')).toBe(0); // Kaged Multivitamin
    expect(checkDigit('400638133393')).toBe(1); // EAN-13 4006381333931
    expect(checkDigit('9638507')).toBe(4); // EAN-8 96385074
    expect(hasValidCheck('031604026165')).toBe(true);
    expect(hasValidCheck('031604026164')).toBe(false);
  });
});

describe('UPC-E expansion', () => {
  it('expands every last-digit rule to UPC-A', () => {
    expect(expandUpcE('04252614')).toBe('042100005264'); // last digit 2: mfr d1 d2 d6 00
    expect(expandUpcE('01234565')).toBe('012345000065'); // 5–9: mfr d1–d5, product 0000 d6
    expect(expandUpcE('0123453')).toBe('012300000451'); // 3: mfr d1 d2 d3 00
    expect(expandUpcE('123414')).toBe('012340000015'); // 4, no number system: 0 assumed
    expect(expandUpcE('23456')).toBeNull();
  });
});

describe('normalizeBarcode', () => {
  it('UPC-A stays 12 digits; spaces and dashes ignored', () => {
    expect(code('0 31604 02616 5')).toEqual({ code: '031604026165', kind: 'UPC-A', gtin13: '0031604026165' });
    expect(code('031604-026165').code).toBe('031604026165');
  });

  it('UPC-A ↔ EAN-13 with a leading zero: the same product', () => {
    expect(code('0031604026165').code).toBe('031604026165');
    expect(code('0031604026165').kind).toBe('UPC-A');
    expect(sameBarcode('0031604026165', '031604026165')).toBe(true);
    expect(code('00031604026165').code).toBe('031604026165'); // GTIN-14
  });

  it('UPC-E expands to UPC-A (from the scanner, or 8 typed digits starting with 0/1 whose check fits)', () => {
    expect(code('04252614', 'UPC-E').code).toBe('042100005264');
    expect(code('04252614').code).toBe('042100005264');
    expect(sameBarcode('04252614', '042100005264')).toBe(true);
    expect(code('425261').code).toBe('042100005264'); // 6 digits, no number system or check
    expect(error('04252615', 'UPC-E')).toMatch(/check digit/);
  });

  it('EAN-13 and EAN-8', () => {
    expect(code('4006381333931')).toEqual({ code: '4006381333931', kind: 'EAN-13', gtin13: '4006381333931' });
    expect(code('96385074')).toEqual({ code: '96385074', kind: 'EAN-8', gtin13: null });
    expect(code('96385074', 'EAN-8').kind).toBe('EAN-8');
    expect(code('00000096385074').code).toBe('96385074'); // GTIN-14 of an EAN-8
  });

  it('11 digits = a UPC-A without its check digit (computed)', () => {
    expect(code('03160402616').code).toBe('031604026165');
  });

  it('wrong check digit, wrong length, letters, carton codes', () => {
    expect(error('031604026164')).toMatch(/check digit/);
    expect(error('4006381333932')).toMatch(/check digit/);
    expect(error('96385075')).toMatch(/check digit/);
    expect(error('12345')).toMatch(/8, 12 or 13/);
    expect(error('03160402616X')).toMatch(/only digits/);
    expect(error('')).toMatch(/Type the numbers/);
    expect(error('10031604026162')).toMatch(/carton/);
  });

  it('formats UPC-A as printed', () => {
    expect(formatBarcode('031604026165')).toBe('0 31604 02616 5');
    expect(formatBarcode('4006381333931')).toBe('4006381333931');
    expect(sameBarcode(null, '031604026165')).toBe(false);
  });
});

// ---- the real decoder (zxing-wasm) on barcodes drawn here from the EAN-13 spec

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const R = L.map((c) => [...c].map((b) => (b === '0' ? '1' : '0')).join(''));
const G = R.map((c) => [...c].reverse().join(''));
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** EAN-13 (a UPC-A is an EAN-13 starting with 0) as black/white pixels. */
function drawEan13(digits13: string, module = 3, height = 80): ImageData {
  const d = [...digits13].map(Number);
  let bits = '101';
  for (let i = 1; i <= 6; i++) bits += (PARITY[d[0]][i - 1] === 'L' ? L : G)[d[i]];
  bits += '01010';
  for (let i = 7; i <= 12; i++) bits += R[d[i]];
  bits += '101';
  const quiet = 12;
  const width = (bits.length + quiet * 2) * module;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++)
    for (let b = 0; b < bits.length; b++)
      if (bits[b] === '1')
        for (let x = 0; x < module; x++) {
          const i = (y * width + (quiet + b) * module + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
  return { width, height, data, colorSpace: 'srgb' } as ImageData;
}

describe('the decoder (zxing-wasm, from the local .wasm file)', () => {
  const wasm = readFileSync(createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm'));
  const engine = createZxingEngine({ wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer });

  it('reads a UPC-A and an EAN-13, which normalize to the stored form', async () => {
    const upc = await engine.decode(drawEan13('0852253007820'));
    expect(upc).not.toBeNull();
    expect(normalizeBarcode(upc!.text, upc!.format)).toMatchObject({ ok: true, barcode: { code: '852253007820', kind: 'UPC-A' } });
    const ean = await engine.decode(drawEan13('4006381333931'));
    expect(ean).toEqual({ text: '4006381333931', format: 'EAN-13' });
  });

  it('a blank image reads nothing', async () => {
    const blank = { width: 200, height: 80, data: new Uint8ClampedArray(200 * 80 * 4).fill(255), colorSpace: 'srgb' } as ImageData;
    expect(await engine.decode(blank)).toBeNull();
  });
});
