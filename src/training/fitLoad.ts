// Loads one workout's FIT file on demand (the workout screen's button), parses it on the
// phone and keeps only the compact chart data on the workout. Every step is logged in
// plain words, so a blocked download says where and why.
import type { HealthDB, Workout } from '../db';
import type { ToolContent } from '../coros/mcp';
import type { ToolText } from '../coros/mcp';
import { isoWithOffset } from '../util/time';
import { decodeFit, fitFilesIn, isFit, isZip, type FitRecord, type FitSet } from './fit';
import { elevationGainFt, hrSeconds, timeSeries, type TimeSeries } from './fitSeries';

export interface WorkoutFit {
  at: string;
  /** 'link' = downloaded from COROS's download link; 'file' = sent inside the tool reply. */
  via: 'link' | 'file';
  sampleCount: number;
  firstTs: number;
  lastTs: number;
  /** FIT record field numbers that had values (what was measured). */
  recordFields: number[];
  /** FIT messages in the file by global number (e.g. 18 session, 19 lap, 20 record). */
  messageCounts: Record<number, number>;
  series: TimeSeries;
  elevation: { gainFt: number; lossFt: number } | null;
  /** FIT "set" messages (strength), for the raw-data report. Missing on files loaded before Dec 2026. */
  sets?: FitSet[];
  /** Seconds at each heart rate (bpm → s), for time in zones. Missing on files loaded before Dec 18 2026. */
  hrSeconds?: Record<number, number>;
  warnings: string[];
}

export interface FitDeps {
  call: (tool: string, args: Record<string, unknown>) => Promise<{ toolText: ToolText; content: ToolContent[] }>;
  /** Download bytes; throws on network / browser block, or Error('HTTP 403') etc. */
  fetchBytes: (url: string) => Promise<Uint8Array>;
}

/** http(s) links in a reply: in its text and in link / resource items. */
export function fitLinksIn(text: string, content: ToolContent[] = []): string[] {
  const out: string[] = [];
  const add = (u: string | undefined) => {
    if (u && /^https?:\/\//i.test(u) && !out.includes(u)) out.push(u);
  };
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>)\]]+/gi)) add(m[0].replace(/[.,;]+$/, ''));
  for (const c of content) {
    add(c.uri);
    add(c.resource?.uri);
  }
  return out;
}

/** Files embedded in a reply (MCP embedded resources with base64 "blob"). */
export function embeddedFiles(content: ToolContent[]): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (const c of content) {
    const b64 = c.resource?.blob;
    if (!b64) continue;
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    out.push(bytes);
  }
  return out;
}

/** Download with the phone's browser (the workout screen and the sync use the same one). */
export async function browserFetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** "host/…/name.fit" for the log: never the full signed link. */
export function linkLabel(url: string): string {
  try {
    const u = new URL(url);
    const name = u.pathname.split('/').filter(Boolean).pop() ?? '';
    return `${u.host}/…/${name}`;
  } catch {
    return 'the link';
  }
}

