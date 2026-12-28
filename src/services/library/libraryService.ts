/**
 * Servicio de biblioteca: operaciones de escritura sobre los repositorios.
 * Las pantallas no llaman a IndexedDB directamente; pasan por aquí (o por el
 * LibraryContext, que envuelve estas funciones).
 */
import {
  type Annotation,
  clampPercentage,
  type Book,
  type Collection,
  type LibrarySource,
  type ReadingProgress,
  type ReadingStatus,
} from '@/models';
import {
  annotationsRepository,
  authorsRepository,
  booksRepository,
  collectionsRepository,
  filesRepository,
  loadLibrarySnapshot,
  progressRepository,
  sourcesRepository,
  tagsRepository,
  type LibrarySnapshot,
} from '@/storage/repositories';
import { clearLibraryData } from '@/storage/repositories';
import { buildDemoLibrary, DEMO_ID_PREFIX } from '@/library/demo/demoLibrary';
import { newId } from '@/utils/id';

/** Identificador fijo de la biblioteca del propio dispositivo. */
export const LOCAL_SOURCE_ID = 'local';

function nowIso(): string {
  return new Date().toISOString();
}

/** Redondea un porcentaje de lectura a un decimal, dentro de 0–100. */
export function roundReadingPercentage(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value * 10) / 10));
}

async function ensureLocalSource(): Promise<LibrarySource> {
  const existing = await sourcesRepository.get(LOCAL_SOURCE_ID);
  if (existing) return existing;
  const now = nowIso();
  const source: LibrarySource = {
    id: LOCAL_SOURCE_ID,
    provider: 'local',
    displayName: 'Biblioteca local',
    status: 'connected',
    syncEnabled: false,
    createdAt: now,
    updatedAt: now,
  };
  await sourcesRepository.save(source);
  return source;
}

/** Carga la biblioteca completa (crea la fuente local si aún no existe). */
export async function fetchLibrary(): Promise<LibrarySnapshot> {
  await ensureLocalSource();
  return loadLibrarySnapshot();
}

export async function saveBook(book: Book): Promise<Book> {
  const updated: Book = { ...book, updatedAt: nowIso() };
  await booksRepository.save(updated);
  return updated;
}

export async function toggleFavorite(book: Book): Promise<Book> {
  return saveBook({ ...book, favorite: !book.favorite });
}

/**
 * Cambia el estado de lectura. Mantiene coherente el porcentaje:
 * «Terminado» → 100 %, «Sin leer» → 0 % y borra el punto de lectura.
 */
export async function setReadingStatus(
  book: Book,
  progress: ReadingProgress | undefined,
  status: ReadingStatus,
): Promise<{ book: Book; progress: ReadingProgress }> {
  const now = nowIso();
  const updatedBook: Book = { ...book, readingStatus: status, updatedAt: now };
  const base: ReadingProgress = progress ?? { bookId: book.id, percentage: 0, lastOpenedAt: now };
  const nextProgress: ReadingProgress = {
    ...base,
    percentage: status === 'finished' ? 100 : status === 'unread' ? 0 : clampPercentage(base.percentage),
    lastOpenedAt: now,
  };
  if (status === 'unread') {
    delete nextProgress.chapter;
    delete nextProgress.locator;
    delete nextProgress.page;
    delete nextProgress.totalPages;
  }
  await booksRepository.save(updatedBook);
  await progressRepository.save(nextProgress);
  return { book: updatedBook, progress: nextProgress };
}

export async function addBookToCollection(collection: Collection, bookId: string): Promise<Collection> {
  if (collection.bookIds.includes(bookId)) return collection;
  const updated: Collection = { ...collection, bookIds: [...collection.bookIds, bookId], updatedAt: nowIso() };
  await collectionsRepository.save(updated);
  return updated;
}

