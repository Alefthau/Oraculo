/**
 * Servicio de biblioteca: operaciones de escritura sobre los repositorios.
 * Las pantallas no llaman a IndexedDB directamente; pasan por aquí (o por el
 * LibraryContext, que envuelve estas funciones).
 */
import {
  type Annotation,
  clampPercentage,
  type Book,
  type BookRating,
  type Collection,
  type GlossaryEntry,
  type LibrarySource,
  type Quote,
  type QuoteCandidate,
  type QuotePhrase,
  type QuoteSource,
  type ReadingProgress,
  type ReadingStatus,
  type Tag,
  type TranslationSegment,
  QUOTE_TEXT_MAX,
  normalizeRating,
  progressKey,
  ratingKey,
} from '@/models';
import { getActiveProfileId, resetActiveProfile } from '@/profiles/activeProfile';
import { ensureDefaultProfile } from '@/services/profiles/profileService';
import {
  annotationsRepository,
  authorsRepository,
  booksRepository,
  collectionsRepository,
  externalIdsRepository,
  fieldSourcesRepository,
  filesRepository,
  glossaryRepository,
  loadLibrarySnapshot,
  metadataJobsRepository,
  progressRepository,
  quoteCandidatesRepository,
  quotesRepository,
  ratingsRepository,
  sourcesRepository,
  tagsRepository,
  translationBlocksRepository,
  translationSegmentsRepository,
  translationsRepository,
  workSeriesRepository,
  worksRepository,
  type LibrarySnapshot,
} from '@/storage/repositories';
import {
  glossaryKey,
  mergeGlossaryDrafts,
  normalizeGlossaryDraft,
  parseGlossaryText,
  type GlossaryDraft,
} from '@/services/translations/glossary';
import { removeBookTranslations } from '@/services/translations/translationService';
import { clearLibraryData } from '@/storage/repositories';
import { buildDemoLibrary, DEMO_ID_PREFIX } from '@/library/demo/demoLibrary';
import { cleanTagName, findTagByName, tagKey } from '@/services/library/tags';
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

