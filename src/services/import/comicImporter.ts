/**
 * Importador de cómics CBZ (ZIP) y CBR (RAR).
 *
 * El archivo original se guarda intacto (sin convertirlo ni descomprimirlo) y
 * las páginas se leen bajo demanda al abrir el lector. Al importar se extraen
 * los metadatos de `ComicInfo.xml` si existe (título, serie, número, escritor,
 * editorial, sinopsis, fecha, idioma) y, si no, se deducen serie y número del
 * nombre del archivo. La portada es la primera página, reducida como en EPUB.
 */
import type { Book, BookFile } from '@/models';
import { ComicArchiveError, openComicArchive } from '@/reader/comic/comicArchive';
import { parseComicFileName, parseComicInfoXml, type ComicInfo } from '@/reader/comic/comicPages';
import { LOCAL_SOURCE_ID } from '@/services/library/libraryService';
import { authorsRepository, booksRepository, filesRepository } from '@/storage/repositories';
import { newId } from '@/utils/id';
import {
  ImportError,
  cleanMetadataText,
  coverToDataUrl,
  findOrCreateAuthor,
  parseLanguage,
  sha256Hex,
  titleFromFileName,
  type ImportOptions,
  type ImportResult,
} from './epubImporter';
import { importFailure } from './convertedImporter';

export type ComicFormat = 'cbz' | 'cbr';

const COMIC_MIME: Record<ComicFormat, string> = {
  cbz: 'application/vnd.comicbook+zip',
  cbr: 'application/vnd.comicbook-rar',
};

function extensionOf(name: string): string {
  const match = name.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match ? match[1] : '';
}

export function isCbzFile(file: { name: string; type?: string }): boolean {
  const type = (file.type ?? '').toLowerCase();
  const extension = extensionOf(file.name);
  // La extensión manda: algunos navegadores (Chromium) etiquetan los .cbz como
  // «application/x-cbr», y sin esto se intentarían abrir como RAR.
  if (extension === 'cbz') return true;
  if (extension === 'cbr') return false;
  return type === 'application/vnd.comicbook+zip' || type === 'application/x-cbz';
}

export function isCbrFile(file: { name: string; type?: string }): boolean {
  const type = (file.type ?? '').toLowerCase();
  const extension = extensionOf(file.name);
  if (extension === 'cbr') return true;
  if (extension === 'cbz') return false;
  return type === 'application/vnd.comicbook-rar' || type === 'application/x-cbr';
}

export function isComicFile(file: { name: string; type?: string }): boolean {
  return isCbzFile(file) || isCbrFile(file);
}

/** Convierte un error del lector de archivos de cómic en ImportError. */
function toImportError(error: unknown, fileName: string): ImportError {
  console.warn('DEBUG_CBR', error, (error as { cause?: unknown })?.cause);
  if (error instanceof ImportError) return error;
  if (error instanceof ComicArchiveError) {
    if (error.code === 'password') {
      return new ImportError('password', error.message, { cause: error });
    }
    if (error.code === 'empty') {
      return new ImportError('no-content', error.message, { cause: error });
    }
    if (error.code === 'engine') {
      return new ImportError('unreadable', error.message, { cause: error });
    }
    return new ImportError('corrupt', `«${fileName}» está dañado o no es un cómic válido.`, { cause: error });
  }
  return new ImportError('corrupt', `«${fileName}» está dañado o no es un cómic válido.`, { cause: error });
}

