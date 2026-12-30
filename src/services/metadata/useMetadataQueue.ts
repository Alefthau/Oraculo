import { useSyncExternalStore } from 'react';
import { metadataQueue, type MetadataQueueSnapshot } from './queue';
/** Estado vivo de la cola de metadatos (trabajos, contadores y pausa). */
export function useMetadataQueue(): MetadataQueueSnapshot {
  return useSyncExternalStore(metadataQueue.subscribe, metadataQueue.getSnapshot, metadataQueue.getSnapshot);
}
