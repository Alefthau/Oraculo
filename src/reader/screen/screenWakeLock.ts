/**
 * Pantalla encendida mientras se lee.
 *
 * Usa, por este orden, el puente nativo de Android (WebView.setKeepScreenOn),
 * el de escritorio (Electron powerSaveBlocker) y, si no hay ninguno, la Screen
 * Wake Lock API del navegador. Todo es gratuito y local: no hay claves ni
 * servicios externos.
 */
import { androidBridge, desktopBridge, isBrowser } from '@/utils/env';

/** Permiso para mantener la pantalla encendida; hay que llamar a release(). */
export interface ScreenWakeLockHandle {
  release: () => void;
}

interface BrowserWakeLockSentinel {
  release: () => Promise<void>;
  released?: boolean;
}

interface BrowserWakeLock {
  request: (type: 'screen') => Promise<BrowserWakeLockSentinel>;
}

function browserWakeLock(): BrowserWakeLock | null {
  if (typeof navigator === 'undefined') return null;
  const candidate = (navigator as Navigator & { wakeLock?: Partial<BrowserWakeLock> }).wakeLock;
  return candidate && typeof candidate.request === 'function' ? (candidate as BrowserWakeLock) : null;
}

/** True si este entorno puede mantener la pantalla encendida de alguna forma. */
export function isScreenWakeLockSupported(): boolean {
  if (!isBrowser()) return false;
  if (typeof androidBridge()?.setKeepScreenOn === 'function') return true;
  if (typeof desktopBridge()?.setKeepScreenOn === 'function') return true;
  return browserWakeLock() !== null;
}

function bridgeHandle(set: (on: boolean) => void): ScreenWakeLockHandle {
  let released = false;
  try {
    set(true);
  } catch {
    // El puente puede fallar si la ventana aún no existe; se trata como no disponible.
  }
  return {
    release: () => {
      if (released) return;
      released = true;
      try {
        set(false);
      } catch {
        // Nada que hacer: la ventana ya no está.
      }
    },
  };
}

/**
 * Pide que la pantalla no se apague. Devuelve un permiso que hay que liberar al
 * salir del lector, o null si el entorno no lo permite (o lo deniega).
 */
export async function acquireScreenWakeLock(): Promise<ScreenWakeLockHandle | null> {
  if (!isBrowser()) return null;

  const android = androidBridge();
  if (android && typeof android.setKeepScreenOn === 'function') {
    const set = android.setKeepScreenOn.bind(android);
    return bridgeHandle(set);
  }

  const desktop = desktopBridge();
  if (desktop && typeof desktop.setKeepScreenOn === 'function') {
    const set = desktop.setKeepScreenOn.bind(desktop);
    return bridgeHandle(set);
  }

  const wakeLock = browserWakeLock();
  if (!wakeLock) return null;
  try {
    const sentinel = await wakeLock.request('screen');
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        try {
          void sentinel.release().catch(() => undefined);
        } catch {
          // El navegador ya lo había liberado (por ejemplo, al ocultar la pestaña).
        }
      },
    };
  } catch {
    // Sin permiso (pestaña en segundo plano, ahorro de batería agresivo…).
    return null;
  }
}
