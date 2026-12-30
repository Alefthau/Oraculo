import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CoverFile } from '@/models';
import { clearAllData } from '@/storage/db';
import { authorsRepository, booksRepository, metadataJobsRepository, workSeriesRepository } from '@/storage/repositories';
import { makeAuthor, makeBook, makeCandidate, ranked } from '@/test/metadataFixtures';
import { ProviderError } from './providers/errors';
import type { SearchMetadataResult } from './search';
import { createMetadataQueue, isRetryableMetadataError, type MetadataQueueDeps } from './queue';

const SHA = 'b'.repeat(64);
const COVER: CoverFile = {
  id: SHA,
  sha256: SHA,
  width: 337,
  height: 500,
  sourceUrl: 'https://covers.openlibrary.org/b/id/15768272-L.jpg?default=false',
  mime: 'image/jpeg',
  size: 10,
  blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
  createdAt: '2026-01-02T00:00:00.000Z',
};

async function seedBook(overrides: Parameters<typeof makeBook>[0] = {}, id = 'book-1') {
  await authorsRepository.save(makeAuthor('author-1', 'Patrick Rothfuss'));
  await booksRepository.save(makeBook({ id, ...overrides }));
}

function searchReturning(score: number, candidate = makeCandidate()): MetadataQueueDeps['search'] {
  return vi.fn(async (book): Promise<SearchMetadataResult> => ({
    provider: { id: 'openlibrary', name: 'Open Library', attribution: 'Datos: Open Library' } as SearchMetadataResult['provider'],
    query: { title: book.title },
    candidates: [ranked(candidate, score)],
  }));
}
function makeQueue(extra: MetadataQueueDeps = {}) {
  const emitChange = vi.fn();
  const queue = createMetadataQueue({
    search: searchReturning(98),
    downloadCover: vi.fn(async () => ({ cover: COVER })),
    emitChange,
    retryBaseMs: 5,
    ...extra,
  });
  return { queue, emitChange };
}

beforeEach(async () => {
  await clearAllData();
});

describe('errores reintentables', () => {
  it('distingue qué errores merecen reintento', () => {
    expect(isRetryableMetadataError(new ProviderError('timeout', 'x'))).toBe(true);
    expect(isRetryableMetadataError(new ProviderError('rate_limited', 'x'))).toBe(true);
    expect(isRetryableMetadataError(new ProviderError('network', 'x'))).toBe(true);
    expect(isRetryableMetadataError(new ProviderError('circuit_open', 'x'))).toBe(true);
    expect(isRetryableMetadataError(new ProviderError('invalid_response', 'x'))).toBe(true);
    expect(isRetryableMetadataError(new ProviderError('http', 'x', { status: 503 }))).toBe(true);
    expect(isRetryableMetadataError(new ProviderError('http', 'x', { status: 400 }))).toBe(false);
    expect(isRetryableMetadataError(new ProviderError('not_found', 'x'))).toBe(false);
    expect(isRetryableMetadataError(new DOMException('x', 'AbortError'))).toBe(false);
    expect(isRetryableMetadataError(new Error('raro'))).toBe(true);
  });
});

