import type {
  Annotation,
  Author,
  Book,
  BookFile,
  BookRating,
  Collection,
  CoverFile,
  DiaryEntry,
  Edition,
  ExternalId,
  FieldSource,
  GlossaryEntry,
  LibrarySource,
  MetadataJob,
  ProviderCacheEntry,
  Quote,
  QuoteCandidate,
  ReadingProgress,
  Series,
  Tag,
  Translation,
  TranslationBlock,
  TranslationSegment,
  UserProfile,
  Work,
  WorkSeries,
} from '@/models';
import { DEFAULT_PROFILE_ID, progressKey, ratingKey } from '@/models';
import { getActiveProfileId } from '@/profiles/activeProfile';
import {
  STORES,
  clearAllData,
  clearStore,
  deleteDatabase,
  getAll,
  getAllByIndex,
  getOne,
  putMany,
  putOne,
  removeOne,
} from './db';
import type { StoreName } from './db';

/** Repositorio genérico sobre una tabla de IndexedDB (clave primaria `id`). */
function createRepository<T extends { id: string }>(storeName: StoreName) {
  return {
    getAll: () => getAll<T>(storeName),
    get: (id: string) => getOne<T>(storeName, id),
    save: (value: T) => putOne(storeName, value),
    saveMany: (values: T[]) => putMany(storeName, values),
    remove: (id: string) => removeOne(storeName, id),
    clear: () => clearStore(storeName),
  };
}

export const booksRepository = createRepository<Book>(STORES.books);
export const filesRepository = createRepository<BookFile>(STORES.files);
export const authorsRepository = createRepository<Author>(STORES.authors);
export const collectionsRepository = createRepository<Collection>(STORES.collections);
export const tagsRepository = createRepository<Tag>(STORES.tags);
export const sourcesRepository = createRepository<LibrarySource>(STORES.sources);
export const annotationsRepository = {
  ...createRepository<Annotation>(STORES.annotations),
  getByProfile: (profileId: string) => getAllByIndex<Annotation>(STORES.annotations, 'profileId', profileId),
  getByBook: (bookId: string) => getAllByIndex<Annotation>(STORES.annotations, 'bookId', bookId),
};
export const translationsRepository = createRepository<Translation>(STORES.translations);
/** Traducciones breves (fragmentos y párrafos) guardadas desde el lector. */
export const translationSegmentsRepository = {
  ...createRepository<TranslationSegment>(STORES.translationSegments),
  getByBook: (bookId: string) => getAllByIndex<TranslationSegment>(STORES.translationSegments, 'bookId', bookId),
};
/** Bloques de los trabajos de traducción de libro completo (Fase 12). */
export const translationBlocksRepository = {
  ...createRepository<TranslationBlock>(STORES.translationBlocks),
  getByJob: (jobId: string) => getAllByIndex<TranslationBlock>(STORES.translationBlocks, 'jobId', jobId),
  /** Borra todos los bloques de un trabajo. */
  removeByJob: async (jobId: string): Promise<void> => {
    const blocks = await getAllByIndex<TranslationBlock>(STORES.translationBlocks, 'jobId', jobId);
    for (const block of blocks) await removeOne(STORES.translationBlocks, block.id);
  },
};
/** Glosario global: términos original → traducción preferida. */
export const glossaryRepository = createRepository<GlossaryEntry>(STORES.glossary);
/** Entradas del diario personal (versión 7). */
export const diaryRepository = {
  ...createRepository<DiaryEntry>(STORES.diaryEntries),
  getByProfile: (profileId: string) => getAllByIndex<DiaryEntry>(STORES.diaryEntries, 'profileId', profileId),
};

