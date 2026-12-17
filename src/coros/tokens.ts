// Storage helpers for COROS sign-in data. Everything lives only on this
// device, in the IndexedDB "settings" table. Nothing is ever sent anywhere
// except to COROS itself.
import type { HealthDB } from '../db';

export const KEYS = {
  server: 'coros.server',
  client: 'coros.client',
  pending: 'coros.pending',
  tokens: 'coros.tokens',
  sync: 'coros.sync',
  parserVersion: 'coros.parserVersion',
  tools: 'coros.tools',
} as const;

/** One tool from the server's tools/list (readOnly = its readOnlyHint, null if not given). */
export interface CorosToolInfo {
  name: string;
  readOnly: boolean | null;
}

/** The server's tool list as last read (`coros.tools`). */
export interface CorosToolList {
  at: string;
  tools: CorosToolInfo[];
}

/** Where to talk to COROS, found by discovery. */
export interface CorosServer {
  mcpUrl: string;
  resource: string;
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string | null;
  scopes: string[];
}

/** Our registered (public) OAuth client. No secret. */
export interface CorosClient {
  clientId: string;
  redirectUri: string;
  issuer: string;
  registeredAt: number;
}

/** A sign-in that has started but not finished (PKCE data). */
export interface PendingSignIn {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  createdAt: number;
}

export interface StoredTokens {
  accessToken: string;
  refreshToken: string | null;
  tokenType: string;
  scope: string | null;
  /** ms since 1970, or null if the server didn't say. */
  expiresAt: number | null;
  obtainedAt: number;
}

/** The JSON a token endpoint returns (RFC 6749 §5.1). */
export interface TokenResponse {
  access_token: string;
  token_type?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
}

/**
 * Turn a token endpoint response into what we store. If a refresh response
 * has no new refresh token, keep the previous one.
 */
export function tokensFromResponse(
  resp: TokenResponse,
  now: number,
  previousRefreshToken: string | null = null,
): StoredTokens {
  if (!resp || typeof resp.access_token !== 'string' || resp.access_token === '') {
    throw new Error('Token response has no access_token.');
  }
  return {
    accessToken: resp.access_token,
    refreshToken: resp.refresh_token ?? previousRefreshToken,
    tokenType: resp.token_type ?? 'Bearer',
    scope: resp.scope ?? null,
    expiresAt: typeof resp.expires_in === 'number' ? now + resp.expires_in * 1000 : null,
    obtainedAt: now,
  };
}

/** True if the access token is expired or will expire within `skewMs`. */
export function needsRefresh(t: StoredTokens, now: number, skewMs = 60_000): boolean {
  return t.expiresAt !== null && t.expiresAt - skewMs <= now;
}

export async function getSetting<T>(db: HealthDB, key: string): Promise<T | null> {
  const row = await db.settings.get(key);
  return row ? (row.value as T) : null;
}

export async function setSetting(db: HealthDB, key: string, value: unknown): Promise<void> {
  await db.settings.put({ key, value });
}

export async function deleteSetting(db: HealthDB, key: string): Promise<void> {
  await db.settings.delete(key);
}

export const loadTokens = (db: HealthDB) => getSetting<StoredTokens>(db, KEYS.tokens);
export const saveTokens = (db: HealthDB, t: StoredTokens) => setSetting(db, KEYS.tokens, t);
export const clearTokens = (db: HealthDB) => deleteSetting(db, KEYS.tokens);
