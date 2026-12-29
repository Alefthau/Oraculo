/**
 * Cola persistente de traducción de libros completos (Fase 12).
 *
 * - El trabajo (`Translation`) y sus bloques (`TranslationBlock`) viven en
 *   IndexedDB: sobreviven a recargas y cierres. Al reabrir, cualquier trabajo
 *   que quedó «en marcha» pasa a «en pausa» (motivo: cierre) y se reanuda solo
 *   si la clave de OpenRouter está disponible en esta sesión.
 * - Procesa en orden, una petición cada vez (concurrencia 1), con una ventana
 *   de ~18 peticiones por minuto para respetar los límites gratuitos típicos.
 * - Ante 429 espera lo que indique `Retry-After` (o espera exponencial) y
 *   reintenta; si se agotan los reintentos o la espera es desmesurada, pausa
 *   automáticamente. Ante 402, 401, falta de clave o caída de red también
 *   pausa en vez de insistir; los bloques fallidos se pueden reintentar.
 * - Reutiliza la caché de la Fase 11: si un bloque ya estaba traducido con el
 *   mismo idioma, modelo, estilo y glosario, se copia sin pedir nada a la API.
 * - Al terminar sin fallos construye el EPUB 3 traducido y lo guarda como un
 *   libro nuevo enlazado al original (`originalBookId`).
 * - Nunca escribe en consola ni guarda la clave: la clave la usa el servicio
 *   de OpenRouter, no esta cola.
 */
import type {
  Book,
  GlossaryEntry,
  Translation,
  TranslationBlock,
  TranslationJobOptions,
  TranslationPauseReason,
  TranslationSegment,
  TranslationUsage,
} from '@/models';
import { TRANSLATION_PAUSE_REASON_LABELS } from '@/models';
import {
  booksRepository,
  filesRepository,
  glossaryRepository,
  progressRepository,
  translationBlocksRepository,
  translationSegmentsRepository,
  translationsRepository,
} from '@/storage/repositories';
import { newId } from '@/utils/id';
import { isOpenRouterConfigured, isOpenRouterError, OpenRouterError, translateText } from '../openRouterService';
import type { TranslationRequest, TranslationResult } from '../openRouterService';
import { MAX_TRANSLATION_CHARS, languageName } from '../translationPrompt';
import { sha256Hex as sha256Text, stripMarkup } from '../translationFormat';
import { buildTranslatedEpub } from './buildTranslatedEpub';
import { extractEpub } from './extractEpub';
import { extractPdf } from './extractPdf';
import { chunkBlocks, type PlannedBlock, type PlannedChunk } from './plan';
import type { ExtractedBook } from './types';
import { sha256Hex as sha256Buffer } from '@/services/import/epubImporter';
import { removeBook as removeLibraryBook } from '@/services/library/libraryService';

/** Ventana de ritmo por defecto: 18 peticiones por minuto. */
export const DEFAULT_RATE_LIMIT = { windowMs: 60_000, maxRequests: 18 };
export const DEFAULT_RETRY_BASE_MS = 700;
/** Espera máxima aceptable de un Retry-After antes de pausar (30 s). */
export const DEFAULT_MAX_RETRY_WAIT_MS = 30_000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 120_000;
/** Texto de contexto máximo que se envía de los bloques vecinos. */
const CONTEXT_LIMIT = 500;

/** Repositorios que usa la cola (inyectables en pruebas). */
export interface QueueRepos {
  translations: Pick<typeof translationsRepository, 'getAll' | 'get' | 'save' | 'remove'>;
  blocks: Pick<typeof translationBlocksRepository, 'getByJob' | 'save' | 'saveMany' | 'removeByJob'>;
  segments: Pick<typeof translationSegmentsRepository, 'getByBook' | 'saveMany'>;
  books: Pick<typeof booksRepository, 'get' | 'save' | 'remove'>;
  files: Pick<typeof filesRepository, 'save' | 'remove'>;
  glossary: Pick<typeof glossaryRepository, 'getAll'>;
  progress: Pick<typeof progressRepository, 'remove'>;
}

export interface TranslationQueueDeps extends QueueRepos {
  translate: (request: TranslationRequest) => Promise<TranslationResult>;
  isReady: () => boolean;
  extract: (book: Book) => Promise<ExtractedBook>;
  buildEpub: typeof buildTranslatedEpub;
  sha256: (buffer: ArrayBuffer) => Promise<string>;
  deleteOutputBook: (bookId: string) => Promise<void>;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  now: () => string;
  randomId: () => string;
  languageName: (code: string) => string;
  onLibraryChanged?: () => void;
  rateLimit?: { windowMs: number; maxRequests: number };
  retryBaseMs?: number;
  maxRetryWaitMs?: number;
  requestTimeoutMs?: number;
  generator?: string;
}

/** Sesión en curso de un trabajo (para estimar el tiempo restante). */
export interface TranslationSessionStats {
  jobId: string;
  startedAt: number;
  blocksDone: number;
  requests: number;
  cacheHits: number;
}

