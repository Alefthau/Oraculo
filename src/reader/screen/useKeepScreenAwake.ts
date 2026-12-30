import { useEffect } from 'react';
import { acquireScreenWakeLock, type ScreenWakeLockHandle } from './screenWakeLock';

/**
 * Mantiene la pantalla encendida mientras `enabled` sea true y la pestaña esté
 * visible. El navegador libera el permiso al ocultar la pestaña, así que se
 * vuelve a pedir al regresar a ella. Al desactivar la opción o salir del
 * lector, se suelta.
 */
export function useKeepScreenAwake(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return undefined;

    let handle: ScreenWakeLockHandle | null = null;
    let disposed = false;
    let generation = 0;

    const acquire = () => {
      if (disposed || document.visibilityState === 'hidden') return;
      const current = ++generation;
      handle?.release();
      handle = null;
      void acquireScreenWakeLock().then((next) => {
        if (disposed || current !== generation) {
          next?.release();
          return;
        }
        handle = next;
      });
    };

    acquire();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') acquire();
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      handle?.release();
      handle = null;
    };
  }, [enabled]);
}
