import { BoxClient, BOX_ROOT_ID } from './boxClient';
import {
  buildBoxAuthorizeUrl,
  exchangeBoxCode,
  refreshBoxToken,
  revokeBoxToken,
  type BoxTokenRecord,
} from './boxAuth';
import { cloudCredentials, type BoxOAuthPending, type CloudCredentialStore } from './cloudCredentials';
import { openDesktopOAuthWindow } from './desktopOAuth';
import { cloudUnavailableMessage, detectCloudRuntime } from './environment';
import { CloudError, toCloudError } from './errors';
import { createPkcePair, isTokenExpired, parseRedirectParams, randomState } from './oauth';
import type { CloudAccount, CloudDownload, CloudDownloadOptions, CloudPage, CloudProvider, CloudRuntime, RemoteFolder } from './types';

/** Redirección usada en la app de Windows (la ventana OAuth la intercepta). */
export const BOX_OAUTH_CALLBACK = 'https://alefthau.github.io/Oraculo/oauth-callback.html';

/** Antigüedad máxima de una autorización pendiente de Box (10 minutos). */
const BOX_PENDING_MAX_AGE_MS = 10 * 60 * 1000;
const BOX_FOLDER_ID_PATTERN = /^\d+$/;

export interface BoxProviderOptions {
  credentials?: CloudCredentialStore;
  runtime?: CloudRuntime;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** Navegación a la página de autorización de Box (inyectable en pruebas). */
  navigate?: (url: string) => void;
  /** URI de redirección en web; por defecto, la página actual (https://alefthau.github.io/Oraculo/). */
  webRedirectUri?: () => string;
}

export interface BoxCallbackParams {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
}

export interface BoxWebConnectResult {
  account: CloudAccount;
  token: BoxTokenRecord;
}

/** ¿Se puede completar en este entorno la vuelta de Box? (web y Windows). */
export function isBoxWebConnectAvailable(runtime: CloudRuntime = detectCloudRuntime()): boolean {
  return runtime !== 'android';
}

export function defaultBoxWebRedirectUri(): string {
  if (typeof window === 'undefined' || !window.location) return 'https://alefthau.github.io/Oraculo/';
  return `${window.location.origin}${window.location.pathname}`;
}

/**
 * Canjea el código de la vuelta de Box (web) por tokens. Comprueba el `state`
 * contra la autorización pendiente guardada cifrada en la bóveda y necesita la
 * bóveda desbloqueada (el verificador PKCE vive cifrado).
 */
export async function completeBoxWebConnect(
  callback: BoxCallbackParams,
  options: { credentials?: CloudCredentialStore; fetchImpl?: typeof fetch; now?: () => number } = {},
): Promise<BoxWebConnectResult> {
  const credentials = options.credentials ?? cloudCredentials;
  const fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const now = options.now ?? (() => Date.now());
  if (callback.error) {
    if (callback.error === 'access_denied') {
      throw new CloudError('cancelled', 'Se canceló el inicio de sesión con Box.', { provider: 'box' });
    }
    throw new CloudError('auth-required', `Box rechazó la autorización (${callback.error}). Inténtalo de nuevo.`, { provider: 'box' });
  }
  if (!callback.code || !callback.state) {
    throw new CloudError('invalid-response', 'Box no devolvió el código de autorización. Inténtalo de nuevo.', { provider: 'box' });
  }
  let pending: BoxOAuthPending | null;
  try {
    pending = await credentials.getBoxOAuthPending();
  } catch (error) {
    throw toCloudError(error, 'box');
  }
  if (!pending) {
    throw new CloudError(
      'state-mismatch',
      'No hay ninguna autorización de Box pendiente en este dispositivo. Pulsa «Conectar» para iniciarla de nuevo.',
      { provider: 'box' },
    );
  }
  if (now() - pending.createdAt > BOX_PENDING_MAX_AGE_MS) {
    await credentials.removeBoxOAuthPending();
    throw new CloudError('expired', 'La autorización de Box tardó demasiado. Pulsa «Conectar» para intentarlo de nuevo.', { provider: 'box' });
  }
  if (callback.state !== pending.state) {
    throw new CloudError(
      'state-mismatch',
      'La respuesta de Box no coincide con esta solicitud. Pulsa «Conectar» para intentarlo de nuevo.',
      { provider: 'box' },
    );
  }
  let app: { clientId: string; clientSecret: string } | null;
  try {
    app = await credentials.getBoxAppCredentials();
  } catch (error) {
    throw toCloudError(error, 'box');
  }
  if (!app) {
    throw new CloudError('not-configured', 'Box no está configurado. Ve a Ajustes › Nube y guarda tu Client ID y Client Secret.', { provider: 'box' });
  }
  const token = await exchangeBoxCode(
    {
      clientId: app.clientId,
      clientSecret: app.clientSecret,
      code: callback.code,
      codeVerifier: pending.verifier,
      redirectUri: pending.redirectUri,
    },
    fetchImpl,
    now(),
  );
  const client = new BoxClient({ getToken: async () => token.accessToken, fetchImpl });
  const me = await client.me();
  const accountLabel = me.login || me.name || 'Cuenta de Box';
  token.accountLabel = accountLabel;
  await credentials.removeBoxOAuthPending();
  try {
    await credentials.saveBoxToken(token);
  } catch (error) {
    throw toCloudError(error, 'box');
  }
  return { account: { provider: 'box', accountLabel, email: me.login }, token };
}

