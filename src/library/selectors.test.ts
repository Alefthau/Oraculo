import { describe, expect, it } from 'vitest';
import type { Author, Book, Collection, ReadingProgress, Tag } from '@/models';
import {
  filterBooks,
  filterBooksByRating,
  getBookRating,
  getBookProgressPercent,
  getCollectionBooks,
  getContinueReading,
  getLibraryStats,
  searchBooks,
  sortBooks,
  type LibraryLookup,
  type ProgressByBook,
} from './selectors';

const authors: Author[] = [
  { id: 'a1', name: 'Miguel de Cervantes', sortName: 'Cervantes, Miguel de' },
  { id: 'a2', name: 'Emilia Pardo Bazán', sortName: 'Pardo Bazán, Emilia' },
];
const tags: Tag[] = [
  { id: 't1', name: 'Novela' },
  { id: 't2', name: 'Clásico' },
];
const lookup: LibraryLookup = {
  authorsById: Object.fromEntries(authors.map((a) => [a.id, a])),
  tagsById: Object.fromEntries(tags.map((t) => [t.id, t])),
};

function makeBook(overrides: Partial<Book> & Pick<Book, 'id' | 'title'>): Book {
  return {
    format: 'epub',
    authorIds: ['a1'],
    tagIds: [],
    addedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    readingStatus: 'unread',
    favorite: false,
    ...overrides,
  };
}

const quijote = makeBook({
  id: 'b1',
  title: 'El ingenioso hidalgo don Quijote de la Mancha',
  authorIds: ['a1'],
  tagIds: ['t1', 't2'],
  favorite: true,
  readingStatus: 'reading',
  addedAt: '2026-03-01T00:00:00.000Z',
});
const pazos = makeBook({
  id: 'b2',
  title: 'Los pazos de Ulloa',
  authorIds: ['a2'],
  tagIds: ['t1'],
  readingStatus: 'unread',
  addedAt: '2026-02-01T00:00:00.000Z',
});
const tenorio = makeBook({
  id: 'b3',
  title: 'Don Juan Tenorio',
  authorIds: ['a1'],
  readingStatus: 'finished',
  favorite: true,
  addedAt: '2026-01-15T00:00:00.000Z',
});
const books = [quijote, pazos, tenorio];

const progress: ProgressByBook = {
  b1: { bookId: 'b1', percentage: 34, lastOpenedAt: '2026-03-02T00:00:00.000Z' },
  b2: { bookId: 'b2', percentage: 12, lastOpenedAt: '2026-03-03T00:00:00.000Z' },
};

describe('progreso de un libro', () => {
  it('usa el porcentaje guardado y lo limita a 0–100', () => {
    expect(getBookProgressPercent(quijote, progress)).toBe(34);
    expect(getBookProgressPercent(pazos, { b2: { bookId: 'b2', percentage: 140, lastOpenedAt: '' } })).toBe(100);
    expect(getBookProgressPercent(quijote, {})).toBe(0);
  });

  it('un libro terminado siempre marca 100 %', () => {
    expect(getBookProgressPercent(tenorio, progress)).toBe(100);
  });
});

describe('filtros de la biblioteca', () => {
  it('«Leyendo» incluye los libros en curso y los que están en pausa con progreso', () => {
    expect(filterBooks(books, 'reading', progress).map((b) => b.id)).toEqual(['b1']);
    const paused = makeBook({ id: 'b4', title: 'En pausa', readingStatus: 'paused' });
    expect(filterBooks([...books, paused], 'reading', { ...progress, b4: { bookId: 'b4', percentage: 20, lastOpenedAt: '' } }).map((b) => b.id)).toEqual(['b1', 'b4']);
  });

  it('«Sin leer», «Terminados» y «Favoritos»', () => {
    expect(filterBooks(books, 'unread', progress).map((b) => b.id)).toEqual(['b2']);
    expect(filterBooks(books, 'finished', progress).map((b) => b.id)).toEqual(['b3']);
    expect(filterBooks(books, 'favorites', progress).map((b) => b.id)).toEqual(['b1', 'b3']);
    expect(filterBooks(books, 'all', progress)).toHaveLength(3);
  });

  it('un libro en pausa sin progreso no cuenta como «Leyendo»', () => {
    const paused = makeBook({ id: 'b4', title: 'En pausa', readingStatus: 'paused' });
    expect(filterBooks([paused], 'reading', {})).toHaveLength(0);
    expect(filterBooks([paused], 'reading', { b4: { bookId: 'b4', percentage: 20, lastOpenedAt: '' } })).toHaveLength(1);
  });
});

