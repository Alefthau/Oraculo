import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloudError, cloudErrorTitle, httpCloudError, isCloudError, toCloudError } from './errors';
import {
  buildGoogleAuthUrl,
  createGoogleState,
  GOOGLE_OAUTH_CALLBACK,
  GOOGLE_SCOPE,
  parseGoogleRedirect,
  requestGisToken,
  resetGisLoaderForTests,
} from './googleAuth';

afterEach(() => {
  resetGisLoaderForTests();
  delete window.google;
});

describe('OAuth de Google Drive', () => {
  it('construye la URL de autorización con el scope de solo lectura, state y redirección de Windows', () => {
    const url = new URL(buildGoogleAuthUrl('123.apps.googleusercontent.com', 'estado-1'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('client_id')).toBe('123.apps.googleusercontent.com');
    expect(url.searchParams.get('redirect_uri')).toBe(GOOGLE_OAUTH_CALLBACK);
    expect(url.searchParams.get('response_type')).toBe('token');
    expect(url.searchParams.get('scope')).toBe(GOOGLE_SCOPE);
    expect(url.searchParams.get('state')).toBe('estado-1');
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(GOOGLE_SCOPE).toBe('https://www.googleapis.com/auth/drive.readonly');
  });

  it('interpreta la redirección implícita y comprueba el state', () => {
    const now = 1_700_000_000_000;
    const result = parseGoogleRedirect(
      'https://alefthau.github.io/Oraculo/oauth-callback.html#access_token=tok-123&expires_in=3600&token_type=Bearer&scope=drive.readonly&state=s1',
      's1',
      now,
    );
    expect(result).toEqual({
      accessToken: 'tok-123',
      expiresAt: now + 3_600_000,
      scope: 'drive.readonly',
      tokenType: 'Bearer',
    });
  });

  it('rechaza un state que no coincide con el de la solicitud', () => {
    const call = () => parseGoogleRedirect('https://x.test/#access_token=t&state=otro', 's1');
    expect(call).toThrow(CloudError);
    try {
      call();
    } catch (error) {
      expect((error as CloudError).code).toBe('state-mismatch');
    }
  });

  it('traduce la cancelación y los errores de Google a mensajes claros', () => {
    expect(() => parseGoogleRedirect('https://x.test/#error=access_denied', 's1')).toThrow(/canceló el inicio de sesión/);
    try {
      parseGoogleRedirect('https://x.test/#error=access_denied', 's1');
    } catch (error) {
      expect((error as CloudError).code).toBe('cancelled');
    }
    try {
      parseGoogleRedirect('https://x.test/#error=invalid_client', 's1');
    } catch (error) {
      expect((error as CloudError).code).toBe('auth-required');
      expect((error as CloudError).message).toContain('invalid_client');
    }
    try {
      parseGoogleRedirect('https://x.test/#state=s1', 's1');
    } catch (error) {
      expect((error as CloudError).code).toBe('invalid-response');
    }
  });

  it('pide el token a Google Identity Services con el Client ID y el scope de solo lectura', async () => {
    const initTokenClient = vi.fn((config: { client_id: string; scope: string; callback: (r: object) => void }) => ({
      requestAccessToken: (override?: { prompt?: string }) => {
        expect(override).toEqual({ prompt: '' });
        expect(config.client_id).toBe('mi-client-id.apps.googleusercontent.com');
        expect(config.scope).toBe(GOOGLE_SCOPE);
        config.callback({ access_token: 'ya29.token', expires_in: 3600, scope: GOOGLE_SCOPE, token_type: 'Bearer' });
      },
    }));
    window.google = { accounts: { oauth2: { initTokenClient } } };
    const now = 1_700_000_000_000;
    const token = await requestGisToken('mi-client-id.apps.googleusercontent.com', now);
    expect(initTokenClient).toHaveBeenCalledTimes(1);
    expect(token).toEqual({ accessToken: 'ya29.token', expiresAt: now + 3_600_000, scope: GOOGLE_SCOPE, tokenType: 'Bearer' });
  });

  it('informa de la ventana cerrada, bloqueada o del rechazo de Google', async () => {
    const withResponse = (response: object, error?: { type: string }) => {
      window.google = {
        accounts: {
          oauth2: {
            initTokenClient: (config: { callback: (r: object) => void; error_callback?: (e: { type: string }) => void }) => ({
              requestAccessToken: () => {
                if (error) config.error_callback?.(error);
                else config.callback(response);
              },
            }),
          },
        },
      };
    };
    withResponse({ error: 'popup_closed' });
    await expect(requestGisToken('id')).rejects.toMatchObject({ code: 'cancelled' });
    withResponse({}, { type: 'popup_closed' });
    await expect(requestGisToken('id')).rejects.toMatchObject({ code: 'cancelled' });
    withResponse({}, { type: 'popup_failed_to_open' });
    await expect(requestGisToken('id')).rejects.toMatchObject({ code: 'popup-blocked' });
    withResponse({ error: 'invalid_client' });
    await expect(requestGisToken('id')).rejects.toMatchObject({ code: 'auth-required' });
    withResponse({ access_token: 't', expires_in: '1800' });
    await expect(requestGisToken('id', 1000)).resolves.toMatchObject({ accessToken: 't', expiresAt: 1000 + 1_800_000 });
  });

  it('genera states aleatorios para el flujo de escritorio', () => {
    expect(createGoogleState()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe('errores de nube', () => {
  it('clasifica los estados HTTP con mensajes en español y sin secretos', () => {
    expect(httpCloudError('googleDrive', 401)).toMatchObject({ code: 'expired', status: 401 });
    expect(httpCloudError('box', 401).message).toContain('Box');
    expect(httpCloudError('googleDrive', 403, 'storageQuotaExceeded')).toMatchObject({ code: 'quota' });
    expect(httpCloudError('googleDrive', 403, 'userRateLimitExceeded')).toMatchObject({ code: 'rate-limit' });
    expect(httpCloudError('googleDrive', 403, 'insufficientFilePermissions')).toMatchObject({ code: 'forbidden' });
    expect(httpCloudError('box', 404)).toMatchObject({ code: 'not-found' });
    expect(httpCloudError('box', 429)).toMatchObject({ code: 'rate-limit' });
    expect(httpCloudError('googleDrive', 503)).toMatchObject({ code: 'http', status: 503 });
    expect(httpCloudError('box', 418)).toMatchObject({ code: 'http', status: 418 });
  });

  it('convierte fallos de red y errores sueltos en CloudError', () => {
    const network = toCloudError(new TypeError('Failed to fetch'), 'box');
    expect(network).toMatchObject({ code: 'network', provider: 'box' });
    expect(network.message).toContain('Box');
    const other = toCloudError(new Error('algo raro'), 'googleDrive');
    expect(other).toMatchObject({ code: 'http' });
    expect(isCloudError(other)).toBe(true);
    const original = new CloudError('not-found', 'no está');
    expect(toCloudError(original)).toBe(original);
    expect(cloudErrorTitle(new CloudError('vault-locked', 'x'))).toBe('Bóveda bloqueada');
    expect(cloudErrorTitle(new CloudError('quota', 'x'))).toBe('Cuota agotada');
    expect(cloudErrorTitle(new CloudError('http', 'x'))).toBe('Error de conexión');
  });
});
