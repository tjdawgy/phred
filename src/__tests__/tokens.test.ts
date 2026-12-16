import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { HealthDB } from '../db';
import { importPayload, deleteAllData } from '../importer';
import { clearTokens, loadTokens, needsRefresh, saveTokens, tokensFromResponse } from '../coros/tokens';

const NOW = 1_800_000_000_000;

describe('tokensFromResponse', () => {
  it('computes the expiry time from expires_in', () => {
    const t = tokensFromResponse(
      { access_token: 'A', refresh_token: 'R', expires_in: 3600, token_type: 'bearer', scope: 'mcp.tools' },
      NOW,
    );
    expect(t).toEqual({
      accessToken: 'A',
      refreshToken: 'R',
      tokenType: 'bearer',
      scope: 'mcp.tools',
      expiresAt: NOW + 3_600_000,
      obtainedAt: NOW,
    });
  });

  it('keeps the old refresh token when a refresh returns none', () => {
    const t = tokensFromResponse({ access_token: 'A2' }, NOW, 'OLD');
    expect(t.refreshToken).toBe('OLD');
    expect(t.expiresAt).toBeNull();
    expect(t.tokenType).toBe('Bearer');
  });

  it('uses a rotated refresh token', () => {
    expect(tokensFromResponse({ access_token: 'A', refresh_token: 'NEW' }, NOW, 'OLD').refreshToken).toBe('NEW');
  });

  it('rejects a response without an access token', () => {
    expect(() => tokensFromResponse({} as never, NOW)).toThrow(/access_token/);
  });
});

describe('needsRefresh', () => {
  const t = tokensFromResponse({ access_token: 'A', expires_in: 600 }, NOW);
  it('is false while the token is fresh', () => {
    expect(needsRefresh(t, NOW)).toBe(false);
  });
  it('is true within a minute of expiry, and after', () => {
    expect(needsRefresh(t, NOW + 541_000)).toBe(true);
    expect(needsRefresh(t, NOW + 700_000)).toBe(true);
  });
  it('is false when the expiry is unknown', () => {
    expect(needsRefresh(tokensFromResponse({ access_token: 'A' }, NOW), NOW + 1e12)).toBe(false);
  });
});

describe('token storage', () => {
  let db: HealthDB;
  let n = 0;
  beforeEach(async () => {
    db = new HealthDB(`tokens-${n++}`);
    await db.open();
  });

  it('saves, loads and clears tokens on the device', async () => {
    expect(await loadTokens(db)).toBeNull();
    const t = tokensFromResponse({ access_token: 'A', refresh_token: 'R', expires_in: 60 }, NOW);
    await saveTokens(db, t);
    expect(await loadTokens(db)).toEqual(t);
    await saveTokens(db, { ...t, accessToken: 'B' });
    expect((await loadTokens(db))?.accessToken).toBe('B');
    await clearTokens(db);
    expect(await loadTokens(db)).toBeNull();
  });

  it('"Delete all test data" keeps the COROS sign-in', async () => {
    await saveTokens(db, tokensFromResponse({ access_token: 'A' }, NOW));
    await importPayload(db, 'HSYNC1\nrhr|2026-12-15||50|bpm|W');
    await deleteAllData(db);
    expect(await loadTokens(db)).not.toBeNull();
  });
});
