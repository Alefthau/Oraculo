/**
 * Importador de EPUB desde el dispositivo.
 *
 * Lee el archivo real, comprueba que es un EPUB válido (lo abre con EPUB.js),
 * extrae metadatos y portada, detecta duplicados por huella SHA-256, guarda el
 * binario en la tabla `files` de IndexedDB y crea la ficha en la biblioteca.
 *
 * El motor EPUB se carga con `import()` dinámico para que la biblioteca no
 * tenga que descargarlo hasta que se importa o se abre un libro.
 */
import type { Author, Book, BookFile, LanguageCode } from '@/models';
import { toSortName } from '@/models';
import { LOCAL_SOURCE_ID } from '@/services/library/libraryService';
import { authorsRepository, booksRepository, filesRepository } from '@/storage/repositories';
import { newId } from '@/utils/id';
import { normalizeText } from '@/utils/text';

export type ImportErrorCode = 'unsupported' | 'empty' | 'corrupt' | 'no-content' | 'duplicate' | 'storage' | 'unreadable' | 'password';

/** Error de importación con un código estable y un mensaje para el usuario. */
export class ImportError extends Error {
  readonly code: ImportErrorCode;
  readonly existingBookId?: string;

  constructor(code: ImportErrorCode, message: string, options?: { cause?: unknown; existingBookId?: string }) {
    super(message, { cause: options?.cause });
    this.name = 'ImportError';
    this.code = code;
    this.existingBookId = options?.existingBookId;
  }
}

export interface ImportResult {
  fileName: string;
  status: 'imported' | 'duplicate' | 'error';
  /** Mensaje listo para mostrar al usuario. */
  message: string;
  code?: ImportErrorCode;
  book?: Book;
  authorName?: string;
}

export interface ImportProgress {
  index: number;
  total: number;
  fileName: string;
  /** Resultado de este archivo, si ya ha terminado. */
  result?: ImportResult;
}

/** Datos que se extraen de un EPUB antes de crear la ficha. */
export interface EpubInspection {
  title?: string;
  creator?: string;
  description?: string;
  language?: string;
  publisher?: string;
  identifier?: string;
  pubdate?: string;
  coverDataUrl?: string;
  sectionCount: number;
  tocLength: number;
}

const EPUB_MIME = 'application/epub+zip';
const MAX_COVER_SIDE = 480;
const INSPECT_TIMEOUT_MS = 25_000;

/** ¿El archivo parece un EPUB por su nombre o tipo MIME? */
export function isEpubFile(file: { name: string; type?: string }): boolean {
  const name = file.name.toLowerCase();
  const type = (file.type ?? '').toLowerCase();
  return name.endsWith('.epub') || type === EPUB_MIME;
}

/** Huella SHA-256 en hexadecimal (con reserva si `crypto.subtle` no existe). */
export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }
  // Reserva para contextos sin WebCrypto (suficiente para detectar duplicados).
  let hash = 2166136261;
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  return `fnv-${(hash >>> 0).toString(16)}-${bytes.length}`;
}

/** Quita etiquetas HTML y espacios sobrantes de un texto de metadatos. */
export function cleanMetadataText(value: unknown, maxLength = 4000): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return undefined;
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}

/** «es-ES» → «es»; descarta valores que no empiecen por letras de idioma. */
export function parseLanguage(value: unknown): LanguageCode | undefined {
  if (typeof value !== 'string') return undefined;
  const match = value.trim().toLowerCase().match(/^([a-z]{2,3})(?:[-_][a-z0-9]+)?$/);
  if (!match) return undefined;
  return match[1];
}

/** Extrae una fecha ISO (YYYY-MM-DD) o solo el año de cadenas como «2019-03-02T00:00:00Z». */
export function parsePublicationDate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const iso = value.match(/(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/);
  if (!iso) return undefined;
  const [, year, month, day] = iso;
  if (month && day) return `${year}-${month}-${day}`;
  if (month) return `${year}-${month}`;
  return year;
}

