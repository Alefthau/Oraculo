/**
 * Lleva los metadatos editados en Pliego (título, autoría, editorial, idioma,
 * descripción, fecha, ISBN y serie) a los EPUB de una carpeta del dispositivo
 * elegida, aunque esos libros no estén en la biblioteca de la app.
 *
 * Empareja cada EPUB de la carpeta con un libro de la biblioteca por su
 * SHA-256, por el nombre de archivo o por título y autoría; prepara la lista
 * de cambios (respetando los campos bloqueados del libro) y, al aplicar,
 * reescribe el OPF del propio archivo con copia `.pliego-bak` previa.
 */
import type { Author, Book, Series } from '@/models';
import {
  readDeviceFolderFile,
  writeDeviceFolderFile,
  type DeviceFolderEntry,
  type DeviceFolderHandle,
} from './deviceFolder';
import { readEpubMetadata, writeEpubMetadata, type EpubMetadataSnapshot, type EpubMetadataUpdate } from './epubMetadata';
import { extensionOf, isSkippedFolderFile } from './folderReview';

export type FolderMetadataField =
  | 'title'
  | 'authors'
  | 'publisher'
  | 'language'
  | 'description'
  | 'publicationDate'
  | 'isbn'
  | 'series';

export interface FolderMetadataChange {
  field: FolderMetadataField;
  label: string;
  from?: string;
  to: string;
}

export interface FolderEpubPlan {
  entry: DeviceFolderEntry;
  book: Book;
  /** Cómo se emparejó el EPUB con el libro de la biblioteca. */
  matchReason: 'checksum' | 'fileName' | 'title';
  current: EpubMetadataSnapshot;
  changes: FolderMetadataChange[];
  /** Campos bloqueados del libro que no se tocarán. */
  lockedFields: FolderMetadataField[];
  /** Campos bloqueados en los que el EPUB difiere de Pliego (se conserva lo que tiene el archivo). */
  lockedChanges: FolderMetadataChange[];
}

export interface FolderMetadataPlan {
  items: FolderEpubPlan[];
  /** EPUB de la carpeta que no corresponden a ningún libro de la biblioteca. */
  unmatched: number;
  /** EPUB que no se pudieron leer. */
  unreadable: number;
}

export interface FolderMetadataProgress {
  done: number;
  total: number;
  label?: string;
}

export interface PlanFolderMetadataOptions {
  books: Book[];
  authorsById?: Record<string, Author>;
  seriesById?: Record<string, Series>;
  /** Nombre del archivo guardado de cada libro (id del archivo → nombre), para emparejar por nombre. */
  fileNames?: Record<string, string>;
  readFile?: (entry: DeviceFolderEntry) => Promise<Uint8Array>;
  onProgress?: (progress: FolderMetadataProgress) => void;
  signal?: AbortSignal;
}

const FIELD_LABELS: Record<FolderMetadataField, string> = {
  title: 'Título',
  authors: 'Autoría',
  publisher: 'Editorial',
  language: 'Idioma',
  description: 'Descripción',
  publicationDate: 'Fecha de publicación',
  isbn: 'ISBN',
  series: 'Serie',
};

