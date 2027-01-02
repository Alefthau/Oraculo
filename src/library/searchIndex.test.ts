import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Author, Book, Collection, Tag } from '@/models';
import { normalizeText } from '@/utils/text';
import {
  buildSearchIndex,
  getAuthorNames,
  getCollectionNamesForBook,
  getTagNames,
  searchBooks,
  searchBooksIndexed,
  type LibraryLookup,
} from './selectors';

vi.mock('@/utils/text', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/text')>();
  return { ...actual, normalizeText: vi.fn(actual.normalizeText) };
});

const normalizeSpy = vi.mocked(normalizeText);

/**
 * Copia literal de la búsqueda anterior al índice: cada consulta normalizaba
 * todos los libros. Sirve de referencia para comprobar que los resultados y el
 * orden no cambian.
 */
function referenceSearch(books: Book[], query: string, lookup: LibraryLookup, collections: Collection[]): Book[] {
  const tokens = normalizeText(query).split(' ').filter(Boolean);
  if (tokens.length === 0) return [];
  const scored: Array<{ book: Book; score: number }> = [];
  for (const book of books) {
    const title = normalizeText(book.title);
    const haystack = normalizeText(
      [
        book.title,
        book.subtitle ?? '',
        ...getAuthorNames(book, lookup),
        book.publisher ?? '',
        book.isbn ?? '',
        book.publicationDate ?? '',
        ...getTagNames(book, lookup),
        ...getCollectionNamesForBook(book.id, collections),
      ].join(' '),
    );
    if (!tokens.every((token) => haystack.includes(token))) continue;
    let score = 0;
    for (const token of tokens) {
      if (title.startsWith(token)) score += 6;
      else if (title.includes(token)) score += 4;
      if (getAuthorNames(book, lookup).some((name) => normalizeText(name).includes(token))) score += 3;
      if (normalizeText(book.isbn ?? '') === token) score += 10;
    }
    if (book.favorite) score += 0.5;
    scored.push({ book, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.book.title.localeCompare(b.book.title, 'es')).map((entry) => entry.book);
}

/** Generador determinista para que la prueba sea siempre la misma. */
function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

const WORDS = [
  'El', 'faro', 'de', 'García', 'señor', 'Quijote', 'NOVELA', 'clásica', 'Los', 'pazos', 'de', 'Ulloa', 'Crónica',
  'Ñandú', 'Ángel', 'caído', 'Siglo', 'XIX', 'edición', 'Ediciones', 'Ánfora', 'taller', 'de', 'faros', 'isla',
  'marea', 'bitácora', 'Carmen', 'Bécquer', 'poesía', 'teatro', 'ISBN', '978', '84', 'Cartas', 'del', 'norte',
];

function buildFixture(count: number) {
  const rnd = random(20260102);
  const pick = () => WORDS[Math.floor(rnd() * WORDS.length)];
  const authors: Author[] = Array.from({ length: 24 }, (_, index) => ({
    id: `a${index}`,
    name: `${pick()} ${pick()} ${index}`,
    sortName: `${pick()}, ${pick()}`,
  }));
  const tags: Tag[] = Array.from({ length: 12 }, (_, index) => ({ id: `t${index}`, name: `${pick()} ${index}` }));
  const books: Book[] = Array.from({ length: count }, (_, index) => {
    const title = Array.from({ length: 2 + Math.floor(rnd() * 4) }, pick).join(' ');
    return {
      id: `b${index}`,
      title: index % 7 === 0 ? `García ${title}` : title,
      subtitle: rnd() > 0.6 ? Array.from({ length: 3 }, pick).join(' ') : undefined,
      format: 'epub',
      authorIds: [`a${Math.floor(rnd() * authors.length)}`, `a${Math.floor(rnd() * authors.length)}`],
      tagIds: [`t${Math.floor(rnd() * tags.length)}`],
      publisher: rnd() > 0.5 ? `Ediciones ${pick()}` : undefined,
      isbn: rnd() > 0.8 ? `978-84-${1000 + index}` : undefined,
      publicationDate: rnd() > 0.7 ? `${1900 + Math.floor(rnd() * 120)}` : undefined,
      addedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      readingStatus: 'unread',
      favorite: rnd() > 0.85,
    } satisfies Book;
  });
  const collections: Collection[] = Array.from({ length: 6 }, (_, index) => ({
    id: `c${index}`,
    name: `${pick()} ${pick()} ${index}`,
    description: rnd() > 0.5 ? `${pick()} y ${pick()}` : undefined,
    bookIds: books.filter(() => rnd() > 0.85).map((book) => book.id),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  }));
  const lookup: LibraryLookup = {
    authorsById: Object.fromEntries(authors.map((author) => [author.id, author])),
    tagsById: Object.fromEntries(tags.map((tag) => [tag.id, tag])),
  };
  return { books, collections, lookup };
}

const fixture = buildFixture(400);
const QUERIES = [
  'faro',
  'FARO',
  'García',
  'garcia',
  'pazos ulloa',
  'pazos quijote',
  'NOVELA clásica',
  'crónica',
  'crónica del',
  'siglo xix',
  'ediciones ánfora',
  'taller de faros',
  'ñandú',
  'bitácora marea',
  '978-84-1000',
  '978',
  'poesía',
  'de',
  'a',
  '   ',
  '',
  'zzzz-no-existe',
  '  faro   garcía  ',
  'carmen becquer',
  'teatro',
];

describe('índice de búsqueda', () => {
  beforeEach(() => {
    normalizeSpy.mockClear();
  });

  it('da exactamente los mismos resultados y el mismo orden que la búsqueda anterior', () => {
    const index = buildSearchIndex(fixture.books, fixture.lookup, fixture.collections);
    let withResults = 0;
    for (const query of QUERIES) {
      const expected = referenceSearch(fixture.books, query, fixture.lookup, fixture.collections).map((book) => book.id);
      const actual = searchBooksIndexed(index, query).map((book) => book.id);
      expect(actual, `consulta «${query}»`).toEqual(expected);
      if (expected.length > 0) withResults += 1;
    }
    expect(withResults).toBeGreaterThan(10);
  });

  it('encuentra por título, autoría, editorial, ISBN, etiquetas y colecciones sin mayúsculas ni tildes', () => {
    const index = buildSearchIndex(fixture.books, fixture.lookup, fixture.collections);
    const sample = fixture.books[3];
    const author = fixture.lookup.authorsById[sample.authorIds[0]];
    const tag = fixture.lookup.tagsById[sample.tagIds[0]];
    const collection = fixture.collections.find((item) => item.bookIds.includes(sample.id));
    const titleWord = sample.title.split(' ').find((word) => word.length >= 4) ?? sample.title;
    const searches = [
      titleWord.toUpperCase(),
      author.name.split(' ')[0].toUpperCase(),
      tag.name.split(' ')[0].toUpperCase(),
      ...(sample.publisher ? [sample.publisher.split(' ').pop() as string] : []),
      ...(sample.isbn ? [sample.isbn] : []),
      ...(collection ? [collection.name.split(' ')[0].toUpperCase()] : []),
    ];
    for (const term of searches) {
      const ids = searchBooksIndexed(index, term).map((book) => book.id);
      expect(ids, `«${term}» debería encontrar ${sample.id}`).toContain(sample.id);
    }
  });

  it('el índice guarda un texto normalizado por libro', () => {
    const book: Book = {
      id: 'b-unico',
      title: 'Crónica del FARO — Ángel',
      subtitle: 'Edición crítica',
      format: 'epub',
      authorIds: ['a-unico'],
      tagIds: ['t-unico'],
      publisher: 'Ediciones Ánfora',
      isbn: '978-84-1234',
      publicationDate: '1998',
      addedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      readingStatus: 'unread',
      favorite: true,
    };
    const lookup: LibraryLookup = {
      authorsById: { 'a-unico': { id: 'a-unico', name: 'Emilia Pardo Bazán' } },
      tagsById: { 't-unico': { id: 't-unico', name: 'Clásico' } },
    };
    const collections: Collection[] = [
      { id: 'c1', name: 'Faros del Norte', bookIds: ['b-unico'], createdAt: '', updatedAt: '' },
      { id: 'c2', name: 'Sin este libro', bookIds: [], createdAt: '', updatedAt: '' },
    ];
    const [entry] = buildSearchIndex([book], lookup, collections);
    expect(entry.title).toBe('cronica del faro — angel');
    expect(entry.haystack).toBe(
      normalizeText(
        'Crónica del FARO — Ángel Edición crítica Emilia Pardo Bazán Ediciones Ánfora 978-84-1234 1998 Clásico Faros del Norte',
      ),
    );
    expect(entry.authors).toEqual(['emilia pardo bazan']);
    expect(entry.isbn).toBe('978-84-1234');
    expect(entry.haystack).not.toMatch(/[A-ZÁÉÍÓÚÑ]/);
  });

  it('no normaliza los libros en cada búsqueda: solo la consulta', () => {
    const index = buildSearchIndex(fixture.books, fixture.lookup, fixture.collections);
    normalizeSpy.mockClear();
    searchBooksIndexed(index, 'faro garcia');
    expect(normalizeSpy).toHaveBeenCalledTimes(1);
    normalizeSpy.mockClear();
    searchBooksIndexed(index, 'pazos');
    expect(normalizeSpy).toHaveBeenCalledTimes(1);
  });

  it('busca con el índice recién calculado igual que la función de siempre', () => {
    const index = buildSearchIndex(fixture.books, fixture.lookup, fixture.collections);
    for (const query of ['faro', 'garcia', 'novela clasica']) {
      expect(searchBooks(fixture.books, query, fixture.lookup, fixture.collections).map((book) => book.id)).toEqual(
        searchBooksIndexed(index, query).map((book) => book.id),
      );
    }
  });

  it('sin consulta o solo con espacios no devuelve nada', () => {
    const index = buildSearchIndex(fixture.books, fixture.lookup, fixture.collections);
    expect(searchBooksIndexed(index, '')).toEqual([]);
    expect(searchBooksIndexed(index, '     ')).toEqual([]);
    expect(searchBooksIndexed([], 'faro')).toEqual([]);
  });
});
