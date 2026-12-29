import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Book, Translation } from '@/models';
import { clearAllData } from '@/storage/db';
import {
  booksRepository,
  filesRepository,
  glossaryRepository,
  progressRepository,
  translationBlocksRepository,
  translationSegmentsRepository,
  translationsRepository,
} from '@/storage/repositories';
import { OpenRouterError } from '../openRouterService';
import type { TranslationRequest, TranslationResult } from '../openRouterService';
import { buildTranslatedEpub } from './buildTranslatedEpub';
import { buildTranslationPlan } from './plan';
import {
  blockCacheKey,
  buildBlockSegmentId,
  createTranslationQueue,
  glossaryFingerprint,
  splitChunkTranslation,
  type CreateJobInput,
  type TranslationQueue,
  type TranslationQueueDeps,
} from './queue';
import type { ExtractedBook } from './types';

const BASE = '2026-01-15T10:00:00.000Z';

function makeBook(): Book {
  return {
    id: 'book-original',
    title: 'Cuaderno de faros',
    language: 'es',
    format: 'epub',
    authorIds: [],
    tagIds: [],
    fileRef: 'file-original',
    addedAt: BASE,
    updatedAt: BASE,
    readingStatus: 'unread',
    favorite: false,
  };
}

function makeExtracted(): ExtractedBook {
  const block = (kind: 'title' | 'paragraph', sourceText: string) => ({
    kind,
    sourceText,
    sourcePlain: sourceText,
    sourceHash: `hash-${sourceText}`,
  });
  return {
    format: 'epub',
    title: 'Cuaderno de faros',
    author: 'Clara Vela',
    language: 'es',
    languageSource: 'metadata',
    chapters: [
      {
        index: 0,
        title: 'Capítulo primero',
        href: 'OEBPS/text/cap1.xhtml',
        blocks: [block('title', 'La costa'), block('paragraph', 'El faro amaneció.'), block('paragraph', 'La bruma cubría el puerto.')],
      },
      {
        index: 1,
        title: 'Capítulo segundo',
        href: 'OEBPS/text/cap2.xhtml',
        blocks: [block('title', 'El puerto'), block('paragraph', 'Los barcos volvían.')],
      },
    ],
  };
}

function echoTranslate(request: TranslationRequest): TranslationResult {
  return {
    text: request.text
      .split('\n\n')
      .map((part) => `[EN] ${part}`)
      .join('\n\n'),
    model: request.model ?? 'openrouter/free',
    usage: { promptTokens: 12, completionTokens: 18 },
  };
}

function jobInput(overrides: Partial<CreateJobInput> = {}): CreateJobInput {
  const extracted = overrides.extracted ?? makeExtracted();
  const plan = buildTranslationPlan(extracted, 1500);
  return {
    book: makeBook(),
    extracted,
    options: {
      model: 'openrouter/free',
      style: 'natural',
      blockSize: 1500,
      contextBefore: false,
      contextAfter: false,
      preserveTags: true,
      retries: 2,
      outputFormat: 'epub',
    },
    languageFrom: 'es',
    languageTo: 'en',
    plan: { blocks: plan.blocks, chapters: plan.chapters, totalBlocks: plan.totalBlocks, totalChapters: plan.totalChapters },
    ...overrides,
  };
}

interface DeferredCall {
  request: TranslationRequest;
  resolve: (result: TranslationResult) => void;
}

function deferredTranslator() {
  const calls: DeferredCall[] = [];
  const translate = vi.fn(
    (request: TranslationRequest) =>
      new Promise<TranslationResult>((resolve, reject) => {
        calls.push({ request, resolve });
        request.signal?.addEventListener('abort', () => reject(new OpenRouterError('cancelled', 'Petición cancelada')));
      }),
  );
  return { translate, calls };
}

