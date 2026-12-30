/**
 * «Biblioteca compartida»: prepara los datos de la biblioteca local (libros,
 * autores, archivos y portadas de IndexedDB) y genera el ZIP descargable.
 *
 * Este módulo es el único que toca IndexedDB; el generador OPDS, la página y
 * el ZIP son puros y se prueban por separado.
 */
import type { Book, BookFile } from '@/models';
import { coverFilesRepository } from '@/storage/repositories';
import { COVER_REF_PREFIX, isCoverFileRef } from '@/services/metadata/coverRefs';
import {
  describeUnshareableFormat,
  isShareableFormat,
  type ShareableFormat,
} from './opdsCatalog';
import {
  buildSharedLibraryZip,
  type SharedLibraryArchive,
  type SharedLibraryProgress,
  type SharedZipBook,
} from './sharedLibraryZip';

/** Límite por archivo de Cloudflare Pages (25 MiB). Por encima se avisa en la pantalla. */
export const MAX_SHARED_BOOK_BYTES = 25 * 1024 * 1024;
export const MAX_SHARED_BOOK_LABEL = '25 MB';

/** Un libro de la biblioteca local visto desde la pantalla de compartir. */
export interface ShareCandidate {
  book: Book;
  file?: BookFile;
  authors: string[];
  /** Tamaño del archivo en bytes (0 si no se conoce). */
  size: number;
  /** ¿Se puede incluir en la biblioteca compartida? */
  shareable: boolean;
  /** Motivo legible cuando no se puede compartir. */
  reason?: string;
  /** ¿Supera el límite de 25 MB por archivo de Cloudflare Pages? */
  tooLarge: boolean;
}

/** Evalúa si un libro se puede compartir y cuánto pesa. */
export function describeShareCandidate(book: Book, file: BookFile | undefined, authors: string[]): ShareCandidate {
  const base = { book, file, authors, size: file?.size ?? book.fileSize ?? 0, tooLarge: false };
  if (!isShareableFormat(book.format)) {
    return { ...base, shareable: false, reason: describeUnshareableFormat(book.format) };
  }
  if (!book.fileRef || !file || !file.blob) {
    return {
      ...base,
      shareable: false,
      reason: 'El archivo original no está guardado en este dispositivo (por ejemplo, libros de demostración).',
    };
  }
  return { ...base, shareable: true, tooLarge: base.size > MAX_SHARED_BOOK_BYTES };
}

/** Convierte un Blob en bytes (con FileReader como alternativa si no hay `arrayBuffer`). */
export function blobToBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('No se pudo leer el archivo.'));
    reader.onload = () => {
      const result = reader.result;
      resolve(result instanceof ArrayBuffer ? new Uint8Array(result) : new Uint8Array(0));
    };
    reader.readAsArrayBuffer(blob);
  });
}

/** Decodifica una data URL (`data:image/…;base64,…`) en Blob. */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  const raw = dataUrl.trim();
  if (!raw.toLowerCase().startsWith('data:')) return null;
  const comma = raw.indexOf(',');
  if (comma < 0) return null;
  const header = raw.slice(5, comma);
  const payload = raw.slice(comma + 1);
  const isBase64 = /;base64$/i.test(header);
  const mime = header.replace(/;base64$/i, '').split(';')[0]?.trim() || 'application/octet-stream';
  try {
    if (!isBase64) return new Blob([decodeURIComponent(payload)], { type: mime });
    const binary = atob(payload.replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes as BlobPart], { type: mime });
  } catch {
    return null;
  }
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    let settled = false;
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 6000);
    image.onload = () => {
      clearTimeout(timer);
      finish(image);
    };
    image.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    image.src = url;
  });
}

function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.86);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Convierte una portada a JPEG (con fondo blanco, lado mayor 900 px) usando
 * canvas. Si ya es JPEG se devuelve tal cual. Devuelve null si no se puede
 * (navegador sin canvas, imagen dañada…): en ese caso el catálogo va sin portada.
 */
