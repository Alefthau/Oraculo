import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebCryptoSecretVault } from '@/services/security/secretVault';
import { clearAllData } from '@/storage/db';
import { completeBoxWebConnect, createBoxProvider } from './boxProvider';
import { BoxOAuthPending, CloudCredentialStore, type BoxAppCredentials, type GoogleTokenRecord } from './cloudCredentials';
import { createGoogleDriveProvider } from './googleDriveProvider';
import { resetGisLoaderForTests } from './googleAuth';
import { buildBoxAuthorizeUrl } from './boxAuth';

const PASSWORD = 'nube-segura-2026';

function memoryCredentials() {
  const data = new Map<string, string>();
  const read = (key: string) => data.get(key) ?? null;
  const store = {
    data,
    isAvailable: () => true,
    isUnlocked: () => true,
    async status(key: string) {
      return data.has(key) ? 'unlocked' : 'none';
    },
    async readText(key: string) {
      return read(key);
    },
    async saveText(key: string, value: string) {
      data.set(key, value);
      return 'unlocked';
    },
    async remove(key: string) {
      data.delete(key);
    },
    async getGoogleClientId() {
      return read('googleClientId')?.trim() || null;
    },
    async saveGoogleClientId(value: string) {
      data.set('googleClientId', value.trim());
    },
    async getGoogleToken(): Promise<GoogleTokenRecord | null> {
      const text = read('googleToken');
      return text ? (JSON.parse(text) as GoogleTokenRecord) : null;
    },
    async saveGoogleToken(token: GoogleTokenRecord) {
      data.set('googleToken', JSON.stringify(token));
    },
    async removeGoogleToken() {
      data.delete('googleToken');
    },
    async getBoxAppCredentials(): Promise<BoxAppCredentials | null> {
      const clientId = read('boxClientId');
      const clientSecret = read('boxClientSecret');
      return clientId && clientSecret ? { clientId, clientSecret } : null;
    },
    async saveBoxAppCredentials(value: BoxAppCredentials) {
      data.set('boxClientId', value.clientId);
      data.set('boxClientSecret', value.clientSecret);
    },
    async getBoxToken() {
      const text = read('boxToken');
      return text ? JSON.parse(text) : null;
    },
    async saveBoxToken(token: unknown) {
      data.set('boxToken', JSON.stringify(token));
    },
    async removeBoxToken() {
      data.delete('boxToken');
    },
    async getBoxOAuthPending(): Promise<BoxOAuthPending | null> {
      const text = read('boxOAuthPending');
      return text ? (JSON.parse(text) as BoxOAuthPending) : null;
    },
    async saveBoxOAuthPending(pending: BoxOAuthPending) {
      data.set('boxOAuthPending', JSON.stringify(pending));
    },
    async removeBoxOAuthPending() {
      data.delete('boxOAuthPending');
    },
  };
  return store as unknown as CloudCredentialStore & { data: Map<string, string> };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function stubGis(response: Record<string, unknown> = { access_token: 'ya29.web', expires_in: 3600 }) {
  const initTokenClient = vi.fn((config: { callback: (r: Record<string, unknown>) => void }) => ({
    requestAccessToken: () => config.callback(response),
  }));
  window.google = { accounts: { oauth2: { initTokenClient } } };
  return initTokenClient;
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  delete window.google;
  delete (window as unknown as { PliegoDesktop?: unknown }).PliegoDesktop;
  resetGisLoaderForTests();
});