// ---- Metadatos, series y portadas (versión 6) ----
export const worksRepository = createRepository<Work>(STORES.works);
export const editionsRepository = {
  ...createRepository<Edition>(STORES.editions),
  getByWork: (workId: string) => getAllByIndex<Edition>(STORES.editions, 'workId', workId),
  getByIsbn: (isbn: string) => getAllByIndex<Edition>(STORES.editions, 'isbn', isbn),
};
export const seriesRepository = {
  ...createRepository<Series>(STORES.series),
  getByNormalizedName: (normalizedName: string) => getAllByIndex<Series>(STORES.series, 'normalizedName', normalizedName),
};
/** Relación obra ↔ serie: clave compuesta [workId, seriesId]. */
export const workSeriesRepository = {
  getAll: () => getAll<WorkSeries>(STORES.workSeries),
  get: (workId: string, seriesId: string) => getOne<WorkSeries>(STORES.workSeries, [workId, seriesId]),
  getByWork: (workId: string) => getAllByIndex<WorkSeries>(STORES.workSeries, 'workId', workId),
  getBySeries: (seriesId: string) => getAllByIndex<WorkSeries>(STORES.workSeries, 'seriesId', seriesId),
  save: (value: WorkSeries) => putOne(STORES.workSeries, value),
  saveMany: (values: WorkSeries[]) => putMany(STORES.workSeries, values),
  remove: (workId: string, seriesId: string) => removeOne(STORES.workSeries, [workId, seriesId]),
  clear: () => clearStore(STORES.workSeries),
};
export const coverFilesRepository = createRepository<CoverFile>(STORES.coverFiles);
export const externalIdsRepository = {
  ...createRepository<ExternalId>(STORES.externalIds),
  getByBook: (bookId: string) => getAllByIndex<ExternalId>(STORES.externalIds, 'bookId', bookId),
};
export const fieldSourcesRepository = {
  ...createRepository<FieldSource>(STORES.fieldSources),
  getByBook: (bookId: string) => getAllByIndex<FieldSource>(STORES.fieldSources, 'bookId', bookId),
};
export const metadataJobsRepository = {
  ...createRepository<MetadataJob>(STORES.metadataJobs),
  getByBook: (bookId: string) => getAllByIndex<MetadataJob>(STORES.metadataJobs, 'bookId', bookId),
  getByStatus: (status: MetadataJob['status']) => getAllByIndex<MetadataJob>(STORES.metadataJobs, 'status', status),
};
export const providerCacheRepository = {
  get: (id: string) => getOne<ProviderCacheEntry>(STORES.providerCache, id),
  save: (entry: ProviderCacheEntry) => putOne(STORES.providerCache, entry),
  remove: (id: string) => removeOne(STORES.providerCache, id),
  getAll: () => getAll<ProviderCacheEntry>(STORES.providerCache),
  clear: () => clearStore(STORES.providerCache),
};

/** Completa la clave compuesta y el perfil de un registro de progreso. */
function withProgressIdentity(value: ReadingProgress, fallbackProfileId?: string): ReadingProgress {
  const profileId = value.profileId || fallbackProfileId || DEFAULT_PROFILE_ID;
  return { ...value, profileId, id: progressKey(profileId, value.bookId) };
}

/**
 * El progreso guarda un registro por perfil y libro, con clave `${profileId}:${bookId}`.
 * Si no se indica perfil, se usa el perfil activo en el dispositivo.
 */
export const progressRepository = {
  getAll: () => getAll<ReadingProgress>(STORES.progress),
  getByProfile: (profileId: string) => getAllByIndex<ReadingProgress>(STORES.progress, 'profileId', profileId),
  getByBook: (bookId: string) => getAllByIndex<ReadingProgress>(STORES.progress, 'bookId', bookId),
  get: (bookId: string, profileId: string = getActiveProfileId()) =>
    getOne<ReadingProgress>(STORES.progress, progressKey(profileId, bookId)),
  save: (value: ReadingProgress, profileId?: string) =>
    putOne(STORES.progress, withProgressIdentity(value, profileId)),
  saveMany: (values: ReadingProgress[], profileId?: string) =>
    putMany(
      STORES.progress,
      values.map((value) => withProgressIdentity(value, profileId)),
    ),
  remove: (bookId: string, profileId: string = getActiveProfileId()) =>
    removeOne(STORES.progress, progressKey(profileId, bookId)),
  /** Borra el progreso de un libro en todos los perfiles. */
  removeByBook: async (bookId: string): Promise<void> => {
    for (const row of await getAllByIndex<ReadingProgress>(STORES.progress, 'bookId', bookId)) {
      await removeOne(STORES.progress, row.id ?? progressKey(row.profileId ?? DEFAULT_PROFILE_ID, row.bookId));
    }
  },
  /** Borra todo el progreso de un perfil. */
  removeByProfile: async (profileId: string): Promise<void> => {
    for (const row of await getAllByIndex<ReadingProgress>(STORES.progress, 'profileId', profileId)) {
      await removeOne(STORES.progress, row.id ?? progressKey(profileId, row.bookId));
    }
  },
  clear: () => clearStore(STORES.progress),
};

