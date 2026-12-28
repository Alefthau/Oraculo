/**
 * Bóveda de secretos de Pliego (Fase 10).
 *
 * En una PWA no existe un almacén absolutamente secreto frente al usuario o a
 * una XSS. Lo que sí se puede garantizar es que la clave nunca quede en claro:
 *
 *  - El secreto se cifra con **AES-GCM de 256 bits** usando una clave que se
 *    deriva con **PBKDF2-HMAC-SHA256** (310.000 iteraciones y sal aleatoria de
 *    16 bytes) de una contraseña de desbloqueo que fija el usuario.
 *  - La clave derivada es **no exportable** y solo vive en memoria durante la
 *    sesión; al recargar, la bóveda queda bloqueada y pide la contraseña.
 *  - En IndexedDB (tabla `secrets`) solo se escriben el IV, el texto cifrado y
 *    los metadatos de la derivación (sal e iteraciones). Nunca la clave en claro
 *    ni en localStorage.
 *  - La opción «no recordar» guarda el secreto solo en memoria hasta cerrar.
 *  - Al eliminar el último secreto se borra también la contraseña de la bóveda
 *    para que puedas empezar de cero con otra.
 *
 * Este módulo no registra nada en consola ni incluye valores en sus errores.
 */
import { STORES, clearStore, getAll, getOne, putOne, removeOne } from '@/storage/db';

export const VAULT_META_ID = '__vault__';
export const VAULT_ITERATIONS = 310_000;
export const VAULT_MIN_PASSWORD_LENGTH = 8;

const VERIFIER_TEXT = 'pliego-vault-v1';
const SALT_BYTES = 16;
const IV_BYTES = 12;

export type SecretStatus = 'none' | 'locked' | 'unlocked' | 'memory';

export type SecretVaultErrorCode =
  | 'unavailable'
  | 'locked'
  | 'wrong-password'
  | 'weak-password'
  | 'invalid'
  | 'failed';

export class SecretVaultError extends Error {
  readonly code: SecretVaultErrorCode;

  constructor(code: SecretVaultErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'SecretVaultError';
    this.code = code;
  }
}

interface VaultMetaRecord {
  id: typeof VAULT_META_ID;
  kind: 'meta';
  /** Sal aleatoria de PBKDF2, en base64. */
  salt: string;
  iterations: number;
  /** IV y texto cifrado del verificador que permite detectar una contraseña incorrecta. */
  iv: string;
  verifier: string;
  createdAt: string;
}

interface SecretRecord {
  id: string;
  kind: 'secret';
  iv: string;
  /** Texto cifrado con AES-GCM, en base64. */
  data: string;
  updatedAt: string;
}

type VaultRecord = VaultMetaRecord | SecretRecord;

export interface SaveSecretOptions {
  /**
   * `true` (por defecto): cifrar y guardar en IndexedDB con la contraseña de
   * desbloqueo. `false`: guardar solo en memoria hasta cerrar la app.
   */
  remember?: boolean;
  /** Contraseña de desbloqueo; obligatoria al crear la bóveda o al desbloquearla. */
  password?: string;
}

export interface SecretVault {
  isAvailable(): boolean;
  hasStoredSecret(key: string): Promise<boolean>;
  isUnlocked(): boolean;
  hasInMemory(key: string): boolean;
  status(key: string): Promise<SecretStatus>;
  save(key: string, value: string, options?: SaveSecretOptions): Promise<SecretStatus>;
  read(key: string): Promise<string | null>;
  unlock(password: string): Promise<void>;
  lock(): void;
  remove(key: string): Promise<void>;
  clear(): Promise<void>;
}

/** Codifica bytes en base64 sin usar spread (evita límites de pila con textos largos). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

/** Decodifica base64 a bytes en un búfer propio (compatible con Web Crypto). */
export function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function getSubtle(): SubtleCrypto {
  const subtle = typeof globalThis !== 'undefined' ? globalThis.crypto?.subtle : undefined;
  if (!subtle) {
    throw new SecretVaultError(
      'unavailable',
      'Este navegador no ofrece Web Crypto en un contexto seguro (HTTPS o localhost); no se puede cifrar la clave.',
    );
  }
  return subtle;
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

/** Deriva la clave AES-GCM (no exportable) a partir de la contraseña y la sal. */
async function deriveKey(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const subtle = getSubtle();
  const material = await subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function encryptText(key: CryptoKey, text: string): Promise<{ iv: string; data: string }> {
  const subtle = getSubtle();
  const iv = randomBytes(IV_BYTES);
  const cipher = await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
  return { iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(cipher)) };
}

async function decryptText(key: CryptoKey, iv: string, data: string): Promise<string> {
  const subtle = getSubtle();
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(iv) }, key, base64ToBytes(data));
  return new TextDecoder().decode(plain);
}

export class WebCryptoSecretVault implements SecretVault {
  private sessionKey: CryptoKey | null = null;
  private readonly memory = new Map<string, string>();

  isAvailable(): boolean {
    return (
      typeof indexedDB !== 'undefined' &&
      typeof globalThis.crypto !== 'undefined' &&
      typeof globalThis.crypto.subtle !== 'undefined'
    );
  }

  private assertAvailable(): void {
    if (!this.isAvailable()) {
      throw new SecretVaultError(
        'unavailable',
        'Este navegador no ofrece Web Crypto e IndexedDB en un contexto seguro (HTTPS o localhost).',
      );
    }
  }