export interface TranslationQueueSnapshot {
  ready: boolean;
  jobs: Translation[];
  activeJobId: string | null;
  session: TranslationSessionStats | null;
  /** Aviso de la última pausa automática (para mostrar un toast una vez). */
  notice: { message: string; at: number } | null;
}

export interface CreateJobInput {
  book: Book;
  extracted: ExtractedBook;
  options: Omit<TranslationJobOptions, 'glossaryHash'> & { glossaryHash?: string };
  languageFrom: string;
  languageTo: string;
  /** Plan ya calculado en la interfaz (evita reextraer). */
  plan: {
    blocks: PlannedBlock[];
    chapters: Translation['chapters'];
    totalBlocks: number;
    totalChapters: number;
  };
}

export interface TranslationQueue {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => TranslationQueueSnapshot;
  init: () => Promise<void>;
  createJob: (input: CreateJobInput) => Promise<Translation>;
  pauseJob: (jobId: string) => Promise<void>;
  resumeJob: (jobId: string) => Promise<void>;
  cancelJob: (jobId: string) => Promise<void>;
  retryFailed: (jobId: string) => Promise<void>;
  discardJob: (jobId: string) => Promise<void>;
  clearNotice: () => void;
  /** Relee los trabajos guardados (por ejemplo tras borrar un libro). */
  syncJobs: () => Promise<void>;
  /** Espera a que el trabajo (o todos) deje de ejecutarse; útil en pruebas. */
  waitForIdle: (jobId?: string) => Promise<void>;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener('abort', finish, { once: true });
  });
}

/** Clave de caché de un bloque: hash del original + idioma + modelo + estilo + glosario. */
export function blockCacheKey(
  hash: string,
  from: string,
  to: string,
  model: string,
  style: string,
  glossaryHash: string,
): string {
  return `${hash}|${from}|${to}|${model}|${style}|${glossaryHash}`;
}

/** Id determinista del segmento de caché de un bloque (independiente del trabajo). */
export function buildBlockSegmentId(
  bookId: string,
  from: string,
  to: string,
  hash: string,
  model: string,
  style: string,
  glossaryHash: string,
): string {
  const fingerprint = sha256Text(`${model}|${style}|${glossaryHash}`).slice(0, 16);
  return `tseg:${bookId}:block:${from}:${to}:${hash}:${fingerprint}`;
}

/** Huella del glosario: mismo conjunto de términos → misma huella. */
export function glossaryFingerprint(entries: GlossaryEntry[]): string {
  const canonical = [...entries]
    .map((entry) => `${entry.source.trim()}=>${entry.target.trim()}`)
    .sort()
    .join('\n');
  return sha256Text(canonical).slice(0, 16);
}

/** Reparte la traducción de una tanda entre sus bloques (párrafos). */
export function splitChunkTranslation(translated: string, expected: number): string[] {
  const clean = translated.trim();
  if (expected <= 1) return [clean];
  const parts = clean
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === expected) return parts;
  // Si el modelo juntó o separó párrafos, no se pierde nada: todo el texto va
  // al primer bloque y los demás quedan vacíos (el EPUB omite los vacíos).
  return [clean, ...Array.from({ length: expected - 1 }, () => '')];
}

function computeProgress(completed: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((completed / total) * 100)));
}

function addUsage(usage: TranslationUsage, result?: { promptTokens?: number; completionTokens?: number }): void {
  if (!result) return;
  const prompt = typeof result.promptTokens === 'number' ? result.promptTokens : 0;
  const completion = typeof result.completionTokens === 'number' ? result.completionTokens : 0;
  usage.promptTokens += prompt;
  usage.completionTokens += completion;
  usage.totalTokens = usage.promptTokens + usage.completionTokens;
}

function toOpenRouterError(error: unknown): OpenRouterError {
  if (isOpenRouterError(error)) return error;
  if (error instanceof OpenRouterError) return error;
  const message = error instanceof Error && error.message ? error.message : 'Fallo desconocido al traducir.';
  return new OpenRouterError('unknown', message, { cause: error });
}

function contextBeforeOf(chunks: PlannedChunk[], index: number, byIndex: Map<number, TranslationBlock>): string | undefined {
  if (index <= 0) return undefined;
  const previous = chunks[index - 1];
  const plain = previous.blockIndexes
    .map((i) => byIndex.get(i)?.sourcePlain ?? '')
    .filter(Boolean)
    .join(' ');
  if (!plain) return undefined;
  return plain.length > CONTEXT_LIMIT ? plain.slice(plain.length - CONTEXT_LIMIT) : plain;
}

function contextAfterOf(chunks: PlannedChunk[], index: number, byIndex: Map<number, TranslationBlock>): string | undefined {
  if (index >= chunks.length - 1) return undefined;
  const next = chunks[index + 1];
  const plain = next.blockIndexes
    .map((i) => byIndex.get(i)?.sourcePlain ?? '')
    .filter(Boolean)
    .join(' ');
  if (!plain) return undefined;
  return plain.length > CONTEXT_LIMIT ? plain.slice(0, CONTEXT_LIMIT) : plain;
}

