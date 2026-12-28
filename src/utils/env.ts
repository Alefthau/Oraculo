/** Comprobaciones del entorno (navegador, PWA, almacenamiento). */

export function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

/** True si la app se abrió como aplicación instalada (standalone). */
export function isStandalone(): boolean {
  if (!isBrowser()) return false;
  const media = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return media || iosStandalone;
}

export function supportsIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

export function supportsServiceWorker(): boolean {
  return isBrowser() && 'serviceWorker' in navigator;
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
