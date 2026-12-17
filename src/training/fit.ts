// A small decoder for FIT activity files (the open FIT protocol), written for Phred:
// it reads only the "record" messages (one per sample) and keeps time, heart rate,
// distance, speed and altitude. Runs on the phone; no outside services.
// Also unpacks a ZIP that holds .fit files (COROS may send either).
import { unzipSync } from "fflate";

/** One sample. Units as in FIT: seconds since the Unix epoch, bpm, m, m/s, m. Missing = null. */
export interface FitRecord {
  ts: number;
  hr: number | null;
  distanceM: number | null;
  speedMs: number | null;
  altitudeM: number | null;
}

/**
 * One FIT "set" message (strength), fields as the FIT profile defines them; missing = null.
 * Kept for the raw-data report until real files show what COROS fills in.
 */
export interface FitSet {
  /** FIT set_type: 0 = rest, 1 = active. */
  setType: number | null;
  durationSec: number | null;
  reps: number | null;
  weightKg: number | null;
  /** FIT exercise_category and category_subtype (first value of each array). */
  category: number | null;
  subtype: number | null;
  /** Field numbers this message had. */
  fields: number[];
}

export interface FitResult {
  records: FitRecord[];
  sets: FitSet[];
  /** Messages the file holds, by global message number (for the field inventory). */
  messageCounts: Record<number, number>;
  /** Record-message field numbers seen (what this file actually measured). */
  recordFields: number[];
  warnings: string[];
}

/** Seconds between the Unix epoch and the FIT epoch (1989-12-31 00:00 UTC). */
export const FIT_EPOCH_OFFSET = 631065600;

const MESG_RECORD = 20;
const MESG_SET = 225;
const F = {
  timestamp: 253,
  altitude: 2,
  heartRate: 3,
  distance: 5,
  speed: 6,
  enhancedSpeed: 73,
  enhancedAltitude: 78,
} as const;

interface FieldDef {
  num: number;
  size: number;
  baseType: number;
}
interface MesgDef {
  global: number;
  littleEndian: boolean;
  fields: FieldDef[];
  devSize: number;
}

class TruncatedError extends Error {}

/** True when the bytes start a FIT file (".FIT" at bytes 8–11). */
export function isFit(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    bytes[8] === 0x2e &&
    bytes[9] === 0x46 &&
    bytes[10] === 0x49 &&
    bytes[11] === 0x54
  );
}

export const isZip = (bytes: Uint8Array) =>
  bytes.length >= 4 &&
  bytes[0] === 0x50 &&
  bytes[1] === 0x4b &&
  bytes[2] === 0x03 &&
  bytes[3] === 0x04;

/** The .fit files inside a download: the file itself, or each .fit in a ZIP. */
export function fitFilesIn(bytes: Uint8Array): Uint8Array[] {
  if (isFit(bytes)) return [bytes];
  if (isZip(bytes)) {
    const files = unzipSync(bytes, { filter: (f) => /\.fit$/i.test(f.name) });
    return Object.keys(files)
      .sort()
      .map((k) => files[k])
      .filter(isFit);
  }
  return [];
}

/** Read one unsigned/signed field value; null for FIT's "invalid" value. */
function readValue(
  view: DataView,
  at: number,
  baseType: number,
  le: boolean,
): number | null {
  switch (baseType & 0x1f) {
    case 0x00: // enum
    case 0x02: // uint8
    case 0x0a: {
      // uint8z
      const v = view.getUint8(at);
      return v === ((baseType & 0x1f) === 0x0a ? 0 : 0xff) ? null : v;
    }
    case 0x01: {
      const v = view.getInt8(at);
      return v === 0x7f ? null : v;
    }
    case 0x03: {
      const v = view.getInt16(at, le);
      return v === 0x7fff ? null : v;
    }
    case 0x04:
    case 0x0b: {
      const v = view.getUint16(at, le);
      return v === ((baseType & 0x1f) === 0x0b ? 0 : 0xffff) ? null : v;
    }
    case 0x05: {
      const v = view.getInt32(at, le);
      return v === 0x7fffffff ? null : v;
    }
    case 0x06:
    case 0x0c: {
      const v = view.getUint32(at, le);
      return v === ((baseType & 0x1f) === 0x0c ? 0 : 0xffffffff) ? null : v;
    }
    case 0x08: {
      const v = view.getFloat32(at, le);
      return Number.isFinite(v) ? v : null;
    }
    case 0x09: {
      const v = view.getFloat64(at, le);
      return Number.isFinite(v) ? v : null;
    }
    default:
      return null; // strings, bytes, 64-bit ints: not needed here
  }
}

const BASE_SIZE: Record<number, number> = {
  0: 1,
  1: 1,
  2: 1,
  3: 2,
  4: 2,
  5: 4,
  6: 4,
  7: 1,
  8: 4,
  9: 8,
  10: 1,
  11: 2,
  12: 4,
  13: 1,
  14: 8,
  15: 8,
  16: 8,
};

