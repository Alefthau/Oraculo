import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllData, getAll, getOne, putOne, STORES } from '@/storage/db';
import {
  base64ToBytes,
  bytesToBase64,
  SecretVaultError,
  VAULT_ITERATIONS,
  VAULT_META_ID,
  VAULT_MIN_PASSWORD_LENGTH,
  WebCryptoSecretVault,
} from './secretVault';

const KEY = 'openrouter.apiKey';
const SECRET = 'sk-or-v1-prueba-secreta-0123456789abcdef';
const PASSWORD = 'caballo-bateria-grapa';

async function expectVaultError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(SecretVaultError);
  await expect(promise).rejects.toMatchObject({ code });
}

beforeEach(async () => {
  await clearAllData();
});

describe('WebCryptoSecretVault', () => {
  it('está disponible en el entorno de pruebas (Web Crypto + IndexedDB)', () => {
    expect(new WebCryptoSecretVault().isAvailable()).toBe(true);
  });

  it('empieza sin secreto y leer uno inexistente devuelve null', async () => {
    const vault = new WebCryptoSecretVault();
    expect(await vault.status(KEY)).toBe('none');
    expect(await vault.hasStoredSecret(KEY)).toBe(false);
    expect(await vault.read(KEY)).toBeNull();
  });

  it('guarda solo en memoria con «no recordar» y no toca IndexedDB', async () => {
    const vault = new WebCryptoSecretVault();
    const status = await vault.save(KEY, SECRET, { remember: false });
    expect(status).toBe('memory');
    expect(vault.hasInMemory(KEY)).toBe(true);
    expect(vault.isUnlocked()).toBe(false);
    expect(await vault.read(KEY)).toBe(SECRET);
    expect(await vault.hasStoredSecret(KEY)).toBe(false);
    expect(await getAll(STORES.secrets)).toHaveLength(0);

    // Un recargón simulado (instancia nueva) ya no la tiene.
    const reloaded = new WebCryptoSecretVault();
    expect(await reloaded.status(KEY)).toBe('none');
    expect(await reloaded.read(KEY)).toBeNull();
  });

  it('rechaza contraseñas cortas y valores vacíos', async () => {
    const vault = new WebCryptoSecretVault();
    await expectVaultError(vault.save(KEY, SECRET, { password: 'corta' }), 'weak-password');
    await expectVaultError(vault.save(KEY, '   ', { password: PASSWORD }), 'invalid');
    await expectVaultError(vault.save('  ', SECRET, { password: PASSWORD }), 'invalid');
    expect(PASSWORD.length).toBeGreaterThanOrEqual(VAULT_MIN_PASSWORD_LENGTH);
    expect(await getAll(STORES.secrets)).toHaveLength(0);
  });

  it('cifra con AES-GCM y nunca guarda la clave en claro en IndexedDB', async () => {
    const vault = new WebCryptoSecretVault();
    const status = await vault.save(KEY, SECRET, { password: PASSWORD });
    expect(status).toBe('unlocked');
    expect(await vault.status(KEY)).toBe('unlocked');
    expect(vault.isUnlocked()).toBe(true);
    expect(await vault.read(KEY)).toBe(SECRET);

    const records = await getAll<Record<string, unknown>>(STORES.secrets);
    expect(records).toHaveLength(2);
    const serialized = JSON.stringify(records);
    expect(serialized).not.toContain(SECRET);
    expect(serialized).not.toContain('sk-or-v1');

    const meta = await getOne<Record<string, unknown>>(STORES.secrets, VAULT_META_ID);
    expect(meta).toMatchObject({ kind: 'meta', iterations: VAULT_ITERATIONS });
    expect(typeof meta?.salt).toBe('string');
    expect(base64ToBytes(meta?.salt as string)).toHaveLength(16);
    expect(base64ToBytes(meta?.iv as string)).toHaveLength(12);

    const record = await getOne<Record<string, unknown>>(STORES.secrets, KEY);
    expect(record).toMatchObject({ id: KEY, kind: 'secret' });
    expect(typeof record?.data).toBe('string');
    expect(base64ToBytes(record?.iv as string)).toHaveLength(12);
    // El texto cifrado de AES-GCM incluye la etiqueta de autenticación (16 bytes).
    expect(base64ToBytes(record?.data as string).length).toBeGreaterThanOrEqual(SECRET.length + 16);
  });

  it('al recargar queda bloqueada, pide contraseña y rechaza la incorrecta', async () => {
    const first = new WebCryptoSecretVault();
    await first.save(KEY, SECRET, { password: PASSWORD });

    const reloaded = new WebCryptoSecretVault();
    expect(reloaded.isUnlocked()).toBe(false);
    expect(await reloaded.status(KEY)).toBe('locked');
    expect(await reloaded.hasStoredSecret(KEY)).toBe(true);
    await expectVaultError(reloaded.read(KEY), 'locked');
    await expectVaultError(reloaded.unlock('otra-contraseña-larga'), 'wrong-password');
    expect(reloaded.isUnlocked()).toBe(false);
    expect(await reloaded.status(KEY)).toBe('locked');

    await reloaded.unlock(PASSWORD);
    expect(reloaded.isUnlocked()).toBe(true);
    expect(await reloaded.status(KEY)).toBe('unlocked');
    expect(await reloaded.read(KEY)).toBe(SECRET);

    reloaded.lock();
    expect(reloaded.isUnlocked()).toBe(false);
    await expectVaultError(reloaded.read(KEY), 'locked');
  });

  it('no permite guardar en una bóveda existente sin la contraseña', async () => {
    const first = new WebCryptoSecretVault();
    await first.save(KEY, SECRET, { password: PASSWORD });

    const reloaded = new WebCryptoSecretVault();
    await expectVaultError(reloaded.save(KEY, 'otra-clave'), 'locked');
    await expectVaultError(reloaded.save(KEY, 'otra-clave', { password: 'incorrecta-larga' }), 'wrong-password');
    // Con la contraseña correcta sí se puede reemplazar sin desbloquear antes.
    const status = await reloaded.save(KEY, 'otra-clave-nueva', { password: PASSWORD });
    expect(status).toBe('unlocked');
    expect(await reloaded.read(KEY)).toBe('otra-clave-nueva');
  });

  it('reemplazar un secreto usa un IV nuevo y conserva la misma bóveda', async () => {
    const vault = new WebCryptoSecretVault();
    await vault.save(KEY, SECRET, { password: PASSWORD });
    const before = await getOne<Record<string, unknown>>(STORES.secrets, KEY);
    const metaBefore = await getOne<Record<string, unknown>>(STORES.secrets, VAULT_META_ID);

    const next = 'sk-or-v1-segunda-clave-9876543210';
    await vault.save(KEY, next, { password: PASSWORD });
    const after = await getOne<Record<string, unknown>>(STORES.secrets, KEY);
    const metaAfter = await getOne<Record<string, unknown>>(STORES.secrets, VAULT_META_ID);

    expect(after?.iv).not.toBe(before?.iv);
    expect(after?.data).not.toBe(before?.data);
    expect(metaAfter?.salt).toBe(metaBefore?.salt);
    expect(await vault.read(KEY)).toBe(next);
    expect(await getAll(STORES.secrets)).toHaveLength(2);
  });

  it('dos bóvedas con la misma contraseña usan sal y texto cifrado distintos', async () => {
    const a = new WebCryptoSecretVault();
    await a.save(KEY, SECRET, { password: PASSWORD });
    const metaA = await getOne<Record<string, unknown>>(STORES.secrets, VAULT_META_ID);
    const recordA = await getOne<Record<string, unknown>>(STORES.secrets, KEY);

    await clearAllData();
    const b = new WebCryptoSecretVault();
    await b.save(KEY, SECRET, { password: PASSWORD });
    const metaB = await getOne<Record<string, unknown>>(STORES.secrets, VAULT_META_ID);
    const recordB = await getOne<Record<string, unknown>>(STORES.secrets, KEY);

    expect(metaB?.salt).not.toBe(metaA?.salt);
    expect(recordB?.data).not.toBe(recordA?.data);
    expect(recordB?.iv).not.toBe(recordA?.iv);
  });

  it('elimina el secreto y, con él, la contraseña de la bóveda', async () => {
    const vault = new WebCryptoSecretVault();
    await vault.save(KEY, SECRET, { password: PASSWORD });
    await vault.remove(KEY);

    expect(await vault.status(KEY)).toBe('none');
    expect(await vault.hasStoredSecret(KEY)).toBe(false);
    expect(await vault.read(KEY)).toBeNull();
    expect(vault.isUnlocked()).toBe(false);
    expect(await getOne(STORES.secrets, VAULT_META_ID)).toBeUndefined();
    expect(await getAll(STORES.secrets)).toHaveLength(0);

    // Se puede crear una bóveda nueva con otra contraseña.
    await vault.save(KEY, 'clave-nueva', { password: 'otra-contraseña-distinta' });
    expect(await vault.read(KEY)).toBe('clave-nueva');
  });

  it('eliminar un secreto en memoria no deja rastro', async () => {
    const vault = new WebCryptoSecretVault();
    await vault.save(KEY, SECRET, { remember: false });
    expect(vault.hasInMemory(KEY)).toBe(true);
    await vault.remove(KEY);
    expect(vault.hasInMemory(KEY)).toBe(false);
    expect(await vault.read(KEY)).toBeNull();
  });

  it('guardar en memoria sustituye a la copia cifrada anterior', async () => {
    const vault = new WebCryptoSecretVault();
    await vault.save(KEY, SECRET, { password: PASSWORD });
    expect(await vault.hasStoredSecret(KEY)).toBe(true);

    const status = await vault.save(KEY, 'clave-solo-sesion', { remember: false });
    expect(status).toBe('memory');
    expect(await vault.hasStoredSecret(KEY)).toBe(false);
    expect(await getOne(STORES.secrets, VAULT_META_ID)).toBeUndefined();
    expect(vault.isUnlocked()).toBe(false);
    expect(await vault.read(KEY)).toBe('clave-solo-sesion');
  });

  it('clear() vacía la tabla y la memoria', async () => {
    const vault = new WebCryptoSecretVault();
    await vault.save(KEY, SECRET, { password: PASSWORD });
    await vault.save('otro.secreto', 'valor', { remember: false });
    await vault.clear();

    expect(await getAll(STORES.secrets)).toHaveLength(0);
    expect(vault.isUnlocked()).toBe(false);
    expect(vault.hasInMemory('otro.secreto')).toBe(false);
    expect(await vault.read(KEY)).toBeNull();
  });

  it('detecta datos manipulados o corruptos al descifrar', async () => {
    const vault = new WebCryptoSecretVault();
    await vault.save(KEY, SECRET, { password: PASSWORD });
    const record = await getOne<Record<string, unknown>>(STORES.secrets, KEY);
    const bytes = base64ToBytes(record?.data as string);
    bytes[0] ^= 0xff;
    await putOne(STORES.secrets, { ...record, data: bytesToBase64(bytes) });

    await expectVaultError(vault.read(KEY), 'failed');
  });

  it('unlock sin bóveda o con contraseña vacía falla con errores tipados', async () => {
    const vault = new WebCryptoSecretVault();
    await expectVaultError(vault.unlock(PASSWORD), 'invalid');

    await vault.save(KEY, SECRET, { password: PASSWORD });
    const reloaded = new WebCryptoSecretVault();
    await expectVaultError(reloaded.unlock(''), 'wrong-password');
  });

  it('codifica y decodifica base64 sin perder bytes', () => {
    const original = new Uint8Array(Array.from({ length: 300 }, (_, index) => (index * 37) % 256));
    const encoded = bytesToBase64(original);
    const decoded = base64ToBytes(encoded);
    expect(Array.from(decoded)).toEqual(Array.from(original));
  });
});