export async function toJpegBytes(blob: Blob): Promise<Uint8Array | null> {
  if (blob.size === 0) return null;
  if (blob.type === 'image/jpeg') return blobToBytes(blob);
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }
  let url: string | null = null;
  try {
    url = URL.createObjectURL(blob);
    const image = await loadImage(url);
    if (!image) return null;
    const naturalWidth = image.naturalWidth || image.width;
    const naturalHeight = image.naturalHeight || image.height;
    if (!naturalWidth || !naturalHeight) return null;
    const scale = Math.min(1, 900 / Math.max(naturalWidth, naturalHeight));
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const jpeg = await canvasToJpeg(canvas);
    if (!jpeg) return null;
    return await blobToBytes(jpeg);
  } catch {
    return null;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

/** Localiza el Blob de la portada de un libro: portada descargada (coverFiles) o data URL del propio archivo. */
export async function findBookCoverBlob(book: Book): Promise<Blob | null> {
  const ref = book.coverRef;
  if (ref && isCoverFileRef(ref)) {
    const stored = await coverFilesRepository.get(ref.slice(COVER_REF_PREFIX.length));
    const blob = stored?.thumbBlob ?? stored?.blob;
    if (blob) return blob;
  }
  if (ref && ref.startsWith('data:')) {
    const blob = dataUrlToBlob(ref);
    if (blob) return blob;
  }
  if (book.coverHash) {
    const stored = await coverFilesRepository.get(book.coverHash);
    const blob = stored?.thumbBlob ?? stored?.blob;
    if (blob) return blob;
  }
  return null;
}

/** Portada en JPEG lista para el ZIP (o null si el libro no tiene portada utilizable). */
export async function resolveBookCoverJpeg(book: Book): Promise<Uint8Array | null> {
  try {
    const blob = await findBookCoverBlob(book);
    if (!blob) return null;
    return await toJpegBytes(blob);
  } catch {
    return null;
  }
}

export interface GenerateSharedLibraryInput {
  name: string;
  /** Solo los libros elegidos y compartibles. */
  items: ShareCandidate[];
  generatedAt?: string;
  onProgress?: (progress: SharedLibraryProgress) => void;
}

/** Lee los archivos y portadas de los libros elegidos y construye el ZIP. */
export async function generateSharedLibrary(input: GenerateSharedLibraryInput): Promise<SharedLibraryArchive> {
  const report = (percent: number, label: string) => {
    input.onProgress?.({ percent: Math.max(0, Math.min(100, Math.round(percent))), label });
  };
  const items = input.items.filter((item) => item.shareable && item.file);
  if (items.length === 0) throw new Error('No hay libros compartibles seleccionados.');
  const total = items.length;
  const books: SharedZipBook[] = [];
  for (let index = 0; index < total; index += 1) {
    const item = items[index];
    const file = item.file;
    if (!file) continue;
    report(2 + (index / total) * 28, `Leyendo archivos y portadas (${index + 1} de ${total})…`);
    const fileBytes = await blobToBytes(file.blob);
    const coverJpeg = await resolveBookCoverJpeg(item.book);
    books.push({
      id: item.book.id,
      title: item.book.title,
      authors: item.authors,
      language: item.book.language,
      publisher: item.book.publisher,
      description: item.book.description,
      issued: item.book.publicationDate,
      updatedAt: item.book.updatedAt,
      format: item.book.format as ShareableFormat,
      fileBytes,
      coverJpeg,
      checksum: item.book.checksum,
    });
  }
  return buildSharedLibraryZip(
    { name: input.name, generatedAt: input.generatedAt ?? new Date().toISOString(), books },
    (progress) => report(30 + progress.percent * 0.7, progress.label),
  );
}

/** Texto de aviso cuando la selección incluye libros que superan los 25 MB. */
export function describeOversizeWarning(count: number): string {
  if (count <= 0) return '';
  return count === 1
    ? `1 libro supera los ${MAX_SHARED_BOOK_LABEL} y Cloudflare Pages no lo aceptará (límite de 25 MB por archivo). Puedes quitarlo de la selección o subir la biblioteca a GitHub Pages, que admite archivos más grandes.`
    : `${count} libros superan los ${MAX_SHARED_BOOK_LABEL} y Cloudflare Pages no los aceptará (límite de 25 MB por archivo). Puedes quitarlos de la selección o subir la biblioteca a GitHub Pages, que admite archivos más grandes.`;
}