/** Proveedor real de Box: Authorization Code + PKCE, refresh automático, no disponible en el APK. */
export function createBoxProvider(options: BoxProviderOptions = {}): CloudProvider {
  const credentials = options.credentials ?? cloudCredentials;
  const fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const runtime = () => options.runtime ?? detectCloudRuntime();
  const navigate = options.navigate ?? ((url: string) => window.location.assign(url));
  const webRedirectUri = options.webRedirectUri ?? defaultBoxWebRedirectUri;
  let refreshInFlight: Promise<BoxTokenRecord> | null = null;

  async function requireApp(): Promise<{ clientId: string; clientSecret: string }> {
    let app: { clientId: string; clientSecret: string } | null;
    try {
      app = await credentials.getBoxAppCredentials();
    } catch (error) {
      throw toCloudError(error, 'box');
    }
    if (!app) {
      throw new CloudError('not-configured', 'Box no está configurado. Ve a Ajustes › Nube y guarda tu Client ID y Client Secret.', { provider: 'box' });
    }
    return app;
  }

  async function readToken(): Promise<BoxTokenRecord | null> {
    try {
      return await credentials.getBoxToken();
    } catch (error) {
      throw toCloudError(error, 'box');
    }
  }

  async function refreshToken(): Promise<BoxTokenRecord> {
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = (async () => {
      const app = await requireApp();
      const token = await readToken();
      if (!token) {
        throw new CloudError('auth-required', 'Conecta tu cuenta de Box en Fuentes o en Ajustes › Nube.', { provider: 'box' });
      }
      if (!token.refreshToken) {
        throw new CloudError('expired', 'La sesión de Box ha caducado. Pulsa «Reconectar» para volver a iniciar sesión.', { provider: 'box' });
      }
      let fresh: BoxTokenRecord;
      try {
        fresh = await refreshBoxToken({ clientId: app.clientId, clientSecret: app.clientSecret, refreshToken: token.refreshToken }, fetchImpl, now());
      } catch (error) {
        if (error instanceof CloudError && error.code === 'expired') {
          // El refresh token ya no sirve: se borra para no aparentar una conexión viva.
          await credentials.removeBoxToken();
        }
        throw error;
      }
      fresh.accountLabel = token.accountLabel;
      try {
        await credentials.saveBoxToken(fresh);
      } catch (error) {
        throw toCloudError(error, 'box');
      }
      return fresh;
    })();
    try {
      return await refreshInFlight;
    } finally {
      refreshInFlight = null;
    }
  }

  async function accessToken(): Promise<string> {
    const token = await readToken();
    if (!token) {
      throw new CloudError('auth-required', 'Conecta tu cuenta de Box en Fuentes o en Ajustes › Nube.', { provider: 'box' });
    }
    if (isTokenExpired(token.expiresAt, now())) {
      const fresh = await refreshToken();
      return fresh.accessToken;
    }
    return token.accessToken;
  }

  /** Ejecuta una llamada a Box; si el token caducó (401), renueva una vez y reintenta. */
  async function withRefresh<T>(operation: (token: string) => Promise<T>): Promise<T> {
    const token = await accessToken();
    try {
      return await operation(token);
    } catch (error) {
      if (error instanceof CloudError && error.code === 'expired') {
        const fresh = await refreshToken();
        return operation(fresh.accessToken);
      }
      throw error;
    }
  }

  async function connectDesktop(): Promise<CloudAccount> {
    const app = await requireApp();
    const pkce = await createPkcePair();
    const state = randomState(32);
    const redirectUri = BOX_OAUTH_CALLBACK;
    const pending: BoxOAuthPending = { state, verifier: pkce.verifier, redirectUri, createdAt: now() };
    try {
      await credentials.saveBoxOAuthPending(pending);
    } catch (error) {
      throw toCloudError(error, 'box');
    }
    const url = buildBoxAuthorizeUrl({ clientId: app.clientId, redirectUri, state, codeChallenge: pkce.challenge });
    const result = await openDesktopOAuthWindow('box', { url, redirectPrefix: redirectUri, title: 'Conectar con Box' });
    const params = parseRedirectParams(result.redirectUrl ?? '');
    const completed = await completeBoxWebConnect(
      { code: params.code, state: params.state, error: params.error, errorDescription: params.error_description },
      { credentials, fetchImpl, now },
    );
    return completed.account;
  }

  const provider: CloudProvider = {
    id: 'box',
    name: 'Box',
    permissionsUrl: 'https://app.box.com/account',

    isAvailable(rt = runtime()): boolean {
      return rt !== 'android';
    },

    unavailableReason(rt = runtime()): string | null {
      return rt === 'android' ? cloudUnavailableMessage('box') : null;
    },

    async connect(): Promise<CloudAccount> {
      const currentRuntime = runtime();
      if (currentRuntime === 'android') {
        throw new CloudError('unsupported-environment', cloudUnavailableMessage('box'), { provider: 'box' });
      }
      if (currentRuntime === 'desktop') {
        return connectDesktop();
      }
      const app = await requireApp();
      const pkce = await createPkcePair();
      const state = randomState(32);
      const redirectUri = webRedirectUri();
      const pending: BoxOAuthPending = { state, verifier: pkce.verifier, redirectUri, createdAt: now() };
      try {
        await credentials.saveBoxOAuthPending(pending);
      } catch (error) {
        throw toCloudError(error, 'box');
      }
      const url = buildBoxAuthorizeUrl({ clientId: app.clientId, redirectUri, state, codeChallenge: pkce.challenge });
      navigate(url);
      // La página se va a Box; la promesa no se resuelve porque el resultado llega al volver.
      return new Promise<CloudAccount>(() => {});
    },

    async refresh(): Promise<CloudAccount> {
      const token = await refreshToken();
      return { provider: 'box', accountLabel: token.accountLabel ?? 'Cuenta de Box' };
    },

    async getAccount(): Promise<CloudAccount | null> {
      let token: BoxTokenRecord | null;
      try {
        token = await readToken();
      } catch (error) {
        if (error instanceof CloudError && (error.code === 'vault-locked' || error.code === 'vault-unavailable')) return null;
        throw error;
      }
      if (!token) return null;
      return { provider: 'box', accountLabel: token.accountLabel ?? 'Cuenta de Box' };
    },

    async disconnect(disconnectOptions: { revoke?: boolean } = {}): Promise<void> {
      let token: BoxTokenRecord | null = null;
      try {
        token = await credentials.getBoxToken();
      } catch {
        token = null;
      }
      if (disconnectOptions.revoke !== false && token) {
        try {
          const app = await credentials.getBoxAppCredentials();
          if (app) {
            if (token.accessToken) await revokeBoxToken({ clientId: app.clientId, clientSecret: app.clientSecret, token: token.accessToken }, fetchImpl);
            if (token.refreshToken) await revokeBoxToken({ clientId: app.clientId, clientSecret: app.clientSecret, token: token.refreshToken }, fetchImpl);
          }
        } catch {
          // Revocar es mejor esfuerzo: aunque falle, los tokens locales se borran.
        }
      }
      await credentials.removeBoxToken();
      try {
        await credentials.removeBoxOAuthPending();
      } catch {
        // Si la bóveda está bloqueada, la autorización pendiente caduca sola a los 10 minutos.
      }
    },

    async listFolder(folderId: string, listOptions: { pageToken?: string } = {}): Promise<CloudPage> {
      return withRefresh((token) => new BoxClient({ getToken: async () => token, fetchImpl }).listFolder(folderId || BOX_ROOT_ID, listOptions));
    },

    async listFolders(folderId: string): Promise<RemoteFolder[]> {
      return withRefresh((token) => new BoxClient({ getToken: async () => token, fetchImpl }).listFolders(folderId || BOX_ROOT_ID));
    },

    async getFolder(folderId: string): Promise<RemoteFolder> {
      return withRefresh((token) => new BoxClient({ getToken: async () => token, fetchImpl }).getFolder(folderId || BOX_ROOT_ID));
    },

    async downloadFile(fileId: string, downloadOptions: CloudDownloadOptions = {}): Promise<CloudDownload> {
      return withRefresh((token) => new BoxClient({ getToken: async () => token, fetchImpl }).downloadFile(fileId, downloadOptions));
    },

    folderUrl(folderId: string): string {
      return `https://app.box.com/folder/${encodeURIComponent(folderId || BOX_ROOT_ID)}`;
    },

    fileUrl(fileId: string): string {
      return `https://app.box.com/file/${encodeURIComponent(fileId)}`;
    },

    parseFolderInput(input: string): string | null {
      const value = input.trim();
      if (!value) return null;
      const urlMatch = value.match(/box\.com\/folder\/(\d+)/i);
      if (urlMatch?.[1]) return urlMatch[1];
      if (/box\.com/i.test(value)) return null;
      if (BOX_FOLDER_ID_PATTERN.test(value)) return value;
      return null;
    },
  };

  return provider;
}

