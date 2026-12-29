/**
 * Importador de PDF desde el dispositivo.
 *
 * Abre el archivo real con el mismo motor PDF.js que usa el lector, extrae sus
 * metadatos y una portada (la primera página dibujada en un lienzo pequeño),
 * detecta duplicados por huella SHA-256, guarda el binario original en la tabla
 * `files` de IndexedDB y crea la ficha en la biblioteca.
 *
 * El motor PdfEngine es ligero: PDF.js en sí se descarga con `import()` dinámico
 * dentro de `pdfjs.ts`, así que la biblioteca no carga PDF.js hasta que se
 * importa o se abre un PDF.
 */
import type { Author, Book, BookFile, LanguageCode } from '@/models';
import { PdfEngine } from '@/reader/pdf/PdfEngine';
import { PdfReaderError } from '@/reader/pdf/pdfErrors';
import { LOCAL_SOURCE_ID } from '@/services/library/libraryService';
import { authorsRepository, booksRepository, filesRepository } from '@/storage/repositories';
import { newId } from '@/utils/id';
import {
  ImportError,
  cleanMetadataText,
  findOrCreateAuthor,
  parseCreators,
  parseLanguage,
  sha256Hex,
  titleFromFileName,
  type ImportProgress,
  type ImportResult,
} from '@/services/import/epubImporter';

export const PDF_MIME = 'application/pdf';
const MAX_COVER_SIDE = 480;

/** ¿El archivo parece un PDF por su nombre o tipo MIME? */
export function isPdfFile(file: { name: string; type?: string }): boolean {
  const name = file.name.toLowerCase();
  const type = (file.type ?? '').toLowerCase();
  return name.endsWith('.pdf') || type === PDF_MIME;
}

/** Datos que se extraen de un PDF antes de crear la ficha. */
export interface PdfInspection {
  title?: string;
  author?: string;
  description?: string;
  language?: LanguageCode;
  pageCount: number;
  /** true si alguna página tiene texto seleccionable (no es solo un escaneo). */
  hasText: boolean;
  coverDataUrl?: string;
}

/** Convierte un fallo del motor en un ImportError con mensaje para el usuario. */
function toImportError(error: unknown): ImportError {
  if (error instanceof ImportError) return error;
  if (error instanceof PdfReaderError) {
    if (error.code === 'password') {
      return new ImportError(
        'password',
        'El PDF está protegido con contraseña. Para importarlo, quita la protección o guárdalo sin contraseña.',
        { cause: error },
      );
    }
    if (error.code === 'no-pages') {
      return new ImportError('no-content', 'El PDF no tiene páginas.', { cause: error });
    }
    if (error.code === 'load-failed') {
      return new ImportError('unreadable', 'No se pudo cargar el motor de lectura PDF. Comprueba la conexión e inténtalo de nuevo.', {
        cause: error,
      });
    }
    return new ImportError('corrupt', 'El archivo está dañado o no es un PDF válido.', { cause: error });
  }
  return new ImportError('corrupt', 'El archivo está dañado o no es un PDF válido.', { cause: error });
}

/** Dibuja la primera página en un lienzo pequeño y la devuelve como data URL JPEG. */
async function renderCoverDataUrl(engine: PdfEngine): Promise<string | undefined> {
  let page: Awaited<ReturnType<PdfEngine['getPage']>> | null = null;
  try {
    page = await engine.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const longest = Math.max(base.width, base.height);
    if (!Number.isFinite(longest) || longest <= 0) return undefined;
    const scale = Math.min(2, MAX_COVER_SIDE / longest);
    const viewport = page.getViewport({ scale });
    const width = Math.max(1, Math.round(viewport.width));
    const height = Math.max(1, Math.round(viewport.height));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    const task = page.render({
      canvas,
      viewport,
      transform: [1, 0, 0, 1, 0, 0],
      background: '#ffffff',
    });
    try {
      await task.promise;
    } catch (error) {
      task.cancel();
      throw error;
    }
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    canvas.width = 0;
    canvas.height = 0;
    return dataUrl.startsWith('data:image/') ? dataUrl : undefined;
  } catch {
    // La portada es opcional: si falla, la ficha usará la portada generada.
    return undefined;
  } finally {
    try {
      page?.cleanup();
    } catch {
      // Nada que limpiar.
    }
    engine.releasePage(1);
  }
}

function readInfoString(info: Record<string, unknown>, key: string, maxLength = 300): string | undefined {
  return cleanMetadataText(info[key], maxLength);
}

/**
 * Abre el PDF con el motor para comprobar que es válido y extraer sus datos.
 * Lanza ImportError('corrupt' | 'password' | 'no-content' | 'unreadable').
 */
