/**
 * Progreso de lectura de los lectores (EPUB y PDF).
 *
 * - Guarda la posición exacta (CFI en EPUB, página en PDF), el capítulo o
 *   página, el porcentaje y la fecha.
 * - Escribe con retardo (debounce) y agrupando cambios para no saturar IndexedDB.
 * - Mantiene un espejo pequeño en localStorage que se actualiza al instante:
 *   si la app se cierra de forma inesperada, al reabrir se recupera ese punto.
 */
import type { ReadingProgress } from '@/models';
import { progressRepository } from '@/storage/repositories';
import { getActiveProfileId } from '@/profiles/activeProfile';

const MIRROR_PREFIX = 'folio.reader.progress.';
/** Tiempo sin cambios de posición antes de escribir en IndexedDB. */
export const PROGRESS_WRITE_DELAY_MS = 1200;

export interface ProgressSnapshot {
  /** Posición exacta: CFI de EPUB.js o `page:N` en PDF. */
  locator: string;
  chapter?: string;
  percentage: number;
  /** Página actual en los documentos paginados (PDF). */
  page?: number;
  /** Total de páginas del documento (PDF). */
  totalPages?: number;
}

export interface ProgressMirror extends ProgressSnapshot {
  bookId: string;
  /** Momento (ISO) en que se anotó el espejo. */
  at: string;
}

function mirrorKey(bookId: string, profileId: string): string {
  return `${MIRROR_PREFIX}${profileId}:${bookId}`;
}

/** Lee el espejo de localStorage (null si no existe o está corrupto). */
export function readProgressMirror(bookId: string, profileId: string = getActiveProfileId()): ProgressMirror | null {
  try {
    const raw = window.localStorage.getItem(mirrorKey(bookId, profileId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ProgressMirror>;
    if (typeof parsed.locator !== 'string' || !parsed.locator) return null;
    if (typeof parsed.percentage !== 'number' || !Number.isFinite(parsed.percentage)) return null;
    if (typeof parsed.at !== 'string') return null;
    return {
      bookId,
      locator: parsed.locator,
      chapter: typeof parsed.chapter === 'string' ? parsed.chapter : undefined,
      percentage: parsed.percentage,
      page: typeof parsed.page === 'number' && Number.isFinite(parsed.page) ? parsed.page : undefined,
      totalPages: typeof parsed.totalPages === 'number' && Number.isFinite(parsed.totalPages) ? parsed.totalPages : undefined,
      at: parsed.at,
    };
  } catch {
    return null;
  }
}

export function writeProgressMirror(entry: ProgressMirror, profileId: string = getActiveProfileId()): void {
  try {
    window.localStorage.setItem(mirrorKey(entry.bookId, profileId), JSON.stringify(entry));
  } catch {
    // Sin localStorage (modo privado estricto o cuota llena): el progreso sigue yendo a IndexedDB.
  }
}

export function clearProgressMirror(bookId: string, profileId: string = getActiveProfileId()): void {
  try {
    window.localStorage.removeItem(mirrorKey(bookId, profileId));
  } catch {
    // Nada que borrar.
  }
}

export interface ResumePoint {
  locator: string | null;
  percentage: number;
  chapter?: string;
  /** Página guardada (PDF), si la hay. */
  page?: number;
  source: 'db' | 'mirror' | 'none';
}

/**
 * Decide desde dónde reanudar: el espejo manda solo si es más reciente que lo
 * guardado en IndexedDB (por ejemplo, tras un cierre inesperado).
 */
export function resolveResumePoint(progress: ReadingProgress | undefined, mirror: ProgressMirror | null): ResumePoint {
  const dbAt = progress?.updatedAt ?? progress?.lastOpenedAt;
  const mirrorIsNewer = Boolean(
    mirror?.locator && (!dbAt || Date.parse(mirror.at) > Date.parse(dbAt)),
  );
  if (mirror && mirrorIsNewer) {
    return { locator: mirror.locator, percentage: mirror.percentage, chapter: mirror.chapter, page: mirror.page, source: 'mirror' };
  }
  if (progress?.locator) {
    return {
      locator: progress.locator,
      percentage: progress.percentage,
      chapter: progress.chapter,
      page: progress.page,
      source: 'db',
    };
  }
  return { locator: null, percentage: progress?.percentage ?? 0, chapter: progress?.chapter, page: progress?.page, source: 'none' };
}

/** Carga el progreso guardado y el espejo, y devuelve el punto de reanudación. */
export async function loadResumePoint(bookId: string, profileId: string = getActiveProfileId()): Promise<ResumePoint> {
  let progress: ReadingProgress | undefined;
  try {
    progress = await progressRepository.get(bookId, profileId);
  } catch {
    progress = undefined;
  }
  return resolveResumePoint(progress, readProgressMirror(bookId, profileId));
}

export interface ProgressWriter {
  /** Anota una posición nueva; se escribirá cuando pase el retardo sin cambios. */
  schedule(snapshot: ProgressSnapshot): void;
  /** Escribe ahora mismo lo pendiente (al salir, al ocultar la pestaña…). */
  flush(): Promise<void>;
  /** Cancela el temporizador pendiente sin escribir. */
  dispose(): void;
  hasPending(): boolean;
}

export interface ProgressWriterOptions {
  save: (snapshot: ProgressSnapshot) => Promise<void>;
  delay?: number;
  onSaved?: (snapshot: ProgressSnapshot) => void;
  onError?: (error: unknown) => void;
  /** Inyectables para las pruebas. */
  setTimer?: (handler: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
}

export function createProgressWriter(options: ProgressWriterOptions): ProgressWriter {
  const delay = options.delay ?? PROGRESS_WRITE_DELAY_MS;
  const setTimer = options.setTimer ?? ((handler, ms) => setTimeout(handler, ms));
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer));

  let pending: ProgressSnapshot | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let disposed = false;

  const clearPendingTimer = () => {
    if (timer != null) {
      clearTimer(timer);
      timer = null;
    }
  };

  const flush = async (): Promise<void> => {
    clearPendingTimer();
    if (inFlight) {
      await inFlight;
      if (!pending) return;
    }
    const snapshot = pending;
    if (!snapshot) return;
    pending = null;
    inFlight = (async () => {
      try {
        await options.save(snapshot);
        options.onSaved?.(snapshot);
      } catch (error) {
        options.onError?.(error);
      } finally {
        inFlight = null;
      }
    })();
    await inFlight;
  };

  return {
    schedule(snapshot) {
      if (disposed) return;
      pending = snapshot;
      clearPendingTimer();
      timer = setTimer(() => {
        timer = null;
        void flush();
      }, delay);
    },
    flush,
    dispose() {
      disposed = true;
      clearPendingTimer();
      pending = null;
    },
    hasPending() {
      return pending != null || inFlight != null;
    },
  };
}
