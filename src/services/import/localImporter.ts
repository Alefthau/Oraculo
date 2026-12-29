/**
 * Importador local único: decide qué importador usar según el formato del
 * archivo. Todos guardan el binario original intacto en IndexedDB y crean la
 * ficha en la biblioteca.
 *
 * - EPUB → EPUB.js · PDF → PDF.js
 * - TXT, Markdown, FB2, DOCX y RTF → conversión a EPUB 3 interno
 * - CBZ y CBR → visor de cómics (las páginas se leen al abrir)
 * - Cualquier otro formato → se rechaza con un mensaje breve y claro
 */
import { importComicFile, isComicFile } from '@/services/import/comicImporter';
import {
  importEpubFile,
  isEpubFile,
  type ImportOptions,
  type ImportProgress,
  type ImportResult,
} from '@/services/import/epubImporter';
import { importDocxFile, importRtfFile, isDocxFile, isRtfFile } from '@/services/import/officeImporter';
import { importPdfFile, isPdfFile } from '@/services/import/pdfImporter';
import { importFb2File, importMarkdownFile, importTxtFile, isFb2File, isMarkdownFile, isTxtFile } from '@/services/import/textImporter';
import { authorsRepository, booksRepository } from '@/storage/repositories';

export { ImportError } from '@/services/import/epubImporter';
export type { ImportErrorCode, ImportProgress, ImportResult } from '@/services/import/epubImporter';

const SUPPORTED_EXTENSIONS = ['.epub', '.pdf', '.txt', '.md', '.markdown', '.fb2', '.cbz', '.cbr', '.docx', '.rtf'];

/** Filtro `accept` de los selectores de archivo: todos los formatos reconocidos. */
export const SUPPORTED_IMPORT_ACCEPT = [
  ...SUPPORTED_EXTENSIONS,
  'application/epub+zip',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'application/x-fictionbook+xml',
  'application/vnd.comicbook+zip',
  'application/vnd.comicbook-rar',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/rtf',
].join(',');

/** ¿El archivo es de un formato que la app importa y puede leer? */
export function isImportableFile(file: { name: string; type?: string }): boolean {
  return (
    isEpubFile(file) ||
    isPdfFile(file) ||
    isTxtFile(file) ||
    isMarkdownFile(file) ||
    isFb2File(file) ||
    isComicFile(file) ||
    isDocxFile(file) ||
    isRtfFile(file)
  );
}

/** Importa un archivo con el importador de su formato. Nunca lanza. */
export async function importLocalFile(
  file: File,
  options: ImportOptions = {},
): Promise<ImportResult> {
  if (isPdfFile(file)) return importPdfFile(file, options);
  if (isEpubFile(file)) return importEpubFile(file, options);
  if (isTxtFile(file)) return importTxtFile(file, options);
  if (isMarkdownFile(file)) return importMarkdownFile(file, options);
  if (isFb2File(file)) return importFb2File(file, options);
  if (isComicFile(file)) return importComicFile(file, options);
  if (isDocxFile(file)) return importDocxFile(file, options);
  if (isRtfFile(file)) return importRtfFile(file, options);
  return {
    fileName: file.name || 'archivo',
    status: 'error',
    code: 'unsupported',
    message: `«${file.name || 'archivo'}» no es un formato admitido. Formatos compatibles: EPUB, PDF, TXT, Markdown, FB2, cómics CBZ/CBR, DOCX y RTF.`,
  };
}

/**
 * Importa varios archivos (de cualquier formato admitido, incluso mezclados) en
 * orden, uno detrás de otro, informando del progreso. Un archivo con error no
 * detiene a los demás.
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
