/**
 * Portadas desde Open Library: descarga L → M, solo desde
 * covers.openlibrary.org (y su redirección de archive.org), timeout de 10 s,
 * máximo 5 MB, validación de imagen real ≥200×300, rechazo de portadas en
 * blanco, sha256 para deduplicar en `coverFiles` y miniatura 300×450.
 * Si no hay portada válida se devuelve null y la interfaz mantiene la portada
 * tipográfica generada por Pliego.
 */
import type { CanonicalCandidate, CoverFile } from '@/models';
import { coverFilesRepository } from '@/storage/repositories';
import { OPEN_LIBRARY_COVERS } from './providers/openLibrary';

export const COVER_TIMEOUT_MS = 10_000;
export const COVER_MAX_BYTES = 5 * 1024 * 1024;
export const COVER_MIN_WIDTH = 200;
export const COVER_MIN_HEIGHT = 300;
export const COVER_THUMB_WIDTH = 300;
export const COVER_THUMB_HEIGHT = 450;
export const ALLOWED_COVER_HOSTS = ['covers.openlibrary.org'];
const REDIRECT_HOSTS = ['archive.org', 'www.archive.org'];
export interface CoverAnalysis {
  width: number;
  height: number;
  /** Verdadero si la imagen es blanca o casi blanca (sin contenido). */
  blank: boolean;
}
export interface CoverStore {
  get(id: string): Promise<CoverFile | undefined>;
  save(file: CoverFile): Promise<void>;
}
const defaultStore: CoverStore = {
  get: (id) => coverFilesRepository.get(id),
  save: (file) => coverFilesRepository.save(file),
};
export interface CoverDeps {
  fetchImpl?: typeof fetch;
  analyze?: (blob: Blob) => Promise<CoverAnalysis>;
  makeThumb?: (blob: Blob) => Promise<Blob | undefined>;
  now?: () => number;
  timeoutMs?: number;
  store?: CoverStore;
  signal?: AbortSignal;
}
interface ResolvedCoverDeps {
  fetchImpl: typeof fetch;
  analyze: (blob: Blob) => Promise<CoverAnalysis>;
  makeThumb: (blob: Blob) => Promise<Blob | undefined>;
  now: () => number;
  timeoutMs: number;
  store: CoverStore;
  signal?: AbortSignal;
}
export function isAllowedCoverUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ALLOWED_COVER_HOSTS.includes(parsed.hostname);
  } catch {
    return false;
  }
}
function isAllowedRedirect(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    return (
      ALLOWED_COVER_HOSTS.includes(parsed.hostname) ||
      REDIRECT_HOSTS.includes(parsed.hostname) ||
      parsed.hostname.endsWith('.archive.org')
    );
  } catch {
    return false;
  }
}
/** URL de la miniatura pequeña (S) para la lista de candidatos. */
export function candidateThumbUrl(coverId: number): string {
  return `${OPEN_LIBRARY_COVERS}/b/id/${coverId}-S.jpg?default=false`;
}
/** Variantes de descarga: primero L (grande) y luego M (mediana). */
export function coverUrlVariants(coverId?: number, coverUrl?: string): string[] {
  const urls: string[] = [];
  if (coverId) {
    urls.push(`${OPEN_LIBRARY_COVERS}/b/id/${coverId}-L.jpg?default=false`);
    urls.push(`${OPEN_LIBRARY_COVERS}/b/id/${coverId}-M.jpg?default=false`);
  } else if (coverUrl) {
    urls.push(coverUrl);
    const medium = coverUrl.replace(/-L\.jpg/i, '-M.jpg');
    if (medium !== coverUrl) urls.push(medium);
  }
  return urls.filter(isAllowedCoverUrl);
}
export function describeCoverError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'No se pudo descargar la portada.';
}
/** Analiza la imagen en el navegador (dimensiones reales y si está en blanco). */
export async function analyzeImageBlob(blob: Blob): Promise<CoverAnalysis> {
  if (typeof createImageBitmap !== 'function') throw new Error('Este navegador no puede analizar imágenes.');
  const bitmap = await createImageBitmap(blob);
  try {
    const width = bitmap.width;
    const height = bitmap.height;
    const sampleWidth = 32;
    const sampleHeight = Math.max(1, Math.min(64, Math.round((sampleWidth * height) / Math.max(1, width))));
    const canvas = document.createElement('canvas');
    canvas.width = sampleWidth;
    canvas.height = sampleHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return { width, height, blank: false };
    context.drawImage(bitmap, 0, 0, sampleWidth, sampleHeight);
    const pixels = context.getImageData(0, 0, sampleWidth, sampleHeight).data;
    const count = sampleWidth * sampleHeight;
    let sum = 0;
    let sumSquares = 0;
    let nearWhite = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      const luminance = 0.299 * pixels[index] + 0.587 * pixels[index + 1] + 0.114 * pixels[index + 2];
      sum += luminance;
      sumSquares += luminance * luminance;
      if (luminance > 240) nearWhite += 1;
    }
    const mean = sum / count;
    const deviation = Math.sqrt(Math.max(0, sumSquares / count - mean * mean));
    const blank = deviation < 6 || nearWhite / count > 0.97;
    return { width, height, blank };
  } finally {
    if (typeof bitmap.close === 'function') bitmap.close();
  }
}
/** Miniatura 300×450 (recorte tipo «cover») en WebP, con JPEG como alternativa. */
export async function createCoverThumbnail(
  blob: Blob,
  width = COVER_THUMB_WIDTH,
  height = COVER_THUMB_HEIGHT,
): Promise<Blob | undefined> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return undefined;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    const scale = Math.max(width / bitmap.width, height / bitmap.height);
    const drawWidth = bitmap.width * scale;
    const drawHeight = bitmap.height * scale;
    context.drawImage(bitmap, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
    const toBlob = (type: string, quality: number) =>
      new Promise<Blob | undefined>((resolve) => {
        canvas.toBlob((result) => resolve(result ?? undefined), type, quality);
      });
    return (await toBlob('image/webp', 0.82)) ?? (await toBlob('image/jpeg', 0.82));
  } finally {
    if (typeof bitmap.close === 'function') bitmap.close();
  }
}
function resolveDeps(deps: CoverDeps = {}): ResolvedCoverDeps {
  return {
    fetchImpl: deps.fetchImpl ?? ((input, init) => fetch(input, init)),
    analyze: deps.analyze ?? analyzeImageBlob,
    makeThumb: deps.makeThumb ?? createCoverThumbnail,
    now: deps.now ?? (() => Date.now()),
    timeoutMs: deps.timeoutMs ?? COVER_TIMEOUT_MS,
    store: deps.store ?? defaultStore,
    signal: deps.signal,
  };
}
export function validateCoverAnalysis(analysis: CoverAnalysis): { ok: boolean; reason?: string } {
  if (analysis.width < COVER_MIN_WIDTH || analysis.height < COVER_MIN_HEIGHT) {
    return { ok: false, reason: `La portada es demasiado pequeña (${analysis.width}×${analysis.height}).` };
  }
  if (analysis.blank) return { ok: false, reason: 'La portada está en blanco.' };
  return { ok: true };
}
/** Descarga una portada con timeout, límite de tamaño y comprobaciones de origen. */
export async function fetchCoverBlob(url: string, deps: CoverDeps = {}): Promise<Blob> {
  const resolved = resolveDeps(deps);
  if (!isAllowedCoverUrl(url)) throw new Error('La portada no viene de covers.openlibrary.org.');
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, resolved.timeoutMs);
  const onAbort = () => controller.abort();
  resolved.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const response = await resolved.fetchImpl(url, { signal: controller.signal, redirect: 'follow' });
    if (response.url && !isAllowedRedirect(response.url)) throw new Error('La portada redirigió a un dominio no permitido.');
    if (!response.ok) throw new Error(`La portada respondió con un error ${response.status}.`);
    const contentType = (response.headers?.get?.('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/')) throw new Error('La respuesta no es una imagen.');
    const declared = Number(response.headers?.get?.('content-length') ?? '');
    if (Number.isFinite(declared) && declared > COVER_MAX_BYTES) throw new Error('La portada supera los 5 MB.');
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength === 0) throw new Error('La portada está vacía.');
    if (buffer.byteLength > COVER_MAX_BYTES) throw new Error('La portada supera los 5 MB.');
    return new Blob([buffer], { type: contentType || 'image/jpeg' });
  } catch (error) {
    if (resolved.signal?.aborted) throw error;
    if (timedOut) throw new Error('La descarga de la portada tardó más de 10 s.');
    throw error;
  } finally {
    clearTimeout(timer);
    resolved.signal?.removeEventListener('abort', onAbort);
  }
}
export async function sha256Blob(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }
  // Sin Web Crypto (contextos muy antiguos): hash estable de respaldo.
  let hash = 5381;
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < bytes.length; index += 1) hash = ((hash << 5) + hash + bytes[index]) >>> 0;
  return `fallback-${hash.toString(16)}-${bytes.length}`;
}
export interface CoverDownloadResult {
  cover: CoverFile | null;
  reason?: string;
}
/**
 * Descarga, valida, deduplica y guarda la portada de un candidato.
 * Prueba primero L y, si no vale, M. Devuelve null si ninguna es válida.
 */
