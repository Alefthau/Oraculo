/**
 * Comparador de candidatos (matcher): puntúa 0–100 la coincidencia entre un
 * libro y un candidato canónico con desglose por señal.
 *
 * - ISBN exacto: 100 (se aplica solo).
 * - Título: 0–40 · Autoría: 0–30 · Idioma: 0–10 (−15 si es distinto).
 * - Año: 0–10 (±1 año = 10, ±3 = 5) · Editorial/páginas: 0–10.
 *
 * La puntuación se normaliza sobre las señales que el libro puede aportar
 * (un libro sin año no queda penalizado por no tenerlo; uno con año distinto,
 * sí). Umbrales: ≥95 se aplica sola, 70–94 a revisión, <70 se descarta.
 */
import type { Author, Book, CanonicalCandidate, MatchBreakdownItem, MatchDecision, MatchResult, MatchSignals } from '@/models';
import { MATCH_APPLY_THRESHOLD, MATCH_REVIEW_THRESHOLD } from '@/models';
import {
  isbnsEqual,
  languagesMatch,
  normalizeAuthorName,
  normalizeLanguage,
  normalizePublisher,
  normalizeText,
  normalizeTitle,
  normalizeTitleFull,
  splitTitle,
  toIsbn13,
  yearFromDate,
} from './normalize';