// ---- Perfiles, citas y valoraciones (versión 8) ----
/** Perfiles de usuario del dispositivo. */
export const profilesRepository = createRepository<UserProfile>(STORES.profiles);

/** Citas guardadas por los usuarios. */
export const quotesRepository = {
  ...createRepository<Quote>(STORES.quotes),
  getByProfile: (profileId: string) => getAllByIndex<Quote>(STORES.quotes, 'profileId', profileId),
  getByBook: (bookId: string) => getAllByIndex<Quote>(STORES.quotes, 'bookId', bookId),
};

/** Frases candidatas extraídas del texto de cada libro (clave = id del libro). */
export const quoteCandidatesRepository = createRepository<QuoteCandidate>(STORES.quoteCandidates);

/** Valoraciones con estrellas: una por perfil y libro (clave `${profileId}:${bookId}`). */
export const ratingsRepository = {
  getAll: () => getAll<BookRating>(STORES.ratings),
  getByProfile: (profileId: string) => getAllByIndex<BookRating>(STORES.ratings, 'profileId', profileId),
  getByBook: (bookId: string) => getAllByIndex<BookRating>(STORES.ratings, 'bookId', bookId),
  get: (profileId: string, bookId: string) => getOne<BookRating>(STORES.ratings, ratingKey(profileId, bookId)),
  save: (value: BookRating) => putOne(STORES.ratings, value),
  saveMany: (values: BookRating[]) => putMany(STORES.ratings, values),
  remove: (profileId: string, bookId: string) => removeOne(STORES.ratings, ratingKey(profileId, bookId)),
  clear: () => clearStore(STORES.ratings),
};

/** Instantánea completa de la biblioteca local, cargada en paralelo. */
export interface LibrarySnapshot {
  books: Book[];
  authors: Author[];
  collections: Collection[];
  tags: Tag[];
  sources: LibrarySource[];
  progress: ReadingProgress[];
  annotations: Annotation[];
  translations: Translation[];
  translationSegments: TranslationSegment[];
  glossary: GlossaryEntry[];
  series: Series[];
  workSeries: WorkSeries[];
  fieldSources: FieldSource[];
  /** Citas guardadas del perfil. */
  quotes: Quote[];
  /** Valoraciones del perfil. */
  ratings: BookRating[];
}

/**
 * Instantánea de la biblioteca para un perfil: los libros, etiquetas,
 * colecciones, series y traducciones son compartidos; el progreso y las
 * anotaciones son los de ese perfil.
 */
export async function loadLibrarySnapshot(profileId: string = getActiveProfileId()): Promise<LibrarySnapshot> {
  const [
    books,
    authors,
    collections,
    tags,
    sources,
    progress,
    annotations,
    translations,
    translationSegments,
    glossary,
    series,
    workSeries,
    fieldSources,
    quotes,
    ratings,
  ] = await Promise.all([
      booksRepository.getAll(),
      authorsRepository.getAll(),
      collectionsRepository.getAll(),
      tagsRepository.getAll(),
      sourcesRepository.getAll(),
      progressRepository.getAll(),
      annotationsRepository.getAll(),
      translationsRepository.getAll(),
      translationSegmentsRepository.getAll(),
      glossaryRepository.getAll(),
      seriesRepository.getAll(),
      workSeriesRepository.getAll(),
      fieldSourcesRepository.getAll(),
      quotesRepository.getAll(),
      ratingsRepository.getAll(),
    ]);
  const belongsToProfile = (value: { profileId?: string }) => (value.profileId || DEFAULT_PROFILE_ID) === profileId;
  return {
    books,
    authors,
    collections,
    tags,
    sources,
    progress: progress.filter(belongsToProfile),
    annotations: annotations.filter(belongsToProfile),
    translations,
    translationSegments,
    glossary,
    series,
    workSeries,
    fieldSources,
    quotes: quotes.filter(belongsToProfile),
    ratings: ratings.filter(belongsToProfile),
  };
}

/** Borra todos los registros de datos (incluida la configuración). */
export async function clearLibraryData(): Promise<void> {
  await clearAllData();
}

/** Elimina por completo la base de datos local. */
export async function resetLocalDatabase(): Promise<void> {
  await deleteDatabase();
}
