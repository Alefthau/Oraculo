import { beforeEach, describe, expect, it } from 'vitest';
import { buildDemoLibrary } from '@/library/demo/demoLibrary';
import { clearAllData, clearStore, getAll, getOne, putOne, STORES } from './db';
import {
  authorsRepository,
  booksRepository,
  collectionsRepository,
  loadLibrarySnapshot,
  progressRepository,
  resetLocalDatabase,
  tagsRepository,
} from './repositories';
import { getSetting, removeSetting, setSetting, SETTING_KEYS } from './settingsStorage';

beforeEach(async () => {
  await clearAllData();
});

describe('almacenamiento IndexedDB', () => {
  it('guarda, lee y actualiza un registro', async () => {
    const book = buildDemoLibrary().books[0];
    await putOne(STORES.books, { ...book, title: 'Título inicial' });
    expect((await getOne<typeof book>(STORES.books, book.id))?.title).toBe('Título inicial');

    await putOne(STORES.books, { ...book, title: 'Título corregido' });
    const stored = await getOne<typeof book>(STORES.books, book.id);
    expect(stored?.title).toBe('Título corregido');
    expect(await getAll(STORES.books)).toHaveLength(1);
  });

  it('devuelve undefined para un registro inexistente', async () => {
    expect(await getOne(STORES.books, 'no-existe')).toBeUndefined();
  });

  it('vacía una tabla sin tocar las demás', async () => {
    const demo = buildDemoLibrary();
    await booksRepository.saveMany(demo.books);
    await authorsRepository.saveMany(demo.authors);
    await clearStore(STORES.books);
    expect(await booksRepository.getAll()).toHaveLength(0);
    expect(await authorsRepository.getAll()).toHaveLength(demo.authors.length);
  });
});

describe('repositorios de la biblioteca', () => {
  it('guarda y recupera la instantánea completa de la demostración', async () => {
    const demo = buildDemoLibrary();
    await Promise.all([
      booksRepository.saveMany(demo.books),
      authorsRepository.saveMany(demo.authors),
      tagsRepository.saveMany(demo.tags),
      collectionsRepository.saveMany(demo.collections),
      progressRepository.saveMany(demo.progress),
    ]);

    const snapshot = await loadLibrarySnapshot();
    expect(snapshot.books).toHaveLength(demo.books.length);
    expect(snapshot.authors).toHaveLength(demo.authors.length);
    expect(snapshot.tags).toHaveLength(demo.tags.length);
    expect(snapshot.collections).toHaveLength(demo.collections.length);
    expect(snapshot.progress).toHaveLength(demo.progress.length);
    expect(snapshot.annotations).toEqual([]);
    expect(snapshot.translations).toEqual([]);
  });

  it('el progreso se indexa por libro y se puede actualizar o borrar', async () => {
    const [first, second] = buildDemoLibrary().progress;
    await progressRepository.saveMany([first, second]);
    const stored = await progressRepository.get(first.bookId);
    expect(stored).toMatchObject(first);
    expect(stored?.profileId).toBe('default');
    expect(stored?.id).toBe(`default:${first.bookId}`);

    await progressRepository.save({ ...first, percentage: 80 });
    expect((await progressRepository.get(first.bookId))?.percentage).toBe(80);

    await progressRepository.remove(first.bookId);
    expect(await progressRepository.get(first.bookId)).toBeUndefined();
    expect(await progressRepository.getAll()).toHaveLength(1);
  });

  it('elimina un libro por id', async () => {
    const demo = buildDemoLibrary();
    await booksRepository.saveMany(demo.books);
    await booksRepository.remove(demo.books[0].id);
    expect(await booksRepository.getAll()).toHaveLength(demo.books.length - 1);
    expect(await booksRepository.get(demo.books[0].id)).toBeUndefined();
  });

  it('resetLocalDatabase deja la base vacía y operativa', async () => {
    const demo = buildDemoLibrary();
    await booksRepository.saveMany(demo.books);
    await setSetting(SETTING_KEYS.preferences, { theme: 'dark' });
    await resetLocalDatabase();
    expect(await booksRepository.getAll()).toEqual([]);
    expect(await getSetting(SETTING_KEYS.preferences)).toBeUndefined();

    await booksRepository.save(demo.books[1]);
    expect(await booksRepository.getAll()).toHaveLength(1);
  });
});

describe('tabla de ajustes', () => {
  it('guarda y lee valores genéricos', async () => {
    expect(await getSetting(SETTING_KEYS.preferences)).toBeUndefined();
    await setSetting(SETTING_KEYS.preferences, { theme: 'sepia', libraryView: 'grid' });
    expect(await getSetting(SETTING_KEYS.preferences)).toEqual({ theme: 'sepia', libraryView: 'grid' });

    await setSetting(SETTING_KEYS.preferences, { theme: 'dark' });
    expect(await getSetting(SETTING_KEYS.preferences)).toEqual({ theme: 'dark' });
  });

  it('elimina un ajuste', async () => {
    await setSetting('prueba', 42);
    await removeSetting('prueba');
    expect(await getSetting('prueba')).toBeUndefined();
  });
});
