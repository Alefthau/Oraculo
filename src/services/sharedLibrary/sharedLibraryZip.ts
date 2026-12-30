/**
 * Construye el ZIP de una «Biblioteca compartida» con JSZip.
 *
 * Contenido (rutas relativas a la raíz del ZIP):
 *   index.html            página autónoma para abrir la biblioteca
 *   LEEME.txt             instrucciones para publicarla
 *   opds/catalog.xml      raíz OPDS 1.2 (navegación)
 *   opds/todos-N.xml      todas las publicaciones, 50 por página
 *   opds/autores.xml      índice de autores
 *   opds/autor-<slug>-N.xml
 *   covers/<hash>.jpg     portadas reales en JPEG
 *   files/<id>.<ext>      los archivos originales, sin recomprimir (STORE)
 *
 * Los XML, el HTML y el texto sí se comprimen (DEFLATE); los EPUB, PDF y JPEG
 * se guardan tal cual para no recomprimirlos.
 */
import JSZip from 'jszip';
import {
  buildSharedCatalog,
  extensionForFormat,
  safeFileId,
  sharedBookFileName,
  sharedCoverFileName,
  type ShareableFormat,
  type SharedCatalogBook,
} from './opdsCatalog';
import { buildIndexHtml, buildReadmeTxt, SHARED_README_PATH, type SharedPageBook } from './pages';
import { hashString } from '@/utils/hash';

export const SHARED_LIBRARY_ZIP_NAME = 'pliego-biblioteca-compartida.zip';

export interface SharedZipBook {
  id: string;
  title: string;
  authors: string[];
  language?: string;
  publisher?: string;
  description?: string;
  issued?: string;
  updatedAt?: string;
  format: ShareableFormat;
  /** Bytes del archivo original (EPUB o PDF), sin tocar. */
  fileBytes: Uint8Array;
  /** Portada ya convertida a JPEG (opcional). */
  coverJpeg?: Uint8Array | null;
  /** sha256 del archivo si se conoce (da un id OPDS estable). */
  checksum?: string;
}

export interface SharedLibraryInput {
  name: string;
  subtitle?: string;
  /** Fecha de generación (ISO); por defecto, ahora. */
  generatedAt?: string;
  books: SharedZipBook[];
}

export interface SharedLibraryEntry {
  path: string;
  content: string | Uint8Array;
  binary: boolean;
}

export interface SharedLibraryProgress {
  /** 0–100. */
  percent: number;
  label: string;
}

export interface SharedLibraryArchive {
  blob: Blob;
  bytes: Uint8Array;
  fileName: string;
  /** Rutas incluidas en el ZIP, en orden. */
  entries: string[];
  catalogPath: string;
  stats: {
    books: number;
    covers: number;
    /** Tamaño de los archivos de libros (sin contar portadas). */
    totalBytes: number;
  };
}

