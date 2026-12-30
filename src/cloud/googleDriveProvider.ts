import { cloudCredentials, type CloudCredentialStore, type GoogleTokenRecord } from './cloudCredentials';
import { openDesktopOAuthWindow } from './desktopOAuth';
import { DriveClient, DRIVE_ROOT_ID } from './driveClient';
import { detectCloudRuntime, cloudUnavailableMessage } from './environment';
import { CloudError, toCloudError } from './errors';
import {
  buildGoogleAuthUrl,
  createGoogleState,
  GOOGLE_OAUTH_CALLBACK,
  GOOGLE_REVOKE_ENDPOINT,
  parseGoogleRedirect,
  requestGisToken,
} from './googleAuth';
import { isTokenExpired } from './oauth';
import type { CloudAccount, CloudDownload, CloudDownloadOptions, CloudPage, CloudProvider, CloudRuntime, RemoteFolder } from './types';

export interface GoogleDriveProviderOptions {
  credentials?: CloudCredentialStore;
  runtime?: CloudRuntime;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const GOOGLE_FOLDER_ID_PATTERN = /^[a-zA-Z0-9_-]{10,}$/;

/** Proveedor real de Google Drive: GIS en web, ventana OAuth en Windows, no disponible en el APK. */
export function createGoogleDriveProvider(options: GoogleDriveProviderOptions = {}): CloudProvider {
  const credentials = options.credentials ?? cloudCredentials;
  const fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const now = options.now ?? (() => Date.now());
  const runtime = () => options.runtime ?? detectCloudRuntime();

  const clientFor = (token: string) => new DriveClient({ getToken: async () => token, fetchImpl });

  async function currentToken(): Promise<GoogleTokenRecord> {
    let token: GoogleTokenRecord | null;
    try {
      token = await credentials.getGoogleToken();
    } catch (error) {
      throw toCloudError(error, 'googleDrive');
    }
    if (!token) {
      throw new CloudError('auth-required', 'Conecta tu cuenta de Google Drive en Fuentes o en Ajustes › Nube.', { provider: 'googleDrive' });
    }
    if (isTokenExpired(token.expiresAt, now())) {
      throw new CloudError(
        'expired',
        'El acceso a Google Drive ha caducado. Pulsa «Reconectar» para renovarlo (Google da permisos de una hora).',
        { provider: 'googleDrive' },
      );
    }
    return token;
  }

  async function fetchAccountLabel(accessToken: string): Promise<{ accountLabel: string; email?: string }> {
    const about = await clientFor(accessToken).about();
    const email = about.emailAddress;
    const label = email || about.displayName || 'Cuenta de Google';
    return { accountLabel: label, email };
  }

  async function startConnect(): Promise<CloudAccount> {
    const currentRuntime = runtime();
    if (currentRuntime === 'android') {
      throw new CloudError('unsupported-environment', cloudUnavailableMessage('googleDrive'), { provider: 'googleDrive' });
    }
    let clientId: string | null;
    try {
      clientId = await credentials.getGoogleClientId();
    } catch (error) {
      throw toCloudError(error, 'googleDrive');
    }
    if (!clientId) {
      throw new CloudError('not-configured', 'Google Drive no está configurado. Ve a Ajustes › Nube y guarda tu Client ID.', {
        provider: 'googleDrive',
      });
    }
    let accessToken: string;
    let expiresAt: number;
    let scope: string | undefined;
    let tokenType: string | undefined;
    if (currentRuntime === 'desktop') {
      const state = createGoogleState();
      const result = await openDesktopOAuthWindow('googleDrive', {
        url: buildGoogleAuthUrl(clientId, state),
        redirectPrefix: GOOGLE_OAUTH_CALLBACK,
        title: 'Conectar con Google Drive',
      });
      const parsed = parseGoogleRedirect(result.redirectUrl ?? '', state, now());
      accessToken = parsed.accessToken;
      expiresAt = parsed.expiresAt;
      scope = parsed.scope;
      tokenType = parsed.tokenType;
    } else {
      const token = await requestGisToken(clientId, now());
      accessToken = token.accessToken;
      expiresAt = token.expiresAt;
      scope = token.scope;
      tokenType = token.tokenType;
    }
    const account = await fetchAccountLabel(accessToken);
    try {
      await credentials.saveGoogleToken({
        accessToken,
        expiresAt,
        scope,
        tokenType,
        accountLabel: account.accountLabel,
        email: account.email,
      });
    } catch (error) {
      throw toCloudError(error, 'googleDrive');
    }
    return { provider: 'googleDrive', accountLabel: account.accountLabel, email: account.email };
  }

  const provider: CloudProvider = {
    id: 'googleDrive',
    name: 'Google Drive',
    permissionsUrl: 'https://myaccount.google.com/permissions',

    isAvailable(rt = runtime()): boolean {
      return rt !== 'android';
    },

    unavailableReason(rt = runtime()): string | null {
      return rt === 'android' ? cloudUnavailableMessage('googleDrive') : null;
    },

    async connect(): Promise<CloudAccount> {
      return startConnect();
    },

    /** Google no tiene refresh token en el flujo de token: renovar es volver a conectar. */
    async refresh(): Promise<CloudAccount> {
      return startConnect();
    },

    async getAccount(): Promise<CloudAccount | null> {
      let token: GoogleTokenRecord | null;
      try {
        token = await credentials.getGoogleToken();
      } catch (error) {
        if (error instanceof CloudError && (error.code === 'vault-locked' || error.code === 'vault-unavailable')) return null;
        throw error;
      }
      if (!token) return null;
      return { provider: 'googleDrive', accountLabel: token.accountLabel ?? token.email ?? 'Cuenta de Google', email: token.email };
    },

    async disconnect(disconnectOptions: { revoke?: boolean } = {}): Promise<void> {
      let token: GoogleTokenRecord | null = null;
      try {
        token = await credentials.getGoogleToken();
      } catch {
        token = null;
      }
      if (disconnectOptions.revoke !== false && token?.accessToken) {
        try {
          await fetchImpl(GOOGLE_REVOKE_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token: token.accessToken }).toString(),
          });
        } catch {
          // Revocar es mejor esfuerzo: aunque falle, el token local se borra.
        }
      }
      await credentials.removeGoogleToken();
    },

    async listFolder(folderId: string, listOptions: { pageToken?: string } = {}): Promise<CloudPage> {
      const token = await currentToken();
      return clientFor(token.accessToken).listFolder(folderId || DRIVE_ROOT_ID, listOptions);
    },

    async listFolders(folderId: string): Promise<RemoteFolder[]> {
      const token = await currentToken();
      return clientFor(token.accessToken).listFolders(folderId || DRIVE_ROOT_ID);
    },

    async getFolder(folderId: string): Promise<RemoteFolder> {
      const token = await currentToken();
      return clientFor(token.accessToken).getFolder(folderId || DRIVE_ROOT_ID);
    },

    async downloadFile(fileId: string, downloadOptions: CloudDownloadOptions = {}): Promise<CloudDownload> {
      const token = await currentToken();
      return clientFor(token.accessToken).downloadFile(fileId, downloadOptions);
    },

    folderUrl(folderId: string): string {
      return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId || DRIVE_ROOT_ID)}`;
    },

    fileUrl(fileId: string): string {
      return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
    },

    parseFolderInput(input: string): string | null {
      const value = input.trim();
      if (!value) return null;
      if (value === DRIVE_ROOT_ID) return DRIVE_ROOT_ID;
      const urlMatch = value.match(/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([a-zA-Z0-9_-]+)/i);
      if (urlMatch?.[1]) return urlMatch[1];
      if (/drive\.google\.com/i.test(value)) {
        const idMatch = value.match(/[?&]id=([a-zA-Z0-9_-]+)/i);
        if (idMatch?.[1]) return idMatch[1];
        return null;
      }
      if (GOOGLE_FOLDER_ID_PATTERN.test(value)) return value;
      return null;
    },
  };

  return provider;
}

/** Instancia única de Google Drive usada por la aplicación. */
export const googleDriveProvider: CloudProvider = createGoogleDriveProvider();
