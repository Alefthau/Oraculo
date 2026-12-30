import { SecretVaultError, secretVault, type SecretStatus, type SecretVault } from '@/services/security/secretVault';
import type { BoxTokenRecord } from './boxAuth';
import { CloudError } from './errors';

/**
 * Credenciales y tokens de Google Drive y Box, siempre cifrados en la bóveda
 * de Pliego (`secretVault`, AES-GCM con contraseña). Nunca se guardan en claro
 * ni en el código: cada usuario registra su propia app y pega sus datos en
 * Ajustes › Nube.
 */
export const CLOUD_SECRET_KEYS = {
  googleClientId: 'cloud:google:client-id',
  googleToken: 'cloud:google:token',
  boxClientId: 'cloud:box:client-id',
  boxClientSecret: 'cloud:box:client-secret',
  boxToken: 'cloud:box:token',
  boxOAuthPending: 'cloud:box:oauth-pending',
} as const;

export type CloudSecretKey = (typeof CLOUD_SECRET_KEYS)[keyof typeof CLOUD_SECRET_KEYS];

export interface GoogleTokenRecord {
  accessToken: string;
  expiresAt: number;
  scope?: string;
  tokenType?: string;
  accountLabel?: string;
  email?: string;
}

export interface BoxOAuthPending {
  state: string;
  verifier: string;
  redirectUri: string;
  createdAt: number;
}

export interface BoxAppCredentials {
  clientId: string;
  clientSecret: string;
}

/** Traduce los errores de la bóveda a errores de nube con mensaje claro. */
export function mapVaultError(error: unknown): unknown {
  if (error instanceof SecretVaultError) {
    if (error.code === 'locked') {
      return new CloudError('vault-locked', 'La bóveda de Pliego está bloqueada. Desbloquéala en Ajustes › Nube para usar la nube.', {
        cause: error,
      });
    }
    if (error.code === 'unavailable') {
      return new CloudError(
        'vault-unavailable',
        'Este navegador no ofrece el almacén cifrado que Pliego necesita (Web Crypto e IndexedDB en HTTPS o localhost).',
        { cause: error },
      );
    }
  }
  return error;
}

function parseJsonRecord<T>(text: string | null, what: string): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new CloudError('invalid-response', `No se pudo leer ${what} guardado en la bóveda. Vuelve a conectar la cuenta.`, {
      cause: error,
    });
  }
}

/** Acceso a los secretos de nube sobre una bóveda concreta (inyectable en pruebas). */
export class CloudCredentialStore {
  private readonly vault: SecretVault;

  constructor(vault: SecretVault = secretVault) {
    this.vault = vault;
  }

  isAvailable(): boolean {
    return this.vault.isAvailable();
  }

  isUnlocked(): boolean {
    return this.vault.isUnlocked();
  }

  async status(key: CloudSecretKey): Promise<SecretStatus | 'unavailable'> {
    if (!this.vault.isAvailable()) return 'unavailable';
    return this.vault.status(key);
  }

  /** True si hay algún secreto de nube guardado (aunque la bóveda esté bloqueada). */
  async hasAnyStored(): Promise<boolean> {
    if (!this.vault.isAvailable()) return false;
    for (const key of Object.values(CLOUD_SECRET_KEYS)) {
      const status = await this.vault.status(key);
      if (status !== 'none') return true;
    }
    return false;
  }

  async readText(key: CloudSecretKey): Promise<string | null> {
    if (!this.vault.isAvailable()) {
      throw new CloudError('vault-unavailable', 'Este navegador no ofrece el almacén cifrado que Pliego necesita (Web Crypto e IndexedDB en HTTPS o localhost).');
    }
    try {
      return await this.vault.read(key);
    } catch (error) {
      throw mapVaultError(error);
    }
  }

  async saveText(key: CloudSecretKey, value: string, password?: string): Promise<SecretStatus> {
    if (!this.vault.isAvailable()) {
      throw new CloudError('vault-unavailable', 'Este navegador no ofrece el almacén cifrado que Pliego necesita (Web Crypto e IndexedDB en HTTPS o localhost).');
    }
    try {
      return await this.vault.save(key, value, password ? { remember: true, password } : { remember: true });
    } catch (error) {
      throw mapVaultError(error);
    }
  }

