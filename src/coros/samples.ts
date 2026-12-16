// Pure helpers for the "Fetch samples" test. Tool names come from the
// official COROS tool guide (github.com/coroslab/COROS-MCP, docs/en/tools.md).

export interface ToolInfo {
  name: string;
  description?: string;
  inputSchema?: { properties?: Record<string, unknown> };
}

/** Local date as yyyyMMdd, the format COROS tools use. */
export function yyyymmdd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

export function daysAgo(n: number, from = new Date()): Date {
  return new Date(from.getFullYear(), from.getMonth(), from.getDate() - n);
}

/**
 * Keep only the arguments the tool's input schema lists, so a renamed or
 * removed parameter doesn't make COROS reject the whole call.
 */
export function pickArgs(tool: ToolInfo | undefined, wanted: Record<string, unknown>): Record<string, unknown> {
  const props = tool?.inputSchema?.properties;
  if (!props) return wanted;
  return Object.fromEntries(Object.entries(wanted).filter(([k]) => k in props));
}

export interface ActivityRef {
  labelId: string;
  sportType: number;
  /** The part of the result this came from, used to spot strength workouts. */
  context: string;
}

// COROS sport code for strength training (gym "Strength"). Also matched by name.
const STRENGTH_CODES = new Set([402]);

export function isStrength(a: ActivityRef): boolean {
  return STRENGTH_CODES.has(a.sportType) || /strength/i.test(a.context);
}

/**
 * Find activity identifiers (labelId + sportType) anywhere in a tool result:
 * in structured JSON, in JSON text, or in plain text like "labelId: 123".
 */
export function findActivities(result: unknown): ActivityRef[] {
  const found: ActivityRef[] = [];
  const seen = new Set<string>();
  const add = (labelId: unknown, sportType: unknown, context: string) => {
    const id = labelId === undefined || labelId === null ? '' : String(labelId);
    const sport = Number(sportType);
    if (id === '' || !Number.isFinite(sport) || seen.has(id)) return;
    seen.add(id);
    found.push({ labelId: id, sportType: sport, context });
  };

  const walk = (v: unknown) => {
    if (Array.isArray(v)) {
      v.forEach(walk);
    } else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if ('labelId' in o) add(o.labelId, o.sportType ?? o.sportTypeCode ?? o.sport, JSON.stringify(o));
      Object.values(o).forEach(walk);
    } else if (typeof v === 'string') {
      const trimmed = v.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          walk(JSON.parse(trimmed));
          return;
        } catch {
          /* not JSON; fall through to text */
        }
      }
      // Plain text: split into records (numbered entries or blank lines).
      for (const chunk of v.split(/\n(?=\s*\d+\.\s)|\n\s*\n/)) {
        const id = chunk.match(/label\s*id["'\s:=]+"?([A-Za-z0-9_-]+)/i);
        const sport =
          chunk.match(/sport\s*type(?:\s*code)?["'\s:=]+"?(\d+)/i) ?? chunk.match(/Sport\((\d+)\)/);
        if (id && sport) add(id[1], sport[1], chunk);
      }
    }
  };
  walk(result);
  return found;
}
