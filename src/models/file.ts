import type { ID, ISODateString } from './common';

/**
 * Archivo binario original de un libro (EPUB, y en el futuro PDF, cómic…).
 *
 * Se guarda en su propia tabla de IndexedDB para no cargar el contenido en
 * memoria al leer la biblioteca. `Book.fileRef` apunta al `id` de este registro.
 */
export interface BookFile {
  id: ID;
  bookId: ID;
  /** Nombre original del archivo importado. */
  name: string;
  mimeType: string;
  size: number;
  blob: Blob;
  createdAt: ISODateString;
}
