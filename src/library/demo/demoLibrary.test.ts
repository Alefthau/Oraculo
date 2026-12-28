import { describe, expect, it } from 'vitest';
import { buildDemoLibrary, DEMO_ID_PREFIX } from './demoLibrary';

const demo = buildDemoLibrary(new Date('2026-06-01T12:00:00.000Z'));

describe('biblioteca de demostración', () => {
  it('contiene 12 libros, 12 autores, 11 etiquetas y 3 colecciones', () => {
    expect(demo.books).toHaveLength(12);
    expect(demo.authors).toHaveLength(12);
    expect(demo.tags).toHaveLength(11);
    expect(demo.collections).toHaveLength(3);
    expect(demo.progress.length).toBeGreaterThanOrEqual(5);
  });

  it('todos los identificadores son únicos y llevan el prefijo de demostración', () => {
    const all = [
      ...demo.authors.map((a) => a.id),
      ...demo.tags.map((t) => t.id),
      ...demo.books.map((b) => b.id),
      ...demo.collections.map((c) => c.id),
    ];
    expect(new Set(all).size).toBe(all.length);
    for (const id of all) expect(id.startsWith(DEMO_ID_PREFIX)).toBe(true);
  });

  it('todo registro va marcado como demostración', () => {
    expect(demo.books.every((b) => b.isDemo === true)).toBe(true);
    expect(demo.authors.every((a) => a.isDemo === true)).toBe(true);
    expect(demo.tags.every((t) => t.isDemo === true)).toBe(true);
    expect(demo.collections.every((c) => c.isDemo === true)).toBe(true);
  });

  it('cada libro referencia autores y etiquetas existentes', () => {
    const authorIds = new Set(demo.authors.map((a) => a.id));
    const tagIds = new Set(demo.tags.map((t) => t.id));
    for (const book of demo.books) {
      expect(book.authorIds.length).toBeGreaterThan(0);
      for (const id of book.authorIds) expect(authorIds.has(id), `${book.id} → autor ${id}`).toBe(true);
      for (const id of book.tagIds) expect(tagIds.has(id), `${book.id} → etiqueta ${id}`).toBe(true);
      expect(book.title.length).toBeGreaterThan(0);
      expect(book.description && book.description.length).toBeGreaterThan(20);
    }
  });

  it('cada colección solo contiene libros existentes y sin repetir', () => {
    const bookIds = new Set(demo.books.map((b) => b.id));
    for (const collection of demo.collections) {
      expect(collection.bookIds.length).toBeGreaterThan(0);
      expect(new Set(collection.bookIds).size).toBe(collection.bookIds.length);
      for (const id of collection.bookIds) expect(bookIds.has(id), `${collection.id} → libro ${id}`).toBe(true);
    }
  });

  it('cada progreso corresponde a un libro existente, en rango y con fecha válida', () => {
    const booksById = new Map(demo.books.map((b) => [b.id, b]));
    const seen = new Set<string>();
    for (const record of demo.progress) {
      const book = booksById.get(record.bookId);
      expect(book, `progreso de ${record.bookId}`).toBeDefined();
      expect(seen.has(record.bookId), `progreso duplicado de ${record.bookId}`).toBe(false);
      seen.add(record.bookId);
      expect(record.percentage).toBeGreaterThanOrEqual(0);
      expect(record.percentage).toBeLessThanOrEqual(100);
      expect(Number.isNaN(new Date(record.lastOpenedAt).getTime())).toBe(false);
    }
  });

  it('los libros en curso tienen progreso y los terminados con progreso están al 100 %', () => {
    const percentByBook = new Map(demo.progress.map((p) => [p.bookId, p.percentage]));
    for (const book of demo.books) {
      if (book.readingStatus === 'reading') expect(percentByBook.has(book.id), book.id).toBe(true);
      if (book.readingStatus === 'finished' && percentByBook.has(book.id)) {
        expect(percentByBook.get(book.id), book.id).toBe(100);
      }
      if (book.readingStatus === 'unread') expect(percentByBook.has(book.id), book.id).toBe(false);
    }
  });

  it('las fechas son válidas y no están en el futuro respecto a «ahora»', () => {
    const now = new Date('2026-06-01T12:00:00.000Z').getTime();
    for (const book of demo.books) {
      const added = new Date(book.addedAt).getTime();
      expect(Number.isNaN(added)).toBe(false);
      expect(added).toBeLessThanOrEqual(now);
    }
  });

  it('es determinista: dos construcciones con la misma fecha coinciden', () => {
    expect(buildDemoLibrary(new Date('2026-06-01T12:00:00.000Z'))).toEqual(demo);
  });
});
