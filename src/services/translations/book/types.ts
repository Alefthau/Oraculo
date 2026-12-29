/**
 * Tipos y errores de la extracción de libros para traducir (Fase 12).
 *
 * La extracción convierte un EPUB o un PDF en capítulos y bloques de texto con
 * el marcado mínimo permitido (`em`, `strong`, `a`). Cada bloque guarda su
 * texto original, su versión en plano y el hash SHA-256 del original, que es
 * el «checksum» que permite saber si el bloque cambió y reutilizar caché.
 */
import type { TranslationBlockKind } from '@/models';

export type TranslationSourceErrorCode =
  | 'unsupported'
  | 'scanned'
  | 'empty'
  | 'corrupt'
  | 'no-file'
  | 'password'
  | 'unreadable';

/** Error de extracción con un código estable y un mensaje para el usuario. */
export class TranslationSourceError extends Error {
  readonly code: TranslationSourceErrorCode;
  constructor(code: TranslationSourceErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, { cause: options?.cause });
    this.name = 'TranslationSourceError';
    this.code = code;
  }
}

/** Bloque textual extraído del libro, listo para traducir. */
export interface ExtractedBlock {
  kind: TranslationBlockKind;
  /** Texto original con marcado permitido (em, strong, a). */
  sourceText: string;
  /** Texto original en plano y con espacios normalizados. */
  sourcePlain: string;
  /** SHA-256 del texto original normalizado. */
  sourceHash: string;
}

/** Capítulo extraído: un documento del spine (EPUB) o una página (PDF). */
export interface ExtractedChapter {
  /** Índice 0-based en el orden real de lectura. */
  index: number;
  /** Título legible del capítulo. */
  title: string;
  /** Ruta original dentro del EPUB (para mapear enlaces internos). */
  href?: string;
  blocks: ExtractedBlock[];
}

/** Portada binaria extraída del archivo original, si la hay. */
export interface ExtractedCover {
  data: Uint8Array;
  mimeType: string;
  /** Nombre del archivo original dentro del EPUB. */
  fileName?: string;
}

/** Libro extraído y listo para planificar su traducción. */
export interface ExtractedBook {
  format: 'epub' | 'pdf';
  title: string;
  author?: string;
  language?: string;
  /** De dónde salió el idioma: metadatos del archivo o heurística del texto. */
  languageSource: 'metadata' | 'detected' | 'unknown';
  identifier?: string;
  publisher?: string;
  cover?: ExtractedCover;
  chapters: ExtractedChapter[];
  /** Avisos sobre partes que no se pudieron extraer (tablas, imágenes…). */
  warnings?: string[];
}

/** Recuento rápido de bloques y caracteres de un libro extraído. */
export function countExtracted(book: ExtractedBook): { chapters: number; blocks: number; characters: number } {
  let blocks = 0;
  let characters = 0;
  for (const chapter of book.chapters) {
    blocks += chapter.blocks.length;
    for (const block of chapter.blocks) characters += block.sourcePlain.length;
  }
  return { chapters: book.chapters.length, blocks, characters };
}
