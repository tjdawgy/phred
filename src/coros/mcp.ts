// Talks to the COROS MCP server with the official MCP TypeScript SDK.
// Sign-in is handled by oauth.ts; this adds the access token to requests.
// Every tool call goes through the read-only allowlist first.
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { HealthDB } from '../db';
import { assertAllowedTool, assertNotChangingData } from './allowlist';
import { getAccessToken } from './oauth';
import { extractText } from './parsers';
import { KEYS, getSetting, type CorosServer, type CorosToolInfo, type CorosToolList } from './tokens';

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
  // The SDK is loaded only when first needed, to keep start-up small.
  const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/client/streamableHttp.js'),
  ]);
  const transport = new StreamableHTTPClientTransport(new URL(server.mcpUrl), { fetch: authFetch(db) });
  const c = new Client({ name: 'Phred', version: '0.2.0' });
  await c.connect(transport);
  client = c;
  return c;
}

/** Forget the open MCP connection (e.g. after disconnecting or an error). */
export async function resetConnection(): Promise<void> {
  const c = client;
  client = null;
  await c?.close().catch(() => {});
}

export interface ToolText {
  text: string;
  isError: boolean;
}

/** A JSON-RPC error from the server about one request (e.g. "Unknown tool"): the connection is fine. */
const isRequestError = (err: unknown) => err instanceof Error && /^MCP error -32\d{3}/.test(err.message);

/** Allowlist, then the server's own read-only marks from the last tools/list. */
async function checkTool(db: HealthDB, tool: string) {
  assertAllowedTool(tool);
  assertNotChangingData((await getSetting<CorosToolList>(db, KEYS.tools))?.tools, tool);
}

/** Call one allowlisted COROS tool and return its text. */
export async function callCorosTool(db: HealthDB, tool: string, args: Record<string, unknown>): Promise<ToolText> {
  return (await callCorosToolContent(db, tool, args)).toolText;
}

/** One item of an MCP tool reply (text, an embedded file, or a link to one). */
export interface ToolContent {
  type: string;
  text?: string;
  resource?: { uri?: string; mimeType?: string; blob?: string; text?: string };
  uri?: string;
  name?: string;
  mimeType?: string;
}

/** Like callCorosTool, but also returns every content item (for file replies). */
export async function callCorosToolContent(db: HealthDB, tool: string, args: Record<string, unknown>): Promise<{ toolText: ToolText; content: ToolContent[] }> {
  await checkTool(db, tool);
  try {
    const c = await connect(db);
    const result = await c.callTool({ name: tool, arguments: args });
    const content = (Array.isArray(result.content) ? result.content : []) as ToolContent[];
    return { toolText: { text: extractText(result), isError: Boolean(result.isError) }, content };
  } catch (err) {
    if (!isRequestError(err)) await resetConnection();
    throw err;
  }
}

/** The tools the COROS server offers right now (MCP tools/list; reading the list calls no tool). */
export async function listCorosTools(db: HealthDB): Promise<CorosToolInfo[]> {
  try {
    const c = await connect(db);
    const out: CorosToolInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = await c.listTools(cursor ? { cursor } : undefined);
      for (const t of page.tools) out.push({ name: t.name, readOnly: t.annotations?.readOnlyHint ?? null });
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  } catch (err) {
    if (!isRequestError(err)) await resetConnection();
    throw err;
  }
}