export async function removeBookFromCollection(collection: Collection, bookId: string): Promise<Collection> {
  if (!collection.bookIds.includes(bookId)) return collection;
  const updated: Collection = {
    ...collection,
    bookIds: collection.bookIds.filter((id) => id !== bookId),
    updatedAt: nowIso(),
  };
  await collectionsRepository.save(updated);
  return updated;
}

export async function createCollection(input: { name: string; description?: string }): Promise<Collection> {
  const name = input.name.trim();
  if (!name) throw new Error('La colección necesita un nombre.');
  const now = nowIso();
  const collection: Collection = {
    id: newId('col'),
    name,
    description: input.description?.trim() || undefined,
    bookIds: [],
    createdAt: now,
    updatedAt: now,
  };
  await collectionsRepository.save(collection);
  return collection;
}

export async function renameCollection(collection: Collection, name: string): Promise<Collection> {
  const clean = name.trim();
  if (!clean) throw new Error('La colección necesita un nombre.');
  const updated: Collection = { ...collection, name: clean, updatedAt: nowIso() };
  await collectionsRepository.save(updated);
  return updated;
}

export async function deleteCollection(collectionId: string): Promise<void> {
  await collectionsRepository.remove(collectionId);
}

/** Punto de lectura que guardan los lectores (CFI en EPUB, página en PDF). */
export interface ReadingPositionInput {
  locator: string;
  chapter?: string;
  percentage: number;
  /** Página actual (PDF). */
  page?: number;
  /** Total de páginas del documento (PDF). */
  totalPages?: number;
}

/**
 * Guarda la posición de lectura (CFI, capítulo y porcentaje) y pasa el libro a
 * «Leyendo» si aún estaba «Sin leer». Devuelve la ficha y el progreso guardados.
 */
export async function saveReadingProgress(
  book: Book,
  previous: ReadingProgress | undefined,
  input: ReadingPositionInput,
): Promise<{ book: Book; progress: ReadingProgress }> {
  const now = nowIso();
  const percentage = roundReadingPercentage(input.percentage);
  const progress: ReadingProgress = {
    bookId: book.id,
    percentage,
    locator: input.locator,
    chapter: input.chapter,
    page: input.page,
    totalPages: input.totalPages,
    lastOpenedAt: now,
    updatedAt: now,
    deviceId: previous?.deviceId,
  };
  const nextStatus: ReadingStatus = book.readingStatus === 'unread' ? 'reading' : book.readingStatus;
  const updatedBook: Book =
    nextStatus !== book.readingStatus ? { ...book, readingStatus: nextStatus, updatedAt: now } : book;
  await progressRepository.save(progress);
  if (updatedBook !== book) await booksRepository.save(updatedBook);
  return { book: updatedBook, progress };
}

export interface AnnotationInput {
  bookId: string;
  type: Annotation['type'];
  locator: string;
  quote?: string;
  note?: string;
  color?: string;
  chapter?: string;
  percentage?: number;
  /** Página del PDF (1-based). */
  page?: number;
  /** Zonas de la página que ocupa la anotación (coordenadas PDF). */
  rects?: Annotation['rects'];
}

/** Crea una anotación (marcador, nota o resaltado). */
export async function createAnnotation(input: AnnotationInput): Promise<Annotation> {
  const now = nowIso();
  const page = input.page != null && Number.isFinite(input.page) && input.page > 0 ? Math.round(input.page) : undefined;
  const rects = input.rects?.length
    ? input.rects.filter(
        (rect) =>
          rect &&
          [rect.x0, rect.y0, rect.x1, rect.y1].every((value) => Number.isFinite(value)) &&
          rect.x1 > rect.x0 &&
          rect.y1 > rect.y0,
      )
    : undefined;
  const annotation: Annotation = {
    id: newId('ann'),
    bookId: input.bookId,
    type: input.type,
    locator: input.locator,
    quote: input.quote?.trim() || undefined,
    note: input.note?.trim() || undefined,
    color: input.color,
    chapter: input.chapter?.trim() || undefined,
    percentage: input.percentage != null ? roundReadingPercentage(input.percentage) : undefined,
    page,
    rects: rects && rects.length > 0 ? rects : undefined,
    createdAt: now,
    updatedAt: now,
  };
  await annotationsRepository.save(annotation);
  return annotation;
}

