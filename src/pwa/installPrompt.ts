/**
 * Instalación de la PWA.
 *
 * Chrome, Edge y algunos navegadores móviles emiten `beforeinstallprompt`
 * cuando la app cumple los requisitos de instalación. Guardamos el evento
 * para ofrecer un botón «Instalar Pliego» en Ajustes › Información; en el
 * resto de navegadores se explica cómo instalarla desde su menú.
 */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** Empieza a escuchar los eventos de instalación. Devuelve la función para dejar de escuchar. */
export function initInstallPrompt(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onBeforeInstall = (event: Event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  };
  const onInstalled = () => {
    deferredPrompt = null;
    notify();
  };
  window.addEventListener('beforeinstallprompt', onBeforeInstall);
  window.addEventListener('appinstalled', onInstalled);
  return () => {
    window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    window.removeEventListener('appinstalled', onInstalled);
  };
}

export function getInstallPrompt(): BeforeInstallPromptEvent | null {
  return deferredPrompt;
}

export function subscribeInstallPrompt(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Muestra el diálogo nativo de instalación. Devuelve la decisión del usuario. */
export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const event = deferredPrompt;
  if (!event) return 'unavailable';
  try {
    await event.prompt();
    const choice = await event.userChoice;
    deferredPrompt = null;
    notify();
    return choice.outcome;
  } catch {
    return 'unavailable';
  }
}
