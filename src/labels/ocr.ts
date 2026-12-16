// On-device OCR behind a small interface (image in → text out), so the Food
// label scanner can reuse it (D48). The engine is Tesseract.js, bundled and
// self-hosted: its worker, core and English data are served from our own
// site under ocr/<version>/ (copied there at build time, see vite.config.ts)
// and cached by the service worker, so nothing is fetched from other hosts
// and scanning works offline after the first use.
import type { TextLine } from './parseLabel';

export interface OcrProgress {
  /** Plain words: "Getting the text reader ready…", "Reading label…". */
  status: string;
  /** 0–1, or null when unknown. */
  progress: number | null;
}

export interface OcrResult {
  text: string;
  /** Lines with the engine's confidence (0–100). */
  lines: TextLine[];
}

export interface OcrEngine {
  recognize(image: HTMLCanvasElement | Blob, onProgress?: (p: OcrProgress) => void): Promise<OcrResult>;
}

/** The self-hosted files' folder (under the site's base path). */
export const ocrBase = (base = import.meta.env.BASE_URL) => `${base.replace(/\/?$/, '/')}ocr/${__OCR_VERSION__}/`;

/** What the worker fetches, all from our own site. */
export function ocrPaths(base = import.meta.env.BASE_URL) {
  const dir = ocrBase(base);
  return { workerPath: `${dir}worker.min.js`, corePath: dir, langPath: dir };
}

/** Approximate one-time download (worker + core + English data), for the note. */
export const OCR_DOWNLOAD_MB = 7;
const READY_KEY = 'phred.ocrReady';
/** Whether the text reader has been downloaded on this phone before. */
export const ocrDownloaded = () => {
  try {
    return localStorage.getItem(READY_KEY) === '1';
  } catch {
    return false;
  }
};
const markDownloaded = () => {
  try {
    localStorage.setItem(READY_KEY, '1');
  } catch {
    /* private mode: the note shows again next time */
  }
};

const statusWords = (s: string) =>
  /recogniz/i.test(s) ? 'Reading label…' : /load|initializ/i.test(s) ? 'Getting the text reader ready…' : 'Reading label…';

type TessWorker = Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>>;
let workerPromise: Promise<TessWorker> | null = null;
let progressHandler: ((p: OcrProgress) => void) | null = null;

async function getWorker(): Promise<TessWorker> {
  if (!workerPromise)
    workerPromise = (async () => {
      const { createWorker, OEM, PSM } = await import('tesseract.js');
      const w = await createWorker('eng', OEM.LSTM_ONLY, {
        ...ocrPaths(),
        workerBlobURL: false, // load the worker file itself, so the service worker serves it offline
        gzip: true,
        cacheMethod: 'none', // the service worker caches the files (one copy, not two)
        logger: (m) => progressHandler?.({ status: statusWords(m.status), progress: typeof m.progress === 'number' ? m.progress : null }),
      });
      await w.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1' });
      markDownloaded();
      return w;
    })().catch((err) => {
      workerPromise = null;
      throw err;
    });
  return workerPromise;
}

/** Tesseract.js (English), loaded on demand. */
export const tesseractEngine: OcrEngine = {
  async recognize(image, onProgress) {
    progressHandler = onProgress ?? null;
    try {
      onProgress?.({ status: 'Getting the text reader ready…', progress: null });
      const w = await getWorker();
      const { data } = await w.recognize(image, {}, { text: true, blocks: true });
      const lines: TextLine[] = [];
      for (const b of data.blocks ?? [])
        for (const p of b.paragraphs)
          for (const l of p.lines) if (l.text.trim()) lines.push({ text: l.text.trim(), confidence: l.confidence });
      return { text: data.text, lines: lines.length ? lines : data.text.split('\n').map((text) => ({ text })) };
    } finally {
      progressHandler = null;
    }
  },
};
