import { describe, expect, it } from 'vitest';
import { MATCH_APPLY_THRESHOLD, MATCH_REVIEW_THRESHOLD } from '@/models';
import { makeAuthor, makeBook, makeCandidate } from '@/test/metadataFixtures';
import {
  candidateDedupeKey,
  describeMatch,
  levenshtein,
  matchInputFromBook,
  rankCandidates,
  scoreCandidate,
  textSimilarity,
  type MatchBookInput,
} from './matcher';

const rothfuss: MatchBookInput = {
  title: 'El nombre del viento',
  authors: ['Patrick Rothfuss'],
  language: 'es',
  publishYear: 2007,
  publisher: 'Plaza & Janés',
  pageCount: 672,
};
const rowling: MatchBookInput = {
  title: 'Harry Potter y la piedra filosofal',
  authors: ['J.K. Rowling'],
  language: 'es',
  publishYear: 1997,
  publisher: 'Salamandra',
  pageCount: 256,
};

describe('utilidades del matcher', () => {
  it('calcula la distancia de Levenshtein y la similitud', () => {
    expect(levenshtein('casa', 'casa')).toBe(0);
    expect(levenshtein('casa', 'cosa')).toBe(1);
    expect(levenshtein('', 'abc')).toBe(3);
    expect(textSimilarity('nombre del viento', 'nombre del viento')).toBe(1);
    expect(textSimilarity('nombre del viento', 'nombre del viento ii')).toBeLessThan(1);
    expect(textSimilarity('', 'algo')).toBe(0);
  });
  it('construye la entrada del matcher desde la ficha y sus autores', () => {
    const book = makeBook({
      title: 'El nombre del viento',
      authorIds: ['a1'],
      language: 'es',
      isbn: '9788466354028',
      publisher: 'Debolsillo',
      publicationDate: '2007-03-27',
      fileName: 'Rothfuss - El nombre del viento.epub',
      metadata: { pageCount: 672 },
    });
    const input = matchInputFromBook(book, [makeAuthor('a1', 'Patrick Rothfuss')]);
    expect(input).toMatchObject({
      title: 'El nombre del viento',
      authors: ['Patrick Rothfuss'],
      language: 'es',
      isbn: '9788466354028',
      publisher: 'Debolsillo',
      pageCount: 672,
      fileName: 'Rothfuss - El nombre del viento.epub',
    });
  });
});