/** Decode one FIT file (several chained FIT files are read one after another). */
export function decodeFit(bytes: Uint8Array): FitResult {
  const records: FitRecord[] = [];
  const sets: FitSet[] = [];
  const messageCounts: Record<number, number> = {};
  const recordFields = new Set<number>();
  const warnings: string[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let start = 0;
  let lastTs: number | null = null; // the last full timestamp (FIT seconds), for compressed headers

  while (start + 12 <= bytes.length && isFit(bytes.subarray(start))) {
    const headerSize = bytes[start];
    const dataSize = view.getUint32(start + 4, true);
    let pos = start + headerSize;
    const end = Math.min(pos + dataSize, bytes.length);
    if (pos + dataSize > bytes.length)
      warnings.push("The FIT file is shorter than its header says (cut off?).");
    const defs = new Map<number, MesgDef>();
    lastTs = null;

    try {
      while (pos < end) {
        const header = bytes[pos++];
        if (header & 0x80) {
          // Compressed timestamp header: a data message with a 5-bit time offset.
          const local = (header >> 5) & 0x03;
          const offset = header & 0x1f;
          const def = defs.get(local);
          if (!def) {
            warnings.push(
              `Data for an undefined message type at byte ${pos - 1}; stopped reading.`,
            );
            break;
          }
          let ts: number | null = null;
          if (lastTs !== null) {
            ts = (lastTs & ~0x1f) + offset;
            if (offset < (lastTs & 0x1f)) ts += 0x20;
            lastTs = ts;
          }
          pos = readData(def, pos, ts);
          continue;
        }
        const local = header & 0x0f;
        if (header & 0x40) {
          // Definition message.
          const hasDev = (header & 0x20) !== 0;
          const le = bytes[pos + 1] === 0;
          const global = view.getUint16(pos + 2, le);
          const n = bytes[pos + 4];
          pos += 5;
          const fields: FieldDef[] = [];
          for (let i = 0; i < n; i++, pos += 3)
            fields.push({
              num: bytes[pos],
              size: bytes[pos + 1],
              baseType: bytes[pos + 2],
            });
          let devSize = 0;
          if (hasDev) {
            const nd = bytes[pos++];
            for (let i = 0; i < nd; i++, pos += 3) devSize += bytes[pos + 1];
          }
          defs.set(local, { global, littleEndian: le, fields, devSize });
        } else {
          const def = defs.get(local);
          if (!def) {
            warnings.push(
              `Data for an undefined message type at byte ${pos - 1}; stopped reading.`,
            );
            break;
          }
          pos = readData(def, pos, null);
        }
      }
    } catch (err) {
      if (!(err instanceof RangeError || err instanceof TruncatedError))
        throw err;
      warnings.push(
        `The FIT file is damaged or cut off near byte ${pos}; read what came before.`,
      );
      break;
    }
    start = end + 2; // skip the file CRC
  }

  function readData(
    def: MesgDef,
    pos: number,
    compressedTs: number | null,
  ): number {
    const size = def.fields.reduce((n, f) => n + f.size, 0) + def.devSize;
    if (pos + size > bytes.length) throw new TruncatedError();
    messageCounts[def.global] = (messageCounts[def.global] ?? 0) + 1;
    const values: Record<number, number | null> = {};
    for (const f of def.fields) {
      const size = BASE_SIZE[f.baseType & 0x1f] ?? f.size;
      values[f.num] =
        f.size >= size
          ? readValue(view, pos, f.baseType, def.littleEndian)
          : null; // arrays: first value
      pos += f.size;
    }
    pos += def.devSize;
    const ts = values[F.timestamp] ?? null;
    if (ts !== null) lastTs = ts;
    if (def.global === MESG_SET) {
      const v = (n: number) => values[n] ?? null;
      const scaled = (n: number, by: number) => (v(n) === null ? null : v(n)! / by);
      sets.push({
        setType: v(5),
        durationSec: scaled(0, 1000),
        reps: v(3),
        weightKg: scaled(4, 16),
        category: v(7),
        subtype: v(8),
        fields: def.fields.map((f) => f.num).sort((a, b) => a - b),
      });
    }
    if (def.global === MESG_RECORD) {
      for (const f of def.fields)
        if (values[f.num] !== null) recordFields.add(f.num);
      const t = ts ?? compressedTs;
      if (t !== null) {
        const speed = values[F.enhancedSpeed] ?? values[F.speed] ?? null;
        const alt = values[F.enhancedAltitude] ?? values[F.altitude] ?? null;
        const dist = values[F.distance] ?? null;
        records.push({
          ts: t + FIT_EPOCH_OFFSET,
          hr: values[F.heartRate] ?? null,
          distanceM: dist === null ? null : dist / 100,
          speedMs: speed === null ? null : speed / 1000,
          altitudeM: alt === null ? null : alt / 5 - 500,
        });
      }
    }
    return pos;
  }
  return {
    records,
    sets,
    messageCounts,
    recordFields: [...recordFields].sort((a, b) => a - b),
    warnings,
  };
}

/** FIT names for the record fields and messages we report (others show as numbers). */
const RECORD_FIELD_NAMES: Record<number, string> = {
  0: "position_lat",
  1: "position_long",
  2: "altitude",
  3: "heart_rate",
  4: "cadence",
  5: "distance",
  6: "speed",
  7: "power",
  13: "temperature",
  39: "vertical_oscillation",
  40: "stance_time_percent",
  41: "stance_time",
  53: "fractional_cadence",
  73: "enhanced_speed",
  78: "enhanced_altitude",
  83: "vertical_ratio",
  84: "stance_time_balance",
  85: "step_length",
  253: "timestamp",
};
const MESSAGE_NAMES: Record<number, string> = {
  0: "file_id",
  12: "sport",
  18: "session",
  19: "lap",
  20: "record",
  21: "event",
  23: "device_info",
  34: "activity",
  49: "file_creator",
  78: "hrv",
  101: "length",
  216: "time_in_zone",
  225: "set",
};
export const recordFieldName = (n: number) =>
  RECORD_FIELD_NAMES[n] ?? `field ${n}`;
export const messageName = (n: number) => MESSAGE_NAMES[n] ?? `message ${n}`;
