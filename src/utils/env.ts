/** Comprobaciones del entorno (navegador, PWA, almacenamiento). */

/** Puente nativo que expone el contenedor Android de Pliego (ver android/). */
export interface PliegoAndroidBridge {
  /** Guarda una exportación (base64) en Descargas/Pliego y devuelve la ruta o un mensaje. */
  saveFile?: (name: string, mime: string, base64: string) => string;
  /** Abre un enlace http(s), mailto o tel fuera de la app. */
  openExternal?: (url: string) => boolean;
  /** Comunica el tema activo ('light' | 'sepia' | 'dark') para las barras del sistema. */
  setTheme?: (theme: string) => void;
  /** Versión de la app Android instalada. */
  version?: () => string;
}

declare global {
  interface Window {
    PliegoAndroid?: PliegoAndroidBridge;
  }
}

export function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

/** True dentro de la app Android (WebView con el puente nativo PliegoAndroid). */
export function isAndroidApp(): boolean {
  return isBrowser() && typeof window.PliegoAndroid === 'object' && window.PliegoAndroid !== null;
}

/** Puente nativo de Android, o null si Pliego corre en un navegador normal. */
export function androidBridge(): PliegoAndroidBridge | null {
  return isAndroidApp() ? (window.PliegoAndroid ?? null) : null;
}

/** True si la app se abrió como aplicación instalada (standalone o app Android). */
export function isStandalone(): boolean {
  if (!isBrowser()) return false;
  if (isAndroidApp()) return true;
  const media = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return media || iosStandalone;
}

export function supportsIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

export function supportsServiceWorker(): boolean {
  // La app Android sirve la web desde sus propios assets: no registra service worker.
  return isBrowser() && !isAndroidApp() && 'serviceWorker' in navigator;
}

/** Convierte una promesa en un timeout controlado (para pruebas de conexión). */
export function withTimeout<T>(promise: Promise<T>, ms: number, message = 'Tiempo de espera agotado'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