describe('procesamiento de trabajos', () => {
  it('auto-aplica un candidato con 98 % y guarda portada y ficha', async () => {
    await seedBook();
    const downloadCover = vi.fn(async () => ({ cover: COVER }));
    const { queue, emitChange } = makeQueue({ downloadCover });
    const jobs = await queue.enqueue(['book-1']);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].status).toBe('queued');
    await queue.idle();
    const snapshot = queue.getSnapshot();
    expect(snapshot.counters).toMatchObject({ total: 1, applied: 1, queued: 0, running: 0 });
    const job = snapshot.jobs[0];
    expect(job).toMatchObject({ status: 'done', outcome: 'applied', score: 98, bookId: 'book-1' });
    expect(job.candidate?.title).toBe('El nombre del viento');
    expect(downloadCover).toHaveBeenCalledTimes(1);
    const book = await booksRepository.get('book-1');
    expect(book).toMatchObject({
      title: 'El nombre del viento',
      publisher: 'Debolsillo',
      metadataStatus: 'matched',
      metadataConfidence: 98,
      coverRef: `coverfile:${SHA}`,
    });
    expect(emitChange).toHaveBeenCalled();
    expect(await metadataJobsRepository.get(job.id)).toMatchObject({ status: 'done', outcome: 'applied' });
  });
  it('deja en revisión un candidato con 80 % y detecta la serie por el título', async () => {
    await seedBook({ title: 'Saga X (libro 2)' });
    const { queue } = makeQueue({ search: searchReturning(80) });
    await queue.enqueue(['book-1']);
    await queue.idle();
    const snapshot = queue.getSnapshot();
    expect(snapshot.counters).toMatchObject({ review: 1, applied: 0 });
    expect(snapshot.jobs[0]).toMatchObject({ status: 'review', outcome: 'review', score: 80 });
    expect(snapshot.jobs[0].candidate?.title).toBe('El nombre del viento');
    const book = await booksRepository.get('book-1');
    expect(book?.metadataStatus).toBe('review');
    expect(book?.metadataConfidence).toBe(80);
    expect(book?.title).toBe('Saga X (libro 2)');
    expect(book?.seriesId).toBeTruthy();
    expect(await workSeriesRepository.getAll()).toHaveLength(1);
  });
  it('resolveReview da por aplicado el trabajo «por revisar» cuando se aplica desde la ficha', async () => {
    await seedBook({}, 'b-rev');
    await seedBook({}, 'b-other');
    const search: MetadataQueueDeps['search'] = async (book) => ({
      provider: { id: 'openlibrary', name: 'Open Library', attribution: 'Datos: Open Library' } as SearchMetadataResult['provider'],
      query: { title: book.title },
      candidates: [ranked(makeCandidate(), book.id === 'b-rev' ? 80 : 98)],
    });
    const { queue } = makeQueue({ search });
    await queue.enqueue(['b-rev', 'b-other']);
    await queue.idle();
    expect(queue.getSnapshot().counters).toMatchObject({ review: 1, applied: 1 });
    expect(await queue.resolveReview('b-rev')).toBe(1);
    const job = queue.getSnapshot().jobs.find((item) => item.bookId === 'b-rev')!;
    expect(job).toMatchObject({ status: 'done', outcome: 'applied' });
    expect(job.finishedAt).toBeTruthy();
    expect(queue.getSnapshot().counters).toMatchObject({ review: 0, applied: 2, failed: 0 });
    expect(await metadataJobsRepository.get(job.id)).toMatchObject({ status: 'done', outcome: 'applied' });
    // Un libro sin trabajo en revisión no cambia nada.
    expect(await queue.resolveReview('b-other')).toBe(0);
    expect(await queue.resolveReview('no-existe')).toBe(0);
  });
  it('marca como no encontrado si ningún candidato llega al 70 %', async () => {
    await seedBook();
    const { queue } = makeQueue({ search: searchReturning(42) });
    await queue.enqueue(['book-1']);
    await queue.idle();
    const snapshot = queue.getSnapshot();
    expect(snapshot.counters).toMatchObject({ notFound: 1, review: 0, applied: 0 });
    expect(snapshot.jobs[0]).toMatchObject({ status: 'done', outcome: 'not_found', score: 42 });
    expect((await booksRepository.get('book-1'))?.metadataStatus).toBe('not_found');
  });
  it('trata una búsqueda sin resultados como no encontrado', async () => {
    await seedBook();
    const search: MetadataQueueDeps['search'] = async (book) => ({
      provider: { id: 'openlibrary', name: 'Open Library', attribution: 'Datos: Open Library' } as SearchMetadataResult['provider'],
      query: { title: book.title },
      candidates: [],
    });
    const { queue } = makeQueue({ search });
    await queue.enqueue(['book-1']);
    await queue.idle();
    expect(queue.getSnapshot().jobs[0]).toMatchObject({ status: 'done', outcome: 'not_found' });
  });
  it('reintenta un error pasajero y acierta al segundo intento', async () => {
    await seedBook();
    let calls = 0;
    const search: MetadataQueueDeps['search'] = async (book) => {
      calls += 1;
      if (calls === 1) throw new ProviderError('timeout', 'tardó');
      return {
        provider: { id: 'openlibrary', name: 'Open Library', attribution: 'Datos: Open Library' } as SearchMetadataResult['provider'],
        query: { title: book.title },
        candidates: [ranked(makeCandidate(), 97)],
      };
    };
    const { queue } = makeQueue({ search, maxAttempts: 2 });
    await queue.enqueue(['book-1']);
    await queue.idle();
    const job = queue.getSnapshot().jobs[0];
    expect(job).toMatchObject({ status: 'done', outcome: 'applied', attempts: 2, score: 97 });
    expect(calls).toBe(2);
    expect(queue.getSnapshot().counters).toMatchObject({ applied: 1, failed: 0 });
  });
  it('marca como fallido tras agotar los intentos y deja el estado de error en la ficha', async () => {
    await seedBook();
    const search = vi.fn(async () => {
      throw new ProviderError('http', 'caído', { status: 503 });
    }) as unknown as MetadataQueueDeps['search'];
    const { queue } = makeQueue({ search, maxAttempts: 2 });
    await queue.enqueue(['book-1']);
    await queue.idle();
    const job = queue.getSnapshot().jobs[0];
    expect(job).toMatchObject({ status: 'failed', attempts: 2, errorCode: 'http' });
    expect(job.error).toContain('503');
    expect(search).toHaveBeenCalledTimes(2);
    expect(queue.getSnapshot().counters).toMatchObject({ failed: 1 });
    expect((await booksRepository.get('book-1'))?.metadataStatus).toBe('error');
  });
  it('no reintenta un 404 del proveedor', async () => {
    await seedBook();
    const search = vi.fn(async () => {
      throw new ProviderError('not_found', 'no está');
    }) as unknown as MetadataQueueDeps['search'];
    const { queue } = makeQueue({ search, maxAttempts: 3 });
    await queue.enqueue(['book-1']);
    await queue.idle();
    expect(search).toHaveBeenCalledTimes(1);
    expect(queue.getSnapshot().jobs[0]).toMatchObject({ status: 'failed', attempts: 1, errorCode: 'not_found' });
  });
  it('no borra el estado «matched» de un libro ya casado si una búsqueda posterior falla', async () => {
    await seedBook({ metadataStatus: 'matched' });
    const search = vi.fn(async () => {
      throw new ProviderError('not_found', 'no está');
    }) as unknown as MetadataQueueDeps['search'];
    const { queue } = makeQueue({ search, maxAttempts: 1 });
    await queue.enqueue(['book-1']);
    await queue.idle();
    expect((await booksRepository.get('book-1'))?.metadataStatus).toBe('matched');
  });
  it('sigue adelante si la portada falla y aplica el resto de campos', async () => {
    await seedBook();
    const { queue } = makeQueue({ downloadCover: async () => ({ cover: null, reason: 'La portada está en blanco.' }) });
    await queue.enqueue(['book-1']);
    await queue.idle();
    const book = await booksRepository.get('book-1');
    expect(book?.title).toBe('El nombre del viento');
    expect(book?.coverRef).toBeUndefined();
    expect(book?.metadataStatus).toBe('matched');
  });
  it('respeta la concurrencia máxima configurada', async () => {
    for (const id of ['b1', 'b2', 'b3', 'b4']) await seedBook({}, id);
    let active = 0;
    let peak = 0;
    const search: MetadataQueueDeps['search'] = async (book) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 15));
      active -= 1;
      return {
        provider: { id: 'openlibrary', name: 'Open Library', attribution: 'Datos: Open Library' } as SearchMetadataResult['provider'],
        query: { title: book.title },
        candidates: [ranked(makeCandidate(), 40)],
      };
    };
    const { queue } = makeQueue({ search, concurrency: 2 });
    await queue.enqueue(['b1', 'b2', 'b3', 'b4']);
    await queue.idle();
    expect(peak).toBe(2);
    expect(queue.getSnapshot().counters).toMatchObject({ total: 4, notFound: 4 });
  });
});