describe('GoogleDriveProvider', () => {
  it('en Android no está disponible y lo dice con claridad', async () => {
    const provider = createGoogleDriveProvider({ credentials: memoryCredentials(), runtime: 'android' });
    expect(provider.isAvailable('android')).toBe(false);
    expect(provider.unavailableReason('android')).toContain('APK');
    expect(provider.isAvailable('web')).toBe(true);
    await expect(provider.connect()).rejects.toMatchObject({ code: 'unsupported-environment' });
    await expect(provider.connect()).rejects.toThrow(/APK/);
  });

  it('sin Client ID pide configurarlo en Ajustes › Nube', async () => {
    stubGis();
    const provider = createGoogleDriveProvider({ credentials: memoryCredentials(), runtime: 'web' });
    await expect(provider.connect()).rejects.toMatchObject({ code: 'not-configured' });
    await expect(provider.connect()).rejects.toThrow(/Ajustes › Nube/);
  });

  it('en web conecta con GIS, consulta la cuenta y guarda el token cifrado', async () => {
    const initTokenClient = stubGis();
    const credentials = memoryCredentials();
    await credentials.saveGoogleClientId('123.apps.googleusercontent.com');
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes('/about')) return jsonResponse({ user: { displayName: 'Ana', emailAddress: 'ana@example.com' } });
      return jsonResponse({}, 404);
    });
    const now = 1_700_000_000_000;
    const provider = createGoogleDriveProvider({
      credentials,
      runtime: 'web',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => now,
    });
    const account = await provider.connect();
    expect(account).toEqual({ provider: 'googleDrive', accountLabel: 'ana@example.com', email: 'ana@example.com' });
    expect(initTokenClient).toHaveBeenCalledTimes(1);
    expect(initTokenClient.mock.calls[0][0]).toMatchObject({ client_id: '123.apps.googleusercontent.com' });
    expect(await credentials.getGoogleToken()).toEqual({
      accessToken: 'ya29.web',
      expiresAt: now + 3_600_000,
      scope: undefined,
      tokenType: undefined,
      accountLabel: 'ana@example.com',
      email: 'ana@example.com',
    });
    await expect(provider.getAccount()).resolves.toEqual({
      provider: 'googleDrive',
      accountLabel: 'ana@example.com',
      email: 'ana@example.com',
    });
  });

  it('en Windows conecta con la ventana OAuth y valida el state', async () => {
    const credentials = memoryCredentials();
    await credentials.saveGoogleClientId('123.apps.googleusercontent.com');
    const oauthWindow = vi.fn(async (request: { url: string; redirectPrefix: string }) => {
      const state = new URL(request.url).searchParams.get('state');
      return { redirectUrl: `https://alefthau.github.io/Oraculo/oauth-callback.html#access_token=ya29.desktop&expires_in=3600&state=${state}` };
    });
    (window as unknown as { PliegoDesktop?: unknown }).PliegoDesktop = { oauthWindow };
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes('/about')) return jsonResponse({ user: { emailAddress: 'desk@example.com' } });
      return jsonResponse({}, 404);
    });
    const provider = createGoogleDriveProvider({ credentials, runtime: 'desktop', fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(provider.connect()).resolves.toMatchObject({ accountLabel: 'desk@example.com' });
    expect(oauthWindow).toHaveBeenCalledTimes(1);
    expect(oauthWindow.mock.calls[0][0].url).toContain('https://accounts.google.com/o/oauth2/v2/auth');
    expect(oauthWindow.mock.calls[0][0].redirectPrefix).toBe('https://alefthau.github.io/Oraculo/oauth-callback.html');
    expect((await credentials.getGoogleToken())?.accessToken).toBe('ya29.desktop');
  });

  it('avisa de que el acceso caducó y no llama a la API', async () => {
    const credentials = memoryCredentials();
    await credentials.saveGoogleToken({ accessToken: 'viejo', expiresAt: 1000, accountLabel: 'ana@example.com' });
    const fetchImpl = vi.fn();
    const provider = createGoogleDriveProvider({
      credentials,
      runtime: 'web',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => 500_000,
    });
    await expect(provider.listFolder('root')).rejects.toMatchObject({ code: 'expired' });
    await expect(provider.listFolder('root')).rejects.toThrow(/Reconectar/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sin token pide conectar la cuenta', async () => {
    const provider = createGoogleDriveProvider({ credentials: memoryCredentials(), runtime: 'web' });
    await expect(provider.listFolder('root')).rejects.toMatchObject({ code: 'auth-required' });
    await expect(provider.getAccount()).resolves.toBeNull();
  });

  it('desconectar revoca el token y lo borra aunque la revocación falle', async () => {
    const credentials = memoryCredentials();
    await credentials.saveGoogleToken({ accessToken: 'ya29.web', expiresAt: 9_999_999_999_999, accountLabel: 'ana@example.com' });
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }));
    const provider = createGoogleDriveProvider({ credentials, runtime: 'web', fetchImpl: fetchImpl as unknown as typeof fetch });
    await provider.disconnect();
    expect(fetchImpl).toHaveBeenCalledWith('https://oauth2.googleapis.com/revoke', expect.objectContaining({ method: 'POST' }));
    expect(String((fetchImpl.mock.calls[0] as unknown[])[1] && ((fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit).body)).toContain('ya29.web');
    expect(await credentials.getGoogleToken()).toBeNull();

    await credentials.saveGoogleToken({ accessToken: 'ya29.otro', expiresAt: 9_999_999_999_999 });
    const failing = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const provider2 = createGoogleDriveProvider({ credentials, runtime: 'web', fetchImpl: failing as unknown as typeof fetch });
    await expect(provider2.disconnect()).resolves.toBeUndefined();
    expect(await credentials.getGoogleToken()).toBeNull();
  });

  it('interpreta enlaces e IDs de carpetas de Drive y construye URLs', () => {
    const provider = createGoogleDriveProvider({ credentials: memoryCredentials(), runtime: 'web' });
    expect(provider.parseFolderInput('root')).toBe('root');
    expect(provider.parseFolderInput('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp?usp=sharing')).toBe('1AbCdEfGhIjKlMnOp');
    expect(provider.parseFolderInput('https://drive.google.com/drive/u/1/folders/1AbCdEfGhIjKlMnOp')).toBe('1AbCdEfGhIjKlMnOp');
    expect(provider.parseFolderInput('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp')).toBe('1AbCdEfGhIjKlMnOp');
    expect(provider.parseFolderInput('1AbCdEfGhIjKlMnOp')).toBe('1AbCdEfGhIjKlMnOp');
    expect(provider.parseFolderInput('carpeta')).toBeNull();
    expect(provider.parseFolderInput('https://drive.google.com/drive/my-drive')).toBeNull();
    expect(provider.parseFolderInput('   ')).toBeNull();
    expect(provider.folderUrl('abc')).toBe('https://drive.google.com/drive/folders/abc');
    expect(provider.fileUrl('xyz')).toBe('https://drive.google.com/file/d/xyz/view');
    expect(provider.permissionsUrl).toBe('https://myaccount.google.com/permissions');
  });

  it('usa la bóveda real: sin desbloquear avisa y al desbloquear lista la carpeta', async () => {
    await clearAllData();
    const vault = new WebCryptoSecretVault();
    const credentials = new CloudCredentialStore(vault);
    await credentials.saveGoogleToken({ accessToken: 'ya29.vault', expiresAt: 9_999_999_999_999, accountLabel: 'ana@example.com' }, PASSWORD);
    const reloaded = new WebCryptoSecretVault();
    const lockedStore = new CloudCredentialStore(reloaded);
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ files: [{ id: 'f1', name: 'Cuadro.epub', mimeType: 'application/epub+zip', size: '10' }] }),
    );
    const provider = createGoogleDriveProvider({
      credentials: lockedStore,
      runtime: 'web',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => 1_000,
    });
    await expect(provider.listFolder('root')).rejects.toMatchObject({ code: 'vault-locked' });
    await expect(provider.getAccount()).resolves.toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
    await reloaded.unlock(PASSWORD);
    const page = await provider.listFolder('root');
    expect(page.items.map((item) => item.name)).toEqual(['Cuadro.epub']);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const init = (fetchImpl.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer ya29.vault');
  });
});

