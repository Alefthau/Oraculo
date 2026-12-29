/**
 * Acceso a archivos de cómic CBZ (ZIP) y CBR (RAR).
 *
 * - CBZ: se abre con JSZip (ya usado en la app para el EPUB traducido).
 * - CBR: se abre con libarchive.js (licencia MIT), que compila libarchive
 *   (licencia BSD de dos cláusulas) a WebAssembly. El motor trabaja en un
 *   Web Worker propio (`public/libarchive/worker-bundle.js`, copiado en la
 *   compilación) y el binario wasm se sirve desde el mismo origen; no se usa
 *   ningún servicio externo ni se evalúa código, así que encaja con la CSP
 *   estricta de Pliego (solo `wasm-unsafe-eval`). Cada página se extrae bajo
 *   demanda, así que el archivo original no se descomprime entero en memoria.
 *
 * Nota sobre libarchive.js 2.0.2: `getFilesObject()` devuelve objetos vacíos
 * porque el worker no etiqueta las entradas con su tipo. Por eso la lista de
 * archivos se pide directamente al cliente del worker (`listFiles()`), que sí
 * devuelve la ruta y el tamaño de cada entrada, y la extracción se hace con
 * `extractSingleFile(ruta)`, que es la API pública que usa esa misma clase.
 */
import JSZip from 'jszip';
import { Archive } from 'libarchive.js';
import { comicImageMime, isComicImage, isJunkComicEntry, sortComicPages } from './comicPages';

export type ComicArchiveKind = 'cbz' | 'cbr';

export type ComicArchiveErrorCode = 'corrupt' | 'empty' | 'password' | 'engine';

/** Error de apertura o lectura de un cómic, con un código estable. */
export class ComicArchiveError extends Error {
  readonly code: ComicArchiveErrorCode;

  constructor(code: ComicArchiveErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, { cause: options?.cause });
    this.name = 'ComicArchiveError';
    this.code = code;
  }
}

export interface ComicArchive {
  kind: ComicArchiveKind;
  /** Todos los nombres de archivo del cómic (páginas y metadatos). */
  entries: string[];
  /** Nombres de las páginas en orden natural. */
  pages: string[];
  /** Lee una página concreta como Blob de imagen. */
  readPage(name: string): Promise<Blob>;
  /** Lee un archivo de texto del cómic (por ejemplo ComicInfo.xml), si existe. */
  readText?(name: string): Promise<string | undefined>;
  close(): void;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Abre un CBZ (ZIP). Lanza ComicArchiveError si está dañado o no tiene imágenes. */
async function openCbz(buffer: ArrayBuffer): Promise<ComicArchive> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (error) {
    throw new ComicArchiveError('corrupt', 'El archivo CBZ está dañado o no es un ZIP válido.', { cause: error });
  }
  const entries = Object.keys(zip.files).filter((name) => !zip.files[name].dir);
  const names = entries.filter((name) => !isJunkComicEntry(name) && isComicImage(name));
  const pages = sortComicPages(names);
  if (pages.length === 0) {
    throw new ComicArchiveError('empty', 'El cómic no contiene páginas de imagen (JPG, PNG, WEBP, GIF o AVIF).');
  }
  return {
    kind: 'cbz',
    entries,
    pages,
    async readPage(name: string): Promise<Blob> {
      const entry = zip.file(name);
      if (!entry) throw new ComicArchiveError('corrupt', `No se encontró la página «${name}» dentro del cómic.`);
      const data = await entry.async('uint8array');
      return new Blob([toArrayBuffer(data)], { type: comicImageMime(name) });
    },
    async readText(name: string): Promise<string | undefined> {
      const entry = zip.file(name);
      if (!entry) return undefined;
      try {
        return await entry.async('string');
      } catch {
        return undefined;
      }
    },
    close() {
      // JSZip no mantiene recursos abiertos.
    },
  };
}

/** Firma de un RAR: «Rar!\x1a\x07\x00» (RAR4) o «Rar!\x1a\x07\x01\x00» (RAR5). */
function hasRarSignature(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 7) return false;
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 8));
  const head = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07];
  for (let index = 0; index < head.length; index += 1) {
    if (bytes[index] !== head[index]) return false;
  }
  if (bytes[6] === 0x00) return true;
  return bytes[6] === 0x01 && bytes.length >= 8 && bytes[7] === 0x00;
}

/** Entrada de la lista del worker de libarchive (ruta y tamaño). */
interface ArchiveListEntry {
  path: string;
  size: number;
}

/** Parte del lector de libarchive.js que usa Pliego (ver la nota de arriba). */
interface ArchiveWorkerReader {
  client: { listFiles(): Promise<ArchiveListEntry[]> };
  extractSingleFile(target: string): Promise<File>;
  hasEncryptedData(): Promise<boolean | null>;
  close(): Promise<void>;
}