  isUnlocked(): boolean {
    return this.sessionKey !== null;
  }

  hasInMemory(key: string): boolean {
    return this.memory.has(key);
  }

  async hasStoredSecret(key: string): Promise<boolean> {
    const record = await getOne<SecretRecord>(STORES.secrets, key);
    return Boolean(record && record.kind === 'secret');
  }

  async status(key: string): Promise<SecretStatus> {
    if (this.memory.has(key)) return 'memory';
    const record = await getOne<SecretRecord>(STORES.secrets, key);
    if (!record || record.kind !== 'secret') return 'none';
    return this.sessionKey ? 'unlocked' : 'locked';
  }

  async save(key: string, value: string, options: SaveSecretOptions = {}): Promise<SecretStatus> {
    this.assertAvailable();
    const id = key.trim();
    const secret = value.trim();
    if (!id) throw new SecretVaultError('invalid', 'Falta el identificador del secreto.');
    if (!secret) throw new SecretVaultError('invalid', 'La clave está vacía.');

    const remember = options.remember !== false;
    if (!remember) {
      // Solo en memoria: se borra cualquier copia cifrada anterior para que no vuelva al recargar.
      await removeOne(STORES.secrets, id);
      this.memory.set(id, secret);
      await this.dropVaultIfEmpty();
      return 'memory';
    }

    if (!this.sessionKey) {
      const meta = await getOne<VaultMetaRecord>(STORES.secrets, VAULT_META_ID);
      if (!meta) {
        const password = options.password ?? '';
        if (password.length < VAULT_MIN_PASSWORD_LENGTH) {
          throw new SecretVaultError(
            'weak-password',
            `La contraseña de desbloqueo debe tener al menos ${VAULT_MIN_PASSWORD_LENGTH} caracteres.`,
          );
        }
        await this.createVault(password);
      } else {
        if (!options.password) {
          throw new SecretVaultError('locked', 'Introduce tu contraseña de desbloqueo para guardar la clave cifrada.');
        }
        await this.unlock(options.password);
      }
    }

    const encrypted = await encryptText(this.sessionKey as CryptoKey, secret);
    const record: SecretRecord = {
      id,
      kind: 'secret',
      iv: encrypted.iv,
      data: encrypted.data,
      updatedAt: new Date().toISOString(),
    };
    await putOne(STORES.secrets, record);
    this.memory.delete(id);
    return 'unlocked';
  }

  private async createVault(password: string): Promise<void> {
    const salt = randomBytes(SALT_BYTES);
    const key = await deriveKey(password, salt, VAULT_ITERATIONS);
    const verifier = await encryptText(key, VERIFIER_TEXT);
    const meta: VaultMetaRecord = {
      id: VAULT_META_ID,
      kind: 'meta',
      salt: bytesToBase64(salt),
      iterations: VAULT_ITERATIONS,
      iv: verifier.iv,
      verifier: verifier.data,
      createdAt: new Date().toISOString(),
    };
    await putOne(STORES.secrets, meta);
    this.sessionKey = key;
  }

  async unlock(password: string): Promise<void> {
    this.assertAvailable();
    const meta = await getOne<VaultMetaRecord>(STORES.secrets, VAULT_META_ID);
    if (!meta || meta.kind !== 'meta') {
      throw new SecretVaultError('invalid', 'No hay ninguna clave cifrada en este dispositivo.');
    }
    if (!password) throw new SecretVaultError('wrong-password', 'Introduce tu contraseña de desbloqueo.');
    const key = await deriveKey(password, base64ToBytes(meta.salt), meta.iterations);
    try {
      const text = await decryptText(key, meta.iv, meta.verifier);
      if (text !== VERIFIER_TEXT) throw new Error('Verificador inesperado');
    } catch (error) {
      throw new SecretVaultError('wrong-password', 'Contraseña incorrecta. Inténtalo de nuevo.', { cause: error });
    }
    this.sessionKey = key;
  }

  async read(key: string): Promise<string | null> {
    if (this.memory.has(key)) return this.memory.get(key) ?? null;
    const record = await getOne<SecretRecord>(STORES.secrets, key);
    if (!record || record.kind !== 'secret') return null;
    if (!this.sessionKey) {
      throw new SecretVaultError('locked', 'La clave está cifrada y bloqueada. Introduce tu contraseña de desbloqueo.');
    }
    try {
      return await decryptText(this.sessionKey, record.iv, record.data);
    } catch (error) {
      throw new SecretVaultError('failed', 'No se pudo descifrar la clave guardada.', { cause: error });
    }
  }

  lock(): void {
    this.sessionKey = null;
  }

  async remove(key: string): Promise<void> {
    this.memory.delete(key);
    await removeOne(STORES.secrets, key);
    await this.dropVaultIfEmpty();
  }

  /** Si ya no queda ningún secreto cifrado, la contraseña de la bóveda deja de tener sentido. */
  private async dropVaultIfEmpty(): Promise<void> {
    const records = await getAll<VaultRecord>(STORES.secrets);
    if (!records.some((record) => record.kind === 'secret')) {
      await removeOne(STORES.secrets, VAULT_META_ID);
      this.sessionKey = null;
    }
  }

  async clear(): Promise<void> {
    this.memory.clear();
    this.sessionKey = null;
    await clearStore(STORES.secrets);
  }
}

/** Instancia única usada por la app. Las pruebas pueden crear instancias nuevas. */
export const secretVault = new WebCryptoSecretVault();