describe('casos dorados en español', () => {
  it('1. «El nombre del viento» con todos los datos coincide al 100 % y se aplica sola', () => {
    const result = scoreCandidate(rothfuss, makeCandidate({ title: 'El Nombre del Viento', publishYear: 2007, publisher: 'Plaza & Janés', pageCount: 672 }));
    expect(result.score).toBe(100);
    expect(result.decision).toBe('apply');
    expect(result.score).toBeGreaterThanOrEqual(MATCH_APPLY_THRESHOLD);
  });
  it('2. «Harry Potter y la piedra filosofal» (ES) coincide al 100 %', () => {
    const result = scoreCandidate(rowling, makeCandidate({ title: 'Harry Potter y la piedra filosofal', authors: ['J.K. Rowling'], publishYear: 1997, publisher: 'Salamandra', pageCount: 256, coverId: 2407265 }));
    expect(result.score).toBe(100);
    expect(result.decision).toBe('apply');
  });
  it('3. «Harry Potter y las reliquias de la muerte» (ES) coincide al 100 %', () => {
    const book: MatchBookInput = { title: 'Harry Potter y las reliquias de la muerte', authors: ['J.K. Rowling'], language: 'es', publishYear: 2007, publisher: 'Salamandra' };
    const result = scoreCandidate(book, makeCandidate({ title: 'Harry Potter y las reliquias de la muerte', authors: ['J.K. Rowling'], language: 'es', publishYear: 2007, publisher: 'Salamandra' }));
    expect(result.score).toBe(100);
    expect(result.decision).toBe('apply');
  });
  it('4. ISBN-10 de la ficha frente a ISBN-13 del candidato: ISBN exacto = 100', () => {
    const book: MatchBookInput = { title: 'La sombra del viento', authors: ['Carlos Ruiz Zafón'], isbn: '84-204-6457-1' };
    const result = scoreCandidate(book, makeCandidate({ title: 'La sombra del viento', authors: ['Carlos Ruiz Zafón'], isbn: '9788420464572' }));
    expect(result.score).toBe(100);
    expect(result.decision).toBe('apply');
    expect(result.signals.isbnExact).toBe(true);
    expect(result.breakdown).toHaveLength(1);
    expect(result.breakdown[0]).toMatchObject({ key: 'isbn', points: 100, max: 100 });
  });
  it('5. Autor escrito como «Apellido, Nombre» coincide con «Nombre Apellido»', () => {
    const book: MatchBookInput = { title: 'El nombre del viento', authors: ['Rothfuss, Patrick'], language: 'es' };
    const result = scoreCandidate(book, makeCandidate({ authors: ['Patrick Rothfuss'], language: 'es' }));
    const author = result.breakdown.find((item) => item.key === 'author');
    expect(author?.points).toBe(30);
    expect(result.score).toBe(100);
  });
  it('6. Título con subtítulo: el candidato que separa subtítulo coincide', () => {
    const book: MatchBookInput = { title: 'El nombre del viento: Crónica del asesino de reyes', authors: ['Patrick Rothfuss'] };
    const result = scoreCandidate(book, makeCandidate({ title: 'El nombre del viento', subtitle: 'Crónica del asesino de reyes', authors: ['Patrick Rothfuss'] }));
    expect(result.breakdown.find((item) => item.key === 'title')?.points).toBe(40);
    expect(result.decision).toBe('apply');
  });
  it('7. Mismo título pero otro autor: no llega a aplicarse sola', () => {
    const book: MatchBookInput = { title: 'Cien años de soledad', authors: ['Gabriel García Márquez'], language: 'es', publishYear: 1967 };
    const result = scoreCandidate(book, makeCandidate({ title: 'Cien años de soledad', authors: ['Mario Vargas Llosa'], language: 'es', publishYear: 1967 }));
    const author = result.breakdown.find((item) => item.key === 'author');
    expect(author?.points).toBeLessThan(15);
    expect(result.score).toBeLessThan(MATCH_APPLY_THRESHOLD);
    expect(result.decision).not.toBe('apply');
  });
  it('8. Título traducido ES→EN: el título no puntúa y el idioma resta', () => {
    const book: MatchBookInput = { title: 'El nombre del viento', authors: ['Patrick Rothfuss'], language: 'es', publishYear: 2007 };
    const result = scoreCandidate(book, makeCandidate({ title: 'The Name of the Wind', authors: ['Patrick Rothfuss'], language: 'en', publishYear: 2007 }));
    const title = result.breakdown.find((item) => item.key === 'title');
    const language = result.breakdown.find((item) => item.key === 'language');
    expect(title?.points).toBeLessThan(20);
    expect(language?.points).toBe(-15);
    expect(result.signals.language).toBe(-15);
    expect(result.decision).toBe('reject');
  });
  it('9. Edición en otro idioma con el mismo título: resta 15 y queda para revisar', () => {
    const book: MatchBookInput = { title: 'Harry Potter y las reliquias de la muerte', authors: ['J.K. Rowling'], language: 'es', publishYear: 2007, publisher: 'Salamandra', pageCount: 759 };
    const result = scoreCandidate(book, makeCandidate({ title: 'Harry Potter y las reliquias de la muerte', authors: ['J.K. Rowling'], language: 'en', publishYear: 2007, publisher: 'Salamandra', pageCount: 759 }));
    expect(result.score).toBe(75);
    expect(result.decision).toBe('review');
    expect(result.signals.language).toBe(-15);
  });
  it('10. Libro único: título y autor exactos sin más señales = 100', () => {
    const book: MatchBookInput = { title: 'La sombra del viento', authors: ['Carlos Ruiz Zafón'] };
    const result = scoreCandidate(book, makeCandidate({ title: 'La sombra del viento', authors: ['Carlos Ruiz Zafón'] }));
    expect(result.score).toBe(100);
    expect(result.decision).toBe('apply');
  });
  it('11. Sinónimo editorial «Penguin Random House» frente a «Penguin»: editorial compatible', () => {
    const book: MatchBookInput = { title: 'Dune', authors: ['Frank Herbert'], publisher: 'Penguin Random House' };
    const result = scoreCandidate(book, makeCandidate({ title: 'Dune', authors: ['Frank Herbert'], publisher: 'Penguin' }));
    expect(result.breakdown.find((item) => item.key === 'publisher')?.points).toBe(4.5);
    expect(result.breakdown.find((item) => item.key === 'publisher')?.detail).toBe('Editorial compatible');
  });
  it('12. Año: ±1 año puntúa 10; ±3 puntúa 5; más de 3 puntúa 0', () => {
    const base: MatchBookInput = { title: 'Dune', authors: ['Frank Herbert'], publishYear: 1965 };
    const yearPoints = (year: number) =>
      scoreCandidate(base, makeCandidate({ title: 'Dune', authors: ['Frank Herbert'], publishYear: year })).breakdown.find((item) => item.key === 'year')?.points;
    expect(yearPoints(1966)).toBe(10);
    expect(yearPoints(1964)).toBe(10);
    expect(yearPoints(1968)).toBe(5);
    expect(yearPoints(1980)).toBe(0);
  });
  it('13. Páginas: ±10 % puntúa 5; ±25 % puntúa 3; más diferencia puntúa 0', () => {
    const base: MatchBookInput = { title: 'Dune', authors: ['Frank Herbert'], pageCount: 500 };
    const pagesPoints = (pages: number) =>
      scoreCandidate(base, makeCandidate({ title: 'Dune', authors: ['Frank Herbert'], pageCount: pages })).breakdown.find((item) => item.key === 'pages')?.points;
    expect(pagesPoints(520)).toBe(5);
    expect(pagesPoints(600)).toBe(3);
    expect(pagesPoints(900)).toBe(0);
  });
  it('14. Un libro sin año ni editorial no queda penalizado por no tenerlos', () => {
    const book: MatchBookInput = { title: 'La sombra del viento', authors: ['Carlos Ruiz Zafón'] };
    const result = scoreCandidate(book, makeCandidate({ title: 'La sombra del viento', authors: ['Carlos Ruiz Zafón'], publishYear: 2001, publisher: 'Planeta', pageCount: 576, language: 'es' }));
    expect(result.score).toBe(100);
    expect(result.breakdown.map((item) => item.key)).toEqual(['title', 'author']);
  });
  it('15. Sin ninguna señal comparable la puntuación es 0 y se rechaza', () => {
    const result = scoreCandidate({ title: '', authors: [] }, makeCandidate());
    expect(result.score).toBe(0);
    expect(result.decision).toBe('reject');
    expect(result.breakdown).toHaveLength(0);
  });
  it('16. Título casi idéntico con una errata: sigue siendo coincidencia alta', () => {
    const book: MatchBookInput = { title: 'El nombre del viento', authors: ['Patrick Rothfuss'] };
    const result = scoreCandidate(book, makeCandidate({ title: 'El nombre del vientos', authors: ['Patrick Rothfuss'] }));
    const title = result.breakdown.find((item) => item.key === 'title');
    expect(title?.points).toBeGreaterThan(35);
    expect(result.decision).toBe('apply');
  });
  it('17. Título parecido pero de otra obra: no se aplica', () => {
    const book: MatchBookInput = { title: 'El nombre del viento', authors: ['Patrick Rothfuss'] };
    const result = scoreCandidate(book, makeCandidate({ title: 'El nombre de la rosa', authors: ['Umberto Eco'] }));
    expect(result.decision).toBe('reject');
    expect(result.score).toBeLessThan(MATCH_REVIEW_THRESHOLD);
  });
  it('18. Un candidato con ISBN distinto no suma ISBN y se puntúa por el resto', () => {
    const book: MatchBookInput = { title: 'La sombra del viento', authors: ['Carlos Ruiz Zafón'], isbn: '9788408043645' };
    const result = scoreCandidate(book, makeCandidate({ title: 'La sombra del viento', authors: ['Carlos Ruiz Zafón'], isbn: '9788466354028' }));
    expect(result.signals.isbnExact).toBe(false);
    expect(result.breakdown.find((item) => item.key === 'isbn')).toBeUndefined();
    expect(result.decision).toBe('apply');
  });
  it('19. Dos títulos que solo comparten una palabra no se confunden', () => {
    const book: MatchBookInput = { title: 'La casa de los espíritus', authors: ['Isabel Allende'] };
    const result = scoreCandidate(book, makeCandidate({ title: 'La casa de hojas', authors: ['Mark Z. Danielewski'] }));
    expect(result.decision).toBe('reject');
  });
  it('20. El idioma escrito como «spa» o «Inglés» coincide con «es»', () => {
    const book: MatchBookInput = { title: 'Dune', authors: ['Frank Herbert'], language: 'spa' };
    const result = scoreCandidate(book, makeCandidate({ title: 'Dune', authors: ['Frank Herbert'], language: 'es' }));
    expect(result.signals.language).toBe(10);
    expect(result.decision).toBe('apply');
  });
});