/** Carga la biblioteca completa del perfil activo (crea la fuente local si aún no existe). */
export async function fetchLibrary(profileId: string = getActiveProfileId()): Promise<LibrarySnapshot> {
  await ensureLocalSource();
  return loadLibrarySnapshot(profileId);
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
  const profileId = progress?.profileId || getActiveProfileId();
  const base: ReadingProgress = progress ?? { bookId: book.id, profileId, percentage: 0, lastOpenedAt: now };
  const nextProgress: ReadingProgress = {
    ...base,
    id: progressKey(profileId, book.id),
    profileId,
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
  const profileId = previous?.profileId || getActiveProfileId();
  const progress: ReadingProgress = {
    id: progressKey(profileId, book.id),
    bookId: book.id,
    profileId,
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
    profileId: getActiveProfileId(),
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
  const [collections, annotations, book, jobs] = await Promise.all([
    collectionsRepository.getAll(),
    annotationsRepository.getAll(),
    booksRepository.get(bookId),
    translationsRepository.getAll(),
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
  // Las traducciones breves guardadas del libro se borran con él.
  await removeBookTranslations(bookId);
  // Los trabajos de libro completo del libro (o que lo produjeron) también:
  // sus bloques y su trabajo en cola no deben quedar huérfanos.
  for (const job of jobs.filter((item) => item.originalBookId === bookId || item.outputBookId === bookId)) {
    await translationBlocksRepository.removeByJob(job.id);
    await translationsRepository.remove(job.id);
  }
  if (book?.fileRef) {
    await filesRepository.remove(book.fileRef);
  }
  // Los libros convertidos (TXT, Markdown, FB2, DOCX, RTF) tienen además un
  // EPUB interno enlazado desde la ficha; se borra con el original.
  const convertedFileRef = book?.metadata?.convertedFileRef;
  if (convertedFileRef && convertedFileRef !== book?.fileRef) {
    await filesRepository.remove(convertedFileRef);
  }
  // El progreso, las citas y las valoraciones de todos los perfiles se van con el libro.
  await progressRepository.removeByBook(bookId);
  for (const quote of await quotesRepository.getByBook(bookId)) await quotesRepository.remove(quote.id);
  for (const rating of await ratingsRepository.getByBook(bookId)) await ratingsRepository.remove(rating.profileId, rating.bookId);
  await quoteCandidatesRepository.remove(bookId);
  // Metadatos (v6): la procedencia de campos, los identificadores externos,
  // los trabajos en cola y el vínculo con la serie del libro se van con él.
  for (const source of await fieldSourcesRepository.getByBook(bookId)) await fieldSourcesRepository.remove(source.id);
  for (const external of await externalIdsRepository.getByBook(bookId)) await externalIdsRepository.remove(external.id);
  for (const job of await metadataJobsRepository.getByBook(bookId)) await metadataJobsRepository.remove(job.id);
  if (book?.workId) {
    const others = (await booksRepository.getAll()).filter((item) => item.id !== bookId && item.workId === book.workId);
    if (others.length === 0) {
      const links = await workSeriesRepository.getByWork(book.workId);
      for (const link of links) {
        if (!link.bookId || link.bookId === bookId) await workSeriesRepository.remove(link.workId, link.seriesId);
      }
    }
    if (book.workId.startsWith('local:')) await worksRepository.remove(book.workId);
  }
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
  await progressRepository.saveMany(demo.progress, getActiveProfileId());
  return loadLibrarySnapshot(getActiveProfileId());
}

/** Retira solo los registros de demostración; conserva el resto de la biblioteca. */
export async function removeDemoLibrary(): Promise<LibrarySnapshot> {
  const snapshot = await loadLibrarySnapshot();
  const isDemoId = (id: string) => id.startsWith(DEMO_ID_PREFIX);
  const demoBookIds = new Set(
    snapshot.books.filter((item) => item.isDemo || isDemoId(item.id)).map((item) => item.id),
  );

  for (const book of snapshot.books.filter((item) => item.isDemo || isDemoId(item.id))) {
    await progressRepository.removeByBook(book.id);
    for (const quote of await quotesRepository.getByBook(book.id)) await quotesRepository.remove(quote.id);
    for (const rating of await ratingsRepository.getByBook(book.id)) await ratingsRepository.remove(rating.profileId, rating.bookId);
    await quoteCandidatesRepository.remove(book.id);
    await booksRepository.remove(book.id);
  }
  for (const annotation of snapshot.annotations.filter((item) => demoBookIds.has(item.bookId))) {
    await annotationsRepository.remove(annotation.id);
  }
  for (const segment of snapshot.translationSegments.filter((item) => demoBookIds.has(item.bookId))) {
    await translationSegmentsRepository.remove(segment.id);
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

/** Borra todos los datos locales (biblioteca, perfiles, progreso, ajustes) y recrea la fuente local y el perfil por defecto. */
export async function clearEverything(): Promise<LibrarySnapshot> {
  await clearLibraryData();
  resetActiveProfile();
  await ensureDefaultProfile();
  await ensureLocalSource();
  return loadLibrarySnapshot(getActiveProfileId());
}

// ----------------------------------------------------- citas y valoraciones ---
/** Limpia el texto de una cita: espacios simples y longitud máxima. */
export function cleanQuoteText(raw: string): string {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, QUOTE_TEXT_MAX);
}

export interface QuoteInput {
  bookId: string;
  text: string;
  source?: QuoteSource;
  locator?: string;
  chapter?: string;
  percentage?: number;
  page?: number;
}

/** Guarda una cita del libro para un perfil (por defecto, el activo). No duplica el mismo texto. */
export async function createQuote(input: QuoteInput, profileId: string = getActiveProfileId()): Promise<Quote> {
  const text = cleanQuoteText(input.text);
  if (!text) throw new Error('La cita no puede estar vacía.');
  const existing = (await quotesRepository.getByProfile(profileId)).find(
    (quote) => quote.bookId === input.bookId && quote.text === text,
  );
  if (existing) return existing;
  const now = nowIso();
  const quote: Quote = {
    id: newId('quote'),
    bookId: input.bookId,
    profileId,
    text,
    source: input.source ?? 'manual',
    createdAt: now,
  };
  if (input.locator) quote.locator = input.locator;
  if (input.chapter?.trim()) quote.chapter = input.chapter.trim();
  if (input.percentage != null) quote.percentage = roundReadingPercentage(input.percentage);
  if (input.page != null && Number.isFinite(input.page) && input.page > 0) quote.page = Math.round(input.page);
  await quotesRepository.save(quote);
  return quote;
}

/** Edita el texto de una cita guardada. */
export async function updateQuote(quote: Quote, text: string): Promise<Quote> {
  const clean = cleanQuoteText(text);
  if (!clean) throw new Error('La cita no puede estar vacía.');
  const updated: Quote = { ...quote, text: clean, updatedAt: nowIso() };
  await quotesRepository.save(updated);
  return updated;
}

export async function deleteQuote(quoteId: string): Promise<void> {
  await quotesRepository.remove(quoteId);
}

/** Guarda la valoración (1–5 estrellas) de un libro para un perfil. */
export async function saveBookRating(
  bookId: string,
  rating: number,
  profileId: string = getActiveProfileId(),
): Promise<BookRating> {
  const value = normalizeRating(rating);
  if (value == null) throw new Error('La valoración debe estar entre 1 y 5 estrellas.');
  const now = nowIso();
  const existing = await ratingsRepository.get(profileId, bookId);
  const record: BookRating = {
    id: ratingKey(profileId, bookId),
    bookId,
    profileId,
    rating: value,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await ratingsRepository.save(record);
  return record;
}

/** Quita la valoración de un libro para un perfil. */
export async function removeBookRating(bookId: string, profileId: string = getActiveProfileId()): Promise<void> {
  await ratingsRepository.remove(profileId, bookId);
}

/** Fija o quita (null) la valoración de un libro para el perfil indicado. */
export async function setBookRating(
  bookId: string,
  rating: number | null,
  profileId: string = getActiveProfileId(),
): Promise<BookRating | null> {
  if (rating == null) {
    await removeBookRating(bookId, profileId);
    return null;
  }
  return saveBookRating(bookId, rating, profileId);
}

/** Guarda en caché las frases candidatas extraídas del texto de un libro. */
export async function saveQuoteCandidates(bookId: string, phrases: QuotePhrase[]): Promise<QuoteCandidate> {
  const record: QuoteCandidate = {
    id: bookId,
    bookId,
    phrases: phrases.filter((phrase) => phrase.text.trim()).slice(0, 60),
    createdAt: nowIso(),
  };
  await quoteCandidatesRepository.save(record);
  return record;
}

export function getQuoteCandidates(bookId: string): Promise<QuoteCandidate | undefined> {
  return quoteCandidatesRepository.get(bookId);
}

// ------------------------------------------------------------- glosario ---
export interface GlossaryInput {
  source: string;
  target: string;
  note?: string;
}
function nowIso2(): string {
  return new Date().toISOString();
}
/**
 * Añade o actualiza una entrada del glosario. Si ya existe el mismo término
 * original (sin distinguir mayúsculas ni tildes), se actualiza esa entrada.
 */
export async function saveGlossaryEntry(input: GlossaryInput): Promise<GlossaryEntry> {
  const draft = normalizeGlossaryDraft(input);
  if (!draft) throw new Error('El término original y su traducción son obligatorios.');
  const current = await glossaryRepository.getAll();
  const key = glossaryKey(draft.source);
  const existing = current.find((entry) => glossaryKey(entry.source) === key);
  const timestamp = nowIso2();
  const entry: GlossaryEntry = existing
    ? { ...existing, ...draft, note: draft.note, updatedAt: timestamp }
    : { id: newId('glo'), ...draft, createdAt: timestamp, updatedAt: timestamp };
  if (existing && !draft.note) delete entry.note;
  await glossaryRepository.save(entry);
  return entry;
}
export async function deleteGlossaryEntry(entryId: string): Promise<void> {
  await glossaryRepository.remove(entryId);
}
/**
 * Importa entradas de glosario (JSON, CSV o texto ya parseado). Con `replace`
 * se sustituye el glosario actual; con `merge` se añaden o actualizan las
 * entradas cuyo término original coincide.
 */
export async function importGlossaryEntries(
  incoming: GlossaryDraft[],
  mode: 'merge' | 'replace' = 'merge',
): Promise<GlossaryEntry[]> {
  const current = await glossaryRepository.getAll();
  const merged = mergeGlossaryDrafts(current, incoming, mode);
  const keepIds = new Set(merged.map((entry) => entry.existingId).filter(Boolean) as string[]);
  if (mode === 'replace') {
    for (const entry of current) {
      if (!keepIds.has(entry.id)) await glossaryRepository.remove(entry.id);
    }
  }
  const timestamp = nowIso2();
  const saved: GlossaryEntry[] = [];
  for (const item of merged) {
    const existing = item.existingId ? current.find((entry) => entry.id === item.existingId) : undefined;
    const entry: GlossaryEntry = existing
      ? { ...existing, source: item.source, target: item.target, note: item.note, updatedAt: timestamp }
      : {
          id: newId('glo'),
          source: item.source,
          target: item.target,
          note: item.note,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
    if (!entry.note) delete entry.note;
    await glossaryRepository.save(entry);
    saved.push(entry);
  }
  return saved;
}
/**
 * Migra el texto del glosario antiguo (preferencias, «original = traducción»)
 * al glosario estructurado si este aún está vacío. No borra las preferencias.
 */
export async function migrateLegacyGlossary(legacyText: string): Promise<GlossaryEntry[] | null> {
  const text = String(legacyText ?? '').trim();
  if (!text) return null;
  const current = await glossaryRepository.getAll();
  if (current.length > 0) return null;
  const drafts = parseGlossaryText(text);
  if (drafts.length === 0) return null;
  return importGlossaryEntries(drafts, 'merge');
}
// --------------------------------------------------- traducciones breves ---
export async function saveTranslationSegment(segment: TranslationSegment): Promise<TranslationSegment> {
  await translationSegmentsRepository.save(segment);
  return segment;
}
export async function deleteTranslationSegment(segmentId: string): Promise<void> {
  await translationSegmentsRepository.remove(segmentId);
}
export async function deleteBookTranslations(bookId: string): Promise<void> {
  await removeBookTranslations(bookId);
}

// -------------------------------------------------------------- etiquetas ---
export interface AssignTagResult {
  book: Book;
  tag: Tag;
  /** true si la etiqueta se ha creado ahora (no existía). */
  created: boolean;
  /** true si el libro ya la tenía y no se ha tocado. */
  duplicate: boolean;
}

/**
 * Añade una etiqueta a un libro. Si ya existe una etiqueta con el mismo nombre
 * normalizado (sin mayúsculas ni acentos) se reutiliza; si no, se crea. Nunca
 * duplica la asignación en el libro.
 */
export async function assignTagToBook(book: Book, rawName: string): Promise<AssignTagResult> {
  const name = cleanTagName(rawName);
  if (!name || !tagKey(name)) throw new Error('La etiqueta necesita un nombre.');
  const tags = await tagsRepository.getAll();
  let tag = findTagByName(tags, name);
  let created = false;
  if (!tag) {
    tag = { id: newId('tag'), name };
    await tagsRepository.save(tag);
    created = true;
  }
  const current = book.tagIds ?? [];
  if (current.includes(tag.id)) return { book, tag, created, duplicate: true };
  const updated: Book = { ...book, tagIds: [...current, tag.id], updatedAt: nowIso() };
  await booksRepository.save(updated);
  return { book: updated, tag, created, duplicate: false };
}

/** Quita una etiqueta de un libro (la etiqueta sigue existiendo en el catálogo). */
export async function removeTagFromBook(book: Book, tagId: string): Promise<Book> {
  const current = book.tagIds ?? [];
  if (!current.includes(tagId)) return book;
  const updated: Book = { ...book, tagIds: current.filter((id) => id !== tagId), updatedAt: nowIso() };
  await booksRepository.save(updated);
  return updated;
}

/** Renombra una etiqueta del catálogo; rechaza nombres que choquen con otra. */
export async function renameTag(tag: Tag, rawName: string): Promise<Tag> {
  const name = cleanTagName(rawName);
  if (!name || !tagKey(name)) throw new Error('La etiqueta necesita un nombre.');
  const tags = await tagsRepository.getAll();
  const clash = findTagByName(tags, name);
  if (clash && clash.id !== tag.id) throw new Error(`Ya existe una etiqueta llamada «${clash.name}».`);
  const updated: Tag = { ...tag, name };
  await tagsRepository.save(updated);
  return updated;
}

/** Elimina una etiqueta del catálogo y la quita de todos los libros. */
export async function deleteTag(tagId: string): Promise<void> {
  const books = await booksRepository.getAll();
  for (const book of books) {
    if ((book.tagIds ?? []).includes(tagId)) {
      await booksRepository.save({ ...book, tagIds: book.tagIds.filter((id) => id !== tagId), updatedAt: nowIso() });
    }
  }
  await tagsRepository.remove(tagId);
}
