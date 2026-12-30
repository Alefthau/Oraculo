/**
 * Cita de la portada: elige una frase para mostrar al abrir la app.
 *
 * - Si el perfil tiene citas guardadas, se muestra una de ellas.
 * - Si no, se extrae una frase del texto de un libro de la biblioteca (EPUB o
 *   PDF) y se guarda en caché para no volver a abrir el archivo cada vez.
 * - Se evita repetir las últimas frases mostradas a ese perfil.
 * - Todo es local: no hay servicios externos ni claves.
 */
import type { Book, Quote, QuotePhrase } from '@/models';
import { filesRepository } from '@/storage/repositories';
import { getQuoteCandidates, saveQuoteCandidates } from '@/services/library/libraryService';
import { extractEpub } from '@/services/translations/book/extractEpub';
import { extractPdf } from '@/services/translations/book/extractPdf';
import { extractQuotePhrases } from './quoteExtractor';

const RECENT_KEY_PREFIX = 'folio.home.recentQuotes.';
const RECENT_MAX = 24;
/** Cuántos libros se intentan extraer como mucho en una misma elección. */
const MAX_BOOKS_PER_PICK = 3;

/** Libros de los que se puede sacar texto: EPUB, PDF o convertidos a EPUB interno. */
export function quoteSourceFile(book: Book): { fileId: string; format: 'epub' | 'pdf' } | null {
  if (book.format === 'pdf' && book.fileRef) return { fileId: book.fileRef, format: 'pdf' };
  if (book.format === 'epub' && book.fileRef) return { fileId: book.fileRef, format: 'epub' };
  const converted = book.metadata?.convertedFileRef;
  if (converted && converted !== book.fileRef) return { fileId: converted, format: 'epub' };
  return null;
}

/** Libros que fallaron al extraer en esta sesión: no se reintentan una y otra vez. */
const failedBooks = new Set<string>();

/** Extrae frases del archivo de un libro (sin caché). */
export async function extractPhrasesForBook(book: Book): Promise<QuotePhrase[]> {
  const source = quoteSourceFile(book);
  if (!source) return [];
  const file = await filesRepository.get(source.fileId);
  if (!file?.blob) return [];
  const data = await file.blob.arrayBuffer();
  const extracted =
    source.format === 'pdf' ? await extractPdf(data, book.title) : await extractEpub(data, book.title);
  return extractQuotePhrases(extracted, 24);
}

/** Frases del libro, usando la caché local si ya se extrajeron antes. */
export async function loadBookPhrases(book: Book): Promise<QuotePhrase[]> {
  if (failedBooks.has(book.id)) return [];
  try {
    const cached = await getQuoteCandidates(book.id);
    if (cached) return cached.phrases;
    if (!quoteSourceFile(book)) return [];
    const phrases = await extractPhrasesForBook(book);
    await saveQuoteCandidates(book.id, phrases);
    return phrases;
  } catch (error) {
    failedBooks.add(book.id);
    console.warn('[Pliego] No se pudieron extraer frases del libro para la portada.', error);
    return [];
  }
}

/** Clave estable y corta de una frase, para recordar cuáles se han mostrado. */
export function phraseKey(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
}

export interface QuoteChoice {
  key: string;
  text: string;
  bookId: string;
  source: 'saved' | 'extracted';
  chapter?: string;
}

export interface HomeQuote {
  choice: QuoteChoice;
  book: Book;
}

function storage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readRecentQuoteKeys(profileId: string): string[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = store.getItem(`${RECENT_KEY_PREFIX}${profileId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function rememberQuoteKey(profileId: string, key: string): void {
  const store = storage();
  if (!store) return;
  try {
    const recent = readRecentQuoteKeys(profileId).filter((item) => item !== key);
    recent.push(key);
    store.setItem(`${RECENT_KEY_PREFIX}${profileId}`, JSON.stringify(recent.slice(-RECENT_MAX)));
  } catch {
    // Sin localStorage: no se recuerda, pero la cita se muestra igual.
  }
}

/** Elige una frase al azar entre las que no se han mostrado últimamente. */
export function chooseQuote(items: QuoteChoice[], recentKeys: string[], random: () => number = Math.random): QuoteChoice | null {
  if (items.length === 0) return null;
  const fresh = items.filter((item) => !recentKeys.includes(item.key));
  const pool = fresh.length > 0 ? fresh : items;
  const rawIndex = Math.floor(random() * pool.length);
  const index = Math.min(pool.length - 1, Math.max(0, rawIndex));
  return pool[index];
}

/** Citas guardadas del perfil que aún pertenecen a un libro de la biblioteca. */
export function savedQuoteChoices(quotes: Quote[], books: Book[]): QuoteChoice[] {
  const bookIds = new Set(books.map((book) => book.id));
  return quotes
    .filter((quote) => bookIds.has(quote.bookId) && quote.text.trim())
    .map((quote) => {
      const choice: QuoteChoice = {
        key: `saved:${quote.id}`,
        text: quote.text,
        bookId: quote.bookId,
        source: 'saved',
      };
      if (quote.chapter) choice.chapter = quote.chapter;
      return choice;
    });
}

export interface PickHomeQuoteOptions {
  books: Book[];
  quotes: Quote[];
  profileId: string;
  random?: () => number;
  maxBooks?: number;
}

/**
 * Devuelve la cita de portada del perfil: una cita guardada si la hay o, si
 * no, una frase extraída del texto de algún libro de la biblioteca. Null si
 * no hay de dónde sacarla (biblioteca vacía o sin libros con texto).
 */
export async function pickHomeQuote(options: PickHomeQuoteOptions): Promise<HomeQuote | null> {
  const { books, quotes, profileId } = options;
  if (books.length === 0) return null;
  const booksById = new Map(books.map((book) => [book.id, book]));
  const recent = readRecentQuoteKeys(profileId);
  const random = options.random ?? Math.random;

  let choice = chooseQuote(savedQuoteChoices(quotes, books), recent, random);
  if (!choice) {
    const candidates: QuoteChoice[] = [];
    let scanned = 0;
    for (const book of books) {
      if (scanned >= (options.maxBooks ?? MAX_BOOKS_PER_PICK)) break;
      if (!quoteSourceFile(book) || failedBooks.has(book.id)) continue;
      const phrases = await loadBookPhrases(book);
      if (phrases.length === 0) continue;
      scanned += 1;
      for (const phrase of phrases) {
        candidates.push({
          key: `extract:${book.id}:${phraseKey(phrase.text)}`,
          text: phrase.text,
          bookId: book.id,
          source: 'extracted',
          chapter: phrase.chapter,
        });
      }
    }
    choice = chooseQuote(candidates, recent, random);
  }
  if (!choice) return null;
  const book = booksById.get(choice.bookId);
  if (!book) return null;
  rememberQuoteKey(profileId, choice.key);
  return { choice, book };
}

/** Solo para pruebas: olvida los libros que fallaron al extraer. */
export function resetQuoteExtractionFailures(): void {
  failedBooks.clear();
}
