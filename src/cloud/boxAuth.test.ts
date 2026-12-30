import { describe, expect, it, vi } from 'vitest';
import {
  BOX_AUTHORIZE_ENDPOINT,
  BOX_REVOKE_ENDPOINT,
  BOX_TOKEN_ENDPOINT,
  buildBoxAuthorizeUrl,
  exchangeBoxCode,
  refreshBoxToken,
  revokeBoxToken,
} from './boxAuth';
import { CloudError } from './errors';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('OAuth de Box (Authorization Code + PKCE)', () => {
  it('construye la URL de autorización con PKCE S256 y state', () => {
    const url = new URL(
      buildBoxAuthorizeUrl({
        clientId: 'box-client',
        redirectUri: 'https://alefthau.github.io/Oraculo/',
        state: 'state-1',
        codeChallenge: 'challenge-1',
      }),
    );
    expect(url.origin + url.pathname).toBe(BOX_AUTHORIZE_ENDPOINT);
    expect(url.searchParams.get('client_id')).toBe('box-client');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('redirect_uri')).toBe('https://alefthau.github.io/Oraculo/');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('code_challenge')).toBe('challenge-1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  });

  it('canjea el código por access y refresh token enviando el verificador PKCE', async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body));
      expect(body.get('grant_type')).toBe('authorization_code');
      expect(body.get('code')).toBe('code-123');
      expect(body.get('code_verifier')).toBe('verifier-abc');
      expect(body.get('redirect_uri')).toBe('https://alefthau.github.io/Oraculo/');
      expect(body.get('client_id')).toBe('box-client');
      expect(body.get('client_secret')).toBe('box-secret');
      return jsonResponse({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 });
    });
    const token = await exchangeBoxCode(
      {
        clientId: 'box-client',
        clientSecret: 'box-secret',
        code: 'code-123',
        codeVerifier: 'verifier-abc',
        redirectUri: 'https://alefthau.github.io/Oraculo/',
      },
      fetchMock as unknown as typeof fetch,
      1_000,
    );
    expect(fetchMock).toHaveBeenCalledWith(BOX_TOKEN_ENDPOINT, expect.objectContaining({ method: 'POST' }));
    expect(token).toEqual({ accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: 1_000 + 3_600_000 });
  });

  it('explica el rechazo de credenciales o redirección al canjear', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ error: 'invalid_grant', error_description: 'The authorization code has expired' }, 400),
    );
    await expect(
      exchangeBoxCode(
        { clientId: 'c', clientSecret: 's', code: 'x', codeVerifier: 'v', redirectUri: 'https://x.test/' },
        fetchMock as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({ code: 'auth-required', status: 400 });
    const noTokens = vi.fn(async () => jsonResponse({ access_token: 'solo-acceso' }));
    await expect(
      exchangeBoxCode(
        { clientId: 'c', clientSecret: 's', code: 'x', codeVerifier: 'v', redirectUri: 'https://x.test/' },
        noTokens as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({ code: 'invalid-response' });
    const broken = vi.fn(async () => new Response('<html>error</html>', { status: 200 }));
    await expect(
      exchangeBoxCode(
        { clientId: 'c', clientSecret: 's', code: 'x', codeVerifier: 'v', redirectUri: 'https://x.test/' },
        broken as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({ code: 'invalid-response' });
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      exchangeBoxCode(
        { clientId: 'c', clientSecret: 's', code: 'x', codeVerifier: 'v', redirectUri: 'https://x.test/' },
        offline as unknown as typeof fetch,
      ),
    ).rejects.toMatchObject({ code: 'network' });
  });

  it('renueva el token y conserva el refresh token anterior si Box no lo rota', async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body));
      expect(body.get('grant_type')).toBe('refresh_token');
      expect(body.get('refresh_token')).toBe('refresh-viejo');
      return jsonResponse({ access_token: 'access-2', expires_in: 3600 });
    });
    const token = await refreshBoxToken(
      { clientId: 'c', clientSecret: 's', refreshToken: 'refresh-viejo' },
      fetchMock as unknown as typeof fetch,
      2_000,
    );
    expect(token).toEqual({ accessToken: 'access-2', refreshToken: 'refresh-viejo', expiresAt: 2_000 + 3_600_000 });
  });

  it('marca como caducada la sesión si Box rechaza el refresh token', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ error: 'invalid_grant' }, 400));
    await expect(
      refreshBoxToken({ clientId: 'c', clientSecret: 's', refreshToken: 'r' }, fetchMock as unknown as typeof fetch),
    ).rejects.toMatchObject({ code: 'expired' });
    const serverError = vi.fn(async () => jsonResponse({ error: 'server_error' }, 503));
    await expect(
      refreshBoxToken({ clientId: 'c', clientSecret: 's', refreshToken: 'r' }, serverError as unknown as typeof fetch),
    ).rejects.toMatchObject({ code: 'http', status: 503 });
  });

  it('revoca tokens como mejor esfuerzo', async () => {
    const ok = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = new URLSearchParams(String(init?.body));
      expect(body.get('token')).toBe('tok');
      return new Response(null, { status: 200 });
    });
    await expect(
      revokeBoxToken({ clientId: 'c', clientSecret: 's', token: 'tok' }, ok as unknown as typeof fetch),
    ).resolves.toBe(true);
    expect(ok).toHaveBeenCalledWith(BOX_REVOKE_ENDPOINT, expect.objectContaining({ method: 'POST' }));
    const fail = vi.fn(async () => new Response(null, { status: 400 }));
    await expect(
      revokeBoxToken({ clientId: 'c', clientSecret: 's', token: 'tok' }, fail as unknown as typeof fetch),
    ).resolves.toBe(false);
    const offline = vi.fn(async () => {
      throw new CloudError('network', 'sin red');
    });
    await expect(
      revokeBoxToken({ clientId: 'c', clientSecret: 's', token: 'tok' }, offline as unknown as typeof fetch),
    ).resolves.toBe(false);
  });
});