/** Huella estable (FNV-1a de 32 bits en hexadecimal) del contenido de una portada. */
export function coverDigest(bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Identificador de la biblioteca derivado del nombre (estable entre exportaciones). */
export function libraryUrnId(name: string): string {
  return `${hashString(name.trim().toLowerCase() || 'biblioteca-compartida').toString(16)}`;
}

/** Lista todos los archivos (texto y binarios) que forman la biblioteca compartida. */
export function buildSharedLibraryEntries(input: SharedLibraryInput): SharedLibraryEntry[] {
  const name = input.name.trim() || 'Biblioteca compartida';
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const sorted = [...input.books].sort((a, b) =>
    (a.title || '').localeCompare(b.title || '', 'es', { sensitivity: 'base' }),
  );

  const covers = new Map<string, Uint8Array>();
  const catalogBooks: SharedCatalogBook[] = [];
  const pageBooks: SharedPageBook[] = [];
  let totalBytes = 0;

  for (const book of sorted) {
    const fileName = sharedBookFileName({ id: book.id, format: book.format });
    let coverName: string | undefined;
    if (book.coverJpeg && book.coverJpeg.byteLength > 0) {
      const digest = coverDigest(book.coverJpeg);
      coverName = sharedCoverFileName(digest);
      if (!covers.has(coverName)) covers.set(coverName, book.coverJpeg);
    }
    const size = book.fileBytes.byteLength;
    totalBytes += size;
    catalogBooks.push({
      id: safeFileId(book.id),
      title: book.title || 'Sin título',
      authors: book.authors,
      language: book.language,
      publisher: book.publisher,
      description: book.description,
      issued: book.issued,
      updatedAt: book.updatedAt,
      format: book.format,
      file: { name: fileName, size },
      cover: coverName ? { name: coverName } : null,
      checksum: book.checksum,
    });
    pageBooks.push({
      title: book.title || 'Sin título',
      authors: book.authors,
      format: book.format,
      filePath: `files/${fileName}`,
      size,
      coverPath: coverName ? `covers/${coverName}` : undefined,
    });
  }

  const catalogFiles = buildSharedCatalog({
    name,
    subtitle: input.subtitle,
    libraryId: libraryUrnId(name),
    updatedAt: generatedAt,
    books: catalogBooks,
  });

  const entries: SharedLibraryEntry[] = [
    {
      path: 'index.html',
      content: buildIndexHtml({ name, generatedAt, books: pageBooks }),
      binary: false,
    },
    {
      path: SHARED_README_PATH,
      content: buildReadmeTxt({ name, generatedAt, books: pageBooks }),
      binary: false,
    },
    ...catalogFiles.map((file) => ({ path: file.path, content: file.content, binary: false })),
  ];
  for (const [coverName, bytes] of covers) {
    entries.push({ path: `covers/${coverName}`, content: bytes, binary: true });
  }
  for (const book of sorted) {
    const fileName = sharedBookFileName({ id: book.id, format: book.format });
    entries.push({ path: `files/${fileName}`, content: book.fileBytes, binary: true });
  }
  return entries;
}

/** Genera el ZIP completo y avisa del progreso mientras lo construye. */
export async function buildSharedLibraryZip(
  input: SharedLibraryInput,
  onProgress?: (progress: SharedLibraryProgress) => void,
): Promise<SharedLibraryArchive> {
  const report = (percent: number, label: string) => {
    onProgress?.({ percent: Math.max(0, Math.min(100, Math.round(percent))), label });
  };
  report(2, 'Preparando el catálogo…');
  const entries = buildSharedLibraryEntries(input);
  const zip = new JSZip();
  let added = 0;
  for (const entry of entries) {
    if (entry.binary) {
      zip.file(entry.path, entry.content, { binary: true, compression: 'STORE' });
    } else {
      zip.file(entry.path, entry.content, { compression: 'DEFLATE', compressionOptions: { level: 6 } });
    }
    added += 1;
    if (added % 4 === 0 || added === entries.length) {
      report(6 + (added / entries.length) * 44, `Empaquetando ${entry.path}…`);
    }
  }
  report(50, 'Comprimiendo el ZIP…');
  const bytes = await zip.generateAsync(
    { type: 'uint8array', mimeType: 'application/zip', platform: 'DOS', compression: 'STORE' },
    (metadata) => {
      report(50 + metadata.percent * 0.48, 'Comprimiendo el ZIP…');
    },
  );
  report(100, 'Biblioteca lista');
  const blob = new Blob([bytes as BlobPart], { type: 'application/zip' });
  const totalBytes = input.books.reduce((sum, book) => sum + book.fileBytes.byteLength, 0);
  const covers = new Set(entries.filter((entry) => entry.path.startsWith('covers/')).map((entry) => entry.path));
  return {
    blob,
    bytes,
    fileName: SHARED_LIBRARY_ZIP_NAME,
    entries: entries.map((entry) => entry.path),
    catalogPath: 'opds/catalog.xml',
    stats: { books: input.books.length, covers: covers.size, totalBytes },
  };
}

/** Extensión de archivo que corresponde a un formato compartible. */
export function sharedExtension(format: ShareableFormat): string {
  return extensionForFormat(format);
}
