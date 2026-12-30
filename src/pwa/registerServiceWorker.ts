/// <reference types="vite-plugin-pwa/client" />
import { registerSW } from 'virtual:pwa-register';
import { isAndroidApp, isDesktopApp } from '@/utils/env';

export interface NotifyOptions {
  tone?: 'success' | 'error' | 'info';
  action?: { label: string; onClick: () => void };
  duration?: number;
}

type Notify = (message: string, options?: NotifyOptions) => void;

/**
 * Registra el service worker que genera vite-plugin-pwa.
 *
 * - La primera visita deja la app lista para funcionar sin conexión.
 * - La actualización es automática (registerType: 'autoUpdate' + skipWaiting y
 *   clientsClaim en el service worker): al publicar una versión nueva, el
 *   service worker nuevo toma el control y la página se recarga sola con la
 *   versión al día, sin que haga falta pulsar nada.
 */
export function registerFolioServiceWorker(notify: Notify): void {
  if (!import.meta.env.PROD) return;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  // En la app Android la web se sirve desde los assets del APK: un service
  // worker no aportaría nada y podría interceptar peticiones que el WebView
  // no sabe servir. Las actualizaciones llegan al instalar un APK nuevo.
  // En la app de escritorio pasa lo mismo: dist/ viaja dentro de la app
  // (origen app://pliego/) y las actualizaciones llegan con una versión nueva.
  if (isAndroidApp() || isDesktopApp()) return;

  try {
    registerSW({
      immediate: true,
      onOfflineReady() {
        notify('Pliego ya está listo para funcionar sin conexión.', { tone: 'success' });
      },
      onRegisterError(error: unknown) {
        console.warn('[Pliego] No se pudo registrar el service worker.', error);
      },
    });
  } catch (error) {
    console.warn('[Pliego] El registro del service worker no está disponible.', error);
  }
}
