/**
 * Búsqueda de metadatos de un libro: construye la consulta a partir de la
 * ficha (ISBN, título, subtítulo, autoría y nombre del archivo importado),
 * pregunta al proveedor y ordena los candidatos con el matcher.
 *
 * Lo usan tanto el modal de candidatos de la ficha como la cola en lote.
 */
import type { Author, Book, BookProvider, ProviderQuery } from '@/models';
import { openLibraryProvider } from './providers/openLibrary';
import { matchInputFromBook, rankCandidates } from './matcher';
import type { RankedCandidate } from './matcher';
import { toIsbn13 } from './normalize';

export const DEFAULT_SEARCH_LIMIT = 5;
/** Consulta normalizada que entiende cualquier proveedor. */
export function buildProviderQuery(book: Book, authors: Author[], limit: number = DEFAULT_SEARCH_LIMIT): ProviderQuery {
  const names = book.authorIds
    .map((id) => authors.find((author) => author.id === id)?.name)
    .filter((name): name is string => Boolean(name));
  const isbn = book.isbn ? toIsbn13(book.isbn) ?? book.isbn.replace(/[\s-]/g, '') : undefined;
  return {
    isbn: isbn || undefined,
    title: book.title?.trim() || undefined,
    subtitle: book.subtitle?.trim() || undefined,
    author: names[0] ?? undefined,
    fileName: book.fileName || undefined,
    limit,
  };
}
export interface SearchMetadataOptions {
  provider?: BookProvider;
  limit?: number;
  bypassCache?: boolean;
  signal?: AbortSignal;
}
export interface SearchMetadataResult {
  provider: BookProvider;
  query: ProviderQuery;
  candidates: RankedCandidate[];
}
/** Busca candidatos para un libro y los devuelve ordenados por coincidencia. */
export async function searchMetadataForBook(
  book: Book,
  authors: Author[],
  options: SearchMetadataOptions = {},
): Promise<SearchMetadataResult> {
  const provider = options.provider ?? openLibraryProvider;
  const query = buildProviderQuery(book, authors, options.limit ?? DEFAULT_SEARCH_LIMIT);
  const raw = await provider.search(query, { signal: options.signal, bypassCache: options.bypassCache });
  const ranked = rankCandidates(matchInputFromBook(book, authors), raw);
  return { provider, query, candidates: ranked };
}
/** Mejor candidato de una búsqueda (o undefined si no hay ninguno). */
export function bestCandidate(candidates: RankedCandidate[]): RankedCandidate | undefined {
  return candidates.length > 0 ? candidates[0] : undefined;
}
