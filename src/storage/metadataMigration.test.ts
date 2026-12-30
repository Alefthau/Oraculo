import { beforeEach, describe, expect, it } from 'vitest';
import type { Series, WorkSeries } from '@/models';
import { makeBook } from '@/test/metadataFixtures';
import { DB_NAME, DB_VERSION, STORES, closeDatabase, deleteDatabase, openDatabase } from './db';
import {
  authorsRepository,
  booksRepository,
  fieldSourcesRepository,
  loadLibrarySnapshot,
  metadataJobsRepository,
  seriesRepository,
  workSeriesRepository,
  worksRepository,
} from './repositories';

/** Crea una base de datos tal como la dejaba Pliego 0.8.0 (versión 5). */
function createVersion5Database(bookTitle: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 5);
    request.onupgradeneeded = () => {
      const db = request.result;
      const books = db.createObjectStore('books', { keyPath: 'id' });
      books.createIndex('addedAt', 'addedAt');
      books.createIndex('readingStatus', 'readingStatus');
      books.createIndex('favorite', 'favorite');
      db.createObjectStore('files', { keyPath: 'id' }).createIndex('bookId', 'bookId');
      db.createObjectStore('authors', { keyPath: 'id' });
      db.createObjectStore('collections', { keyPath: 'id' });
      db.createObjectStore('tags', { keyPath: 'id' });
      db.createObjectStore('sources', { keyPath: 'id' });
      db.createObjectStore('progress', { keyPath: 'bookId' });
      db.createObjectStore('annotations', { keyPath: 'id' }).createIndex('bookId', 'bookId');
      db.createObjectStore('translations', { keyPath: 'id' }).createIndex('originalBookId', 'originalBookId');
      db.createObjectStore('translationSegments', { keyPath: 'id' }).createIndex('bookId', 'bookId');
      db.createObjectStore('translationBlocks', { keyPath: 'id' }).createIndex('jobId', 'jobId');
      db.createObjectStore('glossary', { keyPath: 'id' });
      db.createObjectStore('settings', { keyPath: 'key' });
      db.createObjectStore('secrets', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['books', 'authors'], 'readwrite');
      const book = { ...makeBook({ title: bookTitle }), seriesId: undefined };
      tx.objectStore('books').put(book);
      tx.objectStore('authors').put({ id: 'author-1', name: 'Patrick Rothfuss' });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    request.onerror = () => reject(request.error);
  });
}

beforeEach(async () => {
  await deleteDatabase();
});

