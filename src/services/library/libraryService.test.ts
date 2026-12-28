import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllData } from '@/storage/db';
import { booksRepository, collectionsRepository, progressRepository, sourcesRepository } from '@/storage/repositories';
import {
  clearEverything,
  loadDemoLibrary,
  LOCAL_SOURCE_ID,
  removeBook,
  removeDemoLibrary,
  toggleFavorite,
} from './libraryService';

beforeEach(async () => {
  await clearAllData();
});

describe('servicio de biblioteca', () => {
  it('crea la fuente local y carga la demostración completa', async () => {
    const snapshot = await loadDemoLibrary(new Date('2026-06-01T12:00:00.000Z'));
    expect(snapshot.books).toHaveLength(12);
    expect(snapshot.authors).toHaveLength(12);
    expect(snapshot.collections).toHaveLength(3);
    expect(snapshot.sources.map((s) => s.id)).toContain(LOCAL_SOURCE_ID);
    expect(snapshot.books.every((b) => b.isDemo)).toBe(true);
  });

  it('retirar la demostración no deja rastros', async () => {
    await loadDemoLibrary();
    const snapshot = await removeDemoLibrary();
    expect(snapshot.books).toHaveLength(0);
    expect(snapshot.authors).toHaveLength(0);
    expect(snapshot.tags).toHaveLength(0);
    expect(snapshot.collections).toHaveLength(0);
    expect(snapshot.progress).toHaveLength(0);
    // La fuente del dispositivo se conserva.
    expect(snapshot.sources.some((s) => s.id === LOCAL_SOURCE_ID)).toBe(true);
  });

  it('marcar y desmarcar un favorito persiste el cambio', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books.find((b) => !b.favorite)!;
    const updated = await toggleFavorite(book);
    expect(updated.favorite).toBe(true);
    expect((await booksRepository.get(book.id))?.favorite).toBe(true);
    await toggleFavorite(updated);
    expect((await booksRepository.get(book.id))?.favorite).toBe(false);
  });

  it('borrar un libro limpia su progreso y las colecciones que lo contienen', async () => {
    const snapshot = await loadDemoLibrary();
    const bookId = 'demo-book-quijote';
    expect(snapshot.collections.some((c) => c.bookIds.includes(bookId))).toBe(true);
    expect(await progressRepository.get(bookId)).toBeDefined();

    await removeBook(bookId);

    expect(await booksRepository.get(bookId)).toBeUndefined();
    expect(await progressRepository.get(bookId)).toBeUndefined();
    for (const collection of await collectionsRepository.getAll()) {
      expect(collection.bookIds).not.toContain(bookId);
    }
  });

  it('borrar todo vacía la biblioteca y los ajustes, y recrea la fuente local', async () => {
    await loadDemoLibrary();
    const snapshot = await clearEverything();
    expect(snapshot.books).toHaveLength(0);
    expect(snapshot.collections).toHaveLength(0);
    expect(snapshot.progress).toHaveLength(0);
    expect(await sourcesRepository.get(LOCAL_SOURCE_ID)).toBeDefined();
  });
});