  async remove(key: CloudSecretKey): Promise<void> {
    if (!this.vault.isAvailable()) return;
    await this.vault.remove(key);
  }

  // --- Google -------------------------------------------------------------

  async getGoogleClientId(): Promise<string | null> {
    const status = await this.status(CLOUD_SECRET_KEYS.googleClientId);
    if (status === 'none' || status === 'unavailable') return null;
    const value = await this.readText(CLOUD_SECRET_KEYS.googleClientId);
    return value?.trim() || null;
  }

  async saveGoogleClientId(clientId: string, password?: string): Promise<void> {
    const clean = clientId.trim();
    if (!clean) {
      throw new CloudError('not-configured', 'Escribe el Client ID de Google antes de guardar.');
    }
    await this.saveText(CLOUD_SECRET_KEYS.googleClientId, clean, password);
  }

  async getGoogleToken(): Promise<GoogleTokenRecord | null> {
    const status = await this.status(CLOUD_SECRET_KEYS.googleToken);
    if (status === 'none' || status === 'unavailable') return null;
    const text = await this.readText(CLOUD_SECRET_KEYS.googleToken);
    return parseJsonRecord<GoogleTokenRecord>(text, 'el acceso de Google Drive');
  }

  async saveGoogleToken(token: GoogleTokenRecord, password?: string): Promise<void> {
    await this.saveText(CLOUD_SECRET_KEYS.googleToken, JSON.stringify(token), password);
  }

  async removeGoogleToken(): Promise<void> {
    await this.remove(CLOUD_SECRET_KEYS.googleToken);
  }

  // --- Box ----------------------------------------------------------------

  async getBoxAppCredentials(): Promise<BoxAppCredentials | null> {
    const clientIdStatus = await this.status(CLOUD_SECRET_KEYS.boxClientId);
    if (clientIdStatus === 'none' || clientIdStatus === 'unavailable') return null;
    const clientId = (await this.readText(CLOUD_SECRET_KEYS.boxClientId))?.trim();
    const clientSecret = (await this.readText(CLOUD_SECRET_KEYS.boxClientSecret))?.trim();
    if (!clientId || !clientSecret) return null;
    return { clientId, clientSecret };
  }

  async saveBoxAppCredentials(credentials: BoxAppCredentials, password?: string): Promise<void> {
    const clientId = credentials.clientId.trim();
    const clientSecret = credentials.clientSecret.trim();
    if (!clientId || !clientSecret) {
      throw new CloudError('not-configured', 'Escribe el Client ID y el Client Secret de Box antes de guardar.');
    }
    await this.saveText(CLOUD_SECRET_KEYS.boxClientId, clientId, password);
    await this.saveText(CLOUD_SECRET_KEYS.boxClientSecret, clientSecret, password);
  }

  async getBoxToken(): Promise<BoxTokenRecord | null> {
    const status = await this.status(CLOUD_SECRET_KEYS.boxToken);
    if (status === 'none' || status === 'unavailable') return null;
    const text = await this.readText(CLOUD_SECRET_KEYS.boxToken);
    return parseJsonRecord<BoxTokenRecord>(text, 'el acceso de Box');
  }

  async saveBoxToken(token: BoxTokenRecord, password?: string): Promise<void> {
    await this.saveText(CLOUD_SECRET_KEYS.boxToken, JSON.stringify(token), password);
  }

  async removeBoxToken(): Promise<void> {
    await this.remove(CLOUD_SECRET_KEYS.boxToken);
  }

  async getBoxOAuthPending(): Promise<BoxOAuthPending | null> {
    const status = await this.status(CLOUD_SECRET_KEYS.boxOAuthPending);
    if (status === 'none' || status === 'unavailable') return null;
    const text = await this.readText(CLOUD_SECRET_KEYS.boxOAuthPending);
    return parseJsonRecord<BoxOAuthPending>(text, 'la autorización pendiente de Box');
  }

  async saveBoxOAuthPending(pending: BoxOAuthPending, password?: string): Promise<void> {
    await this.saveText(CLOUD_SECRET_KEYS.boxOAuthPending, JSON.stringify(pending), password);
  }

  async removeBoxOAuthPending(): Promise<void> {
    await this.remove(CLOUD_SECRET_KEYS.boxOAuthPending);
  }
}

/** Instancia única usada por los proveedores. */
export const cloudCredentials = new CloudCredentialStore();
