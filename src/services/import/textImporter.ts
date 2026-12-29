/**
 * Importadores de libros de texto: TXT, Markdown y FB2.
 *
 * Los tres se leen con detección de codificación, se convierten en un EPUB 3
 * interno y conservan el archivo original intacto en la biblioteca.
 */
import { ImportError, type ImportOptions, type ImportResult } from './epubImporter';
import { importConvertedFile, unsupportedImport } from './convertedImporter';
import { parsePlainText, plainTextToDocument } from './chapters';
import { decodeTextBuffer } from './textDecode';
import { parseMarkdown } from './markdown';
import { parseFb2 } from './fb2';

function extensionOf(name: string): string {
  const match = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

export function isTxtFile(file: { name: string; type?: string }): boolean {
  const type = (file.type ?? '').toLowerCase();
  return extensionOf(file.name) === 'txt' || type === 'text/plain';
}

export function isMarkdownFile(file: { name: string; type?: string }): boolean {
  const extension = extensionOf(file.name);
  const type = (file.type ?? '').toLowerCase();
  return extension === 'md' || extension === 'markdown' || type === 'text/markdown' || type === 'text/x-markdown';
}

export function isFb2File(file: { name: string; type?: string }): boolean {
  const type = (file.type ?? '').toLowerCase();
  return extensionOf(file.name) === 'fb2' || type === 'application/x-fictionbook+xml';
}

/** Importa un TXT: detecta la codificación, separa capítulos y lo convierte a EPUB. */
export async function importTxtFile(file: File, options: ImportOptions = {}): Promise<ImportResult> {
  const fileName = file.name || 'libro.txt';
  if (!isTxtFile(file)) {
    return unsupportedImport(fileName, `«${fileName}» no es un archivo de texto .txt.`);
  }
  return importConvertedFile(
    file,
    'txt',
    async (buffer, name) => {
      const decoded = decodeTextBuffer(buffer);
      const result = parsePlainText(decoded.text, name);
      return plainTextToDocument(result, name);
    },
    options,
  );
}

/** Importa un Markdown (.md/.markdown) con render seguro y capítulos por #/##. */
export async function importMarkdownFile(file: File, options: ImportOptions = {}): Promise<ImportResult> {
  const fileName = file.name || 'documento.md';
  if (!isMarkdownFile(file)) {
    return unsupportedImport(fileName, `«${fileName}» no es un archivo Markdown (.md).`);
  }
  return importConvertedFile(
    file,
    'markdown',
    async (buffer, name) => {
      const decoded = decodeTextBuffer(buffer);
      return parseMarkdown(decoded.text, name);
    },
    options,
  );
}

/** Importa un FB2: XML con DOMParser, secciones, imágenes y portada incrustadas. */
export async function importFb2File(file: File, options: ImportOptions = {}): Promise<ImportResult> {
  const fileName = file.name || 'libro.fb2';
  if (!isFb2File(file)) {
    return unsupportedImport(fileName, `«${fileName}» no es un archivo FB2.`);
  }
  return importConvertedFile(
    file,
    'fb2',
    async (buffer, name) => {
      const decoded = decodeTextBuffer(buffer);
      if (!decoded.text.trim()) {
        throw new ImportError('no-content', `«${name}» no contiene texto legible.`);
      }
      return parseFb2(decoded.text, name);
    },
    options,
  );
}