export async function downloadCoverForCandidate(
  candidate: Pick<CanonicalCandidate, 'coverId' | 'coverUrl'>,
  deps: CoverDeps = {},
): Promise<CoverDownloadResult> {
  const resolved = resolveDeps(deps);
  const urls = coverUrlVariants(candidate.coverId, candidate.coverUrl);
  if (urls.length === 0) return { cover: null, reason: 'El candidato no tiene portada.' };
  let reason = 'No se pudo descargar la portada.';
  for (const url of urls) {
    try {
      const blob = await fetchCoverBlob(url, deps);
      const analysis = await resolved.analyze(blob);
      const validation = validateCoverAnalysis(analysis);
      if (!validation.ok) {
        reason = validation.reason ?? 'La portada no es válida.';
        continue;
      }
      const sha256 = await sha256Blob(blob);
      const existing = await resolved.store.get(sha256);
      if (existing) return { cover: existing };
      let thumbBlob: Blob | undefined;
      try {
        thumbBlob = await resolved.makeThumb(blob);
      } catch {
        thumbBlob = undefined;
      }
      const cover: CoverFile = {
        id: sha256,
        sha256,
        width: analysis.width,
        height: analysis.height,
        sourceUrl: url,
        mime: blob.type || 'image/jpeg',
        size: blob.size,
        blob,
        thumbBlob,
        createdAt: new Date(resolved.now()).toISOString(),
      };
      await resolved.store.save(cover);
      return { cover };
    } catch (error) {
      reason = describeCoverError(error);
    }
  }
  return { cover: null, reason };
}
// ------------------------------------------------ miniaturas de candidatos ---
const candidateThumbCache = new Map<number, string>();
const candidateThumbPending = new Map<number, Promise<string | undefined>>();
const candidateThumbListeners = new Set<() => void>();
export function getCandidateThumbSync(coverId?: number): string | undefined {
  if (!coverId) return undefined;
  return candidateThumbCache.get(coverId);
}
export function subscribeCandidateThumbs(listener: () => void): () => void {
  candidateThumbListeners.add(listener);
  return () => candidateThumbListeners.delete(listener);
}
/** Carga la miniatura S de un candidato (mismo origen permitido y por fetch). */
export async function loadCandidateThumb(coverId: number, deps: CoverDeps = {}): Promise<string | undefined> {
  if (candidateThumbCache.has(coverId)) return candidateThumbCache.get(coverId);
  const pending = candidateThumbPending.get(coverId);
  if (pending) return pending;
  const task = (async () => {
    try {
      const blob = await fetchCoverBlob(candidateThumbUrl(coverId), { ...deps, timeoutMs: deps.timeoutMs ?? COVER_TIMEOUT_MS });
      const url = URL.createObjectURL(blob);
      candidateThumbCache.set(coverId, url);
      candidateThumbListeners.forEach((listener) => listener());
      return url;
    } catch {
      return undefined;
    } finally {
      candidateThumbPending.delete(coverId);
    }
  })();
  candidateThumbPending.set(coverId, task);
  return task;
}
/** Solo para pruebas: vacía la caché de miniaturas. */
export function resetCandidateThumbCache(): void {
  candidateThumbCache.clear();
  candidateThumbPending.clear();
}