type ChunkOutcome =
  | { kind: 'ok'; failed: boolean }
  | { kind: 'paused'; reason: TranslationPauseReason; error?: OpenRouterError }
  | { kind: 'cancelled' };

interface JobControl {
  controller: AbortController | null;
  running: boolean;
  paused: boolean;
  cancelled: boolean;
  done: Promise<void> | null;
  session: TranslationSessionStats | null;
}

/** Crea la cola con sus dependencias; en producción se usa el singleton `translationQueue`. */
export function createTranslationQueue(deps: TranslationQueueDeps): TranslationQueue {
  const listeners = new Set<() => void>();
  const controls = new Map<string, JobControl>();
  const requestTimes: number[] = [];
  let jobs = new Map<string, Translation>();
  let initialized: Promise<void> | null = null;
  let snapshot: TranslationQueueSnapshot = {
    ready: false,
    jobs: [],
    activeJobId: null,
    session: null,
    notice: null,
  };
  const rateLimit = deps.rateLimit ?? DEFAULT_RATE_LIMIT;
  const retryBaseMs = deps.retryBaseMs ?? DEFAULT_RETRY_BASE_MS;
  const maxRetryWaitMs = deps.maxRetryWaitMs ?? DEFAULT_MAX_RETRY_WAIT_MS;
  const generator = deps.generator ?? 'Pliego';

  const publish = (patch: Partial<TranslationQueueSnapshot> = {}) => {
    const sorted = [...jobs.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    snapshot = { ...snapshot, ...patch, jobs: sorted };
    for (const listener of listeners) listener();
  };

  const controlOf = (jobId: string): JobControl => {
    let control = controls.get(jobId);
    if (!control) {
      control = { controller: null, running: false, paused: false, cancelled: false, done: null, session: null };
      controls.set(jobId, control);
    }
    return control;
  };

  const setNotice = (message: string) => {
    snapshot = { ...snapshot, notice: { message, at: Date.now() } };
  };

  const waitForRateLimit = async (signal: AbortSignal): Promise<void> => {
    // Ventana deslizante: nunca más de `maxRequests` en `windowMs`.
    for (let guard = 0; guard < 1000; guard += 1) {
      if (signal.aborted) return;
      const now = Date.now();
      while (requestTimes.length > 0 && now - requestTimes[0] >= rateLimit.windowMs) requestTimes.shift();
      if (requestTimes.length < rateLimit.maxRequests) {
        requestTimes.push(Date.now());
        return;
      }
      const wait = requestTimes[0] + rateLimit.windowMs - now + 5;
      await deps.sleep(Math.max(1, wait), signal);
    }
  };

  const retryWait = (error: OpenRouterError, attempt: number): number => {
    const retryAfter = error.retryAfterSeconds && error.retryAfterSeconds > 0 ? error.retryAfterSeconds * 1000 : 0;
    const backoff = retryBaseMs * Math.pow(2, Math.max(0, attempt - 1));
    return Math.min(Math.max(retryAfter, backoff), 10 * 60_000);
  };

  const persistJob = async (jobId: string, patch: Partial<Translation>): Promise<Translation | null> => {
    const current = await deps.translations.get(jobId);
    if (!current) return null;
    const next: Translation = { ...current, ...patch, updatedAt: deps.now() };
    await deps.translations.save(next);
    jobs.set(jobId, next);
    return next;
  };

  const saveOutputBook = async (job: Translation, blocks: TranslationBlock[]): Promise<Book | null> => {
    const original = await deps.books.get(job.originalBookId);
    const options = job.options;
    if (!original || !options) return null;
    const languageLabel = deps.languageName(job.languageTo);
    const sourceLanguageLabel = deps.languageName(job.languageFrom);
    const chapters = (job.chapters ?? [])
      .map((chapter) => {
        const chapterBlocks = blocks
          .filter((block) => block.chapterIndex === chapter.index && block.status === 'done' && block.translation?.trim())
          .sort((a, b) => a.index - b.index)
          .map((block) => ({ kind: block.kind, translation: block.translation ?? '' }));
        // El índice del EPUB traducido usa el título traducido si el capítulo
        // empieza por un título; si no, conserva el título original.
        const firstBlock = chapterBlocks[0];
        const translatedTitle = firstBlock && firstBlock.kind === 'title' ? stripMarkup(firstBlock.translation) : '';
        return { title: translatedTitle || chapter.title, sourceHref: chapter.href, blocks: chapterBlocks };
      })
      .filter((chapter) => chapter.blocks.length > 0);
    if (chapters.length === 0) return null;
    let cover = undefined;
    if (original.coverRef && original.coverRef.startsWith('data:')) {
      const match = original.coverRef.match(/^data:([^;]+);base64,(.*)$/);
      if (match) {
        try {
          const binary = atob(match[2]);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
          cover = { data: bytes, mimeType: match[1], fileName: `cover.${match[1].split('/')[1] ?? 'jpg'}` };
        } catch {
          cover = undefined;
        }
      }
    }
    const now = deps.now();
    const title = `${original.title} (${languageLabel})`;
    const built = await deps.buildEpub({
      title,
      originalTitle: original.title,
      author: job.authorName,
      language: job.languageTo,
      sourceLanguage: job.languageFrom,
      sourceIdentifier: original.isbn || original.checksum,
      identifier: `urn:uuid:${deps.randomId()}`,
      date: now,
      modified: now,
      chapters,
      cover,
      model: options.model,
      generator,
      languageLabel,
      sourceLanguageLabel,
    });
    const buffer = built.data.buffer.slice(built.data.byteOffset, built.data.byteOffset + built.data.byteLength) as ArrayBuffer;
    const checksum = await deps.sha256(buffer);
    const bookId = `book-${deps.randomId()}`;
    const fileId = `file-${deps.randomId()}`;
    const file = {
      id: fileId,
      bookId,
      name: built.fileName,
      mimeType: built.mimeType,
      size: built.data.byteLength,
      blob: new Blob([new Uint8Array(built.data).buffer as ArrayBuffer], { type: built.mimeType }),
      createdAt: now,
    };
    await deps.files.save(file);
    const book: Book = {
      id: bookId,
      title,
      subtitle: `Traducción al ${languageLabel}`,
      description: original.description,
      language: job.languageTo,
      format: 'epub',
      authorIds: [...(original.authorIds ?? [])],
      tagIds: [...(original.tagIds ?? [])],
      coverRef: built.coverDataUrl ?? original.coverRef,
      fileRef: fileId,
      fileSize: built.data.byteLength,
      checksum,
      sourceId: original.sourceId,
      originalBookId: original.id,
      addedAt: now,
      updatedAt: now,
      readingStatus: 'unread',
      favorite: false,
      metadata: { edition: 'Traducción automática' },
    };
    await deps.books.save(book);
    deps.onLibraryChanged?.();
    return book;
  };

  const autoPause = async (
    jobId: string,
    reason: TranslationPauseReason,
    error: OpenRouterError | undefined,
    patch: Partial<Translation>,
  ): Promise<void> => {
    const message = TRANSLATION_PAUSE_REASON_LABELS[reason];
    const updated = await persistJob(jobId, {
      ...patch,
      status: 'paused',
      pauseReason: reason,
      lastError: error?.message ?? patch.lastError,
      errorSummary: error?.message ?? patch.errorSummary,
    });
    setNotice(updated ? `«${updated.titleSnapshot ?? 'Traducción'}»: ${message}` : message);
    publish({ activeJobId: null, session: null });
  };

  const runJob = async (jobId: string): Promise<void> => {
    const control = controlOf(jobId);
    if (control.running) return;
    control.running = true;
    control.paused = false;
    control.cancelled = false;
    control.controller = new AbortController();
    const signal = control.controller.signal;
    const session: TranslationSessionStats = { jobId, startedAt: Date.now(), blocksDone: 0, requests: 0, cacheHits: 0 };
    control.session = session;
    publish({ activeJobId: jobId, session });
    try {
      const stored = await deps.translations.get(jobId);
      if (!stored || !stored.options) return;
      const job =
        (await persistJob(jobId, {
          status: 'running',
          startedAt: stored.startedAt ?? deps.now(),
          pauseReason: undefined,
          lastError: undefined,
        })) ?? stored;
      publish();
      const options = job.options;
      if (!options) return;
      const allBlocks = (await deps.blocks.getByJob(jobId)).sort((a, b) => a.index - b.index);
      if (allBlocks.length === 0) {
        await persistJob(jobId, { status: 'failed', errorSummary: 'El trabajo no tiene bloques que traducir.', lastError: 'Sin bloques' });
        publish({ activeJobId: null, session: null });
        return;
      }
      const glossary = await deps.glossary.getAll();
      const cachedSegments = await deps.segments.getByBook(job.originalBookId);
      const cacheIndex = new Map<string, TranslationSegment>();
      for (const segment of cachedSegments) {
        if (segment.scope !== 'block') continue;
        cacheIndex.set(
          blockCacheKey(segment.textHash, segment.languageFrom, segment.languageTo, segment.model, segment.style, segment.glossaryHash ?? ''),
          segment,
        );
      }
      const planned: PlannedBlock[] = allBlocks.map((block) => ({
        chapterIndex: block.chapterIndex,
        chapterTitle: block.chapterTitle,
        kind: block.kind,
        sourceText: block.sourceText,
        sourcePlain: block.sourcePlain,
        sourceHash: block.sourceHash,
      }));
      const chunks = chunkBlocks(planned, options.blockSize);
      const byIndex = new Map(allBlocks.map((block) => [block.index, block]));
      const usage: TranslationUsage = job.usage
        ? { ...job.usage }
        : { requests: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 };
      let completedBlocks = allBlocks.filter((block) => block.status === 'done').length;
      let failedBlocks = allBlocks.filter((block) => block.status === 'failed').length;
      const totalBlocks = allBlocks.length;

      const snapshotPatch = (extra: Partial<Translation> = {}): Partial<Translation> => ({
        completedBlocks,
        failedBlocks,
        progress: computeProgress(completedBlocks, totalBlocks),
        usage: { ...usage },
        ...extra,
      });

      const markFailed = async (blocks: TranslationBlock[], error: OpenRouterError, attempts: number): Promise<void> => {
        const now = deps.now();
        for (const block of blocks) {
          block.status = 'failed';
          block.attempts += attempts;
          block.error = error.message;
          block.errorCode = error.code;
          block.updatedAt = now;
        }
        await deps.blocks.saveMany(blocks);
        failedBlocks += blocks.length;
      };

      const processChunk = async (chunk: PlannedChunk): Promise<ChunkOutcome> => {
        if (control.cancelled) return { kind: 'cancelled' };
        if (control.paused) return { kind: 'paused', reason: 'user' };
        const chunkBlocksList = chunk.blockIndexes
          .map((index) => byIndex.get(index))
          .filter((block): block is TranslationBlock => Boolean(block));
        const pending = chunkBlocksList.filter((block) => block.status === 'pending');
        if (pending.length === 0) return { kind: 'ok', failed: false };

        // 1. Caché de bloques (Fase 11/12): mismo original, idioma, modelo, estilo y glosario.
        const hits: Array<{ block: TranslationBlock; segment: TranslationSegment }> = [];
        const missing: TranslationBlock[] = [];
        for (const block of pending) {
          const key = blockCacheKey(
            block.sourceHash,
            job.languageFrom,
            job.languageTo,
            options.model,
            options.style,
            options.glossaryHash ?? '',
          );
          const segment = cacheIndex.get(key);
          if (segment) hits.push({ block, segment });
          else missing.push(block);
        }
        if (hits.length > 0) {
          const now = deps.now();
          for (const { block, segment } of hits) {
            block.status = 'done';
            block.translation = segment.translation;
            block.translatedAt = now;
            block.updatedAt = now;
            block.warnings = segment.warnings;
            block.glossaryMissed = segment.glossaryMissed;
            block.error = undefined;
            block.errorCode = undefined;
            completedBlocks += 1;
            session.blocksDone += 1;
            session.cacheHits += 1;
          }
          await deps.blocks.saveMany(hits.map((hit) => hit.block));
          await persistJob(jobId, snapshotPatch({ currentChapter: chunk.chapterIndex + 1, currentChapterTitle: hits[hits.length - 1].block.chapterTitle }));
          publish();
        }
        if (missing.length === 0) return { kind: 'ok', failed: false };

        // 2. Petición a OpenRouter con reintentos.
        const textToTranslate = missing.map((block) => block.sourceText).join('\n\n');
        if (textToTranslate.length > MAX_TRANSLATION_CHARS) {
          const error = new OpenRouterError('bad-request', 'La tanda supera el máximo de caracteres que acepta el prompt.');
          await markFailed(missing, error, 0);
          await persistJob(jobId, snapshotPatch({ errorSummary: error.message, lastError: error.message }));
          publish();
          return { kind: 'ok', failed: true };
        }
        const contextBefore = options.contextBefore ? contextBeforeOf(chunks, chunk.index, byIndex) : undefined;
        const contextAfter = options.contextAfter ? contextAfterOf(chunks, chunk.index, byIndex) : undefined;
        let translated: TranslationResult | null = null;
        let retriesUsed = 0;
        for (;;) {
          if (control.cancelled) return { kind: 'cancelled' };
          if (control.paused) return { kind: 'paused', reason: 'user' };
          await waitForRateLimit(signal);
          if (control.cancelled) return { kind: 'cancelled' };
          if (control.paused) return { kind: 'paused', reason: 'user' };
          try {
            usage.requests += 1;
            session.requests += 1;
            translated = await deps.translate({
              text: textToTranslate,
              languageFrom: job.languageFrom === 'und' ? undefined : job.languageFrom,
              languageTo: job.languageTo,
              model: options.model,
              style: options.style,
              contextBefore,
              contextAfter,
              glossary,
              preserveTags: options.preserveTags,
              // Varios bloques unidos con una línea en blanco: la respuesta se
              // reparte párrafo a párrafo entre los bloques de la tanda.
              paragraphs: true,
              signal,
              timeoutMs: deps.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS,
            });
            addUsage(usage, translated.usage);
            break;
          } catch (rawError) {
            const error = toOpenRouterError(rawError);
            if (control.cancelled) return { kind: 'cancelled' };
            if (control.paused) return { kind: 'paused', reason: 'user' };
            if (error.code === 'cancelled') {
              // La petición se abortó porque se pidió pausa o cancelación.
              return control.cancelled ? { kind: 'cancelled' } : { kind: 'paused', reason: 'user' };
            }
            if (error.code === 'insufficient-credit') return { kind: 'paused', reason: 'credit', error };
            if (error.code === 'invalid-key') return { kind: 'paused', reason: 'auth', error };
            if (error.code === 'no-key' || error.code === 'locked') return { kind: 'paused', reason: 'not-configured', error };
            if (error.code === 'model-unavailable') return { kind: 'paused', reason: 'not-configured', error };
            if (error.code === 'rate-limit') {
              const wait = retryWait(error, retriesUsed + 1);
              if (retriesUsed < options.retries && wait <= maxRetryWaitMs) {
                retriesUsed += 1;
                await deps.sleep(wait, signal);
                continue;
              }
              return { kind: 'paused', reason: 'rate-limit', error };
            }
            if (error.code === 'network' || error.code === 'timeout' || error.code === 'server') {
              if (retriesUsed < options.retries) {
                retriesUsed += 1;
                await deps.sleep(retryWait(error, retriesUsed), signal);
                continue;
              }
              await markFailed(missing, error, retriesUsed);
              await persistJob(jobId, snapshotPatch({ errorSummary: error.message, lastError: error.message }));
              publish();
              return { kind: 'paused', reason: 'network', error };
            }
            // Errores de contenido (respuesta vacía, inválida, petición rechazada…).
            if ((error.code === 'invalid-response' || error.code === 'empty-response') && retriesUsed < options.retries) {
              retriesUsed += 1;
              await deps.sleep(retryWait(error, retriesUsed), signal);
              continue;
            }
            await markFailed(missing, error, retriesUsed);
            await persistJob(jobId, snapshotPatch({ errorSummary: error.message, lastError: error.message }));
            publish();
            return { kind: 'ok', failed: true };
          }
        }

        // 3. Reparto de la traducción entre los bloques y caché.
        const pieces = splitChunkTranslation(translated.text, missing.length);
        const now = deps.now();
        const segments: TranslationSegment[] = [];
        missing.forEach((block, index) => {
          const piece = pieces[index] ?? '';
          block.status = 'done';
          block.translation = piece;
          block.attempts += retriesUsed;
          block.translatedAt = now;
          block.updatedAt = now;
          block.warnings = translated?.warnings;
          block.glossaryMissed = translated?.glossaryMissed;
          block.error = undefined;
          block.errorCode = undefined;
          completedBlocks += 1;
          session.blocksDone += 1;
          const segment: TranslationSegment = {
            id: buildBlockSegmentId(
              job.originalBookId,
              job.languageFrom,
              job.languageTo,
              block.sourceHash,
              options.model,
              options.style,
              options.glossaryHash ?? '',
            ),
            bookId: job.originalBookId,
            scope: 'block',
            sourceText: block.sourceText,
            sourcePlain: block.sourcePlain,
            textHash: block.sourceHash,
            languageFrom: job.languageFrom,
            languageTo: job.languageTo,
            model: options.model,
            style: options.style,
            glossaryHash: options.glossaryHash,
            translation: piece,
            glossaryMissed: translated?.glossaryMissed,
            warnings: translated?.warnings,
            chapter: block.chapterTitle,
            createdAt: now,
            updatedAt: now,
          };
          segments.push(segment);
          cacheIndex.set(
            blockCacheKey(block.sourceHash, job.languageFrom, job.languageTo, options.model, options.style, options.glossaryHash ?? ''),
            segment,
          );
        });
        await deps.blocks.saveMany(missing);
        if (segments.length > 0) await deps.segments.saveMany(segments);
        await persistJob(
          jobId,
          snapshotPatch({
            currentChapter: chunk.chapterIndex + 1,
            currentChapterTitle: missing[missing.length - 1].chapterTitle,
          }),
        );
        publish();
        return { kind: 'ok', failed: false };
      };

      let outcome: ChunkOutcome = { kind: 'ok', failed: false };
      for (const chunk of chunks) {
        outcome = await processChunk(chunk);
        if (outcome.kind !== 'ok') break;
      }

      if (outcome.kind === 'cancelled') {
        await persistJob(jobId, snapshotPatch({ status: 'cancelled', pauseReason: undefined, lastError: undefined }));
        publish({ activeJobId: null, session: null });
        return;
      }
      if (outcome.kind === 'paused') {
        await autoPause(jobId, outcome.reason, outcome.error, snapshotPatch());
        return;
      }

      // Fin de la cola: ¿quedan pendientes o fallidos?
      const latestBlocks = await deps.blocks.getByJob(jobId);
      const pendingLeft = latestBlocks.filter((block) => block.status === 'pending').length;
      const failedLeft = latestBlocks.filter((block) => block.status === 'failed').length;
      if (pendingLeft > 0) {
        await persistJob(jobId, snapshotPatch({ status: 'paused', pauseReason: 'user' }));
        publish({ activeJobId: null, session: null });
        return;
      }
      if (failedLeft > 0) {
        const message = `${failedLeft} ${failedLeft === 1 ? 'bloque quedó' : 'bloques quedaron'} sin traducir. Puedes reintentarlos.`;
        await persistJob(jobId, snapshotPatch({ status: 'failed', errorSummary: message, lastError: message, pauseReason: undefined }));
        setNotice(message);
        publish({ activeJobId: null, session: null });
        return;
      }
      // Todo traducido: construir el EPUB y guardarlo como libro nuevo.
      const current = await deps.translations.get(jobId);
      if (!current) return;
      let outputBookId: string | undefined;
      try {
        const saved = await saveOutputBook(current, latestBlocks);
        outputBookId = saved?.id;
      } catch (error) {
        const message = error instanceof Error && error.message ? error.message : 'No se pudo construir el EPUB traducido.';
        await persistJob(jobId, snapshotPatch({ status: 'failed', errorSummary: `No se pudo construir el EPUB: ${message}`, lastError: message }));
        setNotice('No se pudo construir el EPUB traducido.');
        publish({ activeJobId: null, session: null });
        return;
      }
      if (!outputBookId) {
        const message = 'No se pudo guardar el libro traducido (falta el original o sus capítulos).';
        await persistJob(jobId, snapshotPatch({ status: 'failed', errorSummary: message, lastError: message }));
        publish({ activeJobId: null, session: null });
        return;
      }
      await persistJob(jobId, {
        ...snapshotPatch(),
        status: 'completed',
        progress: 100,
        outputBookId,
        completedAt: deps.now(),
        pauseReason: undefined,
        errorSummary: undefined,
        lastError: undefined,
      });
      setNotice(`«${current.titleSnapshot ?? 'Traducción'}» traducido. Ya está en tu biblioteca.`);
      publish({ activeJobId: null, session: null });
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : 'Fallo inesperado de la cola de traducción.';
      try {
        await persistJob(jobId, { status: 'failed', errorSummary: message, lastError: message });
      } catch {
        // Sin persistencia no hay nada más que hacer.
      }
      publish({ activeJobId: null, session: null });
    } finally {
      control.running = false;
      control.session = null;
      control.controller = null;
      if (snapshot.activeJobId === jobId) publish({ activeJobId: null, session: null });
    }
  };

  const start = (jobId: string): Promise<void> => {
    const control = controlOf(jobId);
    if (control.running) return control.done ?? Promise.resolve();
    const promise = runJob(jobId);
    control.done = promise;
    return promise;
  };

  const init = (): Promise<void> => {
    if (initialized) return initialized;
    initialized = (async () => {
      const stored = await deps.translations.getAll();
      const recovered: string[] = [];
      const now = deps.now();
      for (const job of stored) {
        if (job.status === 'running' || job.status === 'queued') {
          const next: Translation = { ...job, status: 'paused', pauseReason: 'closed', updatedAt: now };
          await deps.translations.save(next);
          jobs.set(next.id, next);
          recovered.push(next.id);
        } else {
          jobs.set(job.id, job);
        }
      }
      publish({ ready: true });
      if (recovered.length > 0 && deps.isReady()) {
        for (const jobId of recovered) void start(jobId);
      }
    })();
    return initialized;
  };

  const createJob = async (input: CreateJobInput): Promise<Translation> => {
    const glossary = await deps.glossary.getAll();
    const glossaryHash = input.options.glossaryHash ?? glossaryFingerprint(glossary);
    const now = deps.now();
    const jobId = `tr-${deps.randomId()}`;
    const options: TranslationJobOptions = { ...input.options, glossaryHash };
    const totalBlocks = input.plan.blocks.length;
    const job: Translation = {
      id: jobId,
      originalBookId: input.book.id,
      languageFrom: input.languageFrom || 'und',
      languageTo: input.languageTo,
      provider: 'openrouter',
      model: options.model,
      status: 'queued',
      progress: 0,
      createdAt: now,
      updatedAt: now,
      titleSnapshot: input.extracted.title || input.book.title,
      authorName: input.extracted.author,
      sourceFormat: input.extracted.format,
      outputFormat: 'epub',
      chapters: input.plan.chapters,
      totalChapters: input.plan.totalChapters,
      totalBlocks,
      completedBlocks: 0,
      failedBlocks: 0,
      options,
      usage: { requests: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    };
    const blocks: TranslationBlock[] = input.plan.blocks.map((block, index) => ({
      id: `${jobId}:${String(index).padStart(5, '0')}`,
      jobId,
      index,
      chapterIndex: block.chapterIndex,
      chapterTitle: block.chapterTitle,
      kind: block.kind,
      sourceText: block.sourceText,
      sourcePlain: block.sourcePlain,
      sourceHash: block.sourceHash,
      status: 'pending',
      attempts: 0,
      updatedAt: now,
    }));
    await deps.blocks.saveMany(blocks);
    await deps.translations.save(job);
    jobs.set(jobId, job);
    publish();
    if (deps.isReady()) {
      void start(jobId);
    } else {
      await autoPause(jobId, 'not-configured', undefined, {});
    }
    return job;
  };

  const pauseJob = async (jobId: string): Promise<void> => {
    const control = controls.get(jobId);
    const job = jobs.get(jobId) ?? (await deps.translations.get(jobId));
    if (!job) return;
    if (control?.running) {
      control.paused = true;
      control.controller?.abort();
      await control.done;
      return;
    }
    if (job.status === 'paused' || job.status === 'completed' || job.status === 'cancelled') return;
    await persistJob(jobId, { status: 'paused', pauseReason: 'user', lastError: undefined });
    publish();
  };

  const resumeJob = async (jobId: string): Promise<void> => {
    const job = await deps.translations.get(jobId);
    if (!job) return;
    if (job.status === 'completed' || job.status === 'running') return;
    if (!deps.isReady()) {
      await autoPause(jobId, 'not-configured', undefined, {});
      return;
    }
    await persistJob(jobId, { status: 'running', pauseReason: undefined, lastError: undefined, errorSummary: undefined, startedAt: job.startedAt ?? deps.now() });
    publish();
    void start(jobId);
  };

  const cancelJob = async (jobId: string): Promise<void> => {
    const control = controls.get(jobId);
    const job = await deps.translations.get(jobId);
    if (!job) return;
    if (control?.running) {
      control.cancelled = true;
      control.controller?.abort();
      await control.done;
      return;
    }
    await persistJob(jobId, { status: 'cancelled', pauseReason: undefined, lastError: undefined });
    publish();
  };

  const retryFailed = async (jobId: string): Promise<void> => {
    const job = await deps.translations.get(jobId);
    if (!job) return;
    const blocks = await deps.blocks.getByJob(jobId);
    const failed = blocks.filter((block) => block.status === 'failed');
    const now = deps.now();
    for (const block of failed) {
      block.status = 'pending';
      block.error = undefined;
      block.errorCode = undefined;
      block.updatedAt = now;
    }
    if (failed.length > 0) await deps.blocks.saveMany(failed);
    await persistJob(jobId, {
      status: 'paused',
      pauseReason: 'user',
      failedBlocks: 0,
      errorSummary: undefined,
      lastError: undefined,
      progress: computeProgress(job.completedBlocks ?? 0, job.totalBlocks ?? blocks.length),
    });
    publish();
    await resumeJob(jobId);
  };

  const discardJob = async (jobId: string): Promise<void> => {
    const control = controls.get(jobId);
    if (control?.running) {
      control.cancelled = true;
      control.controller?.abort();
      await control.done;
    }
    const job = await deps.translations.get(jobId);
    if (job?.outputBookId) {
      try {
        await deps.deleteOutputBook(job.outputBookId);
      } catch {
        // Si el libro ya no existe, se sigue con el trabajo.
      }
    }
    await deps.blocks.removeByJob(jobId);
    await deps.translations.remove(jobId);
    jobs.delete(jobId);
    controls.delete(jobId);
    publish();
    deps.onLibraryChanged?.();
  };

  const waitForIdle = async (jobId?: string): Promise<void> => {
    const targets = jobId ? [controls.get(jobId)] : [...controls.values()];
    for (const control of targets) {
      if (control?.done) await control.done;
    }
  };

  const syncJobs = async (): Promise<void> => {
    const stored = await deps.translations.getAll();
    const next = new Map<string, Translation>();
    for (const job of stored) next.set(job.id, job);
    jobs = next;
    publish();
  };

  const getSnapshot = (): TranslationQueueSnapshot => snapshot;

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot,
    init,
    createJob,
    pauseJob,
    resumeJob,
    cancelJob,
    retryFailed,
    discardJob,
    clearNotice: () => {
      snapshot = { ...snapshot, notice: null };
    },
    syncJobs,
    waitForIdle,
  };
}

/** Extrae el libro original desde su archivo guardado en IndexedDB. */
export async function extractBookFromFile(book: Book): Promise<ExtractedBook> {
  if (!book.fileRef) {
    throw new Error('El libro no tiene archivo guardado en este dispositivo.');
  }
  const file = await filesRepository.get(book.fileRef);
  if (!file || !file.blob) {
    throw new Error('No se encontró el archivo del libro en este dispositivo. Vuelve a importarlo.');
  }
  const buffer = await file.blob.arrayBuffer();
  if (book.format === 'epub') return extractEpub(buffer, book.title);
  if (book.format === 'pdf') return extractPdf(buffer, book.title);
  throw new Error('Por ahora solo se pueden traducir libros en EPUB o PDF.');
}

/** Dependencias reales de producción. */
export function defaultQueueDeps(): TranslationQueueDeps {
  return {
    translations: translationsRepository,
    blocks: translationBlocksRepository,
    segments: translationSegmentsRepository,
    books: booksRepository,
    files: filesRepository,
    glossary: glossaryRepository,
    progress: progressRepository,
    translate: translateText,
    isReady: () => isOpenRouterConfigured(),
    extract: extractBookFromFile,
    buildEpub: buildTranslatedEpub,
    sha256: sha256Buffer,
    deleteOutputBook: removeLibraryBook,
    sleep: defaultSleep,
    now: () => new Date().toISOString(),
    randomId: () => newId(),
    languageName,
    onLibraryChanged: () => {
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('pliego:library-changed'));
    },
    generator: 'Pliego 0.6.0',
  };
}

/** Cola única de la aplicación. */
export const translationQueue: TranslationQueue = createTranslationQueue(defaultQueueDeps());
