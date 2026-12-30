/**
 * Resolución de referencias de portada guardadas en `coverFiles`.
 * `Book.coverRef` puede ser una data URL (portada del propio archivo, como
 * siempre) o `coverfile:<sha256>` (portada descargada y validada). En este
 * segundo caso se resuelve a un object URL de la miniatura (o del original)
 * con una caché en memoria y suscripción para React.
 */
import { coverFilesRepository } from '@/storage/repositories';

export const COVER_REF_PREFIX = 'coverfile:';
export function coverFileRef(sha256: string): string {
  return `${COVER_REF_PREFIX}${sha256}`;
}
export function isCoverFileRef(ref?: string | null): boolean {
  return Boolean(ref && ref.startsWith(COVER_REF_PREFIX));
}
const urlCache = new Map<string, string>();
const pending = new Map<string, Promise<string | undefined>>();
const listeners = new Set<() => void>();
/** URL lista para `<img src>` de forma síncrona (o undefined si aún no se resolvió). */
export function getCoverUrlSync(ref?: string | null): string | undefined {
  if (!ref) return undefined;
  if (!isCoverFileRef(ref)) return ref;
  return urlCache.get(ref.slice(COVER_REF_PREFIX.length));
}
export function subscribeCoverUrls(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
/** Carga la portada de `coverFiles` y devuelve su object URL (cacheado). */
export async function resolveCoverUrl(ref?: string | null): Promise<string | undefined> {
  if (!ref) return undefined;
  if (!isCoverFileRef(ref)) return ref;
  const sha = ref.slice(COVER_REF_PREFIX.length);
  const cached = urlCache.get(sha);
  if (cached) return cached;
  const inflight = pending.get(sha);
  if (inflight) return inflight;
  const task = (async () => {
    try {
      if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined;
      const file = await coverFilesRepository.get(sha);
      const blob = file?.thumbBlob ?? file?.blob;
      if (!blob) return undefined;
      const url = URL.createObjectURL(blob);
      urlCache.set(sha, url);
      listeners.forEach((listener) => listener());
      return url;
    } catch {
      return undefined;
    } finally {
      pending.delete(sha);
    }
  })();
  pending.set(sha, task);
  return task;
}
/** Solo para pruebas: libera los object URL creados. */
export function resetCoverUrlCache(): void {
  for (const url of urlCache.values()) {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
  }
  urlCache.clear();
  pending.clear();
}