describe('ordenación y descripción', () => {
  it('ordena los candidatos del mejor al peor', () => {
    const ranked = rankCandidates(rothfuss, [
      makeCandidate({ providerKey: '/works/OL2W', title: 'The Name of the Wind', authors: ['Patrick Rothfuss'], language: 'en', publishYear: 2007 }),
      makeCandidate({ providerKey: '/works/OL1W', title: 'El nombre del viento', publishYear: 2007, publisher: 'Plaza & Janés', pageCount: 672 }),
      makeCandidate({ providerKey: '/works/OL3W', title: 'El nombre de la rosa', authors: ['Umberto Eco'] }),
    ]);
    expect(ranked[0].candidate.providerKey).toBe('/works/OL1W');
    expect(ranked[0].match.score).toBe(100);
    expect(ranked[2].match.score).toBeLessThan(ranked[1].match.score);
  });
  it('describe la coincidencia con el desglose o «ISBN exacto»', () => {
    const result = scoreCandidate(rothfuss, makeCandidate({ title: 'El Nombre del Viento', publishYear: 2007, publisher: 'Plaza & Janés', pageCount: 672 }));
    expect(describeMatch(result)).toContain('Título +40');
    expect(describeMatch(result)).toContain('Autoría +30');
    const isbn = scoreCandidate({ title: 'X', authors: [], isbn: '9788466354028' }, makeCandidate());
    expect(describeMatch(isbn)).toBe('ISBN exacto');
  });
  it('agrupa duplicados por obra y autor normalizado', () => {
    const a = makeCandidate({ providerKey: '/works/OL1W', authors: ['Rothfuss, Patrick'] });
    const b = makeCandidate({ providerKey: '/works/OL1W', authors: ['Patrick Rothfuss'] });
    expect(candidateDedupeKey(a)).toBe(candidateDedupeKey(b));
    expect(candidateDedupeKey(makeCandidate({ providerKey: '/works/OL2W' }))).not.toBe(candidateDedupeKey(a));
  });
});
