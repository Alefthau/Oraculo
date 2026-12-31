/**
 * Datos que la app copia para los widgets nativos de Android.
 *
 * Este módulo es puro (sin IndexedDB, sin DOM): recibe la biblioteca ya
 * cargada y devuelve un objeto pequeño y ordenado que el contenedor Android
 * guarda en su almacenamiento privado y pinta en los widgets sin abrir la app.
 */
import type { Annotation, Author, Book, BookRating, DiaryEntry, ReadingProgress } from '@/models';
import { diaryDisplayTitle, diaryExcerpt } from '@/services/diary/diaryService';
import { ROUTES } from '@/navigation/routes';

export const WIDGET_DATA_VERSION = 1;

/** Cuántas filas muestra cada widget. */
export const WIDGET_LIMITS = {
  nowReading: 3,
  diary: 3,
  notes: 4,
  topRated: 5,
} as const;

export interface WidgetNowReadingItem {
  id: string;
  title: string;
  author: string;
  /** Porcentaje leído, de 0 a 100. */
  progress: number;
  /** Ruta interna que abre el lector por donde se dejó. */
  route: string;
  cover?: string;
}

export interface WidgetDiaryItem {
  id: string;
  title: string;
  excerpt: string;
  date: string;
  route: string;
}

export interface WidgetNoteItem {
  id: string;
  bookId: string;
  bookTitle: string;
  text: string;
  quote?: string;
  date: string;
  route: string;
}

export interface WidgetTopRatedItem {
  id: string;
  title: string;
  author: string;
  rating: number;
  route: string;
  cover?: string;
}

export interface WidgetPayload {
  version: number;
  updatedAt: string;
  nowReading: WidgetNowReadingItem[];
  diary: WidgetDiaryItem[];
  notes: WidgetNoteItem[];
  topRated: WidgetTopRatedItem[];
}

export interface WidgetDataInput {
  books: Book[];
  authorsById: Record<string, Author | undefined>;
  progress: ReadingProgress[];
  annotations: Annotation[];
  ratings: BookRating[];
  diaryEntries: DiaryEntry[];
  /** Portadas ya resueltas (data URL) por id de libro. */
  coversByBookId?: Record<string, string | undefined>;
  /** Momento de la copia; se puede fijar en las pruebas. */
  now?: Date;
}

/** Colapsa espacios y recorta con puntos suspensivos. */
export function plainSnippet(raw: string | undefined | null, max: number): string {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function authorLine(book: Book, authorsById: Record<string, Author | undefined>): string {
  return (book.authorIds ?? [])
    .map((id) => authorsById[id]?.name?.trim())
    .filter((name): name is string => Boolean(name))
    .join(', ');
}

function timeOf(value: string | undefined | null): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function newestFirst<T>(items: T[], dateOf: (item: T) => string | undefined): T[] {
  return [...items].sort((a, b) => timeOf(dateOf(b)) - timeOf(dateOf(a)));
}

/**
 * Construye el objeto que consumen los widgets:
 * - nowReading: libros empezados (con progreso o en estado «Leyendo») y sin terminar,
 *   del más reciente al más antiguo.
 * - diary: últimas entradas del diario en texto plano.
 * - notes: últimas notas, resaltados o subrayados con texto.
 * - topRated: libros con valoración, de más a menos estrellas.
 */
export function buildWidgetData(input: WidgetDataInput): WidgetPayload {
  const booksById = new Map<string, Book>();
  for (const book of input.books) booksById.set(book.id, book);
  const covers = input.coversByBookId ?? {};

  const inProgress: Array<{ entry: ReadingProgress; book: Book }> = [];
  for (const entry of input.progress) {
    const book = booksById.get(entry.bookId);
    if (!book) continue;
    if (!Number.isFinite(entry.percentage)) continue;
    if (entry.percentage >= 100) continue;
    if (book.readingStatus === 'finished' || book.readingStatus === 'abandoned') continue;
    if (entry.percentage > 0 || book.readingStatus === 'reading') inProgress.push({ entry, book });
  }
  const nowReadingItems = inProgress
    .sort((a, b) => {
      const diff = timeOf(b.entry.lastOpenedAt || b.entry.updatedAt) - timeOf(a.entry.lastOpenedAt || a.entry.updatedAt);
      if (diff !== 0) return diff;
      return a.book.title.localeCompare(b.book.title, 'es');
    })
    .slice(0, WIDGET_LIMITS.nowReading)
    .map(({ entry, book }) => {
      const item: WidgetNowReadingItem = {
        id: book.id,
        title: book.title,
        author: authorLine(book, input.authorsById),
        progress: Math.max(0, Math.min(100, Math.round(entry.percentage))),
        route: ROUTES.reader(book.id),
      };
      const cover = covers[book.id];
      if (cover) item.cover = cover;
      return item;
    });

  const diaryItems = newestFirst(input.diaryEntries, (entry) => entry.updatedAt || entry.createdAt)
    .slice(0, WIDGET_LIMITS.diary)
    .map((entry) => ({
      id: entry.id,
      title: diaryDisplayTitle(entry),
      excerpt: diaryExcerpt(entry, 160),
      date: entry.updatedAt || entry.createdAt,
      route: ROUTES.diaryEntry(entry.id),
    }));

  const noteItems = newestFirst(
    input.annotations.filter((annotation) => {
      if (annotation.type === 'bookmark') return Boolean(annotation.note?.trim());
      return Boolean(annotation.note?.trim() || annotation.quote?.trim());
    }),
    (annotation) => annotation.updatedAt || annotation.createdAt,
  )
    .slice(0, WIDGET_LIMITS.notes)
    .map((annotation) => {
      const book = booksById.get(annotation.bookId);
      const note = plainSnippet(annotation.note, 220);
      const quote = plainSnippet(annotation.quote, 160);
      const item: WidgetNoteItem = {
        id: annotation.id,
        bookId: annotation.bookId,
        bookTitle: book?.title ?? 'Libro',
        text: note || quote,
        date: annotation.updatedAt || annotation.createdAt,
        route: ROUTES.book(annotation.bookId),
      };
      if (quote && note) item.quote = quote;
      return item;
    });

  const topRatedItems = input.ratings
    .filter((rating) => Number.isFinite(rating.rating) && rating.rating >= 1 && rating.rating <= 5)
    .map((rating) => ({ rating, book: booksById.get(rating.bookId) }))
    .filter((pair): pair is { rating: BookRating; book: Book } => Boolean(pair.book))
    .sort((a, b) => {
      if (b.rating.rating !== a.rating.rating) return b.rating.rating - a.rating.rating;
      const diff = timeOf(b.rating.updatedAt) - timeOf(a.rating.updatedAt);
      if (diff !== 0) return diff;
      return a.book.title.localeCompare(b.book.title, 'es');
    })
    .slice(0, WIDGET_LIMITS.topRated)
    .map(({ rating, book }) => {
      const item: WidgetTopRatedItem = {
        id: book.id,
        title: book.title,
        author: authorLine(book, input.authorsById),
        rating: Math.round(rating.rating),
        route: ROUTES.book(book.id),
      };
      const cover = covers[book.id];
      if (cover) item.cover = cover;
      return item;
    });

  return {
    version: WIDGET_DATA_VERSION,
    updatedAt: (input.now ?? new Date()).toISOString(),
    nowReading: nowReadingItems,
    diary: diaryItems,
    notes: noteItems,
    topRated: topRatedItems,
  };
}

/** JSON compacto que viaja al puente PliegoAndroid.updateWidgets. */
export function serializeWidgetData(payload: WidgetPayload): string {
  return JSON.stringify(payload);
}
