import { useEffect, useRef } from 'react';
import { useToast } from '@/components/ui/Toast';
import { registerFolioServiceWorker } from './registerServiceWorker';

/** Componente invisible: registra el service worker (actualización automática) y avisa cuando la app queda lista sin conexión. */
export function PwaUpdater() {
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    registerFolioServiceWorker((message, options) => toastRef.current(message, options));
  }, []);

  return null;
}
