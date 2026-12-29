/**
 * Importación de formatos que se convierten a un EPUB 3 interno: TXT,
 * Markdown, FB2, DOCX y RTF.
 *
 * El archivo original se guarda intacto en la tabla `files` (es el que figura
 * en la ficha y el que se descarga o borra), y el EPUB convertido se guarda
 * como un segundo archivo enlazado desde `book.metadata.convertedFileRef`.
 * El lector de texto abre ese EPUB con el mismo motor que un EPUB normal.
 */
import type { Book, BookFile, BookFormat } from '@/models';
import { LOCAL_SOURCE_ID } from '@/services/library/libraryService';
import { authorsRepository, booksRepository, filesRepository } from '@/storage/repositories';
import { newId } from '@/utils/id';
import {
  ImportError,
  findOrCreateAuthor,
  parseLanguage,
  sha256Hex,
  titleFromFileName,
  type ImportOptions,
  type ImportResult,
} from './epubImporter';
import { buildInternalEpub } from './internalEpub';
import type { ParsedDocument } from './parsedDocument';

export type ConvertibleFormat = 'txt' | 'markdown' | 'fb2' | 'docx' | 'rtf';

const EPUB_MIME = 'application/epub+zip';

export const CONVERTED_MIME: Record<ConvertibleFormat, string> = {
  txt: 'text/plain',
  markdown: 'text/markdown',
  fb2: 'application/x-fictionbook+xml',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  rtf: 'application/rtf',
};

/** Resultado de error para un archivo que no es del formato esperado. */
export function unsupportedImport(fileName: string, message: string): ImportResult {
  return { fileName, status: 'error', code: 'unsupported', message };
}

/** Convierte un error de importación en un ImportResult (nunca lanza). */
export function importFailure(fileName: string, error: unknown): ImportResult {
  if (error instanceof ImportError) {
    return {
      fileName,
      status: error.code === 'duplicate' ? 'duplicate' : 'error',
      message: error.message,
      code: error.code,
    };
  }
  return { fileName, status: 'error', message: 'No se pudo importar el archivo.', code: 'unreadable' };
}

function baseNameOf(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '') || 'libro';
}

/**
 * Importa un archivo convirtiéndolo a EPUB interno.
 * `parse` recibe el contenido y devuelve el documento analizado; puede lanzar ImportError.
 */
export async function importConvertedFile(
  file: File,
  format: ConvertibleFormat,
  parse: (buffer: ArrayBuffer, fileName: string) => Promise<ParsedDocument>,
  options: ImportOptions = {},
): Promise<ImportResult> {
  const fileName = file.name || `libro.${format === 'markdown' ? 'md' : format}`;
  const savedIds: string[] = [];
  try {
    if (file.size === 0) {
      throw new ImportError('empty', `«${fileName}» está vacío.`);
    }
    let buffer: ArrayBuffer;
    try {
      buffer = await file.arrayBuffer();
    } catch (error) {
      throw new ImportError('unreadable', `No se pudo leer «${fileName}».`, { cause: error });
    }

    const checksum = await sha256Hex(buffer);
    const existingBooks = options.existingBooks ?? (await booksRepository.getAll());
    const duplicate = existingBooks.find((book) => book.checksum === checksum && book.format === format);
    if (duplicate) {
      throw new ImportError('duplicate', `Ya está en tu biblioteca como «${duplicate.title}».`, {
        existingBookId: duplicate.id,
      });
    }

    const parsed = await parse(buffer, fileName);
    const chapters = parsed.chapters.filter((chapter) => chapter.html.trim().length > 0 || chapter.title.trim().length > 0);
    if (chapters.length === 0) {
      throw new ImportError('no-content', `«${fileName}» no contiene texto legible.`);
    }
    const title = parsed.title?.trim() || titleFromFileName(fileName);
    const language = parseLanguage(parsed.language);
    const now = new Date().toISOString();

    const existingAuthors = options.existingAuthors ?? (await authorsRepository.getAll());
    const authorIds: string[] = [];
    const authorNames: string[] = [];
    for (const creator of (parsed.authors ?? []).slice(0, 10)) {
      const name = creator.trim();
      if (!name) continue;
      const { author } = await findOrCreateAuthor(name, existingAuthors);
      if (!authorIds.includes(author.id)) {
        authorIds.push(author.id);
        authorNames.push(author.name);
      }
    }

    let epubBytes: Uint8Array;
    try {
      const built = await buildInternalEpub({
        title,
        author: authorNames.join(', ') || undefined,
        language: language ?? 'es',
        description: parsed.description,
        date: now,
        chapters,
        images: parsed.images,
        coverImage: parsed.coverImage,
        sourceFormat: format,
      });
      epubBytes = built.data;
    } catch (error) {
      throw new ImportError('corrupt', `No se pudo convertir «${fileName}» a un libro legible.`, { cause: error });
    }

    const bookId = newId('book');
    const originalFileId = newId('file');
    const convertedFileId = newId('file');
    const originalFile: BookFile = {
      id: originalFileId,
      bookId,
      name: fileName,
      mimeType: CONVERTED_MIME[format],
      size: file.size,
      blob: file,
      createdAt: now,
    };
    const epubBlob = new Blob([epubBytes.buffer.slice(epubBytes.byteOffset, epubBytes.byteOffset + epubBytes.byteLength) as ArrayBuffer], {
      type: EPUB_MIME,
    });
    const convertedFile: BookFile = {
      id: convertedFileId,
      bookId,
      name: `${baseNameOf(fileName)}.epub`,
      mimeType: EPUB_MIME,
      size: epubBlob.size,
      blob: epubBlob,
      createdAt: now,
    };

    try {
      await filesRepository.save(originalFile);
      savedIds.push(originalFileId);
      await filesRepository.save(convertedFile);
      savedIds.push(convertedFileId);
    } catch (error) {
      throw new ImportError('storage', 'No hay espacio suficiente para guardar el archivo en este dispositivo.', {
        cause: error,
      });
    }

    const book: Book = {
      id: bookId,
      title,
      description: parsed.description,
      language,
      format,
      isbn: parsed.isbn,
      publisher: parsed.publisher,
      publicationDate: parsed.publicationDate,
      authorIds,
      tagIds: [],
      coverRef: parsed.coverDataUrl,
      fileRef: originalFileId,
      fileSize: file.size,
      checksum,
      sourceId: LOCAL_SOURCE_ID,
      addedAt: now,
      updatedAt: now,
      readingStatus: 'unread',
      favorite: false,
      metadata: {
        convertedFrom: format as BookFormat,
        convertedFileRef: convertedFileId,
        wordCount: parsed.wordCount,
      },
    };

    try {
      await booksRepository.save(book);
    } catch (error) {
      throw new ImportError('storage', 'No se pudo guardar el libro en la biblioteca.', { cause: error });
    }

    existingBooks.push(book);
    savedIds.length = 0;
    const suffix = authorNames.length > 0 ? ` · ${authorNames.join(', ')}` : '';
    return {
      fileName,
      status: 'imported',
      message: `Añadido: «${title}»${suffix} (convertido desde ${format === 'markdown' ? 'Markdown' : format.toUpperCase()})`,
      book,
      authorName: authorNames[0],
    };
  } catch (error) {
    for (const id of savedIds) {
      await filesRepository.remove(id).catch(() => undefined);
    }
    return importFailure(fileName, error);
  }
}