describe('migración aditiva de IndexedDB v5 → v8', () => {
  it('conserva los libros de la versión anterior y añade los almacenes nuevos', async () => {
    await createVersion5Database('El nombre del viento');
    const db = await openDatabase();
    expect(DB_VERSION).toBe(8);
    expect(db.version).toBe(8);
    const names = Array.from(db.objectStoreNames);
    for (const store of Object.values(STORES)) expect(names).toContain(store);
    // Los almacenes nuevos existen y están vacíos.
    for (const store of ['works', 'editions', 'series', 'workSeries', 'coverFiles', 'externalIds', 'fieldSources', 'metadataJobs', 'providerCache', 'diaryEntries', 'profiles', 'quotes', 'quoteCandidates', 'ratings']) {
      expect(names).toContain(store);
    }
    const book = await booksRepository.get('book-1');
    expect(book?.title).toBe('El nombre del viento');
    expect(await authorsRepository.getAll()).toHaveLength(1);
    expect(await worksRepository.getAll()).toEqual([]);
    expect(await workSeriesRepository.getAll()).toEqual([]);
    // El almacén del diario (versión 7) nace vacío y con sus índices, más el del perfil (versión 8).
    const diaryTx = db.transaction('diaryEntries', 'readonly');
    expect(Array.from(diaryTx.objectStore('diaryEntries').indexNames).sort()).toEqual(['createdAt', 'profileId', 'updatedAt']);
    expect(diaryTx.objectStore('diaryEntries').keyPath).toBe('id');
    // El progreso pasa a tener una clave por perfil y libro, con índices por perfil y por libro.
    const progressStore = db.transaction('progress', 'readonly').objectStore('progress');
    expect(progressStore.keyPath).toBe('id');
    expect(Array.from(progressStore.indexNames).sort()).toEqual(['bookId', 'profileId']);
    // Citas y valoraciones se consultan por perfil y por libro.
    const v8Tx = db.transaction(['quotes', 'ratings', 'annotations', 'profiles', 'quoteCandidates'], 'readonly');
    expect(Array.from(v8Tx.objectStore('quotes').indexNames).sort()).toEqual(['bookId', 'profileId']);
    expect(Array.from(v8Tx.objectStore('ratings').indexNames).sort()).toEqual(['bookId', 'profileId']);
    expect(Array.from(v8Tx.objectStore('annotations').indexNames).sort()).toEqual(['bookId', 'profileId']);
    expect(v8Tx.objectStore('profiles').keyPath).toBe('id');
    expect(v8Tx.objectStore('quoteCandidates').keyPath).toBe('id');
  });

  it('los índices nuevos permiten consultar por obra, serie, estado y caducidad', async () => {
    await createVersion5Database('El nombre del viento');
    const db = await openDatabase();
    const tx = db.transaction(['workSeries', 'metadataJobs', 'providerCache', 'editions', 'fieldSources', 'externalIds'], 'readonly');
    expect(Array.from(tx.objectStore('workSeries').indexNames).sort()).toEqual(['seriesId', 'workId']);
    expect(Array.from(tx.objectStore('metadataJobs').indexNames).sort()).toEqual(['bookId', 'status']);
    expect(Array.from(tx.objectStore('providerCache').indexNames)).toEqual(['expiresAt']);
    expect(Array.from(tx.objectStore('editions').indexNames).sort()).toEqual(['isbn', 'workId']);
    expect(Array.from(tx.objectStore('fieldSources').indexNames)).toEqual(['bookId']);
    expect(Array.from(tx.objectStore('externalIds').indexNames).sort()).toEqual(['bookId', 'value']);
    expect(tx.objectStore('workSeries').keyPath).toEqual(['workId', 'seriesId']);
    tx.abort();
  });

  it('guarda series con posición real (0 y 0,5) y sobrevive a reabrir la base', async () => {
    await createVersion5Database('El nombre del viento');
    await openDatabase();
    const series: Series = {
      id: 'ser-1',
      name: 'Crónica del asesino de reyes',
      normalizedName: 'cronica del asesino de reyes',
      authorName: 'Patrick Rothfuss',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    await seriesRepository.save(series);
    const links: WorkSeries[] = [
      { workId: 'w1', seriesId: 'ser-1', bookId: 'book-1', position: 0.5, positionLabel: '0,5', kind: 'series', isPrimary: true, confidence: 95, source: 'provider', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
      { workId: 'w2', seriesId: 'ser-1', bookId: 'book-2', position: 0, positionLabel: '0', kind: 'series', isPrimary: true, confidence: 95, source: 'provider', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
    ];
    await workSeriesRepository.saveMany(links);
    await fieldSourcesRepository.save({ id: 'book-1:title', bookId: 'book-1', field: 'title', value: 'El nombre del viento', source: 'provider', appliedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });
    await metadataJobsRepository.save({ id: 'mjob-1', bookId: 'book-1', status: 'queued', attempts: 0, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' });
    await closeDatabase();
    await openDatabase();
    expect((await workSeriesRepository.get('w1', 'ser-1'))?.position).toBe(0.5);
    expect((await workSeriesRepository.getBySeries('ser-1')).map((link) => link.position).sort()).toEqual([0, 0.5]);
    expect((await fieldSourcesRepository.getByBook('book-1'))[0].value).toBe('El nombre del viento');
    expect((await metadataJobsRepository.getByStatus('queued'))[0].bookId).toBe('book-1');
    expect((await booksRepository.get('book-1'))?.title).toBe('El nombre del viento');
    const snapshot = await loadLibrarySnapshot();
    expect(snapshot.books).toHaveLength(1);
    expect(snapshot.series).toHaveLength(1);
    expect(snapshot.workSeries).toHaveLength(2);
    expect(snapshot.fieldSources).toHaveLength(1);
  });

  it('abrir de nuevo una base ya migrada no borra nada', async () => {
    await createVersion5Database('El nombre del viento');
    await openDatabase();
    await booksRepository.save(makeBook({ id: 'book-2', title: 'El temor de un hombre sabio' }));
    await closeDatabase();
    await openDatabase();
    expect((await booksRepository.getAll()).map((book) => book.title).sort()).toEqual(['El nombre del viento', 'El temor de un hombre sabio']);
  });
});
