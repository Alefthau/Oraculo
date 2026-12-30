/**
 * Cola persistente de búsqueda de metadatos en lote.
 *
 * Sigue el mismo patrón que la cola de traducción de libros completos:
 * - Cada trabajo (`MetadataJob`) vive en IndexedDB: sobrevive a recargas y al
 *   cierre de la app (también en el APK). Al reabrir, los trabajos que estaban
 *   «en curso» vuelven a la cola.
 * - Concurrencia limitada (2 por defecto) para no saturar a Open Library.
 * - Resultado por libro: ≥95 se aplica sola (portada incluida); 70–94 queda en
 *   revisión para que la persona lo confirme; <70 se marca sin coincidencias y
 *   se prueba la detección de serie por el patrón del título.
 * - Ante errores temporales (red, timeout, 429, 5xx, circuito) reintenta con
 *   espera exponencial; al agotar intentos el trabajo queda fallido y se puede
 *   reintentar a mano.
 * - Pausar, reanudar, cancelar y reintentar son acciones explícitas.
 */
import type { Author, Book, BookProvider, MetadataJob, MetadataStatus } from '@/models';
import { describeProviderError, ProviderError } from './providers/errors';
import { openLibraryProvider } from './providers/openLibrary';
import { authorsRepository, booksRepository, metadataJobsRepository } from '@/storage/repositories';
import { newId } from '@/utils/id';
import { downloadCoverForCandidate } from './covers';
import type { CoverDeps } from './covers';
import { applyCandidateToBook, applyPatternSeries, markBookMetadataStatus } from './apply';
import { searchMetadataForBook } from './search';
import { LIBRARY_CHANGED_EVENT } from './events';
import type { SearchMetadataOptions } from './search';

export const DEFAULT_METADATA_CONCURRENCY = 2;
export const DEFAULT_METADATA_MAX_ATTEMPTS = 2;
export const DEFAULT_METADATA_RETRY_BASE_MS = 1500;