export async function inspectPdf(buffer: ArrayBuffer): Promise<PdfInspection> {
  let engine: PdfEngine | null = null;
  try {
    try {
      engine = await PdfEngine.open(buffer);
    } catch (error) {
      throw toImportError(error);
    }

    const inspection: PdfInspection = {
      pageCount: engine.pageCount,
      hasText: false,
    };

    try {
      const metadata = await engine.doc.getMetadata();
      const info = (metadata?.info ?? {}) as Record<string, unknown>;
      inspection.title = readInfoString(info, 'Title');
      inspection.author = readInfoString(info, 'Author');
      inspection.description = cleanMetadataText(info.Subject);
      inspection.language = parseLanguage(info.Language);
    } catch {
      // Los metadatos son opcionales.
    }

    try {
      inspection.hasText = await engine.probeText();
    } catch {
      inspection.hasText = false;
    }

    inspection.coverDataUrl = await renderCoverDataUrl(engine);
    return inspection;
  } catch (error) {
    throw toImportError(error);
  } finally {
    engine?.destroy();
  }
}

export interface PdfImportOptions {
  /** Biblioteca ya cargada, para no releerla en cada archivo. */
  existingBooks?: Book[];
  existingAuthors?: Author[];
  /** Fuente de origen (por defecto, la biblioteca local). */
  sourceId?: string;
  /** URL desde la que se descargó el archivo (catálogos OPDS). */
  originUrl?: string;
  /** Nombre del catálogo o fuente de origen. */
  originLabel?: string;
}

function failure(fileName: string, error: unknown): ImportResult {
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

/**
 * Importa un único archivo PDF. Nunca lanza: devuelve un ImportResult con el
 * motivo del fallo para poder seguir con el resto de archivos.
 */
export async function importPdfFile(file: File, options: PdfImportOptions = {}): Promise<ImportResult> {
  const fileName = file.name || 'documento.pdf';
  let savedFileId: string | null = null;
  try {
    if (!isPdfFile(file)) {
      throw new ImportError('unsupported', `«${fileName}» no es un PDF. Solo se pueden importar archivos .epub o .pdf.`);
    }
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
    const duplicate = existingBooks.find((book) => book.checksum === checksum && book.format === 'pdf');
    if (duplicate) {
      throw new ImportError('duplicate', `Ya está en tu biblioteca como «${duplicate.title}».`, {
        existingBookId: duplicate.id,
      });
    }

    const inspection = await inspectPdf(buffer);
    const title = inspection.title || titleFromFileName(fileName);
    const now = new Date().toISOString();

    const existingAuthors = options.existingAuthors ?? (await authorsRepository.getAll());
    const authorIds: string[] = [];
    const authorNames: string[] = [];
    for (const creator of parseCreators(inspection.author)) {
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
      mimeType: PDF_MIME,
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
      description: inspection.description,
      language: inspection.language,
      format: 'pdf',
      authorIds,
      tagIds: [],
      coverRef: inspection.coverDataUrl,
      fileRef: fileId,
      fileSize: file.size,
      checksum,
      sourceId: options.sourceId ?? LOCAL_SOURCE_ID,
      addedAt: now,
      updatedAt: now,
      readingStatus: 'unread',
      favorite: false,
      metadata: {
        pageCount: inspection.pageCount,
        ...(options.originUrl ? { sourceUrl: options.originUrl } : {}),
        ...(options.originLabel ? { sourceName: options.originLabel } : {}),
      },
    };

    try {
      await booksRepository.save(book);
    } catch (error) {
      await filesRepository.remove(fileId).catch(() => undefined);
      savedFileId = null;
      throw new ImportError('storage', 'No se pudo guardar el libro en la biblioteca.', { cause: error });
    }

    existingBooks.push(book);
    savedFileId = null;
    return {
      fileName,
      status: 'imported',
      message: authorNames.length > 0 ? `Añadido: «${title}» · ${authorNames.join(', ')}` : `Añadido: «${title}»`,
      book,
      authorName: authorNames[0],
    };
  } catch (error) {
    if (savedFileId) await filesRepository.remove(savedFileId).catch(() => undefined);
    return failure(fileName, error);
  }
}

/**
 * Importa varios PDF en orden, uno detrás de otro, informando del progreso.
 * Un archivo con error no detiene a los demás.
 */
export async function importPdfFiles(files: File[], onProgress?: (progress: ImportProgress) => void): Promise<ImportResult[]> {
  const existingBooks = await booksRepository.getAll();
  const existingAuthors = await authorsRepository.getAll();
  const results: ImportResult[] = [];
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    onProgress?.({ index, total: files.length, fileName: file.name });
    const result = await importPdfFile(file, { existingBooks, existingAuthors });
    results.push(result);
    onProgress?.({ index, total: files.length, fileName: file.name, result });
  }
  return results;
}
