/**
 * Importador local único: decide qué importador usar según el formato del
 * archivo. Todos guardan el binario original intacto en IndexedDB y crean la
 * ficha en la biblioteca.
 *
 * - EPUB → EPUB.js · PDF → PDF.js
 * - TXT, Markdown, FB2, DOCX y RTF → conversión a EPUB 3 interno
 * - CBZ y CBR → visor de cómics (las páginas se leen al abrir)
 * - MOBI y AZW3 → sin conversor abierto fiable: se explica en la cola
 */
import type { Author, Book } from '@/models';
import { importComicFile, isComicFile } from '@/services/import/comicImporter';
import { importEpubFile, isEpubFile, type ImportProgress, type ImportResult } from '@/services/import/epubImporter';
import { importDocxFile, importRtfFile, isDocxFile, isRtfFile } from '@/services/import/officeImporter';
import { importPdfFile, isPdfFile } from '@/services/import/pdfImporter';
import { importFb2File, importMarkdownFile, importTxtFile, isFb2File, isMarkdownFile, isTxtFile } from '@/services/import/textImporter';
import { authorsRepository, booksRepository } from '@/storage/repositories';

export { ImportError } from '@/services/import/epubImporter';
export type { ImportErrorCode, ImportProgress, ImportResult } from '@/services/import/epubImporter';

const SUPPORTED_EXTENSIONS = ['.epub', '.pdf', '.txt', '.md', '.markdown', '.fb2', '.cbz', '.cbr', '.docx', '.rtf'];
const PENDING_EXTENSIONS = ['.mobi', '.azw3'];

/** Filtro `accept` de los selectores de archivo: todos los formatos reconocidos. */
export const SUPPORTED_IMPORT_ACCEPT = [
  ...SUPPORTED_EXTENSIONS,
  ...PENDING_EXTENSIONS,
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

/** ¿El archivo es MOBI o AZW3 (reconocido pero aún sin soporte)? */
export function isPendingFormatFile(file: { name: string; type?: string }): boolean {
  const name = file.name.toLowerCase();
  return name.endsWith('.mobi') || name.endsWith('.azw3') || name.endsWith('.azw');
}

/** Mensaje honesto para MOBI/AZW3: no hay conversor abierto fiable integrado. */
export function pendingFormatMessage(fileName: string): string {
  return `«${fileName}» es un libro MOBI/AZW3: todavía no se puede importar porque no hay un conversor abierto fiable para este formato. Si lo conviertes a EPUB (por ejemplo con Calibre), se importará y se leerá como cualquier otro libro.`;
}

/** Importa un archivo con el importador de su formato. Nunca lanza. */
export async function importLocalFile(
  file: File,
  options: { existingBooks?: Book[]; existingAuthors?: Author[] } = {},
): Promise<ImportResult> {
  if (isPdfFile(file)) return importPdfFile(file, options);
  if (isEpubFile(file)) return importEpubFile(file, options);
  if (isTxtFile(file)) return importTxtFile(file, options);
  if (isMarkdownFile(file)) return importMarkdownFile(file, options);
  if (isFb2File(file)) return importFb2File(file, options);
  if (isComicFile(file)) return importComicFile(file, options);
  if (isDocxFile(file)) return importDocxFile(file, options);
  if (isRtfFile(file)) return importRtfFile(file, options);
  if (isPendingFormatFile(file)) {
    return {
      fileName: file.name || 'archivo',
      status: 'error',
      code: 'unsupported',
      message: pendingFormatMessage(file.name || 'archivo'),
    };
  }
  return {
    fileName: file.name || 'archivo',
    status: 'error',
    code: 'unsupported',
    message: `«${file.name || 'archivo'}» no es un formato compatible. Se pueden importar EPUB, PDF, TXT, Markdown, FB2, cómics CBZ/CBR, DOCX y RTF.`,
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
