import type { ID, ISODateString, LanguageCode } from './common';
import type { MetadataStatus } from './metadata';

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
  html: 'HTML',
  unknown: 'Desconocido',
};
/**
 * Etiqueta legible para cualquier formato. Tolera valores antiguos o
 * desconocidos (por ejemplo fichas guardadas antes de retirar un formato):
 * nunca lanza y devuelve una etiqueta genérica.
 */
export function formatLabel(format: string): string {
  return (BOOK_FORMAT_LABELS as Record<string, string>)[format] ?? 'Formato no admitido';
}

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
  // ---- Metadatos, series y portadas (aditivo, 0.9.0) ----
  /** Obra canónica del proveedor a la que apunta este libro. */
  workId?: ID;
  /** Edición concreta del proveedor que aportó los datos. */
  editionId?: ID;
  /** sha256 de la portada descargada (almacén `coverFiles`). */
  coverHash?: string;
  /** URL de origen de la portada (atribución «Open Library»). */
  coverSourceUrl?: string;
  /** Estado de la búsqueda de metadatos en Internet. */
  metadataStatus?: MetadataStatus;
  /** Confianza (0–100) del último candidato aplicado o propuesto. */
  metadataConfidence?: number;
  /** Campos que el usuario ha bloqueado: nunca se sobrescriben automáticamente. */
  lockedFields?: string[];
  /** Nombre original del archivo importado (ayuda a buscar por nombre limpio). */
  fileName?: string;
  /** Año de publicación como número (derivado de publicationDate si falta). */
  publishYear?: number;
  /** Categoría de clasificación (lista fija de 40 en `BOOK_CATEGORIES`). */
  category?: string;
  // ---- Herramientas (aditivo, 0.14.0) ----
  /**
   * Id del libro original cuando este registro es una versión editada con el
   * editor de EPUB de Pliego. El original nunca se modifica.
   */
  editedFromId?: ID;
}

export interface BookMetadata {
  pageCount?: number;
  wordCount?: number;
  edition?: string;
  /** Formato original cuando el libro se abre a partir de una conversión interna (DOCX, RTF, TXT, Markdown o FB2 → EPUB). */
  convertedFrom?: BookFormat;
  /** Archivo convertido (EPUB 3 interno) guardado en la tabla `files`, separado del original intacto. */
  convertedFileRef?: string;
  /** Serie o colección editorial del cómic (ComicInfo.xml o nombre del archivo). */
  seriesName?: string;
  /** Número o volumen dentro de la serie del cómic. */
  seriesNumber?: number;
  /** URL desde la que se descargó el archivo (catálogos OPDS). */
  sourceUrl?: string;
  /** Nombre del catálogo o fuente de origen (catálogos OPDS). */
  sourceName?: string;
}

/** Cómics por páginas: se abren con el visor de cómics, no con el lector de texto. */
export const COMIC_FORMATS: readonly BookFormat[] = ['cbz', 'cbr'];
/** Formatos de texto que se convierten a un EPUB 3 interno al importarlos. */
export const CONVERTIBLE_TEXT_FORMATS: readonly BookFormat[] = ['txt', 'markdown', 'fb2', 'docx', 'rtf'];
/** Formatos que el lector integrado puede abrir hoy. */
export const READER_FORMATS: readonly BookFormat[] = ['epub', 'pdf', ...COMIC_FORMATS, ...CONVERTIBLE_TEXT_FORMATS];

export function isComicFormat(format: BookFormat): boolean {
  return COMIC_FORMATS.includes(format);
}

export function isReadableFormat(format: BookFormat): boolean {
  return READER_FORMATS.includes(format);
}

/** Datos mínimos para crear un libro; el resto se completa con valores por defecto. */
export type NewBookInput = Partial<Book> & Pick<Book, 'title'>;
