import type { CloudProviderId } from './errors';
import type { CloudRuntime } from './types';

/**
 * Entorno donde se ejecuta Pliego, para saber qué flujo OAuth es viable:
 * - `desktop`: app de Windows (Electron); el preload expone `window.PliegoDesktop`.
 * - `android`: APK WebView; MainActivity añade «PliegoAndroid/<versión>» al user agent.
 * - `web`: navegador o PWA instalada.
 */
export function detectCloudRuntime(): CloudRuntime {
  if (typeof window === 'undefined') return 'web';
  const desktop = (window as unknown as { PliegoDesktop?: unknown }).PliegoDesktop;
  if (desktop && typeof desktop === 'object') return 'desktop';
  const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (userAgent.includes('PliegoAndroid/')) return 'android';
  return 'web';
}

/** Mensaje honesto cuando el entorno no puede completar el OAuth. */
export function cloudUnavailableMessage(provider: CloudProviderId): string {
  const name = provider === 'googleDrive' ? 'Google Drive' : 'Box';
  return `La conexión con ${name} no está disponible en el APK; usa la web o la app de Windows.`;
}

/** ¿Está la bóveda cifrada disponible en este contexto (Web Crypto + IndexedDB)? */
export function isSecureCryptoAvailable(): boolean {
  return (
    typeof indexedDB !== 'undefined' &&
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.subtle !== 'undefined'
  );
}
