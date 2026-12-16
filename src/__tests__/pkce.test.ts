import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { base64url, codeChallengeS256, generateCodeVerifier, parseCodeInput, randomString } from '../coros/pkce';

describe('PKCE', () => {
  it('makes 43-character URL-safe verifiers that differ each time', () => {
    const a = generateCodeVerifier();
    const b = generateCodeVerifier();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
  });

  it('base64url has no padding or + /', () => {
    expect(base64url(new Uint8Array([251, 255, 191]))).toBe('-_-_');
    expect(base64url(new Uint8Array([1]))).toBe('AQ');
    expect(randomString(16)).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('S256 challenge = base64url(SHA-256(verifier))', async () => {
    const v = generateCodeVerifier();
    const expected = createHash('sha256').update(v).digest('base64url');
    expect(await codeChallengeS256(v)).toBe(expected);
  });

  it('matches a known value', async () => {
    // SHA-256 of "abc", base64url-encoded
    expect(await codeChallengeS256('abc')).toBe('ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0');
  });
});

describe('parseCodeInput', () => {
  it('accepts a bare code', () => {
    expect(parseCodeInput('  abc123 \n')).toEqual({ code: 'abc123', state: null });
  });
  it('accepts the whole callback address', () => {
    expect(parseCodeInput('https://x.github.io/phred/coros-callback/?code=AB%2FC&state=s1')).toEqual({
      code: 'AB/C',
      state: 's1',
    });
  });
  it('accepts a query string', () => {
    expect(parseCodeInput('code=xyz&state=q')).toEqual({ code: 'xyz', state: 'q' });
  });
  it('rejects empty input', () => {
    expect(parseCodeInput('   ')).toBeNull();
  });
});
