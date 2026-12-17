// Barcode decoding (D66): ZXing-C++ compiled to WebAssembly (npm zxing-wasm,
// MIT), bundled and served from OUR site (iOS Safari has no BarcodeDetector).
// The .wasm file is an asset of the build (precached by the service worker),
// never the library's default CDN. Loaded on first use.
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

export interface DecodedBarcode {
  text: string; // digits as read
  format: string; // 'UPC-A' | 'UPC-E' | 'EAN-13' | 'EAN-8'
}

/** Image in → the first retail barcode found, or null. Swappable in tests. */
export interface BarcodeEngine {
  load(): Promise<void>;
  decode(image: ImageData): Promise<DecodedBarcode | null>;
}

/** ZXing's format names → the ones normalizeBarcode reads. */
const FORMAT_NAMES: Record<string, string> = { UPCA: 'UPC-A', UPCE: 'UPC-E', EAN13: 'EAN-13', EAN8: 'EAN-8' };

type Reader = typeof import('zxing-wasm/reader');
type Overrides = NonNullable<Parameters<Reader['prepareZXingModule']>[0]>['overrides'];

/** The app's: the .wasm from our own site. Tests pass the file's bytes instead. */
const SELF_HOSTED: Overrides = { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) };

export function createZxingEngine(overrides: Overrides = SELF_HOSTED): BarcodeEngine {
  let reader: Promise<Reader> | null = null;
  const loadReader = (): Promise<Reader> => {
    reader ??= import('zxing-wasm/reader')
      .then(async (m) => {
        await m.prepareZXingModule({ overrides, fireImmediately: true });
        return m;
      })
      .catch((err) => {
        reader = null; // allow a retry
        throw err;
      });
    return reader;
  };
  return {
    async load() {
      await loadReader();
    },
    async decode(image) {
      return decodeWith(await loadReader(), image);
    },
  };
}

export const zxingEngine: BarcodeEngine = createZxingEngine();

async function decodeWith(m: Reader, image: ImageData): Promise<DecodedBarcode | null> {
  const results = await m.readBarcodes(image, {
      formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE'],
      tryHarder: true,
      tryRotate: true,
      tryInvert: false,
    maxNumberOfSymbols: 1,
  });
  const r = results.find((x) => x.isValid && x.text);
  return r ? { text: r.text, format: FORMAT_NAMES[r.format] ?? r.format } : null;
}
