import type { InternalEpubImage } from './internalEpub';

/** Resultado común de analizar un archivo de texto (TXT, Markdown, FB2, DOCX, RTF). */
export interface ParsedChapter {
  title: string;
  /** HTML seguro: solo etiquetas generadas por el conversor, con el texto escapado. */
  html: string;
}

export interface ParsedDocument {
  title?: string;
  authors?: string[];
  description?: string;
  language?: string;
  publisher?: string;
  publicationDate?: string;
  isbn?: string;
  chapters: ParsedChapter[];
  /** Imágenes incrustadas que necesita el HTML de los capítulos (DOCX, FB2). */
  images?: InternalEpubImage[];
  /** Nombre (dentro de `images`) de la imagen de portada. */
  coverImage?: string;
  /** Portada lista para la ficha de la biblioteca. */
  coverDataUrl?: string;
  wordCount?: number;
}
