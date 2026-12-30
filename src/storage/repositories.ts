import type {
  Annotation,
  Author,
  Book,
  BookFile,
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
  ReadingProgress,
  Series,
  Tag,
  Translation,
  TranslationBlock,
  TranslationSegment,
  Work,
  WorkSeries,
} from '@/models';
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
export const annotationsRepository = createRepository<Annotation>(STORES.annotations);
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
export const diaryRepository = createRepository<DiaryEntry>(STORES.diaryEntries);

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

/** El progreso usa `bookId` como clave primaria (un registro por libro). */
export const progressRepository = {
  getAll: () => getAll<ReadingProgress>(STORES.progress),
  get: (bookId: string) => getOne<ReadingProgress>(STORES.progress, bookId),
  save: (value: ReadingProgress) => putOne(STORES.progress, value),
  saveMany: (values: ReadingProgress[]) => putMany(STORES.progress, values),
  remove: (bookId: string) => removeOne(STORES.progress, bookId),
  clear: () => clearStore(STORES.progress),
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
}

export async function loadLibrarySnapshot(): Promise<LibrarySnapshot> {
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
    ]);
  return {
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