function makeQueue(overrides: Partial<TranslationQueueDeps> = {}): { queue: TranslationQueue; deps: TranslationQueueDeps } {
  let counter = 0;
  let tick = 0;
  const deps: TranslationQueueDeps = {
    translations: translationsRepository,
    blocks: translationBlocksRepository,
    segments: translationSegmentsRepository,
    books: booksRepository,
    files: filesRepository,
    glossary: glossaryRepository,
    progress: progressRepository,
    translate: vi.fn(async (request: TranslationRequest) => echoTranslate(request)),
    isReady: () => true,
    extract: async () => {
      throw new Error('La cola no extrae: recibe el plan ya calculado.');
    },
    buildEpub: buildTranslatedEpub,
    sha256: async () => 'checksum-fijo',
    deleteOutputBook: vi.fn(async (bookId: string) => {
      await booksRepository.remove(bookId);
    }),
    sleep: vi.fn(async () => {}),
    now: () => new Date(Date.parse(BASE) + tick++ * 1000).toISOString(),
    randomId: () => `id-${++counter}`,
    languageName: (code: string) => ({ es: 'Español', en: 'Inglés', fr: 'Francés' })[code] ?? code,
    rateLimit: { windowMs: 60_000, maxRequests: 1000 },
    ...overrides,
  };
  return { queue: createTranslationQueue(deps), deps };
}

async function waitFor(condition: () => boolean, label = 'condición'): Promise<void> {
  for (let i = 0; i < 400; i += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`No se cumplió: ${label}`);
}

beforeEach(async () => {
  await clearAllData();
  await booksRepository.save(makeBook());
});

describe('utilidades de la cola', () => {
  it('splitChunkTranslation reparte por párrafos y no pierde texto si no coinciden', () => {
    expect(splitChunkTranslation('Uno.\n\nDos.\n\nTres.', 3)).toEqual(['Uno.', 'Dos.', 'Tres.']);
    expect(splitChunkTranslation('  Solo uno.  ', 1)).toEqual(['Solo uno.']);
    expect(splitChunkTranslation('Todo junto.', 3)).toEqual(['Todo junto.', '', '']);
    expect(splitChunkTranslation('Uno.\nDos.\n\nTres.', 2)).toEqual(['Uno.\nDos.', 'Tres.']);
  });

  it('la clave de caché y el id de segmento dependen de idioma, modelo, estilo y glosario', () => {
    const base = blockCacheKey('h', 'es', 'en', 'openrouter/free', 'natural', 'g1');
    expect(base).toBe('h|es|en|openrouter/free|natural|g1');
    expect(blockCacheKey('h', 'es', 'fr', 'openrouter/free', 'natural', 'g1')).not.toBe(base);
    expect(blockCacheKey('h', 'es', 'en', 'otro/modelo', 'natural', 'g1')).not.toBe(base);
    expect(blockCacheKey('h', 'es', 'en', 'openrouter/free', 'natural', 'g2')).not.toBe(base);
    const id = buildBlockSegmentId('book-1', 'es', 'en', 'h', 'openrouter/free', 'natural', 'g1');
    expect(id.startsWith('tseg:book-1:block:es:en:h:')).toBe(true);
    expect(buildBlockSegmentId('book-1', 'es', 'en', 'h', 'openrouter/free', 'natural', 'g2')).not.toBe(id);
    expect(glossaryFingerprint([])).toBe(glossaryFingerprint([]));
  });
});