export interface MetadataJobRepository {
  getAll(): Promise<MetadataJob[]>;
  get(id: string): Promise<MetadataJob | undefined>;
  save(job: MetadataJob): Promise<void>;
  remove(id: string): Promise<void>;
}
export interface MetadataQueueDeps {
  provider?: BookProvider;
  jobs?: MetadataJobRepository;
  books?: Pick<typeof booksRepository, 'get' | 'getAll' | 'save'>;
  authors?: Pick<typeof authorsRepository, 'getAll'>;
  concurrency?: number;
  maxAttempts?: number;
  retryBaseMs?: number;
  now?: () => number;
  search?: typeof searchMetadataForBook;
  apply?: typeof applyCandidateToBook;
  downloadCover?: typeof downloadCoverForCandidate;
  markStatus?: typeof markBookMetadataStatus;
  patternSeries?: typeof applyPatternSeries;
  emitChange?: () => void;
  coverDeps?: CoverDeps;
}
export interface MetadataQueueCounters {
  total: number;
  queued: number;
  running: number;
  applied: number;
  review: number;
  notFound: number;
  failed: number;
  cancelled: number;
}
export interface MetadataQueueSnapshot {
  ready: boolean;
  paused: boolean;
  jobs: MetadataJob[];
  counters: MetadataQueueCounters;
}
const EMPTY_COUNTERS: MetadataQueueCounters = {
  total: 0,
  queued: 0,
  running: 0,
  applied: 0,
  review: 0,
  notFound: 0,
  failed: 0,
  cancelled: 0,
};
function defaultEmitChange(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
}
function errorCodeOf(error: unknown): string {
  if (error instanceof ProviderError) return error.code;
  if (error instanceof Error && error.name === 'AbortError') return 'cancelled';
  return 'unknown';
}
/** ¿Merece la pena reintentar este error? Los 4xx (salvo 429) y «not_found» no. */
export function isRetryableMetadataError(error: unknown): boolean {
  if (!(error instanceof ProviderError)) return error instanceof Error && error.name !== 'AbortError';
  switch (error.code) {
    case 'timeout':
    case 'rate_limited':
    case 'network':
    case 'circuit_open':
      return true;
    case 'http':
      return error.status == null || error.status >= 500;
    case 'invalid_response':
      return true;
    case 'not_found':
    default:
      return false;
  }
}
function summarizeCounters(jobs: MetadataJob[]): MetadataQueueCounters {
  const counters: MetadataQueueCounters = { ...EMPTY_COUNTERS, total: jobs.length };
  for (const job of jobs) {
    switch (job.status) {
      case 'queued':
        counters.queued += 1;
        break;
      case 'running':
        counters.running += 1;
        break;
      case 'review':
        counters.review += 1;
        break;
      case 'failed':
        counters.failed += 1;
        break;
      case 'cancelled':
        counters.cancelled += 1;
        break;
      case 'done':
        if (job.outcome === 'not_found') counters.notFound += 1;
        else counters.applied += 1;
        break;
      default:
        break;
    }
  }
  return counters;
}
export interface MetadataQueue {
  subscribe(listener: () => void): () => void;
  getSnapshot(): MetadataQueueSnapshot;
  init(): Promise<void>;
  enqueue(bookIds: string[]): Promise<MetadataJob[]>;
  pause(): void;
  resume(): void;
  cancelJob(id: string): Promise<void>;
  retryJob(id: string): Promise<boolean>;
  retryFailed(): Promise<number>;
  dismissJob(id: string): Promise<void>;
  clearFinished(): Promise<number>;
  /** Da por aplicados los trabajos «por revisar» de un libro (al aplicar desde la ficha). */
  resolveReview(bookId: string): Promise<number>;
  /**
   * Aplica el candidato guardado de un trabajo «por revisar» (o de uno sin
   * coincidencias que tenga candidato), con el porcentaje que sea y sin tocar
   * los campos bloqueados del libro.
   */
  acceptJob(id: string): Promise<boolean>;
  /** Acepta de una vez todos los trabajos «por revisar», sea cual sea su porcentaje. */
  acceptAllReview(): Promise<number>;
  /** Solo para pruebas: espera a que no quede ningún trabajo en curso. */
  idle(): Promise<void>;
}
/** Crea una cola de metadatos con dependencias inyectables (pruebas). */
export function createMetadataQueue(deps: MetadataQueueDeps = {}): MetadataQueue {
  const provider = deps.provider ?? openLibraryProvider;
  const jobRepo: MetadataJobRepository = deps.jobs ?? metadataJobsRepository;
  const books = deps.books ?? booksRepository;
  const authors = deps.authors ?? authorsRepository;
  const concurrency = Math.max(1, Math.min(4, deps.concurrency ?? DEFAULT_METADATA_CONCURRENCY));
  const maxAttempts = Math.max(1, deps.maxAttempts ?? DEFAULT_METADATA_MAX_ATTEMPTS);
  const retryBaseMs = deps.retryBaseMs ?? DEFAULT_METADATA_RETRY_BASE_MS;
  const now = deps.now ?? (() => Date.now());
  const search = deps.search ?? searchMetadataForBook;
  const apply = deps.apply ?? applyCandidateToBook;
  const downloadCover = deps.downloadCover ?? downloadCoverForCandidate;
  const markStatus = deps.markStatus ?? markBookMetadataStatus;
  const patternSeries = deps.patternSeries ?? applyPatternSeries;
  const emitChange = deps.emitChange ?? defaultEmitChange;
  const listeners = new Set<() => void>();
  const running = new Set<string>();
  const controllers = new Map<string, AbortController>();
  const notBefore = new Map<string, number>();
  let jobs: MetadataJob[] = [];
  let ready = false;
  let initPromise: Promise<void> | null = null;
  let paused = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let snapshot: MetadataQueueSnapshot = { ready: false, paused: false, jobs: [], counters: { ...EMPTY_COUNTERS } };

  function emit(): void {
    jobs.sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
    snapshot = { ready, paused, jobs: jobs.map((job) => ({ ...job })), counters: summarizeCounters(jobs) };
    listeners.forEach((listener) => listener());
  }
  function iso(): string {
    return new Date(now()).toISOString();
  }
  function replaceJob(job: MetadataJob): void {
    const index = jobs.findIndex((item) => item.id === job.id);
    if (index >= 0) jobs[index] = job;
    else jobs.push(job);
  }
  async function saveJob(job: MetadataJob): Promise<void> {
    replaceJob(job);
    await jobRepo.save(job);
  }
  async function markIfNotMatched(bookId: string, status: MetadataStatus, confidence?: number): Promise<void> {
    try {
      const book = await books.get(bookId);
      if (!book || book.isDemo) return;
      if (book.metadataStatus === 'matched') return;
      await markStatus(bookId, status, confidence);
    } catch {
      // El estado de la ficha es informativo: un fallo aquí no invalida el trabajo.
    }
  }
  function schedulePump(waitMs: number): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void pump();
    }, Math.max(10, waitMs));
  }
  async function pump(): Promise<void> {
    if (!ready || paused) return;
    while (running.size < concurrency) {
      const at = now();
      const queued = jobs.filter((job) => job.status === 'queued' && !running.has(job.id));
      let next: MetadataJob | undefined;
      let minWait = Infinity;
      for (const job of queued) {
        const wait = (notBefore.get(job.id) ?? 0) - at;
        if (wait <= 0) {
          next = job;
          break;
        }
        minWait = Math.min(minWait, wait);
      }
      if (!next) {
        if (Number.isFinite(minWait)) schedulePump(minWait);
        return;
      }
      running.add(next.id);
      void processJob(next);
    }
  }
  async function processJob(queuedJob: MetadataJob): Promise<void> {
    const controller = new AbortController();
    controllers.set(queuedJob.id, controller);
    notBefore.delete(queuedJob.id);
    try {
      const current = await jobRepo.get(queuedJob.id);
      if (!current || current.status !== 'queued') return;
      const startedAt = iso();
      const attempts = current.attempts + 1;
      await saveJob({
        ...current,
        status: 'running',
        attempts,
        startedAt,
        updatedAt: startedAt,
        error: undefined,
        errorCode: undefined,
      });
      emit();
      const book: Book | undefined = await books.get(current.bookId);
      if (!book || book.isDemo) {
        await saveJob({ ...(jobs.find((item) => item.id === current.id) ?? current), status: 'cancelled', updatedAt: iso(), finishedAt: iso() });
        return;
      }
      const authorList: Author[] = await authors.getAll();
      const options: SearchMetadataOptions = { provider, signal: controller.signal };
      const { candidates } = await search(book, authorList, options);
      if (controller.signal.aborted) {
        await markCancelled(current.id);
        return;
      }
      const latest = jobs.find((item) => item.id === current.id) ?? current;
      if (latest.status === 'cancelled') return;
      const top = candidates[0];
      const finishedAt = iso();
      if (top && top.match.decision === 'apply') {
        let cover: { sha256: string; sourceUrl?: string } | null = null;
        if (top.candidate.coverId || top.candidate.coverUrl) {
          try {
            const result = await downloadCover(top.candidate, { ...(deps.coverDeps ?? {}), signal: controller.signal });
            if (result.cover) cover = { sha256: result.cover.sha256, sourceUrl: result.cover.sourceUrl };
          } catch {
            cover = null;
          }
        }
        if (controller.signal.aborted) {
          await markCancelled(current.id);
          return;
        }
        await apply(book.id, top.candidate, { score: top.match.score, cover });
        await saveJob({
          ...latest,
          status: 'done',
          outcome: 'applied',
          candidate: top.candidate,
          score: top.match.score,
          finishedAt,
          updatedAt: finishedAt,
        });
        emitChange();
      } else if (top && top.match.decision === 'review') {
        await saveJob({
          ...latest,
          status: 'review',
          outcome: 'review',
          candidate: top.candidate,
          score: top.match.score,
          finishedAt,
          updatedAt: finishedAt,
        });
        await markIfNotMatched(book.id, 'review', top.match.score);
        await tryPatternSeries(book.id);
        emitChange();
      } else {
        await saveJob({
          ...latest,
          status: 'done',
          outcome: 'not_found',
          score: top?.match.score,
          candidate: top?.candidate,
          finishedAt,
          updatedAt: finishedAt,
        });
        await markIfNotMatched(book.id, 'not_found', top?.match.score);
        const detected = await tryPatternSeries(book.id);
        if (detected) emitChange();
      }
    } catch (error) {
      await handleError(queuedJob.id, error, controller.signal.aborted);
    } finally {
      controllers.delete(queuedJob.id);
      running.delete(queuedJob.id);
      emit();
      void pump();
    }
  }
  async function tryPatternSeries(bookId: string): Promise<boolean> {
    try {
      const result = await patternSeries(bookId);
      return Boolean(result);
    } catch {
      return false;
    }
  }
  async function markCancelled(jobId: string): Promise<void> {
    const job = await jobRepo.get(jobId);
    if (!job) return;
    if (job.status === 'cancelled') return;
    await saveJob({ ...job, status: 'cancelled', finishedAt: iso(), updatedAt: iso() });
  }
  async function handleError(jobId: string, error: unknown, aborted: boolean): Promise<void> {
    const job = await jobRepo.get(jobId);
    if (!job) return;
    if (aborted || (error instanceof Error && error.name === 'AbortError') || job.status === 'cancelled') {
      if (job.status !== 'cancelled') await saveJob({ ...job, status: 'cancelled', error: undefined, errorCode: undefined, finishedAt: iso(), updatedAt: iso() });
      return;
    }
    const code = errorCodeOf(error);
    const message = describeProviderError(error);
    const retryable = isRetryableMetadataError(error);
    if (retryable && job.attempts < maxAttempts) {
      const wait = retryBaseMs * 2 ** Math.max(0, job.attempts - 1);
      notBefore.set(jobId, now() + wait);
      await saveJob({ ...job, status: 'queued', error: message, errorCode: code, updatedAt: iso() });
      return;
    }
    await saveJob({ ...job, status: 'failed', error: message, errorCode: code, finishedAt: iso(), updatedAt: iso() });
    await markIfNotMatched(job.bookId, 'error');
  }
  async function init(): Promise<void> {
    if (ready) return;
    if (initPromise) return initPromise;
    initPromise = (async () => {
      const stored = await jobRepo.getAll();
      jobs = stored.map((job) => (job.status === 'running' ? { ...job, status: 'queued' as const } : job));
      for (const job of jobs) {
        if (stored.find((item) => item.id === job.id)?.status === 'running') await jobRepo.save(job);
      }
      ready = true;
      emit();
      void pump();
    })();
    try {
      await initPromise;
    } finally {
      initPromise = null;
    }
  }
  async function enqueue(bookIds: string[]): Promise<MetadataJob[]> {
    await init();
    const active = new Set(jobs.filter((job) => job.status === 'queued' || job.status === 'running').map((job) => job.bookId));
    const created: MetadataJob[] = [];
    const at = iso();
    for (const bookId of bookIds) {
      if (active.has(bookId)) continue;
      const book = await books.get(bookId);
      if (!book || book.isDemo) continue;
      // Un trabajo nuevo sustituye a los terminados del mismo libro.
      for (const old of jobs.filter((job) => job.bookId === bookId && job.status !== 'queued' && job.status !== 'running')) {
        await jobRepo.remove(old.id);
        jobs = jobs.filter((job) => job.id !== old.id);
      }
      const job: MetadataJob = { id: newId('mjob'), bookId, status: 'queued', attempts: 0, createdAt: at, updatedAt: at };
      await jobRepo.save(job);
      jobs.push(job);
      created.push(job);
      active.add(bookId);
    }
    if (created.length > 0) {
      emit();
      void pump();
    }
    return created;
  }
  function pause(): void {
    if (paused) return;
    paused = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    emit();
  }
  function resume(): void {
    if (!paused) return;
    paused = false;
    emit();
    void pump();
  }
  async function cancelJob(id: string): Promise<void> {
    const job = jobs.find((item) => item.id === id) ?? (await jobRepo.get(id));
    if (!job) return;
    if (job.status === 'queued') {
      await saveJob({ ...job, status: 'cancelled', finishedAt: iso(), updatedAt: iso() });
      emit();
      return;
    }
    if (job.status === 'running') {
      await saveJob({ ...job, status: 'cancelled', finishedAt: iso(), updatedAt: iso() });
      controllers.get(id)?.abort();
      emit();
    }
  }
  async function retryJob(id: string): Promise<boolean> {
    await init();
    const job = jobs.find((item) => item.id === id);
    if (!job) return false;
    const retryable = job.status === 'failed' || job.status === 'cancelled' || job.status === 'review' || (job.status === 'done' && job.outcome === 'not_found');
    if (!retryable) return false;
    notBefore.delete(id);
    await saveJob({
      ...job,
      status: 'queued',
      outcome: undefined,
      attempts: 0,
      error: undefined,
      errorCode: undefined,
      startedAt: undefined,
      finishedAt: undefined,
      updatedAt: iso(),
    });
    emit();
    void pump();
    return true;
  }
  async function retryFailed(): Promise<number> {
    await init();
    const failed = jobs.filter(
      (job) => job.status === 'failed' || job.status === 'cancelled' || (job.status === 'done' && job.outcome === 'not_found'),
    );
    for (const job of failed) await retryJob(job.id);
    return failed.length;
  }
  async function dismissJob(id: string): Promise<void> {
    const job = jobs.find((item) => item.id === id);
    if (!job || job.status === 'running' || job.status === 'queued') return;
    await jobRepo.remove(id);
    jobs = jobs.filter((item) => item.id !== id);
    notBefore.delete(id);
    emit();
  }
  async function clearFinished(): Promise<number> {
    const finished = jobs.filter((job) => job.status === 'done' || job.status === 'failed' || job.status === 'cancelled');
    for (const job of finished) {
      await jobRepo.remove(job.id);
      notBefore.delete(job.id);
    }
    jobs = jobs.filter((job) => job.status !== 'done' && job.status !== 'failed' && job.status !== 'cancelled');
    emit();
    return finished.length;
  }
  async function resolveReview(bookId: string): Promise<number> {
    await init();
    let count = 0;
    for (const job of jobs.filter((item) => item.bookId === bookId && item.status === 'review')) {
      const at = iso();
      await saveJob({ ...job, status: 'done', outcome: 'applied', finishedAt: job.finishedAt ?? at, updatedAt: at });
      count += 1;
    }
    if (count > 0) emit();
    return count;
  }
  /**
   * Aplica el candidato guardado de un trabajo. Vale para los «por revisar»
   * (cualquier porcentaje) y para los que no llegaron al umbral pero traen un
   * candidato. Los campos bloqueados del libro se respetan en `apply`.
   */
  async function acceptJob(id: string): Promise<boolean> {
    await init();
    const job = jobs.find((item) => item.id === id);
    if (!job || !job.candidate) return false;
    const acceptable = job.status === 'review' || (job.status === 'done' && job.outcome === 'not_found');
    if (!acceptable) return false;
    const book = await books.get(job.bookId);
    if (!book || book.isDemo) return false;
    let cover: { sha256: string; sourceUrl?: string } | null = null;
    if (job.candidate.coverId || job.candidate.coverUrl) {
      try {
        const result = await downloadCover(job.candidate, { ...(deps.coverDeps ?? {}) });
        if (result.cover) cover = { sha256: result.cover.sha256, sourceUrl: result.cover.sourceUrl };
      } catch {
        cover = null;
      }
    }
    try {
      await apply(book.id, job.candidate, { score: job.score, cover });
    } catch {
      return false;
    }
    const at = iso();
    await saveJob({ ...job, status: 'done', outcome: 'applied', finishedAt: at, updatedAt: at });
    emitChange();
    emit();
    return true;
  }
  async function acceptAllReview(): Promise<number> {
    await init();
    const targets = jobs.filter((job) => job.status === 'review' && job.candidate);
    let count = 0;
    for (const job of targets) {
      if (await acceptJob(job.id)) count += 1;
    }
    return count;
  }
  function idle(): Promise<void> {
    const done = () => running.size === 0 && timer === undefined && (paused || !jobs.some((job) => job.status === 'queued'));
    if (done()) return Promise.resolve();
    return new Promise((resolve) => {
      const check = () => {
        if (done()) resolve();
        else setTimeout(check, 5);
      };
      setTimeout(check, 5);
    });
  }
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    init,
    enqueue,
    pause,
    resume,
    cancelJob,
    retryJob,
    retryFailed,
    dismissJob,
    clearFinished,
    resolveReview,
    acceptJob,
    acceptAllReview,
    idle,
  };
}
/** Cola única de la aplicación. */
export const metadataQueue = createMetadataQueue();
