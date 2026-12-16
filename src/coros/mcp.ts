// Talks to the COROS MCP server with the official MCP TypeScript SDK.
// Sign-in is handled by oauth.ts; this just adds the access token to requests.
// The SDK is loaded only when first needed, to keep the app's start-up small.
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { HealthDB } from '../db';
import { errorText, getAccessToken } from './oauth';
import { KEYS, getSetting, type CorosServer } from './tokens';
import { daysAgo, findActivities, isStrength, pickArgs, yyyymmdd, type ToolInfo } from './samples';

let client: Client | null = null;

/** fetch() that adds the COROS access token, refreshing once on HTTP 401. */
function authFetch(db: HealthDB) {
  return async (url: string | URL, init?: RequestInit): Promise<Response> => {
    const send = async (token: string) => {
      const headers = new Headers(init?.headers);
      headers.set('Authorization', `Bearer ${token}`);
      return fetch(url, { ...init, headers });
    };
    let res = await send(await getAccessToken(db));
    if (res.status === 401) res = await send(await getAccessToken(db, true));
    return res;
  };
}

async function connect(db: HealthDB): Promise<Client> {
  if (client) return client;
  const server = await getSetting<CorosServer>(db, KEYS.server);
  if (!server) throw new Error('Not connected to COROS.');
  const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/client/streamableHttp.js'),
  ]);
  const transport = new StreamableHTTPClientTransport(new URL(server.mcpUrl), { fetch: authFetch(db) });
  const c = new Client({ name: 'Phred', version: '0.1.0' });
  try {
    await c.connect(transport);
  } catch (err) {
    throw new Error(`Connecting to the COROS MCP server (${server.mcpUrl}) failed: ${errorText(err)}`);
  }
  client = c;
  return c;
}

/** Forget the open MCP connection (e.g. after disconnecting or an error). */
export async function resetConnection(): Promise<void> {
  const c = client;
  client = null;
  await c?.close().catch(() => {});
}

export { errorText };

export async function listTools(db: HealthDB): Promise<ToolInfo[]> {
  try {
    const c = await connect(db);
    const tools: ToolInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = await c.listTools(cursor ? { cursor } : undefined);
      tools.push(...(page.tools as ToolInfo[]));
      cursor = page.nextCursor;
    } while (cursor);
    return tools;
  } catch (err) {
    await resetConnection();
    throw err;
  }
}

export interface SampleResult {
  label: string;
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  data: unknown;
}

/**
 * Call the COROS tools for each sample. `onResult` is called as each one
 * finishes so the screen can show progress.
 */
export async function fetchSamples(db: HealthDB, onResult: (r: SampleResult) => void): Promise<void> {
  const tools = await listTools(db);
  const byName = new Map(tools.map((t) => [t.name, t]));
  const c = await connect(db);
  const today = new Date();

  const call = async (label: string, tool: string, wanted: Record<string, unknown>) => {
    const args = pickArgs(byName.get(tool), wanted);
    if (!byName.has(tool)) {
      const r = { label, tool, args, ok: false, data: { error: `COROS has no tool named "${tool}".` } };
      onResult(r);
      return r;
    }
    try {
      const data = await c.callTool({ name: tool, arguments: args });
      const r = { label, tool, args, ok: !data.isError, data };
      onResult(r);
      return r;
    } catch (err) {
      const r = { label, tool, args, ok: false, data: { error: errorText(err) } };
      onResult(r);
      return r;
    }
  };

  // Sleep dates are wake-up dates: last night = today. Include yesterday too.
  await call("Last night's sleep", 'querySleepOverview', {
    startDate: yyyymmdd(daysAgo(1, today)),
    endDate: yyyymmdd(today),
  });
  await call('Resting heart rate, last 7 days', 'queryRestingHeartRate', { days: 7 });
  await call('HRV, last 7 days', 'querySleepHrv', { days: 7 });

  const list = await call('5 most recent activities (last 30 days)', 'querySportRecords', {
    startDate: yyyymmdd(daysAgo(30, today)),
    endDate: yyyymmdd(today),
    limit: 5,
  });
  const activities = list.ok ? findActivities(list.data).slice(0, 5) : [];
  if (list.ok && activities.length === 0) {
    onResult({
      label: 'Activity details skipped',
      tool: '—',
      args: {},
      ok: false,
      data: { error: "Couldn't find activity IDs (labelId + sportType) in the activity list, so details weren't fetched." },
    });
  }
  for (const a of activities) {
    await call(`Activity detail ${a.labelId} (sport ${a.sportType})`, 'getActivityDetail', {
      labelId: a.labelId,
      sportType: a.sportType,
    });
  }

  // Strength: use one from the recent list, or look back 90 days for one.
  let strength = activities.find(isStrength);
  if (!strength) {
    const search = await call('Strength workouts, last 90 days', 'querySportRecords', {
      startDate: yyyymmdd(daysAgo(90, today)),
      endDate: yyyymmdd(today),
      sportTypeCodes: [402],
      limit: 1,
    });
    strength = search.ok ? findActivities(search.data)[0] : undefined;
    if (strength) {
      await call(`Strength detail ${strength.labelId}`, 'getActivityDetail', {
        labelId: strength.labelId,
        sportType: strength.sportType,
      });
    }
  }
  if (strength) {
    await call(`Strength laps/sets ${strength.labelId}`, 'queryActivityLapData', {
      labelId: strength.labelId,
      sportType: strength.sportType,
    });
  }
}
