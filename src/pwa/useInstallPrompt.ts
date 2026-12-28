import { useSyncExternalStore } from 'react';
import { getInstallPrompt, subscribeInstallPrompt, type BeforeInstallPromptEvent } from './installPrompt';

/** Devuelve el evento de instalación disponible (o null si el navegador no lo ofrece). */
export function useInstallPrompt(): BeforeInstallPromptEvent | null {
  return useSyncExternalStore(subscribeInstallPrompt, getInstallPrompt, () => null);
}