export interface MatchBookInput {
  title: string;
  subtitle?: string;
  authors: string[];
  publisher?: string;
  publicationDate?: string;
  publishYear?: number;
  language?: string;
  isbn?: string;
  pageCount?: number;
  fileName?: string;
}
/** Construye la entrada del matcher con los datos actuales de la ficha. */
export function matchInputFromBook(book: Book, authors: Author[]): MatchBookInput {
  return {
    title: book.title,
    subtitle: book.subtitle,
    authors: book.authorIds
      .map((id) => authors.find((author) => author.id === id)?.name)
      .filter((name): name is string => Boolean(name)),
    publisher: book.publisher,
    publicationDate: book.publicationDate,
    publishYear: book.publishYear,
    language: book.language,
    isbn: book.isbn,
    pageCount: book.metadata?.pageCount,
    fileName: book.fileName,
  };
}
/** Distancia de Levenshtein (con corte por longitud para textos muy largos). */
export function levenshtein(a: string, b: string): number {
  const left = a.slice(0, 240);
  const right = b.slice(0, 240);
  if (left === right) return 0;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[right.length];
}
/** Similitud 0–1 entre dos textos ya normalizados. */
export function textSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const distance = levenshtein(a, b);
  return Math.max(0, 1 - distance / Math.max(a.length, b.length));
}
function titleSimilarity(book: MatchBookInput, candidate: CanonicalCandidate): { value: number; exact: boolean; main: boolean } {
  const bookMain = normalizeTitle(book.title);
  const bookFull = normalizeTitleFull(book.subtitle ? `${book.title}: ${book.subtitle}` : book.title);
  const candidateMain = normalizeTitle(candidate.title);
  const candidateFull = normalizeTitleFull(candidate.subtitle ? `${candidate.title}: ${candidate.subtitle}` : candidate.title);
  const pairs: Array<[string, string]> = [
    [bookMain, candidateMain],
    [bookFull, candidateFull],
    [bookMain, candidateFull],
    [bookFull, candidateMain],
  ];
  let best = 0;
  for (const [left, right] of pairs) best = Math.max(best, textSimilarity(left, right));
  const exact = Boolean(bookMain && candidateMain && bookMain === candidateMain) || Boolean(bookFull && candidateFull && bookFull === candidateFull);
  return { value: exact ? 1 : best, exact, main: Boolean(bookMain && candidateMain && bookMain === candidateMain) };
}
function authorScore(book: MatchBookInput, candidate: CanonicalCandidate): { value: number; detail: string } | null {
  const bookAuthors = book.authors.map(normalizeAuthorName).filter(Boolean);
  const candidateAuthors = candidate.authors.map(normalizeAuthorName).filter(Boolean);
  if (bookAuthors.length === 0 || candidateAuthors.length === 0) return null;
  let total = 0;
  for (const author of bookAuthors) {
    let best = 0;
    for (const other of candidateAuthors) best = Math.max(best, textSimilarity(author, other));
    total += best;
  }
  const value = total / bookAuthors.length;
  const detail = value >= 0.999 ? 'Autoría coincide' : value >= 0.7 ? 'Autoría muy parecida' : value >= 0.4 ? 'Autoría parecida' : 'Autoría distinta';
  return { value, detail };
}
function publisherSimilarity(book: MatchBookInput, candidate: CanonicalCandidate): number | null {
  const left = normalizePublisher(book.publisher);
  const right = normalizePublisher(candidate.publisher);
  if (!left || !right) return null;
  if (left === right) return 1;
  // «Penguin Random House» vs «Penguin»: vale si uno contiene al otro.
  if (left.includes(right) || right.includes(left)) return 0.9;
  return textSimilarity(left, right);
}
function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
function decide(score: number): MatchDecision {
  if (score >= MATCH_APPLY_THRESHOLD) return 'apply';
  if (score >= MATCH_REVIEW_THRESHOLD) return 'review';
  return 'reject';
}
export function scoreCandidate(book: MatchBookInput, candidate: CanonicalCandidate): MatchResult {
  const emptySignals: MatchSignals = { isbnExact: false, title: 0, author: 0, language: 0, year: 0, publisher: 0, pages: 0 };
  // 1) ISBN exacto: coincidencia inequívoca.
  if (book.isbn && candidate.isbn && isbnsEqual(book.isbn, candidate.isbn)) {
    const isbn = toIsbn13(book.isbn) ?? book.isbn;
    return {
      score: 100,
      decision: 'apply',
      signals: { ...emptySignals, isbnExact: true },
      breakdown: [{ key: 'isbn', label: 'ISBN', points: 100, max: 100, detail: `ISBN ${isbn} coincide` }],
    };
  }
  const breakdown: MatchBreakdownItem[] = [];
  const signals: MatchSignals = { ...emptySignals };
  let raw = 0;
  let applicable = 0;

  // 2) Título (0–40).
  if (normalizeTitle(book.title)) {
    const title = titleSimilarity(book, candidate);
    const points = round1(title.value * 40);
    signals.title = points;
    raw += points;
    applicable += 40;
    breakdown.push({
      key: 'title',
      label: 'Título',
      points,
      max: 40,
      detail: title.exact ? 'Título idéntico' : title.value >= 0.75 ? 'Título muy parecido' : title.value >= 0.45 ? 'Título parecido' : 'Título distinto',
    });
  }
  // 3) Autoría (0–30).
  const authors = authorScore(book, candidate);
  if (authors) {
    const points = round1(authors.value * 30);
    signals.author = points;
    raw += points;
    applicable += 30;
    breakdown.push({ key: 'author', label: 'Autoría', points, max: 30, detail: authors.detail });
  }
  // 4) Idioma (0–10; −15 si es distinto).
  if (book.language && candidate.language) {
    const same = languagesMatch(book.language, candidate.language);
    const points = same ? 10 : -15;
    signals.language = points;
    raw += points;
    applicable += 10;
    breakdown.push({
      key: 'language',
      label: 'Idioma',
      points,
      max: 10,
      detail: same
        ? `Idioma coincide (${normalizeLanguage(book.language)})`
        : `Idioma distinto (${normalizeLanguage(book.language)} → ${normalizeLanguage(candidate.language)})`,
    });
  }
  // 5) Año (0–10: ±1 año = 10, ±3 = 5).
  const bookYear = book.publishYear ?? yearFromDate(book.publicationDate);
  if (bookYear && candidate.publishYear) {
    const diff = Math.abs(bookYear - candidate.publishYear);
    const points = diff <= 1 ? 10 : diff <= 3 ? 5 : 0;
    signals.year = points;
    raw += points;
    applicable += 10;
    breakdown.push({
      key: 'year',
      label: 'Año',
      points,
      max: 10,
      detail: diff === 0 ? `Mismo año (${bookYear})` : `Diferencia de ${diff} ${diff === 1 ? 'año' : 'años'} (${bookYear} → ${candidate.publishYear})`,
    });
  }
  // 6) Editorial (0–5) y páginas (0–5).
  const publisher = publisherSimilarity(book, candidate);
  if (publisher != null) {
    const points = round1(publisher * 5);
    signals.publisher = points;
    raw += points;
    applicable += 5;
    breakdown.push({
      key: 'publisher',
      label: 'Editorial',
      points,
      max: 5,
      detail: publisher >= 0.99 ? 'Editorial coincide' : publisher >= 0.9 ? 'Editorial compatible' : publisher >= 0.5 ? 'Editorial parecida' : 'Editorial distinta',
    });
  }
  if (book.pageCount && candidate.pageCount) {
    const diff = Math.abs(book.pageCount - candidate.pageCount) / Math.max(book.pageCount, candidate.pageCount);
    const points = diff <= 0.1 ? 5 : diff <= 0.25 ? 3 : 0;
    signals.pages = points;
    raw += points;
    applicable += 5;
    breakdown.push({
      key: 'pages',
      label: 'Páginas',
      points,
      max: 5,
      detail: diff <= 0.1 ? `Páginas casi iguales (${book.pageCount} / ${candidate.pageCount})` : `${book.pageCount} frente a ${candidate.pageCount} páginas`,
    });
  }
  const score = applicable > 0 ? Math.min(100, Math.max(0, Math.round((raw / applicable) * 100))) : 0;
  return { score, decision: decide(score), breakdown, signals };
}
export interface RankedCandidate {
  candidate: CanonicalCandidate;
  match: MatchResult;
}
/** Puntúa y ordena candidatos (mejor primero). No descarta los de baja puntuación. */
export function rankCandidates(book: MatchBookInput, candidates: CanonicalCandidate[]): RankedCandidate[] {
  const ranked = candidates.map((candidate) => ({ candidate, match: scoreCandidate(book, candidate) }));
  ranked.sort((left, right) => right.match.score - left.match.score || left.candidate.title.localeCompare(right.candidate.title));
  return ranked;
}
/** Texto corto con el motivo de la puntuación, para la interfaz. */
export function describeMatch(result: MatchResult): string {
  if (result.signals.isbnExact) return 'ISBN exacto';
  return result.breakdown
    .filter((item) => item.max > 0)
    .map((item) => `${item.label} ${item.points >= 0 ? '+' : ''}${item.points}`)
    .join(' · ');
}
/** Título normalizado de un candidato (para agrupar duplicados del proveedor). */
export function candidateDedupeKey(candidate: CanonicalCandidate): string {
  const main = normalizeText(splitTitle(candidate.title).main);
  return `${candidate.providerKey || main}::${normalizeAuthorName(candidate.authors[0] ?? '')}`;
}