/** Devuelve un ISBN si el identificador del EPUB lo parece. */
export function parseIsbn(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const compact = value.replace(/[\s-]/g, '').toUpperCase();
  if (/^(97[89])\d{10}$/.test(compact)) return compact;
  if (/^\d{9}[\dX]$/.test(compact)) return compact;
  const inside = value.match(/(?:97[89][\s-]?)?(?:\d[\s-]?){9}[\dX]/);
  if (!inside) return undefined;
  const digits = inside[0].replace(/[\s-]/g, '').toUpperCase();
  return /^(97[89]\d{10}|\d{9}[\dX])$/.test(digits) ? digits : undefined;
}

/** Título provisional a partir del nombre del archivo. */
export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!base) return 'Sin título';
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/** Limpia la lista de creadores que devuelve EPUB.js («A, B» o «A y B»). */
export function parseCreators(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  const parts = value
    .split(/\s*(?:;|\by\b|\band\b|&)\s*/i)
    .flatMap((chunk) => (chunk.includes(',') && /^[^,]+,[^,]+,[^,]+$/.test(chunk) ? chunk.split(',') : [chunk]))
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter((part) => part.length > 0 && part.length <= 120);
  return Array.from(new Set(parts));
}

/** Convierte la portada en una imagen pequeña (data URL JPEG) para la biblioteca. */
export async function coverToDataUrl(blob: Blob): Promise<string | undefined> {
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, MAX_COVER_SIDE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    return dataUrl.startsWith('data:image/') ? dataUrl : undefined;
  } catch {
    // Si el navegador no puede decodificar la imagen, se guarda tal cual si es pequeña.
    if (blob.size <= 180_000 && /^image\/(png|jpeg|webp|gif)$/.test(blob.type)) {
      try {
        return await blobToDataUrl(blob);
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('No se pudo leer la imagen'));
    reader.readAsDataURL(blob);
  });
}

interface RawMetadata {
  title?: unknown;
  creator?: unknown;
  description?: unknown;
  language?: unknown;
  publisher?: unknown;
  identifier?: unknown;
  pubdate?: unknown;
}