/** Separa la lista de guionistas de ComicInfo («A; B» o «A, B, C»). */
function splitWriterField(value: string | undefined): string[] {
  if (!value) return [];
  const trimmed = value.trim();
  if (!trimmed) return [];
  if (trimmed.includes(';')) {
    return trimmed
      .split(';')
      .map((part) => part.trim())
      .filter(Boolean);
  }
  const commas = trimmed.split(',').length - 1;
  if (commas >= 2) {
    return trimmed
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
  }
  return [trimmed];
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function comicDate(year?: number, month?: number, day?: number): string | undefined {
  if (!year) return undefined;
  if (month && day) return `${year}-${pad2(month)}-${pad2(day)}`;
  if (month) return `${year}-${pad2(month)}`;
  return String(year);
}

/** Importa un cómic CBZ o CBR. Nunca lanza: devuelve un ImportResult. */
export async function importComicFile(file: File, options: ImportOptions = {}): Promise<ImportResult> {
  const fileName = file.name || 'comic.cbz';
  let savedFileId: string | null = null;
  try {
    const isCbz = isCbzFile(file);
    const isCbr = isCbrFile(file);
    if (!isCbz && !isCbr) {
      throw new ImportError('unsupported', `«${fileName}» no es un cómic CBZ ni CBR.`);
    }
    const format: ComicFormat = isCbr ? 'cbr' : 'cbz';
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

    let info: ComicInfo | undefined;
    let coverDataUrl: string | undefined;
    let pageCount = 0;
    let archive: Awaited<ReturnType<typeof openComicArchive>> | null = null;
    try {
      archive = await openComicArchive(buffer, format);
      pageCount = archive.pages.length;
      const comicInfoName = archive.entries.find((entry) => (entry.split(/[\\/]/).pop() ?? '').toLowerCase() === 'comicinfo.xml');
      if (comicInfoName && archive.readText) {
        const xml = await archive.readText(comicInfoName);
        if (xml) info = parseComicInfoXml(xml);
      }
      if (archive.pages.length > 0) {
        try {
          const firstPage = await archive.readPage(archive.pages[0]);
          coverDataUrl = await coverToDataUrl(firstPage);
        } catch {
          coverDataUrl = undefined;
        }
      }
    } catch (error) {
      throw toImportError(error, fileName);
    } finally {
      archive?.close();
    }

    const fileInfo = parseComicFileName(fileName);
    const seriesName = cleanMetadataText(info?.series, 200) || fileInfo.series;
    const seriesNumber = info?.number ?? fileInfo.number;
    const title =
      cleanMetadataText(info?.title, 300) ||
      (seriesName && seriesNumber ? `${seriesName} ${seriesNumber}` : seriesName) ||
      fileInfo.base ||
      titleFromFileName(fileName);
    const description = cleanMetadataText(info?.summary);
    const language = parseLanguage(info?.language);
    const publisher = cleanMetadataText(info?.publisher, 200);
    const publicationDate = comicDate(info?.year, info?.month, info?.day);
    const now = new Date().toISOString();

    const existingAuthors = options.existingAuthors ?? (await authorsRepository.getAll());
    const authorIds: string[] = [];
    const authorNames: string[] = [];
    for (const creator of splitWriterField(info?.writer).slice(0, 10)) {
      const { author } = await findOrCreateAuthor(creator, existingAuthors);
      if (!authorIds.includes(author.id)) {
        authorIds.push(author.id);
        authorNames.push(author.name);
      }
    }

    const bookId = newId('book');
    const fileId = newId('file');
    const bookFile: BookFile = {
      id: fileId,
      bookId,
      name: fileName,
      mimeType: COMIC_MIME[format],
      size: file.size,
      blob: file,
      createdAt: now,
    };
    try {
      await filesRepository.save(bookFile);
      savedFileId = fileId;
    } catch (error) {
      throw new ImportError('storage', 'No hay espacio suficiente para guardar el archivo en este dispositivo.', {
        cause: error,
      });
    }

    const book: Book = {
      id: bookId,
      title,
      description,
      language,
      format,
      publisher,
      publicationDate,
      authorIds,
      tagIds: [],
      coverRef: coverDataUrl,
      fileRef: fileId,
      fileSize: file.size,
      checksum,
      sourceId: LOCAL_SOURCE_ID,
      addedAt: now,
      updatedAt: now,
      readingStatus: 'unread',
      favorite: false,
      metadata: {
        pageCount,
        seriesName,
        seriesNumber,
      },
    };

    try {
      await booksRepository.save(book);
    } catch (error) {
      throw new ImportError('storage', 'No se pudo guardar el libro en la biblioteca.', { cause: error });
    }

    existingBooks.push(book);
    savedFileId = null;
    const authorPart = authorNames.length > 0 ? ` · ${authorNames.join(', ')}` : '';
    return {
      fileName,
      status: 'imported',
      message: `Añadido: «${title}»${authorPart} · cómic de ${pageCount} ${pageCount === 1 ? 'página' : 'páginas'}`,
      book,
      authorName: authorNames[0],
    };
  } catch (error) {
    if (savedFileId) await filesRepository.remove(savedFileId).catch(() => undefined);
    return importFailure(fileName, error);
  }
}
