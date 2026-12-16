// Parser for the HSYNC1 plain-text payload that the Apple Shortcut copies
// to the clipboard. See CLAUDE.md for the format.

export const HEADER = 'HSYNC1';
export const UNKNOWN_SOURCE = 'unknown';

export interface ParsedSample {
  type: string;
  start: string;
  end: string | null;
  value: number | string | null;
  unit: string;
  source: string;
  extra: string[];
}

export interface BadLine {
  lineNumber: number; // 1-based line number in the pasted text
  text: string;
  reason: string;
}

export type ParseResult =
  | { ok: true; samples: ParsedSample[]; badLines: BadLine[]; lineCount: number }
  | { ok: false; error: string };

const TYPE_RE = /^[a-z][a-z0-9_]*$/;
const ISO_RE =
  /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const NUMBER_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function isValidIso(s: string): boolean {
  if (!ISO_RE.test(s)) return false;
  // Date.parse doesn't accept "+0700" without a colon, so add one if needed.
  const fixed = s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  return !Number.isNaN(Date.parse(fixed));
}

/** Milliseconds since 1970 for an ISO string accepted by the parser. */
export function isoToMs(s: string): number {
  return Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
}

/** "60" -> 60, "Core" -> "Core", "" -> null */
export function parseValue(raw: string): number | string | null {
  if (raw === '') return null;
  if (NUMBER_RE.test(raw)) return Number(raw);
  return raw;
}

export function parsePayload(text: string): ParseResult {
  // Strip a byte-order mark and split on any kind of line ending.
  const lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/);

  // The header is the first non-blank line.
  let i = 0;
  while (i < lines.length && lines[i].trim() === '') i++;
  if (i >= lines.length) {
    return { ok: false, error: 'The pasted text is empty.' };
  }
  const header = lines[i].trim();
  if (header.toUpperCase() !== HEADER) {
    const preview = header.length > 40 ? header.slice(0, 40) + '…' : header;
    return {
      ok: false,
      error: `This doesn't look like a Health Sync payload. The first line must be "${HEADER}", but it was "${preview}".`,
    };
  }

  const samples: ParsedSample[] = [];
  const badLines: BadLine[] = [];
  let lineCount = 0;

  for (let n = i + 1; n < lines.length; n++) {
    const text = lines[n].trim();
    if (text === '') continue;
    lineCount++;
    const result = parseLine(text);
    if (typeof result === 'string') {
      badLines.push({ lineNumber: n + 1, text, reason: result });
    } else {
      samples.push(result);
    }
  }

  return { ok: true, samples, badLines, lineCount };
}

/** Returns a sample, or a string explaining what's wrong with the line. */
function parseLine(line: string): ParsedSample | string {
  const fields = line.split('|').map((f) => f.trim());
  if (fields.length < 6) {
    return `Expected 6 fields separated by "|", found ${fields.length}.`;
  }
  const [rawType, start, rawEnd, rawValue, unit, source, ...extra] = fields;

  const type = rawType.toLowerCase();
  if (type === '') return 'Missing type.';
  if (!TYPE_RE.test(type)) {
    return `Type "${rawType}" must be a single word (letters, numbers, underscore).`;
  }
  if (start === '') return 'Missing start time.';
  if (!isValidIso(start)) return `Start "${start}" is not an ISO 8601 date/time.`;

  const end = rawEnd === '' ? null : rawEnd;
  if (end !== null) {
    if (!isValidIso(end)) return `End "${end}" is not an ISO 8601 date/time.`;
    if (isoToMs(end) < isoToMs(start)) return 'End is before start.';
  }
  return {
    type,
    start,
    end,
    value: parseValue(rawValue),
    unit,
    // Every record stores its source; a blank one is kept as "unknown".
    source: source === '' ? UNKNOWN_SOURCE : source,
    extra,
  };
}

/** The unique key used to skip samples that were already imported. */
export function dedupeKey(s: Pick<ParsedSample, 'type' | 'start' | 'end' | 'value' | 'source'>): string {
  return [s.type, s.start, s.end ?? '', s.value ?? '', s.source].join('|');
}
