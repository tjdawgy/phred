// The MCP authorization flow (OAuth 2.0 + PKCE), run entirely in the browser.
// Each step reports exactly which step failed and what COROS answered.
import type { HealthDB } from '../db';
import { codeChallengeS256, generateCodeVerifier, randomString } from './pkce';
import {
  KEYS,
  clearTokens,
  deleteSetting,
  getSetting,
  loadTokens,
  needsRefresh,
  saveTokens,
  setSetting,
  tokensFromResponse,
  type CorosClient,
  type CorosServer,
  type PendingSignIn,
  type StoredTokens,
  type TokenResponse,
} from './tokens';

export const COROS_MCP_URL = 'https://mcp.coros.com/mcp';
const WANTED_SCOPES = ['openid', 'mcp.tools', 'offline_access'];

/** The callback page inside the app, e.g. https://tjdawgy.github.io/phred/coros-callback/ */
export function redirectUri(): string {
  return `${location.origin}${import.meta.env.BASE_URL}coros-callback/`;
}

export function errorText(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err);
}

/** An error that names the step that failed. */
export class StepError extends Error {
  constructor(step: string, detail: string) {
    super(`${step} failed: ${detail}`);
  }
}

/** fetch() that turns network/CORS failures and non-2xx answers into StepErrors. */
async function fetchStep(step: string, url: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    // Browsers hide the reason for CORS blocks; iOS just says "Load failed".
    throw new StepError(
      step,
      `the request to ${url} was blocked or couldn't connect (${String(err)}). ` +
        'This usually means CORS (the server doesn\'t allow this website) or no internet.',
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new StepError(step, `HTTP ${res.status} from ${url}${body ? ': ' + body.slice(0, 500) : ''}`);
  }
  return res;
}

async function jsonStep<T>(step: string, url: string, init?: RequestInit): Promise<T> {
  const res = await fetchStep(step, url, init);
  try {
    return (await res.json()) as T;
  } catch {
    throw new StepError(step, `${url} did not return JSON.`);
  }
}

