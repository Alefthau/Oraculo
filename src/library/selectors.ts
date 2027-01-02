/**
 * Lógica pura de la biblioteca: consultas, filtros, ordenación y estadísticas.
 * No toca IndexedDB ni React, así que es fácil de probar y de reutilizar en
 * el lector, en la sincronización o en un futuro backend.
 */
import {
  clampPercentage,
  toSortName,
  type Author,
  type Book,
  type Collection,
  type LibraryFilter,
  type LibraryRatingFilter,
  type LibrarySort,
  type ReadingProgress,
  type Tag,
} from '@/models';
import { normalizeText } from '@/utils/text';
import { joinNatural } from '@/utils/text';

export interface LibraryLookup {
  authorsById: Record<string, Author>;
  tagsById: Record<string, Tag>;
}

export type ProgressByBook = Record<string, ReadingProgress | undefined>;
/** Estrellas (1–5) por libro del perfil activo. */
export type RatingsByBook = Record<string, number | undefined>;

export function getAuthorNames(book: Book, lookup: LibraryLookup): string[] {
  return book.authorIds
    .map((id) => lookup.authorsById[id]?.name)
    .filter((name): name is string => Boolean(name));
}

export function getAuthorLine(book: Book, lookup: LibraryLookup): string {
  const names = getAuthorNames(book, lookup);
  return names.length > 0 ? joinNatural(names) : 'Autor desconocido';
}

export function getTagNames(book: Book, lookup: LibraryLookup): string[] {
  return book.tagIds.map((id) => lookup.tagsById[id]?.name).filter((name): name is string => Boolean(name));
}

export function getAuthorSortKey(book: Book, lookup: LibraryLookup): string {
  const first = book.authorIds.map((id) => lookup.authorsById[id]).find(Boolean);
  if (!first) return 'zzz';
  return normalizeText(first.sortName ?? toSortName(first.name));
}

