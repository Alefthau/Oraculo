import { useCallback, useEffect, useState } from 'react';
import { secretVault, SecretVaultError, type SaveSecretOptions } from '@/services/security/secretVault';
import { OPENROUTER_SECRET_ID } from '@/services/translations/openRouterService';

/**
 * Estado real de la clave de OpenRouter en la bóveda cifrada:
 * - `loading`: comprobando IndexedDB.
 * - `unavailable`: el navegador no ofrece Web Crypto o IndexedDB.
 * - `none`: no hay clave guardada.
 * - `locked`: hay una copia cifrada y hace falta la contraseña de desbloqueo.
 * - `unlocked`: copia cifrada abierta en esta sesión.
 * - `memory`: clave solo en memoria hasta cerrar la app («no recordar»).
 */
export type OpenRouterVaultStatus = 'loading' | 'unavailable' | 'none' | 'locked' | 'unlocked' | 'memory';

export function useOpenRouterVault() {
  const [status, setStatus] = useState<OpenRouterVaultStatus>('loading');

  const refresh = useCallback(async () => {
    if (!secretVault.isAvailable()) {
      setStatus('unavailable');
      return;
    }
    try {
      setStatus(await secretVault.status(OPENROUTER_SECRET_ID));
    } catch {
      setStatus('unavailable');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const save = useCallback(async (value: string, options: SaveSecretOptions) => {
    const next = await secretVault.save(OPENROUTER_SECRET_ID, value, options);
    setStatus(next);
    return next;
  }, []);

  const unlock = useCallback(async (password: string) => {
    await secretVault.unlock(password);
    setStatus(await secretVault.status(OPENROUTER_SECRET_ID));
  }, []);

  const lock = useCallback(async () => {
    secretVault.lock();
    await refresh();
  }, [refresh]);

  const remove = useCallback(async () => {
    await secretVault.remove(OPENROUTER_SECRET_ID);
    await refresh();
  }, [refresh]);

  return { status, refresh, save, unlock, lock, remove };
}

/** Mensaje claro para cada error tipado de la bóveda. */
export function describeVaultError(error: unknown): string {
  if (error instanceof SecretVaultError) {
    switch (error.code) {
      case 'weak-password':
        return error.message;
      case 'wrong-password':
        return error.message;
      case 'locked':
        return 'La bóveda está bloqueada. Escribe tu contraseña de desbloqueo.';
      case 'unavailable':
        return 'Este navegador no ofrece Web Crypto en un contexto seguro (HTTPS o localhost); no se puede cifrar la clave.';
      case 'invalid':
        return 'Escribe una clave API válida.';
      default:
        return 'No se pudo guardar la clave cifrada en este dispositivo. Inténtalo de nuevo.';
    }
  }
  return 'No se pudo completar la operación con la bóveda. Inténtalo de nuevo.';
}

/** True cuando la clave está utilizable ahora mismo (desbloqueada o solo en memoria). */
export function isVaultUsable(status: OpenRouterVaultStatus): boolean {
  return status === 'unlocked' || status === 'memory';
}

/** Etiqueta y tono del indicador de estado para cada situación de la bóveda. */
export const VAULT_STATUS_LABELS: Record<
  OpenRouterVaultStatus,
  { label: string; tone: 'success' | 'neutral' | 'warning' | 'danger' }
> = {
  loading: { label: 'Comprobando…', tone: 'neutral' },
  unavailable: { label: 'Web Crypto no disponible', tone: 'danger' },
  none: { label: 'No configurada', tone: 'neutral' },
  locked: { label: 'Clave guardada · bloqueada', tone: 'warning' },
  unlocked: { label: 'Clave guardada', tone: 'success' },
  memory: { label: 'Clave en memoria', tone: 'success' },
};
