/**
 * Importador local único: decide qué importador usar según el formato del
 * archivo (EPUB con EPUB.js, PDF con PDF.js). Los dos guardan el binario
 * original en IndexedDB y crean la ficha en la biblioteca.
 */
import type { Author, Book } from '@/models';
import { importEpubFile, isEpubFile, type ImportProgress, type ImportResult } from '@/services/import/epubImporter';
import { importPdfFile, isPdfFile } from '@/services/import/pdfImporter';
import { authorsRepository, booksRepository } from '@/storage/repositories';

export { ImportError } from '@/services/import/epubImporter';
export type { ImportErrorCode, ImportProgress, ImportResult } from '@/services/import/epubImporter';

/** Filtro `accept` de los selectores de archivo: EPUB y PDF. */
export const SUPPORTED_IMPORT_ACCEPT = '.epub,.pdf,application/epub+zip,application/pdf';

/** ¿El archivo es de un formato importable? */
export function isImportableFile(file: { name: string; type?: string }): boolean {
  return isEpubFile(file) || isPdfFile(file);
}

/** Importa un archivo con el importador de su formato. Nunca lanza. */
export async function importLocalFile(
  file: File,
  options: { existingBooks?: Book[]; existingAuthors?: Author[] } = {},
): Promise<ImportResult> {
  if (isPdfFile(file)) return importPdfFile(file, options);
  if (isEpubFile(file)) return importEpubFile(file, options);
  return {
    fileName: file.name || 'archivo',
    status: 'error',
    code: 'unsupported',
    message: `«${file.name || 'archivo'}» no es un formato compatible. Por ahora se pueden importar archivos .epub y .pdf.`,
  };
}

/**
 * Importa varios archivos (EPUB o PDF, incluso mezclados) en orden, uno detrás
 * de otro, informando del progreso. Un archivo con error no detiene a los demás.
 */
export async function importLocalFiles(files: File[], onProgress?: (progress: ImportProgress) => void): Promise<ImportResult[]> {
  const existingBooks = await booksRepository.getAll();
  const existingAuthors = await authorsRepository.getAll();
  const results: ImportResult[] = [];
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    onProgress?.({ index, total: files.length, fileName: file.name });
    const result = await importLocalFile(file, { existingBooks, existingAuthors });
    results.push(result);
    onProgress?.({ index, total: files.length, fileName: file.name, result });
  }
  return results;
}
