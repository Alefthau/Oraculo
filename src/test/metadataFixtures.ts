/**
 * Ayudas de prueba para metadatos, series y portadas: construyen libros,
 * autores y candidatos canónicos válidos sin depender de la red.
 */
import type { Author, Book, CanonicalCandidate, MatchDecision, MatchResult } from '@/models';
import type { RankedCandidate } from '@/services/metadata/matcher';

export function makeBook(overrides: Partial<Book> = {}): Book {
  const now = '2026-01-01T10:00:00.000Z';
  return {
    id: 'book-1',
    title: 'El nombre del viento',
    format: 'epub',
    authorIds: ['author-1'],
    tagIds: [],
    addedAt: now,
    updatedAt: now,
    readingStatus: 'unread',
    favorite: false,
    ...overrides,
  };
}
export function makeAuthor(id: string, name: string): Author {
  return { id, name };
}
export function makeCandidate(overrides: Partial<CanonicalCandidate> = {}): CanonicalCandidate {
  return {
    providerId: 'openlibrary',
    providerKey: '/works/OL8479867W',
    workKey: '/works/OL8479867W',
    editionKey: '/books/OL63888934M',
    title: 'El nombre del viento',
    authors: ['Patrick Rothfuss'],
    publisher: 'Debolsillo',
    publishYear: 2024,
    language: 'es',
    isbn: '9788466354028',
    pageCount: 880,
    description: 'Kvothe narra su historia.',
    coverId: 15768272,
    coverUrl: 'https://covers.openlibrary.org/b/id/15768272-L.jpg?default=false',
    seriesName: 'The Kingkiller Chronicle',
    seriesPosition: 1,
    ...overrides,
  };
}
export function makeMatch(score: number, decision?: MatchDecision): MatchResult {
  const resolved: MatchDecision = decision ?? (score >= 95 ? 'apply' : score >= 70 ? 'review' : 'reject');
  return {
    score,
    decision: resolved,
    breakdown: [
      { key: 'title', label: 'Título', points: 40, max: 40, detail: 'Título idéntico' },
      { key: 'author', label: 'Autoría', points: 30, max: 30, detail: 'Autoría coincide' },
    ],
    signals: { isbnExact: false, title: 40, author: 30, language: 0, year: 0, publisher: 0, pages: 0 },
  };
}
export function ranked(candidate: CanonicalCandidate, score: number): RankedCandidate {
  return { candidate, match: makeMatch(score) };
}
