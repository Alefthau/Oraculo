import { beforeEach, describe, expect, it } from 'vitest';
import { SecretVaultError, WebCryptoSecretVault } from '@/services/security/secretVault';
import { clearAllData, getAll, STORES } from '@/storage/db';
import {
  CLOUD_SECRET_KEYS,
  CloudCredentialStore,
  mapVaultError,
  type GoogleTokenRecord,
} from './cloudCredentials';
import { CloudError } from './errors';

const PASSWORD = 'nube-segura-2026';

beforeEach(async () => {
  await clearAllData();
});

describe('CloudCredentialStore (bóveda cifrada)', () => {
  it('guarda el Client ID de Google cifrado y lo recupera al desbloquear', async () => {
    const vault = new WebCryptoSecretVault();
    const store = new CloudCredentialStore(vault);
    expect(await store.hasAnyStored()).toBe(false);
    await store.saveGoogleClientId('  123.apps.googleusercontent.com  ', PASSWORD);
    expect(vault.isUnlocked()).toBe(true);
    expect(await store.getGoogleClientId()).toBe('123.apps.googleusercontent.com');
    expect(await store.hasAnyStored()).toBe(true);
    // En IndexedDB no queda el valor en claro.
    const rows = await getAll<{ id: string; value?: string }>(STORES.secrets);
    expect(JSON.stringify(rows)).not.toContain('123.apps.googleusercontent.com');
  });

  it('al recargar la bóveda queda bloqueada y pide desbloquearla', async () => {
    const first = new WebCryptoSecretVault();
    await new CloudCredentialStore(first).saveGoogleClientId('123.apps.googleusercontent.com', PASSWORD);
    await new CloudCredentialStore(first).saveGoogleToken({ accessToken: 'ya29.cifrado', expiresAt: 9_999_999_999_999 });
    const reloaded = new WebCryptoSecretVault();
    const store = new CloudCredentialStore(reloaded);
    expect(await store.status(CLOUD_SECRET_KEYS.googleClientId)).toBe('locked');
    await expect(store.getGoogleClientId()).rejects.toMatchObject({ code: 'vault-locked' });
    await expect(store.getGoogleToken()).rejects.toMatchObject({ code: 'vault-locked' });
    await expect(reloaded.unlock('contraseña-incorrecta')).rejects.toMatchObject({ code: 'wrong-password' });
    await reloaded.unlock(PASSWORD);
    expect(await store.getGoogleClientId()).toBe('123.apps.googleusercontent.com');
  });

  it('guarda y lee el token de Google con su caducidad y cuenta', async () => {
    const store = new CloudCredentialStore(new WebCryptoSecretVault());
    const token: GoogleTokenRecord = {
      accessToken: 'ya29.secreto',
      expiresAt: 1_700_003_600_000,
      scope: 'https://www.googleapis.com/auth/drive.readonly',
      tokenType: 'Bearer',
      accountLabel: 'ana@example.com',
      email: 'ana@example.com',
    };
    await store.saveGoogleToken(token, PASSWORD);
    await expect(store.getGoogleToken()).resolves.toEqual(token);
    const rows = await getAll<{ id: string; value?: string }>(STORES.secrets);
    expect(JSON.stringify(rows)).not.toContain('ya29.secreto');
    await store.removeGoogleToken();
    await expect(store.getGoogleToken()).resolves.toBeNull();
  });

  it('guarda las credenciales de Box, su token y la autorización pendiente', async () => {
    const store = new CloudCredentialStore(new WebCryptoSecretVault());
    await expect(store.getBoxAppCredentials()).resolves.toBeNull();
    await expect(store.saveBoxAppCredentials({ clientId: '  ', clientSecret: 'x' }, PASSWORD)).rejects.toMatchObject({
      code: 'not-configured',
    });
    await store.saveBoxAppCredentials({ clientId: 'box-id', clientSecret: 'box-secret' }, PASSWORD);
    await expect(store.getBoxAppCredentials()).resolves.toEqual({ clientId: 'box-id', clientSecret: 'box-secret' });
    await store.saveBoxToken({ accessToken: 'a', refreshToken: 'r', expiresAt: 123, accountLabel: 'ana@example.com' });
    await expect(store.getBoxToken()).resolves.toEqual({
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: 123,
      accountLabel: 'ana@example.com',
    });
    await store.saveBoxOAuthPending({ state: 's', verifier: 'v', redirectUri: 'https://x.test/', createdAt: 99 });
    await expect(store.getBoxOAuthPending()).resolves.toEqual({
      state: 's',
      verifier: 'v',
      redirectUri: 'https://x.test/',
      createdAt: 99,
    });
    await store.removeBoxOAuthPending();
    await expect(store.getBoxOAuthPending()).resolves.toBeNull();
    await store.removeBoxToken();
    await expect(store.getBoxToken()).resolves.toBeNull();
  });

  it('rechaza Client ID vacío y datos corruptos en la bóveda', async () => {
    const store = new CloudCredentialStore(new WebCryptoSecretVault());
    await expect(store.saveGoogleClientId('   ', PASSWORD)).rejects.toMatchObject({ code: 'not-configured' });
    await store.saveText(CLOUD_SECRET_KEYS.googleToken, 'esto-no-es-json', PASSWORD);
    await expect(store.getGoogleToken()).rejects.toMatchObject({ code: 'invalid-response' });
    await store.saveText(CLOUD_SECRET_KEYS.boxToken, '{roto', PASSWORD);
    await expect(store.getBoxToken()).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('traduce los errores de la bóveda y propaga los demás', () => {
    expect(mapVaultError(new SecretVaultError('locked', 'x'))).toMatchObject({ code: 'vault-locked' });
    expect(mapVaultError(new SecretVaultError('unavailable', 'x'))).toMatchObject({ code: 'vault-unavailable' });
    const other = new Error('otro');
    expect(mapVaultError(other)).toBe(other);
    expect(mapVaultError(new SecretVaultError('wrong-password', 'x'))).toBeInstanceOf(SecretVaultError);
  });

  it('se comporta con elegancia si la bóveda no está disponible', async () => {
    const unavailableVault = {
      isAvailable: () => false,
      isUnlocked: () => false,
      status: async () => 'none',
    } as unknown as WebCryptoSecretVault;
    const store = new CloudCredentialStore(unavailableVault);
    expect(store.isAvailable()).toBe(false);
    expect(await store.status(CLOUD_SECRET_KEYS.googleClientId)).toBe('unavailable');
    expect(await store.hasAnyStored()).toBe(false);
    await expect(store.getGoogleClientId()).resolves.toBeNull();
    await expect(store.readText(CLOUD_SECRET_KEYS.googleToken)).rejects.toBeInstanceOf(CloudError);
    await expect(store.readText(CLOUD_SECRET_KEYS.googleToken)).rejects.toMatchObject({ code: 'vault-unavailable' });
    await expect(store.saveGoogleClientId('abc')).rejects.toMatchObject({ code: 'vault-unavailable' });
    await expect(store.remove(CLOUD_SECRET_KEYS.googleToken)).resolves.toBeUndefined();
  });
});
