import type { ID, ISODateString, LanguageCode } from './common';

/** Formatos que Pliego reconocerá a lo largo de la hoja de ruta. */
export const BOOK_FORMATS = [
  'epub',
  'pdf',
  'txt',
  'markdown',
  'fb2',
  'cbz',
  'cbr',
  'docx',
  'rtf',
  'mobi',
  'azw3',
  'html',
  'unknown',
] as const;

export type BookFormat = (typeof BOOK_FORMATS)[number];

export const BOOK_FORMAT_LABELS: Record<BookFormat, string> = {
  epub: 'EPUB',
  pdf: 'PDF',
  txt: 'Texto',
  markdown: 'Markdown',
  fb2: 'FB2',
  cbz: 'Cómic (CBZ)',
  cbr: 'Cómic (CBR)',
  docx: 'DOCX',
  rtf: 'RTF',
  mobi: 'MOBI',
  azw3: 'AZW3',
  html: 'HTML',
  unknown: 'Desconocido',
};

export const READING_STATUSES = ['unread', 'reading', 'paused', 'finished', 'abandoned'] as const;
export type ReadingStatus = (typeof READING_STATUSES)[number];

export const READING_STATUS_LABELS: Record<ReadingStatus, string> = {
  unread: 'Sin leer',
  reading: 'Leyendo',
  paused: 'En pausa',
  finished: 'Terminado',
  abandoned: 'Abandonado',
};

/**
 * Libro de la biblioteca.
 *
 * Los archivos (EPUB, PDF…) no se guardan dentro del registro: `fileRef` apunta
 * al almacén de archivos (IndexedDB en la web) y `coverRef` a la portada.
 * `isDemo` marca los datos de demostración para poder retirarlos con un clic.
 */
export interface Book {
  id: ID;
  title: string;
  subtitle?: string;
  description?: string;
  language?: LanguageCode;
  format: BookFormat;
  isbn?: string;
  publisher?: string;
  publicationDate?: string;
  /** Autores referenciados por id (tabla `authors`). */
  authorIds: ID[];
  translatorIds?: ID[];
  seriesId?: ID;
  seriesIndex?: number;
  genreIds?: ID[];
  tagIds: ID[];
  coverRef?: string;
  fileRef?: string;
  fileSize?: number;
  checksum?: string;
  sourceId?: ID;
  originalBookId?: ID;
  addedAt: ISODateString;
  updatedAt: ISODateString;
  readingStatus: ReadingStatus;
  favorite: boolean;
  /** Marca de datos de demostración (no son libros reales del usuario). */
  isDemo?: boolean;
  metadata?: BookMetadata;
}

export interface BookMetadata {
  pageCount?: number;
  wordCount?: number;
  edition?: string;
}

/** Datos mínimos para crear un libro; el resto se completa con valores por defecto. */
export type NewBookInput = Partial<Book> & Pick<Book, 'title'>;