/** Step 1: find the authorization server from the MCP server's metadata. */
export async function discover(db: HealthDB): Promise<CorosServer> {
  const mcp = new URL(COROS_MCP_URL);
  // RFC 9728: path-specific metadata first, then the root.
  const prmUrls = [
    `${mcp.origin}/.well-known/oauth-protected-resource${mcp.pathname}`,
    `${mcp.origin}/.well-known/oauth-protected-resource`,
  ];
  let prm: { resource?: string; authorization_servers?: string[]; scopes_supported?: string[] } | null = null;
  let lastErr: unknown = null;
  for (const u of prmUrls) {
    try {
      prm = await jsonStep('Discovery (protected resource metadata)', u);
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!prm) throw lastErr;
  const issuer = prm.authorization_servers?.[0];
  if (!issuer) throw new StepError('Discovery', 'no authorization server listed in the metadata.');

  // RFC 8414, then OpenID Connect discovery.
  type ASMeta = {
    issuer?: string;
    authorization_endpoint?: string;
    token_endpoint?: string;
    registration_endpoint?: string;
    code_challenge_methods_supported?: string[];
    scopes_supported?: string[];
  };
  let as: ASMeta | null = null;
  for (const u of [
    `${issuer.replace(/\/$/, '')}/.well-known/oauth-authorization-server`,
    `${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`,
  ]) {
    try {
      as = await jsonStep<ASMeta>('Discovery (authorization server metadata)', u);
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (!as) throw lastErr;
  if (!as.authorization_endpoint || !as.token_endpoint) {
    throw new StepError('Discovery', 'authorization server metadata is missing endpoints.');
  }
  if (as.code_challenge_methods_supported && !as.code_challenge_methods_supported.includes('S256')) {
    throw new StepError('Discovery', 'the server does not support PKCE S256.');
  }

  const supported = prm.scopes_supported ?? as.scopes_supported ?? WANTED_SCOPES;
  const resource = prm.resource ?? COROS_MCP_URL;
  const server: CorosServer = {
    // Talk to the MCP server at the address its metadata names (tokens are issued for it).
    mcpUrl: /^https:\/\//.test(resource) ? resource : COROS_MCP_URL,
    resource,
    issuer: as.issuer ?? issuer,
    authorizationEndpoint: as.authorization_endpoint,
    tokenEndpoint: as.token_endpoint,
    registrationEndpoint: as.registration_endpoint ?? null,
    scopes: WANTED_SCOPES.filter((s) => supported.includes(s)),
  };
  await setSetting(db, KEYS.server, server);
  return server;
}

/** Step 2: register Phred as a public client (dynamic client registration). */
export async function ensureClient(db: HealthDB, server: CorosServer): Promise<CorosClient> {
  const existing = await getSetting<CorosClient>(db, KEYS.client);
  const redirect = redirectUri();
  if (existing && existing.redirectUri === redirect && existing.issuer === server.issuer) return existing;
  if (!server.registrationEndpoint) {
    throw new StepError(
      'Client registration',
      'COROS does not offer dynamic client registration, so Phred cannot get a client ID by itself.',
    );
  }
  const reg = await jsonStep<{ client_id?: string }>('Client registration', server.registrationEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Phred',
      redirect_uris: [redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: server.scopes.join(' '),
    }),
  });
  if (!reg.client_id) throw new StepError('Client registration', 'no client_id in the response.');
  const client: CorosClient = {
    clientId: reg.client_id,
    redirectUri: redirect,
    issuer: server.issuer,
    registeredAt: Date.now(),
  };
  await setSetting(db, KEYS.client, client);
  return client;
}

/** Steps 1–3: discover, register, save PKCE data, and return the COROS sign-in URL. */
export async function startSignIn(db: HealthDB): Promise<string> {
  const server = await discover(db);
  const client = await ensureClient(db, server);
  const pending: PendingSignIn = {
    state: randomString(16),
    codeVerifier: generateCodeVerifier(),
    redirectUri: client.redirectUri,
    createdAt: Date.now(),
  };
  await setSetting(db, KEYS.pending, pending);
  const url = new URL(server.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', client.clientId);
  url.searchParams.set('redirect_uri', client.redirectUri);
  url.searchParams.set('scope', server.scopes.join(' '));
  url.searchParams.set('state', pending.state);
  url.searchParams.set('code_challenge', await codeChallengeS256(pending.codeVerifier));
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('resource', server.resource);
  return url.toString();
}

export const getPending = (db: HealthDB) => getSetting<PendingSignIn>(db, KEYS.pending);

/**
 * Step 4: exchange the authorization code for tokens. `state` is checked when
 * known (it's not available when the user pasted only the code).
 */
export async function finishSignIn(db: HealthDB, code: string, state: string | null): Promise<StoredTokens> {
  const pending = await getPending(db);
  if (!pending) {
    throw new StepError('Finishing sign-in', 'no sign-in was started on this device. Tap "Connect COROS" first.');
  }
  if (state !== null && state !== pending.state) {
    throw new StepError('Finishing sign-in', 'the code is from a different sign-in attempt. Tap "Connect COROS" again.');
  }
  const server = await getSetting<CorosServer>(db, KEYS.server);
  const client = await getSetting<CorosClient>(db, KEYS.client);
  if (!server || !client) throw new StepError('Finishing sign-in', 'sign-in data is missing. Tap "Connect COROS" again.');

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: pending.redirectUri,
    client_id: client.clientId,
    code_verifier: pending.codeVerifier,
    resource: server.resource,
  });
  const resp = await jsonStep<TokenResponse>('Token exchange', server.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const tokens = tokensFromResponse(resp, Date.now());
  await saveTokens(db, tokens);
  await deleteSetting(db, KEYS.pending);
  return tokens;
}

/** Use the refresh token to get a new access token. */
export async function refreshTokens(db: HealthDB): Promise<StoredTokens> {
  const current = await loadTokens(db);
  const server = await getSetting<CorosServer>(db, KEYS.server);
  const client = await getSetting<CorosClient>(db, KEYS.client);
  if (!current?.refreshToken || !server || !client) {
    throw new StepError('Token refresh', 'no refresh token saved. Connect COROS again.');
  }
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: current.refreshToken,
    client_id: client.clientId,
    resource: server.resource,
  });
  const resp = await jsonStep<TokenResponse>('Token refresh', server.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const tokens = tokensFromResponse(resp, Date.now(), current.refreshToken);
  await saveTokens(db, tokens);
  return tokens;
}

/** A usable access token, refreshing first if it's (nearly) expired. */
export async function getAccessToken(db: HealthDB, forceRefresh = false): Promise<string> {
  const t = await loadTokens(db);
  if (!t) throw new Error('Not connected to COROS.');
  if (forceRefresh || needsRefresh(t, Date.now())) return (await refreshTokens(db)).accessToken;
  return t.accessToken;
}

/** Disconnect: delete the tokens (and any half-finished sign-in) from this device. */
export async function disconnect(db: HealthDB): Promise<void> {
  await clearTokens(db);
  await deleteSetting(db, KEYS.pending);
}
