import { CloudError } from './errors';
import { computeExpiresAt, parseRedirectParams, randomState } from './oauth';

/** Endpoints oficiales de Google usados por Pliego. */
export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_GIS_SCRIPT = 'https://accounts.google.com/gsi/client';
/** Solo lectura de Drive: Pliego no modifica ni borra nada en la nube. */
export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
/** Redirección usada en la app de Windows (la ventana OAuth la intercepta). */
export const GOOGLE_OAUTH_CALLBACK = 'https://alefthau.github.io/Oraculo/oauth-callback.html';

/** URL del flujo implícito (solo para la ventana OAuth de la app de Windows). */
export function buildGoogleAuthUrl(clientId: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: GOOGLE_OAUTH_CALLBACK,
    response_type: 'token',
    scope: GOOGLE_SCOPE,
    state,
    include_granted_scopes: 'true',
    prompt: 'select_account',
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export interface GoogleRedirectResult {
  accessToken: string;
  expiresAt: number;
  scope?: string;
  tokenType?: string;
}

/**
 * Interpreta la URL de redirección del flujo implícito. Comprueba el `state`
 * anti-CSRF antes de devolver el token. Lanza CloudError con mensajes claros.
 */
export function parseGoogleRedirect(url: string, expectedState: string, now = Date.now()): GoogleRedirectResult {
  const params = parseRedirectParams(url);
  if (params.error) {
    if (params.error === 'access_denied') {
      throw new CloudError('cancelled', 'Se canceló el inicio de sesión con Google.', { provider: 'googleDrive' });
    }
    throw new CloudError(
      'auth-required',
      `Google rechazó la autorización (${params.error}). Revisa que el Client ID y el origen autorizado sean correctos.`,
      { provider: 'googleDrive' },
    );
  }
  if (!params.state || params.state !== expectedState) {
    throw new CloudError(
      'state-mismatch',
      'La respuesta de Google no coincide con esta solicitud. Vuelve a pulsar «Conectar» para intentarlo de nuevo.',
      { provider: 'googleDrive' },
    );
  }
  if (!params.access_token) {
    throw new CloudError('invalid-response', 'Google no devolvió un token de acceso. Inténtalo de nuevo.', {
      provider: 'googleDrive',
    });
  }
  const expiresIn = Number(params.expires_in ?? '3600');
  return {
    accessToken: params.access_token,
    expiresAt: computeExpiresAt(Number.isFinite(expiresIn) ? expiresIn : 3600, now),
    scope: params.scope,
    tokenType: params.token_type,
  };
}

/** Tipos mínimos de Google Identity Services (Token Model). */
export interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  token_type?: string;
  error?: string;
  error_description?: string;
}

export interface GisTokenClientConfig {
  client_id: string;
  scope: string;
  callback: (response: GisTokenResponse) => void;
  error_callback?: (error: { type?: string; message?: string }) => void;
  ux_mode?: 'popup' | 'redirect';
  prompt?: string;
}

export interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GisOAuth2 {
  initTokenClient: (config: GisTokenClientConfig) => GisTokenClient;
}

interface GoogleGlobal {
  accounts?: { oauth2?: GisOAuth2 };
}

declare global {
  interface Window {
    google?: GoogleGlobal;
  }
}

let gisLoadPromise: Promise<void> | null = null;

