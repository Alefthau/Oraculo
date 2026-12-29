import { useSyncExternalStore } from 'react';
import { translationQueue, type TranslationQueueSnapshot } from './queue';

/** Estado vivo de la cola de traducción (trabajos, trabajo activo, sesión y aviso). */
export function useTranslationQueue(): TranslationQueueSnapshot {
  return useSyncExternalStore(translationQueue.subscribe, translationQueue.getSnapshot, translationQueue.getSnapshot);
}
