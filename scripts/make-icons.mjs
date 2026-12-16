// Generates simple app icons: a colored square with a white "P".
// No dependencies: writes PNG files by hand. Run with: npm run icons
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const BG = [0x0a, 0x84, 0xff]; // iOS blue
const FG = [0xff, 0xff, 0xff];

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// scale: how much of the icon the "P" occupies (smaller for maskable icons)
function makeIcon(size, scale) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const box = size * scale;
  const x0 = (size - box * 0.8) / 2;
  const y0 = (size - box) / 2;
  const bar = box * 0.22;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const u = x - x0;
      const v = y - y0;
      const inBox = u >= 0 && u < box && v >= 0 && v < box;
      // "P": a full-height stem plus a closed bowl on the top 60%.
      const w = box * 0.8; // letter width
      const bowlBottom = box * 0.6;
      const inLetter = inBox && u < w;
      const stem = u < bar;
      const top = v < bar;
      const bowlBar = v >= bowlBottom - bar && v < bowlBottom;
      const bowlSide = u >= w - bar && v < bowlBottom;
      const isP = inLetter && (stem || (v < bowlBottom && (top || bowlBar || bowlSide)));
      const px = isP ? FG : BG;
      const i = y * (size * 3 + 1) + 1 + x * 3;
      raw[i] = px[0];
      raw[i + 1] = px[1];
      raw[i + 2] = px[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

writeFileSync('public/pwa-192x192.png', makeIcon(192, 0.5));
writeFileSync('public/pwa-512x512.png', makeIcon(512, 0.5));
writeFileSync('public/maskable-512x512.png', makeIcon(512, 0.36));
writeFileSync('public/apple-touch-icon.png', makeIcon(180, 0.5));
console.log('Icons written to public/');