describe('cola de traducción de libros', () => {
  it('traduce todos los bloques, guarda el EPUB como libro nuevo enlazado y mide el consumo', async () => {
    const built: Array<Awaited<ReturnType<typeof buildTranslatedEpub>>> = [];
    const buildEpub = vi.fn(async (input: Parameters<typeof buildTranslatedEpub>[0]) => {
      const result = await buildTranslatedEpub(input);
      built.push(result);
      return result;
    });
    const { queue, deps } = makeQueue({ buildEpub });
    await queue.init();
    const job = await queue.createJob(jobInput());
    expect(job.status).toBe('queued');
    await queue.waitForIdle(job.id);

    const stored = await translationsRepository.get(job.id);
    expect(stored?.status).toBe('completed');
    expect(stored?.progress).toBe(100);
    expect(stored?.completedBlocks).toBe(5);
    expect(stored?.failedBlocks).toBe(0);
    expect(stored?.totalChapters).toBe(2);
    expect(stored?.completedAt).toBeTruthy();
    expect(stored?.outputBookId).toBeTruthy();
    expect(stored?.usage).toMatchObject({ requests: 2, promptTokens: 24, completionTokens: 36, totalTokens: 60 });
    expect(deps.translate).toHaveBeenCalledTimes(2);
    const firstRequest = (deps.translate as ReturnType<typeof vi.fn>).mock.calls[0][0] as TranslationRequest;
    expect(firstRequest.languageFrom).toBe('es');
    expect(firstRequest.languageTo).toBe('en');
    expect(firstRequest.preserveTags).toBe(true);
    // Cada tanda lleva varios bloques unidos por una línea en blanco y pide al
    // modelo que devuelva un párrafo por bloque.
    expect(firstRequest.paragraphs).toBe(true);
    expect(firstRequest.text).toContain('\n\n');

    const blocks = await translationBlocksRepository.getByJob(job.id);
    expect(blocks).toHaveLength(5);
    expect(blocks.every((block) => block.status === 'done')).toBe(true);
    expect(blocks[0].translation).toBe('[EN] La costa');

    const output = await booksRepository.get(stored?.outputBookId ?? '');
    expect(output?.title).toBe('Cuaderno de faros (Inglés)');
    expect(output?.subtitle).toBe('Traducción al Inglés');
    expect(output?.originalBookId).toBe('book-original');
    expect(output?.format).toBe('epub');
    expect(output?.language).toBe('en');
    expect(output?.checksum).toBe('checksum-fijo');
    expect(output?.metadata?.edition).toBe('Traducción automática');
    expect(output?.fileRef).toBeTruthy();
    const file = await filesRepository.get(output?.fileRef ?? '');
    expect(file?.mimeType).toBe('application/epub+zip');
    expect(file?.name).toBe('Cuaderno de faros (Ingles).epub');
    expect(file?.size).toBe(built[0].data.byteLength);
    const zip = await JSZip.loadAsync(built[0].data);
    const opf = (await zip.file('OEBPS/content.opf')?.async('string')) ?? '';
    expect(opf).toContain('<dc:language>en</dc:language>');
    expect(opf).toContain('<dc:source>Cuaderno de faros — Clara Vela</dc:source>');
    expect(opf).toContain('<dc:creator id="creator">Clara Vela</dc:creator>');
    const nav = (await zip.file('OEBPS/nav.xhtml')?.async('string')) ?? '';
    // El índice usa el título traducido del primer bloque.
    expect(nav).toContain('[EN] La costa');
    expect(nav).toContain('[EN] El puerto');
    const one = (await zip.file('OEBPS/chapter-001.xhtml')?.async('string')) ?? '';
    expect(one).toContain('<h2 id="ch-1">[EN] La costa</h2>');
    expect(one).toContain('<p>[EN] El faro amaneció.</p>');
    expect(queue.getSnapshot().notice?.message).toContain('Ya está en tu biblioteca');
  });

  it('reutiliza la caché de bloques y no vuelve a llamar a la API con los mismos parámetros', async () => {
    const { queue, deps } = makeQueue();
    await queue.init();
    const first = await queue.createJob(jobInput());
    await queue.waitForIdle(first.id);
    expect(deps.translate).toHaveBeenCalledTimes(2);

    const second = await queue.createJob(jobInput());
    await queue.waitForIdle(second.id);
    expect(deps.translate).toHaveBeenCalledTimes(2);
    const stored = await translationsRepository.get(second.id);
    expect(stored?.status).toBe('completed');
    expect(stored?.usage?.requests).toBe(0);
    const blocks = await translationBlocksRepository.getByJob(second.id);
    expect(blocks.every((block) => block.translation?.startsWith('[EN] '))).toBe(true);

    // Con otro idioma destino la caché no sirve y se pide de nuevo.
    const third = await queue.createJob(jobInput({ languageTo: 'fr' }));
    await queue.waitForIdle(third.id);
    expect(deps.translate).toHaveBeenCalledTimes(4);
  });

  it('pausa mientras hay una petición en curso, conserva lo hecho y reanuda desde ahí', async () => {
    const { translate, calls } = deferredTranslator();
    const { queue } = makeQueue({ translate });
    await queue.init();
    const job = await queue.createJob(jobInput());
    await waitFor(() => calls.length === 1, 'primera petición');
    expect(queue.getSnapshot().activeJobId).toBe(job.id);
    expect(queue.getSnapshot().session?.requests).toBe(1);

    await queue.pauseJob(job.id);
    let stored = await translationsRepository.get(job.id);
    expect(stored?.status).toBe('paused');
    expect(stored?.pauseReason).toBe('user');
    expect(queue.getSnapshot().activeJobId).toBeNull();
    expect(queue.getSnapshot().session).toBeNull();

    await queue.resumeJob(job.id);
    await waitFor(() => calls.length === 2, 'reanudación');
    stored = await translationsRepository.get(job.id);
    expect(stored?.status).toBe('running');
    expect(stored?.pauseReason).toBeUndefined();
    calls[1].resolve(echoTranslate(calls[1].request));
    await waitFor(() => calls.length === 3, 'segunda tanda');
    calls[2].resolve(echoTranslate(calls[2].request));
    await queue.waitForIdle(job.id);
    stored = await translationsRepository.get(job.id);
    expect(stored?.status).toBe('completed');
    const blocks = await translationBlocksRepository.getByJob(job.id);
    expect(blocks.every((block) => block.status === 'done')).toBe(true);
  });

  it('cancelar detiene el trabajo y conserva lo ya traducido', async () => {
    const { translate, calls } = deferredTranslator();
    const { queue } = makeQueue({ translate });
    await queue.init();
    const job = await queue.createJob(jobInput());
    await waitFor(() => calls.length === 1, 'primera petición');
    calls[0].resolve(echoTranslate(calls[0].request));
    await waitFor(() => calls.length === 2, 'segunda petición');
    await queue.cancelJob(job.id);
    const stored = await translationsRepository.get(job.id);
    expect(stored?.status).toBe('cancelled');
    expect(stored?.outputBookId).toBeUndefined();
    const blocks = await translationBlocksRepository.getByJob(job.id);
    expect(blocks.filter((block) => block.status === 'done')).toHaveLength(3);
    expect(blocks.filter((block) => block.status === 'pending')).toHaveLength(2);
    expect(queue.getSnapshot().activeJobId).toBeNull();
  });

  it('al reabrir, un trabajo que estaba en marcha pasa a pausa por cierre y se reanuda si hay clave', async () => {
    const runningJob: Translation = {
      id: 'tr-antiguo',
      originalBookId: 'book-original',
      languageFrom: 'es',
      languageTo: 'en',
      provider: 'openrouter',
      model: 'openrouter/free',
      status: 'running',
      progress: 0,
      createdAt: BASE,
      updatedAt: BASE,
      titleSnapshot: 'Cuaderno de faros',
      sourceFormat: 'epub',
      outputFormat: 'epub',
      chapters: [
        { index: 0, title: 'Capítulo primero', href: 'OEBPS/text/cap1.xhtml', blockCount: 1 },
        { index: 1, title: 'Capítulo segundo', href: 'OEBPS/text/cap2.xhtml', blockCount: 1 },
      ],
      totalChapters: 2,
      totalBlocks: 2,
      completedBlocks: 0,
      failedBlocks: 0,
      options: {
        model: 'openrouter/free',
        style: 'natural',
        blockSize: 1500,
        contextBefore: false,
        contextAfter: false,
        preserveTags: true,
        retries: 0,
        outputFormat: 'epub',
        glossaryHash: glossaryFingerprint([]),
      },
      usage: { requests: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    };
    await translationsRepository.save(runningJob);
    await translationBlocksRepository.saveMany([
      {
        id: 'tr-antiguo:00000',
        jobId: 'tr-antiguo',
        index: 0,
        chapterIndex: 0,
        chapterTitle: 'Capítulo primero',
        kind: 'paragraph',
        sourceText: 'El faro amaneció.',
        sourcePlain: 'El faro amaneció.',
        sourceHash: 'hash-uno',
        status: 'pending',
        attempts: 0,
        updatedAt: BASE,
      },
      {
        id: 'tr-antiguo:00001',
        jobId: 'tr-antiguo',
        index: 1,
        chapterIndex: 1,
        chapterTitle: 'Capítulo segundo',
        kind: 'paragraph',
        sourceText: 'Los barcos volvían.',
        sourcePlain: 'Los barcos volvían.',
        sourceHash: 'hash-dos',
        status: 'pending',
        attempts: 0,
        updatedAt: BASE,
      },
    ]);

    // Sin clave disponible: queda en pausa con motivo «cierre», sin lanzar peticiones.
    const locked = makeQueue({ isReady: () => false });
    await locked.queue.init();
    const paused = await translationsRepository.get('tr-antiguo');
    expect(paused?.status).toBe('paused');
    expect(paused?.pauseReason).toBe('closed');
    expect(locked.deps.translate).not.toHaveBeenCalled();
    expect(locked.queue.getSnapshot().jobs.map((job) => job.id)).toEqual(['tr-antiguo']);

    // Con clave disponible: al reabrir el trabajo en marcha se reanuda solo y termina.
    await translationsRepository.save({ ...runningJob, status: 'running', updatedAt: BASE });
    const ready = makeQueue();
    await ready.queue.init();
    await waitFor(() => {
      const snapshot = ready.queue.getSnapshot();
      return snapshot.ready && snapshot.jobs.some((job) => job.id === 'tr-antiguo' && job.status === 'completed');
    }, 'reanudación automática');
    const done = await translationsRepository.get('tr-antiguo');
    expect(done?.status).toBe('completed');
    expect(done?.outputBookId).toBeTruthy();
    expect(ready.deps.translate).toHaveBeenCalledTimes(2);
  });

  it('ante 429 espera lo que marca Retry-After y reintenta hasta completar', async () => {
    let attempt = 0;
    const translate = vi.fn(async (request: TranslationRequest): Promise<TranslationResult> => {
      attempt += 1;
      if (attempt === 1) throw new OpenRouterError('rate-limit', 'Demasiadas peticiones', { retryAfterSeconds: 2 });
      return echoTranslate(request);
    });
    const sleep = vi.fn(async () => {});
    const { queue } = makeQueue({ translate, sleep });
    await queue.init();
    const job = await queue.createJob(jobInput());
    await queue.waitForIdle(job.id);
    expect(translate).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledWith(2000, expect.anything());
    const stored = await translationsRepository.get(job.id);
    expect(stored?.status).toBe('completed');
    expect(stored?.usage?.requests).toBe(3);
  });

  it('ante 429 sin reintentos o con una espera desmesurada pausa y avisa', async () => {
    const translate = vi.fn(async () => {
      throw new OpenRouterError('rate-limit', 'Demasiadas peticiones', { retryAfterSeconds: 1 });
    });
    const sleep = vi.fn(async () => {});
    const { queue } = makeQueue({ translate, sleep });
    await queue.init();
    const job = await queue.createJob(jobInput({ options: { ...jobInput().options, retries: 0 } }));
    await queue.waitForIdle(job.id);
    const stored = await translationsRepository.get(job.id);
    expect(stored?.status).toBe('paused');
    expect(stored?.pauseReason).toBe('rate-limit');
    expect(stored?.lastError).toContain('Demasiadas');
    expect(translate).toHaveBeenCalledTimes(1);
    expect(queue.getSnapshot().notice?.message).toContain('Cuaderno de faros');
    expect(queue.getSnapshot().notice?.message).toContain('limitado');
    queue.clearNotice();
    expect(queue.getSnapshot().notice).toBeNull();

    const longWait = vi.fn(async () => {
      throw new OpenRouterError('rate-limit', 'Demasiadas peticiones', { retryAfterSeconds: 120 });
    });
    const second = makeQueue({ translate: longWait, sleep });
    await second.queue.init();
    const job2 = await second.queue.createJob(jobInput());
    await second.queue.waitForIdle(job2.id);
    const stored2 = await translationsRepository.get(job2.id);
    expect(stored2?.status).toBe('paused');
    expect(stored2?.pauseReason).toBe('rate-limit');
    expect(longWait).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('ante 402 y 401 pausa con el motivo adecuado y no insiste', async () => {
    const credit = makeQueue({
      translate: vi.fn(async () => {
        throw new OpenRouterError('insufficient-credit', 'Sin crédito', { status: 402 });
      }),
    });
    await credit.queue.init();
    const job = await credit.queue.createJob(jobInput());
    await credit.queue.waitForIdle(job.id);
    const stored = await translationsRepository.get(job.id);
    expect(stored?.status).toBe('paused');
    expect(stored?.pauseReason).toBe('credit');
    expect(credit.deps.translate).toHaveBeenCalledTimes(1);

    const auth = makeQueue({
      translate: vi.fn(async () => {
        throw new OpenRouterError('invalid-key', 'Clave rechazada', { status: 401 });
      }),
    });
    await auth.queue.init();
    const job2 = await auth.queue.createJob(jobInput());
    await auth.queue.waitForIdle(job2.id);
    const stored2 = await translationsRepository.get(job2.id);
    expect(stored2?.status).toBe('paused');
    expect(stored2?.pauseReason).toBe('auth');
    expect(auth.deps.translate).toHaveBeenCalledTimes(1);
  });

  it('ante fallos de red reintenta con espera creciente, marca los bloques fallidos y permite reintentarlos', async () => {
    let failing = true;
    const translate = vi.fn(async (request: TranslationRequest): Promise<TranslationResult> => {
      if (failing) throw new OpenRouterError('network', 'Se perdió la conexión');
      return echoTranslate(request);
    });
    const sleep = vi.fn(async () => {});
    const { queue } = makeQueue({ translate, sleep, retryBaseMs: 700 });
    await queue.init();
    const job = await queue.createJob(jobInput({ options: { ...jobInput().options, retries: 1 } }));
    await queue.waitForIdle(job.id);
    // 2 intentos por la primera tanda; no pasa de ahí porque pausa por red.
    expect(translate).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(700, expect.anything());
    let stored = await translationsRepository.get(job.id);
    expect(stored?.status).toBe('paused');
    expect(stored?.pauseReason).toBe('network');
    expect(stored?.failedBlocks).toBe(3);
    const failedBlocks = (await translationBlocksRepository.getByJob(job.id)).filter((block) => block.status === 'failed');
    expect(failedBlocks).toHaveLength(3);
    expect(failedBlocks[0].errorCode).toBe('network');

    failing = false;
    await queue.retryFailed(job.id);
    await queue.waitForIdle(job.id);
    stored = await translationsRepository.get(job.id);
    expect(stored?.status).toBe('completed');
    expect(stored?.failedBlocks).toBe(0);
    const blocks = await translationBlocksRepository.getByJob(job.id);
    expect(blocks.every((block) => block.status === 'done')).toBe(true);
  });

  it('sin clave o con la bóveda bloqueada el trabajo queda en pausa «not-configured»', async () => {
    const { queue, deps } = makeQueue({ isReady: () => false });
    await queue.init();
    const job = await queue.createJob(jobInput());
    const stored = await translationsRepository.get(job.id);
    expect(stored?.status).toBe('paused');
    expect(stored?.pauseReason).toBe('not-configured');
    expect(deps.translate).not.toHaveBeenCalled();
    await queue.resumeJob(job.id);
    expect((await translationsRepository.get(job.id))?.status).toBe('paused');
  });

  it('reintenta respuestas inválidas y, si persisten, deja los bloques fallidos sin construir EPUB', async () => {
    const translate = vi.fn(async () => {
      throw new OpenRouterError('invalid-response', 'La respuesta no era una traducción válida');
    });
    const sleep = vi.fn(async () => {});
    const { queue } = makeQueue({ translate, sleep, retryBaseMs: 100 });
    await queue.init();
    const job = await queue.createJob(jobInput({ options: { ...jobInput().options, retries: 2 } }));
    await queue.waitForIdle(job.id);
    expect(translate).toHaveBeenCalledTimes(6);
    const stored = await translationsRepository.get(job.id);
    expect(stored?.status).toBe('failed');
    expect(stored?.failedBlocks).toBe(5);
    expect(stored?.outputBookId).toBeUndefined();
    expect(stored?.errorSummary).toContain('sin traducir');
    expect(await booksRepository.getAll()).toHaveLength(1);
  });

  it('discardJob borra el trabajo, sus bloques y el libro traducido', async () => {
    const { queue, deps } = makeQueue();
    await queue.init();
    const job = await queue.createJob(jobInput());
    await queue.waitForIdle(job.id);
    const stored = await translationsRepository.get(job.id);
    const outputBookId = stored?.outputBookId ?? '';
    expect(await booksRepository.get(outputBookId)).toBeTruthy();
    await queue.discardJob(job.id);
    expect(await translationsRepository.get(job.id)).toBeUndefined();
    expect(await translationBlocksRepository.getByJob(job.id)).toEqual([]);
    expect(await booksRepository.get(outputBookId)).toBeUndefined();
    expect(deps.deleteOutputBook).toHaveBeenCalledWith(outputBookId);
    expect(queue.getSnapshot().jobs).toEqual([]);
  });

  it('syncJobs relee los trabajos guardados (por ejemplo tras borrar un libro)', async () => {
    const { queue } = makeQueue();
    await queue.init();
    const job = await queue.createJob(jobInput({ options: { ...jobInput().options, retries: 0 } }));
    await queue.waitForIdle(job.id);
    expect(queue.getSnapshot().jobs).toHaveLength(1);
    await translationsRepository.remove(job.id);
    await queue.syncJobs();
    expect(queue.getSnapshot().jobs).toEqual([]);
  });
});