/** Carga el script de Google Identity Services una sola vez, al pulsar «Conectar». */
export function loadGisScript(timeoutMs = 15_000): Promise<void> {
  if (typeof window !== 'undefined' && window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisLoadPromise) return gisLoadPromise;
  gisLoadPromise = new Promise<void>((resolve, reject) => {
    if (typeof document === 'undefined') {
      reject(new CloudError('unsupported-environment', 'No se puede cargar Google Identity Services en este entorno.', { provider: 'googleDrive' }));
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>('script[data-pliego-gis="true"]');
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (error) {
        // Si el script no cargó (red caída, bloqueo), se quita para que el
        // siguiente intento lo vuelva a pedir en vez de esperar a un «load»
        // que ya nunca llegará.
        script.remove();
        gisLoadPromise = null;
        reject(error);
      } else {
        resolve();
      }
    };
    const timer = window.setTimeout(() => {
      finish(
        new CloudError(
          'network',
          'No se pudo cargar el inicio de sesión de Google (accounts.google.com). Comprueba tu conexión e inténtalo de nuevo.',
          { provider: 'googleDrive' },
        ),
      );
    }, timeoutMs);
    const script = existing ?? document.createElement('script');
    if (!existing) {
      script.src = GOOGLE_GIS_SCRIPT;
      script.async = true;
      script.defer = true;
      script.dataset.pliegoGis = 'true';
      document.head.appendChild(script);
    }
    script.addEventListener('load', () => {
      if (window.google?.accounts?.oauth2) finish();
      else finish(new CloudError('invalid-response', 'Google cargó el script pero no ofreció el inicio de sesión. Inténtalo de nuevo.', { provider: 'googleDrive' }));
    });
    script.addEventListener('error', () => {
      finish(
        new CloudError(
          'network',
          'No se pudo cargar el inicio de sesión de Google (accounts.google.com). Comprueba tu conexión e inténtalo de nuevo.',
          { provider: 'googleDrive' },
        ),
      );
    });
  });
  return gisLoadPromise;
}

/** Solo para pruebas: olvida la carga previa del script. */
export function resetGisLoaderForTests(): void {
  gisLoadPromise = null;
}

export interface GisTokenResult {
  accessToken: string;
  expiresAt: number;
  scope?: string;
  tokenType?: string;
}

/**
 * Pide un token a Google con el modelo de token de GIS (ventana emergente
 * oficial). El script se carga en el momento de pulsar «Conectar».
 */
export async function requestGisToken(clientId: string, now = Date.now()): Promise<GisTokenResult> {
  await loadGisScript();
  const oauth2 = typeof window !== 'undefined' ? window.google?.accounts?.oauth2 : undefined;
  if (!oauth2) {
    throw new CloudError('invalid-response', 'Google Identity Services no está disponible. Recarga la página e inténtalo de nuevo.', {
      provider: 'googleDrive',
    });
  }
  return new Promise<GisTokenResult>((resolve, reject) => {
    let done = false;
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_SCOPE,
      callback: (response) => {
        if (done) return;
        done = true;
        if (response.error) {
          if (response.error === 'access_denied' || response.error === 'popup_closed') {
            reject(new CloudError('cancelled', 'Se cerró la ventana de inicio de sesión de Google sin dar permiso.', { provider: 'googleDrive' }));
          } else {
            reject(
              new CloudError(
                'auth-required',
                `Google rechazó la autorización (${response.error}). Revisa el Client ID, el origen autorizado y que tu correo esté en los usuarios de prueba.`,
                { provider: 'googleDrive' },
              ),
            );
          }
          return;
        }
        if (!response.access_token) {
          reject(new CloudError('invalid-response', 'Google no devolvió un token de acceso. Inténtalo de nuevo.', { provider: 'googleDrive' }));
          return;
        }
        const expiresIn = Number(response.expires_in ?? '3600');
        resolve({
          accessToken: response.access_token,
          expiresAt: computeExpiresAt(Number.isFinite(expiresIn) ? expiresIn : 3600, now),
          scope: response.scope,
          tokenType: response.token_type,
        });
      },
      error_callback: (error) => {
        if (done) return;
        done = true;
        const type = error.type ?? '';
        if (type === 'popup_closed') {
          reject(new CloudError('cancelled', 'Se cerró la ventana de inicio de sesión de Google sin dar permiso.', { provider: 'googleDrive' }));
        } else if (type === 'popup_failed_to_open') {
          reject(
            new CloudError(
              'popup-blocked',
              'El navegador bloqueó la ventana de inicio de sesión de Google. Permite las ventanas emergentes para este sitio e inténtalo de nuevo.',
              { provider: 'googleDrive' },
            ),
          );
        } else {
          reject(
            new CloudError(
              'auth-required',
              'Google no pudo iniciar sesión. Revisa que el Client ID sea de tipo «Aplicación web» y que este origen esté autorizado.',
              { provider: 'googleDrive' },
            ),
          );
        }
      },
    });
    client.requestAccessToken({ prompt: '' });
  });
}

/** `state` aleatorio para el flujo de la app de Windows. */
export function createGoogleState(): string {
  return randomState(32);
}
