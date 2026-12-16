// Photo → a cropped, cleaned-up canvas for OCR (grayscale, contrast stretch,
// small images upscaled). The pixel math is pure and tested.

/** Crop box as fractions of the image (0–1). */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };
export const MIN_CROP = 0.08;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se';

/** Drags a corner (or the whole box) by dx/dy (fractions), kept inside the image and at least MIN_CROP big. */
export function dragCrop(r: CropRect, handle: Handle, dx: number, dy: number): CropRect {
  if (handle === 'move') return { ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) };
  let { x, y } = r;
  let x2 = r.x + r.w;
  let y2 = r.y + r.h;
  if (handle === 'nw' || handle === 'sw') x = clamp(x + dx, 0, x2 - MIN_CROP);
  else x2 = clamp(x2 + dx, x + MIN_CROP, 1);
  if (handle === 'nw' || handle === 'ne') y = clamp(y + dy, 0, y2 - MIN_CROP);
  else y2 = clamp(y2 + dy, y + MIN_CROP, 1);
  return { x, y, w: x2 - x, h: y2 - y };
}

/** Scale for OCR: small crops are enlarged (text needs ~30 px letters), huge ones shrunk (phone memory). */
export function ocrScale(w: number, h: number): number {
  const long = Math.max(w, h);
  if (long <= 0) return 1;
  if (long < 1800) return Math.min(3, 1800 / long);
  if (long > 3200) return 3200 / long;
  return 1;
}

/**
 * In place: RGBA → gray, then stretches contrast so the darkest 1% is black
 * and the brightest 1% white (faded or glossy labels read better).
 */
export function grayscaleStretch(data: Uint8ClampedArray): void {
  const n = data.length / 4;
  const hist = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    const g = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    data[i] = data[i + 1] = data[i + 2] = g;
    hist[g]++;
  }
  const cut = Math.floor(n * 0.01);
  let lo = 0;
  let hi = 255;
  for (let acc = 0; lo < 255 && acc + hist[lo] <= cut; lo++) acc += hist[lo];
  for (let acc = 0; hi > 0 && acc + hist[hi] <= cut; hi--) acc += hist[hi];
  if (hi - lo < 16) return; // flat image: leave it
  const k = 255 / (hi - lo);
  for (let i = 0; i < data.length; i += 4) {
    const v = clamp(Math.round((data[i] - lo) * k), 0, 255);
    data[i] = data[i + 1] = data[i + 2] = v;
  }
}

/** Loads a photo (EXIF orientation applied by the browser). */
export function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This photo couldn't be opened."));
    };
    img.src = url;
  });
}

/** Crops, scales, grays and stretches: the canvas handed to OCR. */
export function prepareForOcr(img: HTMLImageElement, crop: CropRect): HTMLCanvasElement {
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const sx = Math.round(crop.x * iw);
  const sy = Math.round(crop.y * ih);
  const sw = Math.max(1, Math.round(crop.w * iw));
  const sh = Math.max(1, Math.round(crop.h * ih));
  const s = ocrScale(sw, sh);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(sw * s);
  canvas.height = Math.round(sh * s);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height);
  grayscaleStretch(px.data);
  ctx.putImageData(px, 0, 0);
  return canvas;
}