describe('ordenación', () => {
  it('por título, autor y añadido recientemente', () => {
    expect(sortBooks(books, 'title', lookup, progress).map((b) => b.id)).toEqual(['b3', 'b1', 'b2']);
    expect(sortBooks(books, 'author', lookup, progress).map((b) => b.id)).toEqual(['b3', 'b1', 'b2']);
    expect(sortBooks(books, 'recent', lookup, progress).map((b) => b.id)).toEqual(['b1', 'b2', 'b3']);
  });

  it('por progreso descendente', () => {
    expect(sortBooks(books, 'progress', lookup, progress).map((b) => b.id)).toEqual(['b3', 'b1', 'b2']);
  });

  it('no muta la lista original', () => {
    const original = [...books];
    sortBooks(books, 'title', lookup, progress);
    expect(books).toEqual(original);
  });
});

describe('búsqueda', () => {
  it('ignora mayúsculas y tildes', () => {
    expect(searchBooks(books, 'NOVELA', lookup).map((b) => b.id)).toEqual(['b1', 'b2']);
    expect(searchBooks(books, 'quijote', lookup).map((b) => b.id)).toEqual(['b1']);
  });

  it('busca por autor y exige todas las palabras', () => {
    expect(searchBooks(books, 'pardo ulloa', lookup).map((b) => b.id)).toEqual(['b2']);
    expect(searchBooks(books, 'pardo quijote', lookup)).toHaveLength(0);
  });

  it('encuentra por nombre de colección', () => {
    const collections: Collection[] = [
      { id: 'c1', name: 'Novela del siglo XIX', bookIds: ['b2'], createdAt: '', updatedAt: '' },
    ];
    expect(searchBooks(books, 'siglo xix', lookup, collections).map((b) => b.id)).toEqual(['b2']);
  });

  it('una consulta vacía no devuelve nada', () => {
    expect(searchBooks(books, '   ', lookup)).toEqual([]);
  });
});

describe('estadísticas y listas derivadas', () => {
  it('cuenta libros, estados, favoritos, autores y colecciones', () => {
    const stats = getLibraryStats(books, progress, [{ id: 'c1', name: 'C', bookIds: ['b1'], createdAt: '', updatedAt: '' }]);
    expect(stats).toMatchObject({ total: 3, reading: 1, unread: 1, finished: 1, favorites: 2, authors: 2, collections: 1, demo: 0 });
  });

  it('«Continuar leyendo» excluye terminados y ordena por última apertura', () => {
    const list = getContinueReading(books, progress);
    expect(list.map((entry) => entry.book.id)).toEqual(['b2', 'b1']);
    expect(list.map((entry) => entry.percent)).toEqual([12, 34]);
  });

  it('devuelve los libros de una colección en su orden e ignora referencias rotas', () => {
    const collection: Collection = { id: 'c1', name: 'C', bookIds: ['b2', 'no-existe', 'b1'], createdAt: '', updatedAt: '' };
    expect(getCollectionBooks(collection, books).map((b) => b.id)).toEqual(['b2', 'b1']);
    expect(getCollectionBooks(undefined, books)).toEqual([]);
  });
});

describe('progreso con fecha', () => {
  it('clasifica correctamente un progreso de tipo ReadingProgress', () => {
    const record: ReadingProgress = { bookId: 'b1', percentage: 50, lastOpenedAt: '2026-03-05T00:00:00.000Z' };
    expect(getContinueReading([quijote], { b1: record })[0].percent).toBe(50);
  });
});

describe('valoraciones con estrellas', () => {
  const ratings = { b1: 5, b2: 3, b3: 4 };
  it('devuelve las estrellas de cada libro o 0 si no está valorado', () => {
    expect(getBookRating('b1', ratings)).toBe(5);
    expect(getBookRating('b3', ratings)).toBe(4);
    expect(getBookRating('sin-valorar', ratings)).toBe(0);
    expect(getBookRating('b1', {})).toBe(0);
  });
  it('filtra por 5 estrellas, 4 o más, 3 o más y sin valorar', () => {
    expect(filterBooksByRating(books, 'all', ratings).map((b) => b.id)).toEqual(books.map((b) => b.id));
    expect(filterBooksByRating(books, '5', ratings).map((b) => b.id)).toEqual(['b1']);
    expect(filterBooksByRating(books, '4plus', ratings).map((b) => b.id).sort()).toEqual(['b1', 'b3']);
    expect(filterBooksByRating(books, '3plus', ratings).map((b) => b.id).sort()).toEqual(['b1', 'b2', 'b3']);
    expect(filterBooksByRating(books, 'unrated', ratings).map((b) => b.id)).not.toContain('b1');
    expect(filterBooksByRating(books, '5', {})).toEqual([]);
  });
  it('ordena por valoración de mayor a menor y desempata por título', () => {
    const sorted = sortBooks(books, 'rating', lookup, {}, ratings);
    expect(sorted.map((b) => b.id).slice(0, 3)).toEqual(['b1', 'b3', 'b2']);
    // Sin valoraciones, el orden alfabético por título.
    const byTitle = sortBooks(books, 'rating', lookup, {}, {});
    expect(byTitle.map((b) => b.title)).toEqual([...books].map((b) => b.title).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' })));
  });
});