export async function updateAnnotation(
  annotation: Annotation,
  patch: Partial<Pick<Annotation, 'note' | 'chapter' | 'percentage' | 'color'>>,
): Promise<Annotation> {
  const updated: Annotation = {
    ...annotation,
    ...patch,
    note: patch.note !== undefined ? patch.note.trim() || undefined : annotation.note,
    updatedAt: nowIso(),
  };
  await annotationsRepository.save(updated);
  return updated;
}

export async function deleteAnnotation(annotationId: string): Promise<void> {
  await annotationsRepository.remove(annotationId);
}

/** Quita un libro de la biblioteca junto con su archivo, su progreso y sus anotaciones. */
export async function removeBook(bookId: string): Promise<void> {
  const [collections, annotations, book] = await Promise.all([
    collectionsRepository.getAll(),
    annotationsRepository.getAll(),
    booksRepository.get(bookId),
  ]);
  const touched = collections.filter((collection) => collection.bookIds.includes(bookId));
  for (const collection of touched) {
    await collectionsRepository.save({
      ...collection,
      bookIds: collection.bookIds.filter((id) => id !== bookId),
      updatedAt: nowIso(),
    });
  }
  for (const annotation of annotations.filter((item) => item.bookId === bookId)) {
    await annotationsRepository.remove(annotation.id);
  }
  if (book?.fileRef) {
    await filesRepository.remove(book.fileRef);
  }
  await progressRepository.remove(bookId);
  await booksRepository.remove(bookId);
}

/** Añade la biblioteca de demostración (marcada como `isDemo`). */
export async function loadDemoLibrary(now: Date = new Date()): Promise<LibrarySnapshot> {
  const demo = buildDemoLibrary(now);
  await ensureLocalSource();
  await authorsRepository.saveMany(demo.authors);
  await tagsRepository.saveMany(demo.tags);
  await booksRepository.saveMany(demo.books);
  await collectionsRepository.saveMany(demo.collections);
  await progressRepository.saveMany(demo.progress);
  return loadLibrarySnapshot();
}

/** Retira solo los registros de demostración; conserva el resto de la biblioteca. */
export async function removeDemoLibrary(): Promise<LibrarySnapshot> {
  const snapshot = await loadLibrarySnapshot();
  const isDemoId = (id: string) => id.startsWith(DEMO_ID_PREFIX);
  const demoBookIds = new Set(
    snapshot.books.filter((item) => item.isDemo || isDemoId(item.id)).map((item) => item.id),
  );

  for (const book of snapshot.books.filter((item) => item.isDemo || isDemoId(item.id))) {
    await progressRepository.remove(book.id);
    await booksRepository.remove(book.id);
  }
  for (const annotation of snapshot.annotations.filter((item) => demoBookIds.has(item.bookId))) {
    await annotationsRepository.remove(annotation.id);
  }
  for (const author of snapshot.authors.filter((item) => item.isDemo || isDemoId(item.id))) {
    await authorsRepository.remove(author.id);
  }
  for (const tag of snapshot.tags.filter((item) => item.isDemo || isDemoId(item.id))) {
    await tagsRepository.remove(tag.id);
  }
  for (const collection of snapshot.collections.filter((item) => item.isDemo || isDemoId(item.id))) {
    await collectionsRepository.remove(collection.id);
  }
  return loadLibrarySnapshot();
}

/** Borra todos los datos locales (biblioteca, progreso, ajustes) y recrea la fuente local. */
export async function clearEverything(): Promise<LibrarySnapshot> {
  await clearLibraryData();
  await ensureLocalSource();
  return loadLibrarySnapshot();
}