interface InspectableEpub {
  ready: Promise<void>;
  opened?: Promise<unknown>;
  packaging?: { metadata?: RawMetadata };
  spine?: { length?: number };
  loaded: { navigation: Promise<{ toc?: unknown[] }> };
  coverUrl: () => Promise<string | null>;
  destroy: () => void;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ImportError('corrupt', message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Abre el EPUB con el motor para comprobar que es válido y extraer sus datos.
 * Lanza ImportError('corrupt' | 'no-content') si no se puede leer.
 */
export async function inspectEpub(buffer: ArrayBuffer): Promise<EpubInspection> {
  let epubBook: InspectableEpub | null = null;
  try {
    const module = await import('epubjs');
    const ePub = module.default;
    epubBook = ePub(buffer) as unknown as InspectableEpub;
    await withTimeout(
      epubBook.ready,
      INSPECT_TIMEOUT_MS,
      'El archivo tardó demasiado en abrirse. Puede que esté dañado.',
    );

    const sectionCount = epubBook.spine?.length ?? 0;
    if (sectionCount === 0) {
      throw new ImportError('no-content', 'El EPUB no contiene capítulos legibles.');
    }

    let tocLength = 0;
    try {
      const navigation = await withTimeout(epubBook.loaded.navigation, 5000, 'índice');
      tocLength = Array.isArray(navigation?.toc) ? navigation.toc.length : 0;
    } catch {
      tocLength = 0;
    }

    const metadata = epubBook.packaging?.metadata ?? {};
    const inspection: EpubInspection = {
      title: cleanMetadataText(metadata.title, 300),
      creator: cleanMetadataText(metadata.creator, 300),
      description: cleanMetadataText(metadata.description),
      language: parseLanguage(metadata.language),
      publisher: cleanMetadataText(metadata.publisher, 200),
      identifier: cleanMetadataText(metadata.identifier, 120),
      pubdate: parsePublicationDate(metadata.pubdate),
      sectionCount,
      tocLength,
    };

    try {
      const coverUrl = await withTimeout(epubBook.coverUrl(), 6000, 'portada');
      if (coverUrl) {
        try {
          const response = await fetch(coverUrl);
          const blob = await response.blob();
          if (blob.size > 0) inspection.coverDataUrl = await coverToDataUrl(blob);
        } finally {
          if (coverUrl.startsWith('blob:')) URL.revokeObjectURL(coverUrl);
        }
      }
    } catch {
      // La portada es opcional: si falla, la ficha usará la portada generada.
    }

    return inspection;
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError('corrupt', 'El archivo está dañado o no es un EPUB válido.', { cause: error });
  } finally {
    // EPUB.js sustituye sus recursos (CSS, imágenes) de forma asíncrona después de
    // `ready` y vuelve a usar `this.resources` al terminar. Si se destruye antes de
    // que esa apertura se asiente, la promesa interna falla y lo registra por
    // consola. Se libera cuando `opened` termina (o falla), con un tope de tiempo
    // para los archivos dañados que nunca llegan a abrirse.
    const book = epubBook;
    if (book) {
      const release = () => {
        try {
          book.destroy();
        } catch {
          // Nada que liberar si la apertura falló antes de tiempo.
        }
      };
      const opened = Promise.resolve(book.opened).then(release, release);
      const fallback = new Promise<void>((resolve) => {
        setTimeout(() => {
          release();
          resolve();
        }, 5000);
      });
      void Promise.race([opened, fallback]);
    }
  }
}

/** Busca un autor por nombre normalizado o lo crea si no existe. */
export async function findOrCreateAuthor(name: string, existing: Author[]): Promise<{ author: Author; created: boolean }> {
  const key = normalizeText(name);
  const found = existing.find((author) => normalizeText(author.name) === key);
  if (found) return { author: found, created: false };
  const author: Author = { id: newId('author'), name, sortName: toSortName(name) };
  await authorsRepository.save(author);
  existing.push(author);
  return { author, created: true };
}

export interface ImportOptions {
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
    return { fileName, status: error.code === 'duplicate' ? 'duplicate' : 'error', message: error.message, code: error.code };
  }
  return {
    fileName,
    status: 'error',
    message: 'No se pudo importar el archivo.',
    code: 'unreadable',
  };
}

/**
 * Importa un único archivo EPUB. Nunca lanza: devuelve un ImportResult con el
 * motivo del fallo para poder seguir con el resto de archivos.
 */
export async function importEpubFile(file: File, options: ImportOptions = {}): Promise<ImportResult> {
  const fileName = file.name || 'libro.epub';
  let savedFileId: string | null = null;
  try {
    if (!isEpubFile(file)) {
      throw new ImportError('unsupported', `«${fileName}» no es un EPUB. Por ahora solo se pueden importar archivos .epub.`);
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
    const duplicate = existingBooks.find((book) => book.checksum === checksum && book.format === 'epub');
    if (duplicate) {
      throw new ImportError('duplicate', `Ya está en tu biblioteca como «${duplicate.title}».`, {
        existingBookId: duplicate.id,
      });
    }

    const inspection = await inspectEpub(buffer);
    const title = inspection.title || titleFromFileName(fileName);
    const now = new Date().toISOString();

    const existingAuthors = options.existingAuthors ?? (await authorsRepository.getAll());
    const authorIds: string[] = [];
    const authorNames: string[] = [];
    for (const creator of parseCreators(inspection.creator)) {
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
      mimeType: EPUB_MIME,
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
      format: 'epub',
      isbn: parseIsbn(inspection.identifier),
      publisher: inspection.publisher,
      publicationDate: inspection.pubdate,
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
      ...(options.originUrl || options.originLabel
        ? {
            metadata: {
              ...(options.originUrl ? { sourceUrl: options.originUrl } : {}),
              ...(options.originLabel ? { sourceName: options.originLabel } : {}),
            },
          }
        : {}),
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
 * Importa varios archivos en orden, uno detrás de otro, informando del progreso.
 * Un archivo con error no detiene a los demás.
 */
export async function importEpubFiles(files: File[], onProgress?: (progress: ImportProgress) => void): Promise<ImportResult[]> {
  const existingBooks = await booksRepository.getAll();
  const existingAuthors = await authorsRepository.getAll();
  const results: ImportResult[] = [];
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    onProgress?.({ index, total: files.length, fileName: file.name });
    const result = await importEpubFile(file, { existingBooks, existingAuthors });
    results.push(result);
    onProgress?.({ index, total: files.length, fileName: file.name, result });
  }
  return results;
}