const hexStart = (b: Uint8Array) => [...b.subarray(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join(' ');

/** Parse downloaded bytes into chart data, or explain why not. */
export function fitFromBytes(bytes: Uint8Array, via: WorkoutFit['via'], log: string[]): WorkoutFit | null {
  const files = fitFilesIn(bytes);
  if (files.length === 0) {
    log.push(isZip(bytes) ? 'It was a ZIP with no .fit file inside.' : `It isn't a FIT or ZIP file (starts with ${hexStart(bytes)}).`);
    return null;
  }
  const records: FitRecord[] = [];
  const sets: FitSet[] = [];
  const messageCounts: Record<number, number> = {};
  const fields = new Set<number>();
  const warnings: string[] = [];
  for (const f of files) {
    const r = decodeFit(f);
    records.push(...r.records);
    sets.push(...r.sets);
    for (const [k, v] of Object.entries(r.messageCounts)) messageCounts[Number(k)] = (messageCounts[Number(k)] ?? 0) + v;
    r.recordFields.forEach((x) => fields.add(x));
    warnings.push(...r.warnings);
  }
  log.push(`Read ${files.length} FIT file${files.length === 1 ? '' : 's'}: ${records.length} samples.${warnings.length ? ' ' + warnings.join(' ') : ''}`);
  if (records.length === 0) return null;
  records.sort((a, b) => a.ts - b.ts);
  return {
    at: isoWithOffset(),
    via,
    sampleCount: records.length,
    firstTs: records[0].ts,
    lastTs: records[records.length - 1].ts,
    recordFields: [...fields].sort((a, b) => a - b),
    messageCounts,
    series: timeSeries(records),
    elevation: elevationGainFt(records),
    sets,
    hrSeconds: hrSeconds(records),
    warnings,
  };
}

/** The reply as stored text: file contents replaced by their size. */
function storedReply(text: string, content: ToolContent[]): string {
  const files = content.filter((c) => c.type !== 'text').map((c) => ({ ...c, resource: c.resource ? { ...c.resource, blob: c.resource.blob ? `<${Math.round((c.resource.blob.length * 3) / 4)} bytes>` : undefined } : undefined }));
  return files.length ? `${text}\n\n[non-text content]\n${JSON.stringify(files, null, 2)}` : text;
}

/**
 * Get this workout's FIT data: the download link first, then the file tool. Saves the
 * result (or just the log) on the workout. Each tool call counts toward COROS's
 * 50 FIT files a day.
 */
export async function loadWorkoutFit(db: HealthDB, w: Workout, deps: FitDeps): Promise<{ fit: WorkoutFit | null; log: string[] }> {
  const log: string[] = [];
  const args = { labelId: w.labelId, sportType: w.sportType };
  let fit: WorkoutFit | null = null;

  const ask = async (tool: string) => {
    log.push(`Asking COROS: ${tool}…`);
    try {
      const r = await deps.call(tool, args);
      await db.corosRaw.add({ tool, args, fetchedAt: isoWithOffset(), rawText: storedReply(r.toolText.text, r.content), isError: r.toolText.isError });
      if (r.toolText.isError) {
        log.push(`COROS answered with an error: ${r.toolText.text.slice(0, 300)}`);
        return null;
      }
      return r;
    } catch (err) {
      log.push(`The call failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  };

  const download = async (url: string): Promise<Uint8Array | null> => {
    try {
      const bytes = await deps.fetchBytes(url);
      log.push(`Downloaded ${bytes.length.toLocaleString('en-US')} bytes from ${linkLabel(url)}.`);
      return bytes;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      log.push(
        /^HTTP \d+/.test(msg)
          ? `The download from ${linkLabel(url)} failed: ${msg}.`
          : `The phone couldn't download from ${linkLabel(url)} (${msg}). Usually this means the file host doesn't allow downloads from a web app (CORS), or there's no internet.`,
      );
      return null;
    }
  };

  // 1. The download link.
  const links = await ask('queryActivityFitFileDownloadUrls');
  if (links) {
    const urls = fitLinksIn(links.toolText.text, links.content);
    if (urls.length === 0) log.push('The reply had no download link in it.');
    for (const url of urls.slice(0, 1)) {
      const bytes = await download(url);
      if (bytes) fit = fitFromBytes(bytes, 'link', log);
    }
  }

  // 2. The file itself, inside the reply.
  if (!fit) {
    const file = await ask('downloadActivityFitFiles');
    if (file) {
      const blobs = embeddedFiles(file.content);
      if (blobs.length) {
        log.push(`The reply held ${blobs.length} file${blobs.length === 1 ? '' : 's'}.`);
        for (const b of blobs) if (!fit && (isFit(b) || isZip(b))) fit = fitFromBytes(b, 'file', log);
        if (!fit && !blobs.some((b) => isFit(b) || isZip(b))) log.push(`No FIT or ZIP among them (first starts with ${hexStart(blobs[0])}).`);
      } else {
        const urls = fitLinksIn(file.toolText.text, file.content);
        if (urls.length) {
          const bytes = await download(urls[0]);
          if (bytes) fit = fitFromBytes(bytes, 'link', log);
        } else log.push(`The reply had no file in it (content: ${file.content.map((c) => c.type).join(', ') || 'none'}).`);
      }
    }
  }

  log.push(fit ? 'Done: the FIT data is saved for this workout.' : 'No FIT data for this workout.');
  await db.workouts.update(w.labelId, { fit, fitLog: log });
  return { fit, log };
}
