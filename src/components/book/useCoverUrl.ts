import { useEffect, useSyncExternalStore } from 'react';
import { getCoverUrlSync, resolveCoverUrl, subscribeCoverUrls } from '@/services/metadata/coverRefs';
/**
 * URL mostrable de la portada de un libro: devuelve tal cual las data URL y
 * resuelve `coverfile:<sha>` desde `coverFiles` (miniatura 300×450).
 */
export function useCoverUrl(ref?: string | null): string | undefined {
  const url = useSyncExternalStore(
    subscribeCoverUrls,
    () => getCoverUrlSync(ref),
    () => getCoverUrlSync(ref),
  );
  useEffect(() => {
    if (ref && !url) void resolveCoverUrl(ref);
  }, [ref, url]);
  return url;
}