describe('cola: encolar, pausar, cancelar y reintentar', () => {
  it('omite libros de demostración e inexistentes y no duplica trabajos activos', async () => {
    await seedBook({}, 'book-1');
    await booksRepository.save(makeBook({ id: 'demo', isDemo: true }));
    const { queue } = makeQueue({ search: searchReturning(40) });
    queue.pause();
    const created = await queue.enqueue(['demo', 'no-existe', 'book-1', 'book-1']);
    expect(created.map((job) => job.bookId)).toEqual(['book-1']);
    const again = await queue.enqueue(['book-1']);
    expect(again).toEqual([]);
    queue.resume();
    await queue.idle();
    const replaced = await queue.enqueue(['book-1']);
    expect(replaced).toHaveLength(1);
    expect(queue.getSnapshot().jobs.filter((job) => job.bookId === 'book-1')).toHaveLength(1);
    queue.resume();
    await queue.idle();
  });
  it('pausa y reanuda el procesamiento', async () => {
    await seedBook();
    const search = searchReturning(98);
    const { queue } = makeQueue({ search });
    queue.pause();
    await queue.enqueue(['book-1']);
    await queue.idle();
    expect(search).not.toHaveBeenCalled();
    expect(queue.getSnapshot()).toMatchObject({ paused: true, counters: { queued: 1, applied: 0 } });
    queue.resume();
    await queue.idle();
    expect(search).toHaveBeenCalledTimes(1);
    expect(queue.getSnapshot().counters.applied).toBe(1);
  });
  it('cancela un trabajo en cola y lo puede reintentar después', async () => {
    await seedBook();
    const { queue } = makeQueue({ search: searchReturning(98) });
    queue.pause();
    const [job] = await queue.enqueue(['book-1']);
    await queue.cancelJob(job.id);
    expect(queue.getSnapshot().counters).toMatchObject({ cancelled: 1, queued: 0 });
    queue.resume();
    await queue.idle();
    expect(queue.getSnapshot().jobs[0].status).toBe('cancelled');
    expect(await queue.retryJob(job.id)).toBe(true);
    await queue.idle();
    expect(queue.getSnapshot().jobs[0]).toMatchObject({ status: 'done', outcome: 'applied', attempts: 1 });
    expect(await queue.retryJob('no-existe')).toBe(false);
  });
  it('reintenta todos los fallidos con retryFailed', async () => {
    await seedBook();
    const search = vi.fn(async () => {
      throw new ProviderError('network', 'sin red');
    }) as unknown as MetadataQueueDeps['search'];
    const { queue } = makeQueue({ search, maxAttempts: 1 });
    await queue.enqueue(['book-1']);
    await queue.idle();
    expect(queue.getSnapshot().counters.failed).toBe(1);
    (search as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (book: { title: string }) => ({
      provider: { id: 'openlibrary', name: 'Open Library', attribution: 'Datos: Open Library' },
      query: { title: book.title },
      candidates: [ranked(makeCandidate(), 96)],
    }));
    expect(await queue.retryFailed()).toBe(1);
    await queue.idle();
    expect(queue.getSnapshot().jobs[0]).toMatchObject({ status: 'done', outcome: 'applied' });
    expect(queue.getSnapshot().counters).toMatchObject({ applied: 1, failed: 0 });
  });
  it('descarta trabajos terminados y limpia solo los finalizados', async () => {
    await seedBook({}, 'b-ok');
    await seedBook({}, 'b-review');
    await seedBook({}, 'b-fail');
    const search: MetadataQueueDeps['search'] = async (book) => {
      if (book.id === 'b-fail') throw new ProviderError('not_found', 'no');
      return {
        provider: { id: 'openlibrary', name: 'Open Library', attribution: 'Datos: Open Library' } as SearchMetadataResult['provider'],
        query: { title: book.title },
        candidates: [ranked(makeCandidate(), book.id === 'b-ok' ? 98 : 80)],
      };
    };
    const { queue } = makeQueue({ search, maxAttempts: 1 });
    await queue.enqueue(['b-ok', 'b-review', 'b-fail']);
    await queue.idle();
    const jobs = queue.getSnapshot().jobs;
    const ok = jobs.find((job) => job.bookId === 'b-ok')!;
    const review = jobs.find((job) => job.bookId === 'b-review')!;
    await queue.dismissJob(review.id);
    expect(queue.getSnapshot().jobs.some((job) => job.id === review.id)).toBe(false);
    await queue.dismissJob(ok.id);
    expect(queue.getSnapshot().jobs.some((job) => job.id === ok.id)).toBe(false);
    expect(await queue.clearFinished()).toBe(1);
    expect(queue.getSnapshot().jobs).toEqual([]);
    expect(queue.getSnapshot().counters).toMatchObject({ total: 0, review: 0, failed: 0 });
  });
  it('avisa a los suscriptores en cada cambio', async () => {
    await seedBook();
    const { queue } = makeQueue({ search: searchReturning(40) });
    const listener = vi.fn();
    const unsubscribe = queue.subscribe(listener);
    await queue.enqueue(['book-1']);
    await queue.idle();
    expect(listener).toHaveBeenCalled();
    unsubscribe();
    const before = listener.mock.calls.length;
    await queue.enqueue(['book-1']);
    await queue.idle();
    expect(listener.mock.calls.length).toBe(before);
  });
});

