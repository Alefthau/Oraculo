import { beforeEach, describe, expect, it } from 'vitest';
import { DB_NAME, DB_VERSION, deleteDatabase, openDatabase } from './db';
import {
  annotationsRepository,
  diaryRepository,
  profilesRepository,
  progressRepository,
  quotesRepository,
  ratingsRepository,
} from './repositories';
/** Crea una base de datos como la dejaba Pliego 0.15.0 (versión 7) con datos personales. */
function createVersion7Database(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 7);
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
      // En la versión 7 el progreso se indexaba solo por libro.
      db.createObjectStore('progress', { keyPath: 'bookId' });
      db.createObjectStore('annotations', { keyPath: 'id' }).createIndex('bookId', 'bookId');
      db.createObjectStore('translations', { keyPath: 'id' }).createIndex('originalBookId', 'originalBookId');
      db.createObjectStore('translationSegments', { keyPath: 'id' }).createIndex('bookId', 'bookId');
      db.createObjectStore('translationBlocks', { keyPath: 'id' }).createIndex('jobId', 'jobId');
      db.createObjectStore('glossary', { keyPath: 'id' });
      db.createObjectStore('settings', { keyPath: 'key' });
      db.createObjectStore('secrets', { keyPath: 'id' });
      db.createObjectStore('works', { keyPath: 'id' }).createIndex('providerKey', 'providerKey');
      const editions = db.createObjectStore('editions', { keyPath: 'id' });
      editions.createIndex('workId', 'workId');
      editions.createIndex('isbn', 'isbn');
      db.createObjectStore('series', { keyPath: 'id' }).createIndex('normalizedName', 'normalizedName');
      const workSeries = db.createObjectStore('workSeries', { keyPath: ['workId', 'seriesId'] });
      workSeries.createIndex('workId', 'workId');
      workSeries.createIndex('seriesId', 'seriesId');
      db.createObjectStore('coverFiles', { keyPath: 'id' });
      const externalIds = db.createObjectStore('externalIds', { keyPath: 'id' });
      externalIds.createIndex('bookId', 'bookId');
      externalIds.createIndex('value', 'value');
      db.createObjectStore('fieldSources', { keyPath: 'id' }).createIndex('bookId', 'bookId');
      const metadataJobs = db.createObjectStore('metadataJobs', { keyPath: 'id' });
      metadataJobs.createIndex('bookId', 'bookId');
      metadataJobs.createIndex('status', 'status');
      db.createObjectStore('providerCache', { keyPath: 'id' }).createIndex('expiresAt', 'expiresAt');
      const diary = db.createObjectStore('diaryEntries', { keyPath: 'id' });
      diary.createIndex('updatedAt', 'updatedAt');
      diary.createIndex('createdAt', 'createdAt');
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['books', 'progress', 'annotations', 'diaryEntries'], 'readwrite');
      tx.objectStore('books').put({
        id: 'book-1',
        title: 'El nombre del viento',
        format: 'epub',
        authorIds: [],
        tagIds: [],
        addedAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.000Z',
        readingStatus: 'reading',
        favorite: false,
      });
      tx.objectStore('progress').put({
        bookId: 'book-1',
        percentage: 37,
        locator: 'epubcfi(/6/4!/4/2/2)',
        chapter: 'Capítulo II',
        lastOpenedAt: '2026-12-01T10:00:00.000Z',
      });
      tx.objectStore('annotations').put({
        id: 'ann-1',
        bookId: 'book-1',
        type: 'highlight',
        locator: 'epubcfi(/6/4!/4/2/4)',
        quote: 'Una frase subrayada.',
        color: 'yellow',
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
      });
      tx.objectStore('diaryEntries').put({
        id: 'diary_1',
        title: 'Primer día',
        html: '<p>Hola</p>',
        plainText: 'Hola',
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
      });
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
describe('migración a IndexedDB v8 (perfiles, citas y valoraciones)', () => {
  it('pasa el progreso, las anotaciones y el diario existentes al perfil por defecto sin perder nada', async () => {
    await createVersion7Database();
    const db = await openDatabase();
    expect(DB_VERSION).toBe(8);
    expect(db.version).toBe(8);
    // El progreso antiguo (clave por libro) ahora tiene clave por perfil y libro.
    const progress = await progressRepository.get('book-1');
    expect(progress).toMatchObject({
      id: 'default:book-1',
      bookId: 'book-1',
      profileId: 'default',
      percentage: 37,
      locator: 'epubcfi(/6/4!/4/2/2)',
      chapter: 'Capítulo II',
    });
    expect(await progressRepository.getByProfile('default')).toHaveLength(1);
    expect(await progressRepository.get('book-1', 'otro-perfil')).toBeUndefined();
    // Anotaciones y diario quedan en el perfil por defecto y se pueden filtrar por perfil.
    const annotations = await annotationsRepository.getAll();
    expect(annotations).toHaveLength(1);
    expect(annotations[0]).toMatchObject({ id: 'ann-1', profileId: 'default', quote: 'Una frase subrayada.' });
    expect(await annotationsRepository.getByProfile('default')).toHaveLength(1);
    const diary = await diaryRepository.getAll();
    expect(diary).toHaveLength(1);
    expect(diary[0]).toMatchObject({ id: 'diary_1', profileId: 'default', title: 'Primer día' });
    expect(await diaryRepository.getByProfile('default')).toHaveLength(1);
    // Los almacenes nuevos nacen vacíos.
    expect(await profilesRepository.getAll()).toEqual([]);
    expect(await quotesRepository.getAll()).toEqual([]);
    expect(await ratingsRepository.getAll()).toEqual([]);
  });
  it('abrir de nuevo una base ya migrada conserva el progreso y no duplica nada', async () => {
    await createVersion7Database();
    await openDatabase();
    // Simula un cierre y una nueva apertura de la base ya en la versión 8.
    const { closeDatabase } = await import('./db');
    await closeDatabase();
    await openDatabase();
    expect(await progressRepository.getAll()).toHaveLength(1);
    expect((await progressRepository.get('book-1'))?.percentage).toBe(37);
    expect(await annotationsRepository.getAll()).toHaveLength(1);
  });
});
