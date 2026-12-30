/**
 * Utilidades OAuth compartidas por Google Drive y Box: `state` anti-CSRF,
 * PKCE (S256), cálculo de caducidad y lectura de parámetros de redirección.
 */

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index] ?? 0);
  }
  const base64 = btoa(binary);
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlEncode(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  return bytesToBase64Url(bytes);
}

/** `state` aleatorio de 32 bytes en base64url, para proteger el flujo OAuth. */
export function randomState(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/** `code_verifier` PKCE: 32 bytes aleatorios en base64url (43 caracteres). */
export function createCodeVerifier(): string {
  return randomState(32);
}

/** `code_challenge` PKCE con método S256: base64url(SHA-256(verifier)). */
export async function createCodeChallenge(verifier: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return bytesToBase64Url(new Uint8Array(digest));
}

export interface PkcePair {
  verifier: string;
  challenge: string;
  method: 'S256';
}

export async function createPkcePair(): Promise<PkcePair> {
  const verifier = createCodeVerifier();
  const challenge = await createCodeChallenge(verifier);
  return { verifier, challenge, method: 'S256' };
}

/** Margen de seguridad (60 s) para no usar un token a punto de caducar. */
export const TOKEN_EXPIRY_SKEW_MS = 60_000;

export function computeExpiresAt(expiresInSeconds: number, now = Date.now()): number {
  const seconds = Number.isFinite(expiresInSeconds) && expiresInSeconds > 0 ? expiresInSeconds : 0;
  return now + seconds * 1000;
}

export function isTokenExpired(expiresAt: number | undefined, now = Date.now(), skewMs = TOKEN_EXPIRY_SKEW_MS): boolean {
  if (!expiresAt) return false;
  return now + skewMs >= expiresAt;
}

/** Lee los parámetros de una URL de redirección OAuth (query y, si la hay, fragmento). */
export function parseRedirectParams(url: string): Record<string, string> {
  const params: Record<string, string> = {};
  const hashIndex = url.indexOf('#');
  const withoutHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const hash = hashIndex >= 0 ? url.slice(hashIndex + 1) : '';
  const queryIndex = withoutHash.indexOf('?');
  if (queryIndex >= 0) {
    const search = new URLSearchParams(withoutHash.slice(queryIndex + 1));
    search.forEach((value, key) => {
      params[key] = value;
    });
  }
  if (hash) {
    const fragment = new URLSearchParams(hash);
    fragment.forEach((value, key) => {
      params[key] = value;
    });
  }
  return params;
}

/** Codifica parámetros como `application/x-www-form-urlencoded` para peticiones de token. */
export function encodeFormBody(values: Record<string, string | undefined>): string {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) body.set(key, value);
  }
  return body.toString();
}