/** Estrellas de un libro (0 si no está valorado). */
export function getBookRating(bookId: string, ratingsByBookId: RatingsByBook): number {
  const value = ratingsByBookId[bookId];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Filtra la biblioteca por valoración con estrellas. */
export function filterBooksByRating(books: Book[], filter: LibraryRatingFilter, ratingsByBookId: RatingsByBook): Book[] {
  switch (filter) {
    case '5':
      return books.filter((book) => getBookRating(book.id, ratingsByBookId) === 5);
    case '4plus':
      return books.filter((book) => getBookRating(book.id, ratingsByBookId) >= 4);
    case '3plus':
      return books.filter((book) => getBookRating(book.id, ratingsByBookId) >= 3);
    case 'unrated':
      return books.filter((book) => getBookRating(book.id, ratingsByBookId) === 0);
    case 'all':
    default:
      return books;
  }
}

/** Porcentaje de lectura mostrado en tarjetas y ficha (0–100). */
export function getBookProgressPercent(book: Book, progressByBookId: ProgressByBook): number {
  if (book.readingStatus === 'finished') return 100;
  const progress = progressByBookId[book.id];
  return progress ? clampPercentage(progress.percentage) : 0;
}

export function getCollectionNamesForBook(bookId: string, collections: Collection[]): string[] {
  return collections.filter((collection) => collection.bookIds.includes(bookId)).map((collection) => collection.name);
}

/**
 * Un libro con su texto ya normalizado para buscar. Se calcula una sola vez
 * por biblioteca (ver `buildSearchIndex`) y así cada búsqueda no repite la
 * normalización de títulos, autorías, etiquetas y colecciones.
 */
export interface SearchIndexEntry {
  book: Book;
  /** Título normalizado (para la puntuación por relevancia). */
  title: string;
  /** Título, subtítulo, autoría, editorial, ISBN, fecha, etiquetas y colecciones, normalizados. */
  haystack: string;
  /** Nombres de autoría normalizados. */
  authors: string[];
  /** ISBN normalizado. */
  isbn: string;
}

/** Índice de búsqueda de una biblioteca: un elemento por libro. */
export type SearchIndex = SearchIndexEntry[];

/** Nombres de colección a los que pertenece cada libro, sin repetir colecciones. */
function getCollectionNamesByBook(collections: Collection[]): Map<string, string[]> {
  const byBook = new Map<string, string[]>();
  for (const collection of collections) {
    const seen = new Set<string>();
    for (const bookId of collection.bookIds) {
      if (seen.has(bookId)) continue;
      seen.add(bookId);
      const names = byBook.get(bookId);
      if (names) names.push(collection.name);
      else byBook.set(bookId, [collection.name]);
    }
  }
  return byBook;
}

/**
 * Prepara el texto de cada libro para buscar: se llama una vez por biblioteca
 * (libros, autoría, etiquetas o colecciones cambian) y no en cada consulta.
 */
export function buildSearchIndex(books: Book[], lookup: LibraryLookup, collections: Collection[] = []): SearchIndex {
  const collectionNamesByBook = getCollectionNamesByBook(collections);
  const entries: SearchIndex = new Array(books.length);
  for (let i = 0; i < books.length; i += 1) {
    const book = books[i];
    const authorNames = getAuthorNames(book, lookup);
    entries[i] = {
      book,
      title: normalizeText(book.title),
      haystack: normalizeText(
        [
          book.title,
          book.subtitle ?? '',
          ...authorNames,
          book.publisher ?? '',
          book.isbn ?? '',
          book.publicationDate ?? '',
          ...getTagNames(book, lookup),
          ...(collectionNamesByBook.get(book.id) ?? []),
        ].join(' '),
      ),
      authors: authorNames.map((name) => normalizeText(name)),
      isbn: normalizeText(book.isbn ?? ''),
    };
  }
  return entries;
}

/** Orden alfabético en español, reutilizado: crear el colador en cada
 *  comparación es mucho más lento que comparar con uno ya creado. */
const spanishCollator = new Intl.Collator('es');

/**
 * Búsqueda global sobre un índice ya calculado: cada palabra de la consulta
 * debe aparecer en el título, autor, editorial, ISBN, etiquetas o colecciones
 * (sin distinguir mayúsculas ni tildes). Los resultados se ordenan por
 * relevancia.
 */
export function searchBooksIndexed(index: SearchIndex, query: string): Book[] {
  const tokens = normalizeText(query).split(' ').filter(Boolean);
  if (tokens.length === 0) return [];

  const scored: Array<{ book: Book; score: number }> = [];
  for (const entry of index) {
    if (!tokens.every((token) => entry.haystack.includes(token))) continue;

    let score = 0;
    for (const token of tokens) {
      if (entry.title.startsWith(token)) score += 6;
      else if (entry.title.includes(token)) score += 4;
      if (entry.authors.some((name) => name.includes(token))) score += 3;
      if (entry.isbn === token) score += 10;
    }
    if (entry.book.favorite) score += 0.5;
    scored.push({ book: entry.book, score });
  }

  return scored
    .sort((a, b) => b.score - a.score || spanishCollator.compare(a.book.title, b.book.title))
    .map((entry) => entry.book);
}

/**
 * Búsqueda global: cada palabra de la consulta debe aparecer en el título,
 * autor, editorial, ISBN, etiquetas o colecciones (sin distinguir mayúsculas
 * ni tildes). Los resultados se ordenan por relevancia.
 *
 * Prepara el índice al vuelo; para varias consultas sobre la misma biblioteca
 * conviene guardar `buildSearchIndex` y usar `searchBooksIndexed`.
 */
export function searchBooks(books: Book[], query: string, lookup: LibraryLookup, collections: Collection[] = []): Book[] {
  return searchBooksIndexed(buildSearchIndex(books, lookup, collections), query);
}

export function filterBooks(books: Book[], filter: LibraryFilter, progressByBookId: ProgressByBook): Book[] {
  switch (filter) {
    case 'reading':
      return books.filter(
        (book) =>
          book.readingStatus === 'reading' ||
          (book.readingStatus === 'paused' && getBookProgressPercent(book, progressByBookId) > 0),
      );
    case 'unread':
      return books.filter((book) => book.readingStatus === 'unread');
    case 'finished':
      return books.filter((book) => book.readingStatus === 'finished');
    case 'favorites':
      return books.filter((book) => book.favorite);
    case 'all':
    default:
      return books;
  }
}

export function sortBooks(
  books: Book[],
  sort: LibrarySort,
  lookup: LibraryLookup,
  progressByBookId: ProgressByBook,
  ratingsByBookId: RatingsByBook = {},
): Book[] {
  const list = [...books];
  switch (sort) {
    case 'title':
      return list.sort((a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' }));
    case 'author':
      return list.sort(
        (a, b) =>
          getAuthorSortKey(a, lookup).localeCompare(getAuthorSortKey(b, lookup), 'es') ||
          a.title.localeCompare(b.title, 'es', { sensitivity: 'base' }),
      );
    case 'progress':
      return list.sort(
        (a, b) =>
          getBookProgressPercent(b, progressByBookId) - getBookProgressPercent(a, progressByBookId) ||
          a.title.localeCompare(b.title, 'es'),
      );
    case 'rating':
      return list.sort(
        (a, b) =>
          getBookRating(b.id, ratingsByBookId) - getBookRating(a.id, ratingsByBookId) ||
          a.title.localeCompare(b.title, 'es', { sensitivity: 'base' }),
      );
    case 'recent':
    default:
      return list.sort((a, b) => new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime());
  }
}

/** Libros empezados y no terminados, del más reciente al más antiguo. */
export function getContinueReading(
  books: Book[],
  progressByBookId: ProgressByBook,
): Array<{ book: Book; progress: ReadingProgress | undefined; percent: number }> {
  return books
    .filter((book) => {
      if (book.readingStatus === 'finished' || book.readingStatus === 'abandoned') return false;
      if (book.readingStatus === 'reading') return true;
      return getBookProgressPercent(book, progressByBookId) > 0;
    })
    .map((book) => ({
      book,
      progress: progressByBookId[book.id],
      percent: getBookProgressPercent(book, progressByBookId),
    }))
    .sort((a, b) => {
      const ta = a.progress?.lastOpenedAt ? new Date(a.progress.lastOpenedAt).getTime() : 0;
      const tb = b.progress?.lastOpenedAt ? new Date(b.progress.lastOpenedAt).getTime() : 0;
      return tb - ta;
    });
}

export function getRecentlyAdded(books: Book[], limit = 8): Book[] {
  return [...books]
    .sort((a, b) => new Date(b.addedAt).getTime() - new Date(a.addedAt).getTime())
    .slice(0, limit);
}

export function getFavorites(books: Book[]): Book[] {
  return books
    .filter((book) => book.favorite)
    .sort((a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' }));
}

export interface LibraryStats {
  total: number;
  reading: number;
  unread: number;
  finished: number;
  favorites: number;
  authors: number;
  collections: number;
  demo: number;
}

export function getLibraryStats(
  books: Book[],
  progressByBookId: ProgressByBook,
  collections: Collection[] = [],
): LibraryStats {
  const authorIds = new Set<string>();
  for (const book of books) for (const id of book.authorIds) authorIds.add(id);
  return {
    total: books.length,
    reading: filterBooks(books, 'reading', progressByBookId).length,
    unread: books.filter((book) => book.readingStatus === 'unread').length,
    finished: books.filter((book) => book.readingStatus === 'finished').length,
    favorites: books.filter((book) => book.favorite).length,
    authors: authorIds.size,
    collections: collections.length,
    demo: books.filter((book) => book.isDemo).length,
  };
}

export function getCollectionBooks(collection: Collection | undefined, books: Book[]): Book[] {
  if (!collection) return [];
  const byId = new Map(books.map((book) => [book.id, book]));
  return collection.bookIds.map((id) => byId.get(id)).filter((book): book is Book => Boolean(book));
}
