/**
 * Importadores de documentos de oficina: DOCX (Word) y RTF.
 *
 * Ambos se convierten a un EPUB 3 interno y conservan el archivo original
 * intacto en la biblioteca; la ficha indica «Convertido desde DOCX/RTF».
 */
import type { ImportOptions, ImportResult } from './epubImporter';
import { importConvertedFile, unsupportedImport } from './convertedImporter';
import { decodeTextBuffer } from './textDecode';
import { parseDocx } from './docx';
import { parseRtf } from './rtf';

function extensionOf(name: string): string {
  const match = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

export function isDocxFile(file: { name: string; type?: string }): boolean {
  const type = (file.type ?? '').toLowerCase();
  return (
    extensionOf(file.name) === 'docx' ||
    type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
}

export function isRtfFile(file: { name: string; type?: string }): boolean {
  const type = (file.type ?? '').toLowerCase();
  return extensionOf(file.name) === 'rtf' || type === 'application/rtf' || type === 'text/rtf';
}

/** Importa un DOCX convirtiéndolo a EPUB interno. */
export async function importDocxFile(file: File, options: ImportOptions = {}): Promise<ImportResult> {
  const fileName = file.name || 'documento.docx';
  if (!isDocxFile(file)) {
    return unsupportedImport(fileName, `«${fileName}» no es un documento DOCX.`);
  }
  return importConvertedFile(file, 'docx', (buffer, name) => parseDocx(buffer, name), options);
}

/** Importa un RTF convirtiéndolo a EPUB interno. */
export async function importRtfFile(file: File, options: ImportOptions = {}): Promise<ImportResult> {
  const fileName = file.name || 'documento.rtf';
  if (!isRtfFile(file)) {
    return unsupportedImport(fileName, `«${fileName}» no es un documento RTF.`);
  }
  return importConvertedFile(
    file,
    'rtf',
    async (buffer, name) => {
      const decoded = decodeTextBuffer(buffer);
      return parseRtf(decoded.text, name);
    },
    options,
  );
}
