// PKCE (RFC 7636) helpers for the COROS sign-in. Uses the browser's Web Crypto.

/** Base64url without padding, as OAuth expects. */
export function base64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A random string of `byteLength` random bytes, base64url-encoded. */
export function randomString(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64url(bytes);
}

/** A new code verifier: 32 random bytes → 43 characters (RFC 7636 allows 43–128). */
export function generateCodeVerifier(): string {
  return randomString(32);
}

/** The S256 code challenge for a verifier: base64url(SHA-256(verifier)). */
export async function codeChallengeS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

/**
 * What the user pasted in the "Paste code" field: either the bare code, or the
 * whole callback address (…/coros-callback/?code=…&state=…).
 */
export function parseCodeInput(text: string): { code: string; state: string | null } | null {
  const t = text.trim();
  if (t === '') return null;
  if (/[?&]code=/.test(t) || t.startsWith('code=')) {
    const query = t.includes('?') ? t.slice(t.indexOf('?') + 1) : t;
    const params = new URLSearchParams(query.split('#')[0]);
    const code = params.get('code');
    return code ? { code, state: params.get('state') } : null;
  }
  return { code: t, state: null };
}
