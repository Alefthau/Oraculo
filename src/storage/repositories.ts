import type {
  Annotation,
  Author,
  Book,
  BookFile,
  Collection,
  GlossaryEntry,
  LibrarySource,
  ReadingProgress,
  Tag,
  Translation,
  TranslationBlock,
  TranslationSegment,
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
}

export async function loadLibrarySnapshot(): Promise<LibrarySnapshot> {
  const [books, authors, collections, tags, sources, progress, annotations, translations, translationSegments, glossary] =
    await Promise.all([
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
    ]);
  return { books, authors, collections, tags, sources, progress, annotations, translations, translationSegments, glossary };
}

/** Borra todos los registros de datos (incluida la configuración). */
export async function clearLibraryData(): Promise<void> {
  await clearAllData();
}

/** Elimina por completo la base de datos local. */
export async function resetLocalDatabase(): Promise<void> {
  await deleteDatabase();
}