/** Ruta del worker de libarchive servido junto a la app (mismo origen). */
function archiveWorkerUrl(): string {
  const base = import.meta.env.BASE_URL || '/';
  return new URL(`${base}libarchive/worker-bundle.js`, window.location.href).href;
}

/** Corta una espera que no responde (worker que no carga) con un error claro. */
function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(onTimeout()), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function mapArchiveError(error: unknown): ComicArchiveError {
  if (error instanceof ComicArchiveError) return error;
  const text = error instanceof Error ? `${error.name} ${error.message}`.toLowerCase() : '';
  if (text.includes('passphrase') || text.includes('password') || text.includes('encrypted')) {
    return new ComicArchiveError('password', 'El cómic CBR está protegido con contraseña y no se puede abrir.', {
      cause: error,
    });
  }
  return new ComicArchiveError('corrupt', 'No se pudo leer el archivo CBR.', { cause: error });
}

const ARCHIVE_TIMEOUT = 25000;

/** Abre un CBR (RAR) con libarchive.js en su Web Worker. */
async function openCbr(buffer: ArrayBuffer): Promise<ComicArchive> {
  if (!hasRarSignature(buffer)) {
    throw new ComicArchiveError('corrupt', 'El archivo CBR está dañado o no es un RAR válido.');
  }
  Archive.init({ workerUrl: archiveWorkerUrl() });
  let reader: ArchiveWorkerReader;
  try {
    const file = new File([buffer], 'comic.cbr', { type: 'application/vnd.comicbook-rar' });
    reader = (await withTimeout(
      Archive.open(file),
      ARCHIVE_TIMEOUT,
      () => new ComicArchiveError('engine', 'No se pudo cargar el motor para leer cómics CBR en este dispositivo.'),
    )) as unknown as ArchiveWorkerReader;
  } catch (error) {
    throw error instanceof ComicArchiveError ? error : mapArchiveError(error);
  }
  const fail = async (error: ComicArchiveError): Promise<never> => {
    try {
      await reader.close();
    } catch {
      // El worker ya puede estar cerrado.
    }
    throw error;
  };
  let names: string[] = [];
  try {
    const encrypted = await withTimeout(
      reader.hasEncryptedData(),
      ARCHIVE_TIMEOUT,
      () => new ComicArchiveError('corrupt', 'No se pudo leer el archivo CBR.'),
    );
    if (encrypted) {
      return await fail(
        new ComicArchiveError('password', 'El cómic CBR está protegido con contraseña y no se puede abrir.'),
      );
    }
    const entries = await withTimeout(
      reader.client.listFiles(),
      ARCHIVE_TIMEOUT,
      () => new ComicArchiveError('corrupt', 'No se pudo leer el archivo CBR.'),
    );
    names = entries
      .map((entry) => entry.path)
      .filter((path): path is string => typeof path === 'string' && path.length > 0);
  } catch (error) {
    return await fail(mapArchiveError(error));
  }
  if (names.length === 0) {
    return await fail(new ComicArchiveError('corrupt', 'El archivo CBR está dañado o no es un RAR válido.'));
  }
  const pages = sortComicPages(names.filter((name) => !isJunkComicEntry(name) && isComicImage(name)));
  if (pages.length === 0) {
    return await fail(
      new ComicArchiveError('empty', 'El cómic no contiene páginas de imagen (JPG, PNG, WEBP, GIF o AVIF).'),
    );
  }
  let closed = false;
  const extract = async (name: string): Promise<ArrayBuffer | undefined> => {
    try {
      const file = await reader.extractSingleFile(name);
      if (!file) return undefined;
      return await file.arrayBuffer();
    } catch (error) {
      throw mapArchiveError(error);
    }
  };
  return {
    kind: 'cbr',
    entries: names,
    pages,
    async readPage(name: string): Promise<Blob> {
      const data = await extract(name);
      if (!data) throw new ComicArchiveError('corrupt', `No se pudo extraer la página «${name}» del cómic.`);
      return new Blob([data], { type: comicImageMime(name) });
    },
    async readText(name: string): Promise<string | undefined> {
      try {
        const data = await extract(name);
        if (!data) return undefined;
        return new TextDecoder('utf-8').decode(data);
      } catch {
        return undefined;
      }
    },
    close() {
      if (closed) return;
      closed = true;
      void reader.close().catch(() => undefined);
    },
  };
}

/** Abre un archivo de cómic (CBZ o CBR) a partir de su contenido. */
export async function openComicArchive(buffer: ArrayBuffer, kind: ComicArchiveKind): Promise<ComicArchive> {
  return kind === 'cbr' ? openCbr(buffer) : openCbz(buffer);
}
