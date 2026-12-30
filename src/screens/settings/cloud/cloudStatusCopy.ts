import type { CloudConnectionStatus, CloudProviderId } from '@/cloud';

export type CloudStatusTone = 'success' | 'neutral' | 'warning' | 'danger';

export interface CloudStatusCopy {
  label: string;
  tone: CloudStatusTone;
  detail: string;
}

function providerName(provider: CloudProviderId): string {
  return provider === 'googleDrive' ? 'Google Drive' : 'Box';
}

/**
 * Traduce el estado real de una cuenta de nube a texto para la interfaz.
 * Nunca dice «conectada» si no hay un token guardado y utilizable.
 */
export function describeCloudStatus(status: CloudConnectionStatus | null, provider: CloudProviderId): CloudStatusCopy {
  const name = providerName(provider);
  if (!status) {
    return { label: 'Comprobando…', tone: 'neutral', detail: `Leyendo el estado de ${name} en este dispositivo.` };
  }
  if (status.unavailable) {
    return {
      label: 'No disponible en el APK',
      tone: 'warning',
      detail: status.unavailableReason ?? `La conexión con ${name} no está disponible en el APK; usa la web o la app de Windows.`,
    };
  }
  if (status.vaultUnavailable) {
    return {
      label: 'Bóveda no disponible',
      tone: 'danger',
      detail:
        'Este navegador no ofrece Web Crypto e IndexedDB en un contexto seguro (HTTPS o localhost). Sin la bóveda cifrada no se pueden guardar credenciales ni tokens.',
    };
  }
  if (status.vaultLocked) {
    return {
      label: 'Bóveda bloqueada',
      tone: 'warning',
      detail: `Hay credenciales de ${name} cifradas en este dispositivo. Escribe tu contraseña de la bóveda para usarlas en esta sesión.`,
    };
  }
  if (!status.configured) {
    return {
      label: 'No configurada',
      tone: 'neutral',
      detail:
        provider === 'googleDrive'
          ? 'Configura tu cuenta en Ajustes › Nube: guarda tu Client ID de Google para poder conectar.'
          : 'Configura tu cuenta en Ajustes › Nube: guarda tu Client ID y tu Client Secret de Box para poder conectar.',
    };
  }
  if (status.connected && status.expired) {
    return {
      label: 'Sesión caducada',
      tone: 'warning',
      detail: `El acceso a ${name} ha caducado. Pulsa «Reconectar» para renovarlo.`,
    };
  }
  if (status.connected) {
    return {
      label: `Conectada como ${status.accountLabel ?? (provider === 'googleDrive' ? 'tu cuenta de Google' : 'tu cuenta de Box')}`,
      tone: 'success',
      detail: `La cuenta está conectada. El acceso se guarda cifrado en este dispositivo.`,
    };
  }
  return {
    label: 'Sin conectar',
    tone: 'neutral',
    detail: `Las credenciales están guardadas. Pulsa «Conectar» para iniciar sesión con tu cuenta de ${name}.`,
  };
}

/** True si la cuenta está lista para explorar carpetas. */
export function isCloudStatusConnected(status: CloudConnectionStatus | null): boolean {
  return Boolean(status && status.connected && !status.expired && !status.vaultLocked && !status.unavailable);
}

/** True si se puede pulsar «Conectar» o «Reconectar». */
export function canCloudStatusConnect(status: CloudConnectionStatus | null): boolean {
  return Boolean(status && status.configured && !status.unavailable && !status.vaultLocked && !status.vaultUnavailable);
}
