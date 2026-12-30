import { CloudError } from './errors';
import { computeExpiresAt, encodeFormBody } from './oauth';

/** Endpoints oficiales de Box usados por Pliego. */
export const BOX_AUTHORIZE_ENDPOINT = 'https://account.box.com/api/oauth2/authorize';
export const BOX_TOKEN_ENDPOINT = 'https://api.box.com/oauth2/token';
export const BOX_REVOKE_ENDPOINT = 'https://api.box.com/oauth2/revoke';

export interface BoxAuthorizeParams {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}

/** URL de autorización de Box (Authorization Code + PKCE S256). */
export function buildBoxAuthorizeUrl(params: BoxAuthorizeParams): string {
  const search = new URLSearchParams({
    client_id: params.clientId,
    response_type: 'code',
    redirect_uri: params.redirectUri,
    state: params.state,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${BOX_AUTHORIZE_ENDPOINT}?${search.toString()}`;
}

export interface BoxTokenRecord {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  accountLabel?: string;
}

interface BoxTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

function parseBoxTokenResponse(text: string, context: string): BoxTokenResponse {
  try {
    return JSON.parse(text) as BoxTokenResponse;
  } catch (error) {
    throw new CloudError('invalid-response', `Box devolvió una respuesta que no se pudo leer (${context}).`, {
      provider: 'box',
      cause: error,
    });
  }
}

async function postBoxForm(fetchImpl: typeof fetch, url: string, body: string): Promise<Response> {
  try {
    return await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
    });
  } catch (error) {
    throw new CloudError('network', 'No se pudo conectar con Box. Comprueba tu conexión a internet e inténtalo de nuevo.', {
      provider: 'box',
      cause: error,
    });
  }
}

function boxTokenError(status: number, body: BoxTokenResponse): CloudError {
  const reason = `${body.error ?? ''} ${body.error_description ?? ''}`.toLowerCase();
  if (reason.includes('invalid_grant') || status === 400 || status === 401) {
    return new CloudError(
      'auth-required',
      'Box rechazó la autorización. Revisa el Client ID, el Client Secret y que la URL de redirección esté registrada exactamente en tu app de Box.',
      { provider: 'box', status },
    );
  }
  return new CloudError('http', `Box respondió con un error (HTTP ${status}).`, { provider: 'box', status });
}

/** Canjea el código de autorización por un token de acceso y uno de refresco. */
export async function exchangeBoxCode(
  input: {
    clientId: string;
    clientSecret: string;
    code: string;
    codeVerifier: string;
    redirectUri: string;
  },
  fetchImpl: typeof fetch = (value, init) => globalThis.fetch(value, init),
  now = Date.now(),
): Promise<BoxTokenRecord> {
  const body = encodeFormBody({
    grant_type: 'authorization_code',
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    code_verifier: input.codeVerifier,
  });
  const response = await postBoxForm(fetchImpl, BOX_TOKEN_ENDPOINT, body);
  const text = await response.text();
  const parsed = parseBoxTokenResponse(text, 'canje de código');
  if (!response.ok) throw boxTokenError(response.status, parsed);
  if (!parsed.access_token || !parsed.refresh_token) {
    throw new CloudError('invalid-response', 'Box no devolvió los tokens de acceso. Inténtalo de nuevo.', { provider: 'box' });
  }
  return {
    accessToken: parsed.access_token,
    refreshToken: parsed.refresh_token,
    expiresAt: computeExpiresAt(Number(parsed.expires_in ?? 3600), now),
  };
}

/** Renueva el token de acceso con el refresh token guardado. */
export async function refreshBoxToken(
  input: { clientId: string; clientSecret: string; refreshToken: string },
  fetchImpl: typeof fetch = (value, init) => globalThis.fetch(value, init),
  now = Date.now(),
): Promise<BoxTokenRecord> {
  const body = encodeFormBody({
    grant_type: 'refresh_token',
    refresh_token: input.refreshToken,
    client_id: input.clientId,
    client_secret: input.clientSecret,
  });
  const response = await postBoxForm(fetchImpl, BOX_TOKEN_ENDPOINT, body);
  const text = await response.text();
  const parsed = parseBoxTokenResponse(text, 'renovación');
  if (!response.ok) {
    if (response.status === 400 || response.status === 401) {
      throw new CloudError('expired', 'La sesión de Box ha caducado y no se pudo renovar. Pulsa «Reconectar» para volver a iniciar sesión.', {
        provider: 'box',
        status: response.status,
      });
    }
    throw boxTokenError(response.status, parsed);
  }
  if (!parsed.access_token) {
    throw new CloudError('invalid-response', 'Box no devolvió un token nuevo al renovar.', { provider: 'box' });
  }
  return {
    accessToken: parsed.access_token,
    // Box puede no rotar el refresh token; si no lo envía se conserva el actual.
    refreshToken: parsed.refresh_token ?? input.refreshToken,
    expiresAt: computeExpiresAt(Number(parsed.expires_in ?? 3600), now),
  };
}

/** Revoca un token en Box (mejor esfuerzo: si falla, se borra igualmente). */
export async function revokeBoxToken(
  input: { clientId: string; clientSecret: string; token: string },
  fetchImpl: typeof fetch = (value, init) => globalThis.fetch(value, init),
): Promise<boolean> {
  const body = encodeFormBody({
    client_id: input.clientId,
    client_secret: input.clientSecret,
    token: input.token,
  });
  try {
    const response = await postBoxForm(fetchImpl, BOX_REVOKE_ENDPOINT, body);
    return response.ok;
  } catch {
    return false;
  }
}
