import { describe, expect, it } from 'vitest';
import {
  base64UrlEncode,
  computeExpiresAt,
  createCodeChallenge,
  createCodeVerifier,
  createPkcePair,
  encodeFormBody,
  isTokenExpired,
  parseRedirectParams,
  randomState,
  TOKEN_EXPIRY_SKEW_MS,
} from './oauth';

describe('utilidades OAuth', () => {
  it('codifica en base64url sin relleno ni caracteres reservados', () => {
    expect(base64UrlEncode('hola')).toBe('aG9sYQ');
    expect(base64UrlEncode(new TextEncoder().encode('??>'))).not.toMatch(/[+/=]/);
    const bytes = new Uint8Array([251, 255, 190]);
    expect(base64UrlEncode(bytes)).toBe('-_--');
  });

  it('genera un state aleatorio de 32 bytes (43 caracteres base64url) distinto cada vez', () => {
    const a = randomState();
    const b = randomState();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(randomState(16)).toHaveLength(22);
  });

  it('calcula el code_challenge PKCE S256 como dice la RFC 7636', async () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    await expect(createCodeChallenge(verifier)).resolves.toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(createCodeVerifier()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('crea un par PKCE coherente con método S256', async () => {
    const pair = await createPkcePair();
    expect(pair.method).toBe('S256');
    expect(pair.verifier).toHaveLength(43);
    await expect(createCodeChallenge(pair.verifier)).resolves.toBe(pair.challenge);
  });

  it('calcula la caducidad con margen de seguridad de 60 s', () => {
    const now = 1_700_000_000_000;
    expect(computeExpiresAt(3600, now)).toBe(now + 3_600_000);
    expect(computeExpiresAt(0, now)).toBe(now);
    expect(computeExpiresAt(Number.NaN, now)).toBe(now);
    expect(TOKEN_EXPIRY_SKEW_MS).toBe(60_000);
    expect(isTokenExpired(now + 120_000, now)).toBe(false);
    expect(isTokenExpired(now + 30_000, now)).toBe(true);
    expect(isTokenExpired(undefined, now)).toBe(false);
    expect(isTokenExpired(now + 5_000, now, 0)).toBe(false);
  });

  it('lee parámetros de la query y del fragmento, con el fragmento por delante', () => {
    expect(parseRedirectParams('https://ejemplo.test/cb?code=abc&state=xyz&code=def')).toEqual({ code: 'def', state: 'xyz' });
    expect(parseRedirectParams('https://ejemplo.test/cb#access_token=tok&expires_in=3600&token_type=Bearer')).toEqual({
      access_token: 'tok',
      expires_in: '3600',
      token_type: 'Bearer',
    });
    expect(parseRedirectParams('https://ejemplo.test/cb')).toEqual({});
    expect(parseRedirectParams('https://ejemplo.test/cb?error=access_denied#state=s1')).toEqual({
      error: 'access_denied',
      state: 's1',
    });
  });

  it('codifica el cuerpo de formulario y omite valores indefinidos', () => {
    expect(encodeFormBody({ grant_type: 'authorization_code', code: 'a b', vacio: undefined })).toBe(
      'grant_type=authorization_code&code=a+b',
    );
  });
});