/** Instancia única de Box usada por la aplicación. */
export const boxProvider: CloudProvider = createBoxProvider();

/** Vuelta de Box (web): parámetros capturados al arrancar la app tras la redirección. */
let pendingBoxCallback: BoxCallbackParams | null = null;

export function setPendingBoxCallback(params: BoxCallbackParams | null): void {
  pendingBoxCallback = params;
}

export function getPendingBoxCallback(): BoxCallbackParams | null {
  return pendingBoxCallback;
}

export function clearPendingBoxCallback(): void {
  pendingBoxCallback = null;
}

/**
 * Lee `code`/`state`/`error` de la URL al arrancar la app (vuelta de Box en
 * web) y limpia la query para que la URL quede pulcra.
 */
export function captureBoxCallbackFromLocation(): BoxCallbackParams | null {
  if (typeof window === 'undefined' || !window.location) return null;
  const search = window.location.search;
  if (!search) return null;
  const params = new URLSearchParams(search);
  const code = params.get('code') ?? undefined;
  const state = params.get('state') ?? undefined;
  const error = params.get('error') ?? undefined;
  if (!code && !error) return null;
  const callback: BoxCallbackParams = { code, state, error, errorDescription: params.get('error_description') ?? undefined };
  pendingBoxCallback = callback;
  try {
    const clean = `${window.location.pathname}#/sources`;
    window.history.replaceState(null, '', clean);
  } catch {
    // Si el historial no se puede tocar, la URL queda con la query; no impide completar.
  }
  return callback;
}
