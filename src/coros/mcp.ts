// Talks to the COROS MCP server with the official MCP TypeScript SDK.
// Sign-in is handled by oauth.ts; this adds the access token to requests.
// Every tool call goes through the read-only allowlist first.
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { HealthDB } from '../db';
import { assertAllowedTool } from './allowlist';
import { getAccessToken } from './oauth';
import { extractText } from './parsers';
import { KEYS, getSetting, type CorosServer } from './tokens';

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

/** Call one allowlisted COROS tool and return its text. */
export async function callCorosTool(db: HealthDB, tool: string, args: Record<string, unknown>): Promise<ToolText> {
  assertAllowedTool(tool);
  try {
    const c = await connect(db);
    const result = await c.callTool({ name: tool, arguments: args });
    return { text: extractText(result), isError: Boolean(result.isError) };
  } catch (err) {
    await resetConnection();
    throw err;
  }
}