/** Normaliza texto para comparar (sin tildes, minúsculas, espacios simples). */
export function normalizeForCompare(value: string | undefined | null): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeFileName(name: string | undefined): string {
  if (!name) return '';
  const base = name.split('/').pop() ?? name;
  return base.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

async function sha256Of(bytes: Uint8Array): Promise<string | undefined> {
  try {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return undefined;
  }
}

/** Valores que Pliego tiene para un libro (solo los campos con contenido). */
export function libraryMetadataFor(
  book: Book,
  authorsById: Record<string, Author> | undefined,
  seriesById: Record<string, Series> | undefined,
): Required<Pick<EpubMetadataUpdate, 'title' | 'authors' | 'publisher' | 'language' | 'description' | 'publishDate' | 'isbn'>> & {
  seriesName?: string;
  seriesIndex?: number;
} {
  const authors = (book.authorIds ?? []).map((id) => authorsById?.[id]?.name).filter((name): name is string => Boolean(name && name.trim()));
  const seriesName = book.seriesId ? seriesById?.[book.seriesId]?.name : undefined;
  return {
    title: book.title,
    authors,
    publisher: book.publisher ?? '',
    language: book.language ?? '',
    description: book.description ?? '',
    publishDate: book.publicationDate ?? '',
    isbn: book.isbn ?? '',
    seriesName,
    seriesIndex: book.seriesIndex,
  };
}

/** Calcula los cambios necesarios para que el EPUB refleje los datos del libro. */
export function planChangesForBook(
  book: Book,
  current: EpubMetadataSnapshot,
  authorsById: Record<string, Author> | undefined,
  seriesById: Record<string, Series> | undefined,
): { changes: FolderMetadataChange[]; update: EpubMetadataUpdate; lockedFields: FolderMetadataField[]; lockedChanges: FolderMetadataChange[] } {
  const locked = new Set(book.lockedFields ?? []);
  const lockedFields: FolderMetadataField[] = [];
  const lockedChanges: FolderMetadataChange[] = [];
  const changes: FolderMetadataChange[] = [];
  const update: EpubMetadataUpdate = {};
  const wanted = libraryMetadataFor(book, authorsById, seriesById);

  const consider = (field: FolderMetadataField, to: string, from: string | undefined, apply: () => void) => {
    if (!to || normalizeForCompare(to) === normalizeForCompare(from)) return;
    if (locked.has(field)) {
      lockedFields.push(field);
      lockedChanges.push({ field, label: FIELD_LABELS[field], from: from || undefined, to });
      return;
    }
    changes.push({ field, label: FIELD_LABELS[field], from: from || undefined, to });
    apply();
  };

  consider('title', wanted.title, current.title, () => {
    update.title = wanted.title;
  });
  consider('authors', wanted.authors.join(', '), current.authors.join(', '), () => {
    update.authors = wanted.authors;
  });
  consider('publisher', wanted.publisher, current.publisher, () => {
    update.publisher = wanted.publisher;
  });
  consider('language', wanted.language, current.language, () => {
    update.language = wanted.language;
  });
  consider('description', wanted.description, current.description, () => {
    update.description = wanted.description;
  });
  consider('publicationDate', wanted.publishDate, current.publishDate, () => {
    update.publishDate = wanted.publishDate;
  });
  consider('isbn', wanted.isbn, current.isbn, () => {
    update.isbn = wanted.isbn;
  });
  if (wanted.seriesName) {
    const to = wanted.seriesIndex != null ? `${wanted.seriesName} · ${wanted.seriesIndex}` : wanted.seriesName;
    const from = current.seriesName ? (current.seriesIndex != null ? `${current.seriesName} · ${current.seriesIndex}` : current.seriesName) : undefined;
    consider('series', to, from, () => {
      update.seriesName = wanted.seriesName;
      if (wanted.seriesIndex != null) update.seriesIndex = wanted.seriesIndex;
    });
  }
  return { changes, update, lockedFields, lockedChanges };
}

function findBookFor(
  entry: DeviceFolderEntry,
  snapshot: EpubMetadataSnapshot,
  hash: string | undefined,
  books: Book[],
  authorsById: Record<string, Author> | undefined,
  fileNames: Record<string, string> | undefined,
): { book: Book; reason: 'checksum' | 'fileName' | 'title' } | null {
  if (hash) {
    const byChecksum = books.find((book) => book.checksum && book.checksum.toLowerCase() === hash.toLowerCase());
    if (byChecksum) return { book: byChecksum, reason: 'checksum' };
  }
  const folderName = normalizeFileName(entry.name);
  const byName = books.find((book) => {
    const name = normalizeFileName(book.fileName ?? (book.fileRef ? fileNames?.[book.fileRef] : undefined));
    return name && (name === folderName || name === normalizeFileName(entry.path));
  });
  if (byName) return { book: byName, reason: 'fileName' };
  const folderTitle = normalizeForCompare(snapshot.title);
  if (folderTitle) {
    const folderAuthors = normalizeForCompare(snapshot.authors.join(' '));
    const byTitle = books.find((book) => {
      if (normalizeForCompare(book.title) !== folderTitle) return false;
      if (!folderAuthors) return true;
      const bookAuthors = normalizeForCompare(
        (book.authorIds ?? []).map((id) => authorsById?.[id]?.name ?? '').join(' '),
      );
      return !bookAuthors || bookAuthors.includes(folderAuthors) || folderAuthors.includes(bookAuthors);
    });
    if (byTitle) return { book: byTitle, reason: 'title' };
  }
  return null;
}

/** Lee los EPUB de la carpeta y prepara los cambios de metadatos respecto a la biblioteca. */
export async function planFolderMetadata(
  folder: DeviceFolderHandle,
  options: PlanFolderMetadataOptions,
): Promise<FolderMetadataPlan> {
  const readFile = options.readFile ?? ((entry: DeviceFolderEntry) => readDeviceFolderFile(folder, entry));
  const books = options.books.filter((book) => !book.isDemo);
  const epubs = folder.entries.filter((entry) => !isSkippedFolderFile(entry.path) && extensionOf(entry.name) === 'epub');
  const items: FolderEpubPlan[] = [];
  let unmatched = 0;
  let unreadable = 0;
  for (let index = 0; index < epubs.length; index += 1) {
    if (options.signal?.aborted) break;
    const entry = epubs[index];
    options.onProgress?.({ done: index, total: epubs.length, label: entry.path });
    let bytes: Uint8Array;
    let snapshot: EpubMetadataSnapshot;
    try {
      bytes = await readFile(entry);
      snapshot = await readEpubMetadata(bytes);
    } catch {
      unreadable += 1;
      continue;
    }
    const hash = await sha256Of(bytes);
    const match = findBookFor(entry, snapshot, hash, books, options.authorsById, options.fileNames);
    if (!match) {
      unmatched += 1;
      continue;
    }
    const { changes, lockedFields, lockedChanges } = planChangesForBook(match.book, snapshot, options.authorsById, options.seriesById);
    items.push({ entry, book: match.book, matchReason: match.reason, current: snapshot, changes, lockedFields, lockedChanges });
    options.onProgress?.({ done: index + 1, total: epubs.length, label: entry.path });
  }
  return { items, unmatched, unreadable };
}

export interface ApplyFolderMetadataResult {
  ok: boolean;
  error?: string;
  backup?: string;
}

/**
 * Escribe en el EPUB de la carpeta los cambios preparados para su libro.
 * Vuelve a leer el archivo en el momento de escribir para no pisar cambios
 * ajenos: solo aplica los campos que sigan siendo distintos.
 */
export async function applyFolderMetadataPlan(
  folder: DeviceFolderHandle,
  plan: FolderEpubPlan,
  options: { authorsById?: Record<string, Author>; seriesById?: Record<string, Series>; now?: Date } = {},
): Promise<ApplyFolderMetadataResult> {
  let bytes: Uint8Array;
  try {
    bytes = await readDeviceFolderFile(folder, plan.entry);
  } catch {
    return { ok: false, error: 'No se pudo leer el archivo de la carpeta.' };
  }
  let snapshot: EpubMetadataSnapshot;
  try {
    snapshot = await readEpubMetadata(bytes);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'El EPUB no se pudo leer.' };
  }
  const { update, changes } = planChangesForBook(plan.book, snapshot, options.authorsById, options.seriesById);
  if (changes.length === 0) return { ok: true };
  let nextBytes: Uint8Array;
  try {
    nextBytes = await writeEpubMetadata(bytes, update, { now: options.now });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'No se pudieron escribir los metadatos.' };
  }
  const written = await writeDeviceFolderFile(folder, plan.entry, nextBytes);
  if (!written.ok) return { ok: false, error: written.error ?? 'No se pudo guardar el EPUB en la carpeta.' };
  return { ok: true, backup: written.backup };
}