describe('BoxProvider', () => {
  function boxFetch(options: { failFirstItems?: boolean } = {}) {
    let itemsCalls = 0;
    return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.box.com/oauth2/token') {
        const body = new URLSearchParams(String(init?.body));
        if (body.get('grant_type') === 'authorization_code') {
          return jsonResponse({ access_token: 'box-access-1', refresh_token: 'box-refresh-1', expires_in: 3600 });
        }
        return jsonResponse({ access_token: 'box-access-2', refresh_token: 'box-refresh-2', expires_in: 3600 });
      }
      if (url.startsWith('https://api.box.com/oauth2/revoke')) return new Response(null, { status: 200 });
      if (url.startsWith('https://api.box.com/2.0/users/me')) return jsonResponse({ name: 'Ana', login: 'ana@example.com' });
      if (url.startsWith('https://api.box.com/2.0/folders/42/items')) {
        itemsCalls += 1;
        const auth = new Headers(init?.headers).get('Authorization');
        if (options.failFirstItems && itemsCalls === 1) return jsonResponse({ code: 'unauthorized' }, 401);
        if (options.failFirstItems && auth !== 'Bearer box-access-2') return jsonResponse({ code: 'unauthorized' }, 401);
        return jsonResponse({ total_count: 1, entries: [{ id: '9', type: 'file', name: 'Manual de taller.pdf', size: 2048 }] });
      }
      if (url.startsWith('https://api.box.com/2.0/folders/42')) return jsonResponse({ id: '42', type: 'folder', name: 'Libros' });
      return jsonResponse({}, 404);
    });
  }

  it('en Android no está disponible', async () => {
    const provider = createBoxProvider({ credentials: memoryCredentials(), runtime: 'android' });
    expect(provider.isAvailable('android')).toBe(false);
    expect(provider.unavailableReason('android')).toContain('APK');
    await expect(provider.connect()).rejects.toMatchObject({ code: 'unsupported-environment' });
  });

  it('sin credenciales de app pide configurarlo en Ajustes › Nube', async () => {
    const provider = createBoxProvider({ credentials: memoryCredentials(), runtime: 'web', navigate: vi.fn() });
    await expect(provider.connect()).rejects.toMatchObject({ code: 'not-configured' });
  });

  it('en web inicia Authorization Code + PKCE y completa la vuelta canjeando el código', async () => {
    const credentials = memoryCredentials();
    await credentials.saveBoxAppCredentials({ clientId: 'box-client', clientSecret: 'box-secret' });
    const navigate = vi.fn();
    const now = 1_700_000_000_000;
    const fetchImpl = boxFetch();
    const provider = createBoxProvider({
      credentials,
      runtime: 'web',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      navigate,
      webRedirectUri: () => 'https://alefthau.github.io/Oraculo/',
      now: () => now,
    });
    void provider.connect();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    const authorize = new URL(navigate.mock.calls[0][0] as string);
    expect(authorize.origin + authorize.pathname).toBe('https://account.box.com/api/oauth2/authorize');
    expect(authorize.searchParams.get('client_id')).toBe('box-client');
    expect(authorize.searchParams.get('redirect_uri')).toBe('https://alefthau.github.io/Oraculo/');
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    const state = authorize.searchParams.get('state') as string;
    const pending = await credentials.getBoxOAuthPending();
    expect(pending).toMatchObject({ state, redirectUri: 'https://alefthau.github.io/Oraculo/', createdAt: now });
    expect(pending?.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const result = await completeBoxWebConnect({ code: 'box-code', state }, { credentials, fetchImpl: fetchImpl as unknown as typeof fetch, now: () => now });
    expect(result.account).toEqual({ provider: 'box', accountLabel: 'ana@example.com', email: 'ana@example.com' });
    expect(await credentials.getBoxToken()).toEqual({
      accessToken: 'box-access-1',
      refreshToken: 'box-refresh-1',
      expiresAt: now + 3_600_000,
      accountLabel: 'ana@example.com',
    });
    expect(await credentials.getBoxOAuthPending()).toBeNull();
  });

  it('rechaza la vuelta de Box si el state no coincide, ha caducado o no hay autorización pendiente', async () => {
    const credentials = memoryCredentials();
    await credentials.saveBoxAppCredentials({ clientId: 'box-client', clientSecret: 'box-secret' });
    const fetchImpl = boxFetch();
    const options = { credentials, fetchImpl: fetchImpl as unknown as typeof fetch };
    await expect(completeBoxWebConnect({ code: 'c', state: 's' }, options)).rejects.toMatchObject({ code: 'state-mismatch' });
    await credentials.saveBoxOAuthPending({ state: 'esperado', verifier: 'v', redirectUri: 'https://x.test/', createdAt: 1_000 });
    await expect(completeBoxWebConnect({ code: 'c', state: 'otro' }, { ...options, now: () => 2_000 })).rejects.toMatchObject({
      code: 'state-mismatch',
    });
    await expect(completeBoxWebConnect({ code: 'c', state: 'esperado' }, { ...options, now: () => 1_000 + 11 * 60 * 1000 })).rejects.toMatchObject({
      code: 'expired',
    });
    expect(await credentials.getBoxOAuthPending()).toBeNull();
    await expect(completeBoxWebConnect({ error: 'access_denied' }, options)).rejects.toMatchObject({ code: 'cancelled' });
    await expect(completeBoxWebConnect({ error: 'invalid_request' }, options)).rejects.toMatchObject({ code: 'auth-required' });
    await expect(completeBoxWebConnect({ state: 'x' }, options)).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('en Windows conecta con la ventana OAuth', async () => {
    const credentials = memoryCredentials();
    await credentials.saveBoxAppCredentials({ clientId: 'box-client', clientSecret: 'box-secret' });
    const oauthWindow = vi.fn(async (request: { url: string }) => {
      const state = new URL(request.url).searchParams.get('state');
      return { redirectUrl: `https://alefthau.github.io/Oraculo/oauth-callback.html?code=desk-code&state=${state}` };
    });
    (window as unknown as { PliegoDesktop?: unknown }).PliegoDesktop = { oauthWindow };
    const provider = createBoxProvider({
      credentials,
      runtime: 'desktop',
      fetchImpl: boxFetch() as unknown as typeof fetch,
      now: () => 5_000,
    });
    await expect(provider.connect()).resolves.toEqual({ provider: 'box', accountLabel: 'ana@example.com', email: 'ana@example.com' });
    expect(oauthWindow).toHaveBeenCalledTimes(1);
    expect(oauthWindow.mock.calls[0][0].url).toContain(buildBoxAuthorizeUrl({ clientId: 'box-client', redirectUri: 'https://alefthau.github.io/Oraculo/oauth-callback.html', state: 'x', codeChallenge: 'y' }).split('?')[0]);
  });

  it('lista, consulta y descarga con el token guardado', async () => {
    const credentials = memoryCredentials();
    await credentials.saveBoxToken({ accessToken: 'box-access-1', refreshToken: 'box-refresh-1', expiresAt: 9_999_999_999_999, accountLabel: 'ana@example.com' });
    const provider = createBoxProvider({
      credentials,
      runtime: 'web',
      fetchImpl: boxFetch() as unknown as typeof fetch,
      now: () => 1_000,
    });
    await expect(provider.getFolder('42')).resolves.toEqual({ id: '42', name: 'Libros' });
    const page = await provider.listFolder('42');
    expect(page.items[0]).toMatchObject({ id: '9', name: 'Manual de taller.pdf', format: 'pdf' });
    await expect(provider.getAccount()).resolves.toEqual({ provider: 'box', accountLabel: 'ana@example.com' });
  });

  it('renueva el token caducado antes de llamar a Box', async () => {
    const credentials = memoryCredentials();
    await credentials.saveBoxAppCredentials({ clientId: 'box-client', clientSecret: 'box-secret' });
    await credentials.saveBoxToken({ accessToken: 'box-access-viejo', refreshToken: 'box-refresh-1', expiresAt: 1_000, accountLabel: 'ana@example.com' });
    const fetchImpl = boxFetch();
    const provider = createBoxProvider({
      credentials,
      runtime: 'web',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => 2_000_000,
    });
    const page = await provider.listFolder('42');
    expect(page.items).toHaveLength(1);
    const token = await credentials.getBoxToken();
    expect(token).toMatchObject({ accessToken: 'box-access-2', refreshToken: 'box-refresh-2', accountLabel: 'ana@example.com' });
    const refreshCall = fetchImpl.mock.calls.find((call) => String(call[0]) === 'https://api.box.com/oauth2/token');
    expect(new URLSearchParams(String((refreshCall?.[1] as RequestInit).body)).get('grant_type')).toBe('refresh_token');
  });

  it('ante un 401 renueva una vez y reintenta la operación', async () => {
    const credentials = memoryCredentials();
    await credentials.saveBoxAppCredentials({ clientId: 'box-client', clientSecret: 'box-secret' });
    await credentials.saveBoxToken({ accessToken: 'box-access-1', refreshToken: 'box-refresh-1', expiresAt: 9_999_999_999_999, accountLabel: 'ana@example.com' });
    const fetchImpl = boxFetch({ failFirstItems: true });
    const provider = createBoxProvider({
      credentials,
      runtime: 'web',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => 1_000,
    });
    const page = await provider.listFolder('42');
    expect(page.items[0].name).toBe('Manual de taller.pdf');
    expect((await credentials.getBoxToken())?.accessToken).toBe('box-access-2');
  });

  it('si el refresh token ya no sirve, borra el token y pide reconectar', async () => {
    const credentials = memoryCredentials();
    await credentials.saveBoxAppCredentials({ clientId: 'box-client', clientSecret: 'box-secret' });
    await credentials.saveBoxToken({ accessToken: 'viejo', refreshToken: 'muerto', expiresAt: 1_000 });
    const fetchImpl = vi.fn(async () => jsonResponse({ error: 'invalid_grant' }, 400));
    const provider = createBoxProvider({
      credentials,
      runtime: 'web',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => 2_000_000,
    });
    await expect(provider.listFolder('42')).rejects.toMatchObject({ code: 'expired' });
    expect(await credentials.getBoxToken()).toBeNull();
  });

  it('desconectar revoca los tokens, los borra y limpia la autorización pendiente', async () => {
    const credentials = memoryCredentials();
    await credentials.saveBoxAppCredentials({ clientId: 'box-client', clientSecret: 'box-secret' });
    await credentials.saveBoxToken({ accessToken: 'box-access-1', refreshToken: 'box-refresh-1', expiresAt: 9_999_999_999_999 });
    await credentials.saveBoxOAuthPending({ state: 's', verifier: 'v', redirectUri: 'https://x.test/', createdAt: 1 });
    const fetchImpl = boxFetch();
    const provider = createBoxProvider({ credentials, runtime: 'web', fetchImpl: fetchImpl as unknown as typeof fetch });
    await provider.disconnect();
    const revokes = fetchImpl.mock.calls.filter((call) => String(call[0]) === 'https://api.box.com/oauth2/revoke');
    expect(revokes).toHaveLength(2);
    const revoked = revokes.map((call) => new URLSearchParams(String((call[1] as RequestInit).body)).get('token'));
    expect(revoked).toEqual(['box-access-1', 'box-refresh-1']);
    expect(await credentials.getBoxToken()).toBeNull();
    expect(await credentials.getBoxOAuthPending()).toBeNull();
  });

  it('interpreta enlaces e IDs de carpetas de Box y construye URLs', () => {
    const provider = createBoxProvider({ credentials: memoryCredentials(), runtime: 'web' });
    expect(provider.parseFolderInput('https://app.box.com/folder/123456789')).toBe('123456789');
    expect(provider.parseFolderInput('123456789')).toBe('123456789');
    expect(provider.parseFolderInput('https://app.box.com/folder/abc')).toBeNull();
    expect(provider.parseFolderInput('https://example.com/folder/123')).toBeNull();
    expect(provider.parseFolderInput('')).toBeNull();
    expect(provider.folderUrl('123')).toBe('https://app.box.com/folder/123');
    expect(provider.fileUrl('456')).toBe('https://app.box.com/file/456');
    expect(provider.permissionsUrl).toBe('https://app.box.com/account');
  });
});
