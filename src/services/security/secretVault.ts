/**
 * Almacén de secretos (clave de OpenRouter, tokens OAuth) — Fase 10.
 *
 * En la PWA los secretos se cifrarán con Web Crypto (AES-GCM) y una clave
 * derivada de una contraseña o de la sesión; nunca se guardarán en claro en
 * localStorage ni se incluirán en el código. Esta interfaz fija el contrato
 * para que los conectores no dependan del mecanismo concreto.
 */
export interface SecretVault {
  isAvailable(): boolean;
  save(key: string, value: string): Promise<void>;
  read(key: string): Promise<string | null>;
  remove(key: string): Promise<void>;
  clear(): Promise<void>;
}

export class SecretVaultNotAvailableError extends Error {
  constructor(message = 'El almacén cifrado de claves se habilitará en la Fase 10.') {
    super(message);
    this.name = 'SecretVaultNotAvailableError';
  }
}

export const secretVault: SecretVault = {
  isAvailable: () => false,
  async save() {
    throw new SecretVaultNotAvailableError();
  },
  async read() {
    throw new SecretVaultNotAvailableError();
  },
  async remove() {
    throw new SecretVaultNotAvailableError();
  },
  async clear() {
    throw new SecretVaultNotAvailableError();
  },
};