describe('persistencia entre recargas', () => {
  it('carga los trabajos guardados y reanuda los que quedaron «running»', async () => {
    await seedBook();
    const first = makeQueue({ search: searchReturning(40) });
    first.queue.pause();
    const [job] = await first.queue.enqueue(['book-1']);
    // Simula un cierre a mitad de trabajo.
    await metadataJobsRepository.save({ ...job, status: 'running', attempts: 1, startedAt: '2026-01-02T00:00:00.000Z' });
    const search = searchReturning(98);
    const second = makeQueue({ search });
    await second.queue.init();
    expect(second.queue.getSnapshot().jobs[0]).toMatchObject({ id: job.id, status: 'queued' });
    expect((await metadataJobsRepository.get(job.id))?.status).toBe('queued');
    await second.queue.idle();
    expect(search).toHaveBeenCalledTimes(1);
    expect(second.queue.getSnapshot().jobs[0]).toMatchObject({ status: 'done', outcome: 'applied' });
  });
  it('init es idempotente', async () => {
    const { queue } = makeQueue();
    await queue.init();
    await queue.init();
    expect(queue.getSnapshot().ready).toBe(true);
    expect(queue.getSnapshot().jobs).toEqual([]);
  });
});

describe('aceptar candidatos «Por revisar» o por debajo del umbral', () => {
  it('acepta un trabajo «por revisar» de cualquier porcentaje y aplica su candidato', async () => {
    await seedBook({ title: 'Título viejo' });
    const { queue, emitChange } = makeQueue({ search: searchReturning(80) });
    await queue.enqueue(['book-1']);
    await queue.idle();
    const job = queue.getSnapshot().jobs[0];
    expect(job).toMatchObject({ status: 'review', score: 80 });
    const bookBefore = await booksRepository.get('book-1');
    expect(bookBefore?.title).toBe('Título viejo');
    const emitBefore = emitChange.mock.calls.length;
    await expect(queue.acceptJob(job.id)).resolves.toBe(true);
    const after = queue.getSnapshot().jobs.find((item) => item.id === job.id);
    expect(after).toMatchObject({ status: 'done', outcome: 'applied' });
    expect(queue.getSnapshot().counters).toMatchObject({ review: 0, applied: 1 });
    const book = await booksRepository.get('book-1');
    expect(book?.title).toBe('El nombre del viento');
    expect(book?.publisher).toBe('Debolsillo');
    expect(emitChange.mock.calls.length).toBeGreaterThan(emitBefore);
  });
  it('respeta los campos bloqueados al aceptar', async () => {
    await seedBook({ title: 'Título mío', lockedFields: ['title'] });
    const { queue } = makeQueue({ search: searchReturning(80) });
    await queue.enqueue(['book-1']);
    await queue.idle();
    const job = queue.getSnapshot().jobs[0];
    await expect(queue.acceptJob(job.id)).resolves.toBe(true);
    const book = await booksRepository.get('book-1');
    expect(book?.title).toBe('Título mío');
    expect(book?.publisher).toBe('Debolsillo');
  });
  it('acepta un trabajo sin coincidencia (40 %) que guarda candidato', async () => {
    await seedBook({ title: 'Título viejo' });
    const { queue } = makeQueue({ search: searchReturning(40) });
    await queue.enqueue(['book-1']);
    await queue.idle();
    const job = queue.getSnapshot().jobs[0];
    expect(job).toMatchObject({ status: 'done', outcome: 'not_found', score: 40 });
    expect(job.candidate?.title).toBe('El nombre del viento');
    await expect(queue.acceptJob(job.id)).resolves.toBe(true);
    expect(queue.getSnapshot().jobs.find((item) => item.id === job.id)).toMatchObject({ status: 'done', outcome: 'applied' });
    expect((await booksRepository.get('book-1'))?.title).toBe('El nombre del viento');
  });
  it('no acepta trabajos ya aplicados ni sin candidato', async () => {
    await seedBook({}, 'b-ok');
    await seedBook({ title: 'Otro' }, 'b-none');
    const search: MetadataQueueDeps['search'] = vi.fn(async (book): Promise<SearchMetadataResult> => ({
      provider: { id: 'openlibrary', name: 'Open Library', attribution: 'Datos: Open Library' } as SearchMetadataResult['provider'],
      query: { title: book.title },
      candidates: book.id === 'b-ok' ? [ranked(makeCandidate(), 98)] : [],
    }));
    const { queue } = makeQueue({ search });
    await queue.enqueue(['b-ok', 'b-none']);
    await queue.idle();
    const jobs = queue.getSnapshot().jobs;
    const applied = jobs.find((job) => job.bookId === 'b-ok')!;
    const empty = jobs.find((job) => job.bookId === 'b-none')!;
    await expect(queue.acceptJob(applied.id)).resolves.toBe(false);
    await expect(queue.acceptJob(empty.id)).resolves.toBe(false);
    await expect(queue.acceptJob('no-existe')).resolves.toBe(false);
  });
  it('«Aceptar todos» aplica de una vez todos los trabajos «por revisar»', async () => {
    await seedBook({ title: 'Viejo A' }, 'a');
    await seedBook({ title: 'Viejo B' }, 'b');
    await seedBook({ title: 'Viejo C' }, 'c');
    const search: MetadataQueueDeps['search'] = vi.fn(async (book): Promise<SearchMetadataResult> => ({
      provider: { id: 'openlibrary', name: 'Open Library', attribution: 'Datos: Open Library' } as SearchMetadataResult['provider'],
      query: { title: book.title },
      candidates: [ranked(makeCandidate({ title: `Nuevo ${book.id.toUpperCase()}` }), book.id === 'c' ? 98 : 75)],
    }));
    const { queue } = makeQueue({ search });
    await queue.enqueue(['a', 'b', 'c']);
    await queue.idle();
    expect(queue.getSnapshot().counters).toMatchObject({ review: 2, applied: 1 });
    await expect(queue.acceptAllReview()).resolves.toBe(2);
    expect(queue.getSnapshot().counters).toMatchObject({ review: 0, applied: 3 });
    expect((await booksRepository.get('a'))?.title).toBe('Nuevo A');
    expect((await booksRepository.get('b'))?.title).toBe('Nuevo B');
    expect((await booksRepository.get('c'))?.title).toBe('Nuevo C');
    await expect(queue.acceptAllReview()).resolves.toBe(0);
  });
});
