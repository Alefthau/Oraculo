import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type {
  Annotation,
  Author,
  Book,
  Collection,
  LibrarySource,
  LoadStatus,
  ReadingProgress,
  ReadingStatus,
  Tag,
  Translation,
} from '@/models';
import { StorageError } from '@/storage/db';
import * as libraryService from '@/services/library/libraryService';

export interface LibraryContextValue {
  status: LoadStatus;
  error: string | null;
  books: Book[];
  authors: Author[];
  collections: Collection[];
  tags: Tag[];
  sources: LibrarySource[];
  progress: ReadingProgress[];
  annotations: Annotation[];
  translations: Translation[];
  authorsById: Record<string, Author>;
  tagsById: Record<string, Tag>;
  progressByBookId: Record<string, ReadingProgress | undefined>;
  reload: () => Promise<void>;
  toggleFavorite: (bookId: string) => Promise<boolean>;
  setReadingStatus: (bookId: string, status: ReadingStatus) => Promise<void>;
  addToCollection: (collectionId: string, bookId: string) => Promise<void>;
  removeFromCollection: (collectionId: string, bookId: string) => Promise<void>;
  createCollection: (input: { name: string; description?: string }) => Promise<Collection>;
  renameCollection: (collectionId: string, name: string) => Promise<void>;
  deleteCollection: (collectionId: string) => Promise<void>;
  removeBook: (bookId: string) => Promise<void>;
  loadDemo: () => Promise<void>;
  removeDemo: () => Promise<void>;
  clearAll: () => Promise<void>;
}

const LibraryContext = createContext<LibraryContextValue | null>(null);

function describeError(error: unknown): string {
  if (error instanceof StorageError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'No se pudo acceder a la biblioteca local.';
}

export function LibraryProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<LoadStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [authors, setAuthors] = useState<Author[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [sources, setSources] = useState<LibrarySource[]>([]);
  const [progress, setProgress] = useState<ReadingProgress[]>([]);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [translations, setTranslations] = useState<Translation[]>([]);

  const applySnapshot = useCallback((snapshot: Awaited<ReturnType<typeof libraryService.fetchLibrary>>) => {
    setBooks(snapshot.books);
    setAuthors(snapshot.authors);
    setCollections(snapshot.collections);
    setTags(snapshot.tags);
    setSources(snapshot.sources);
    setProgress(snapshot.progress);
    setAnnotations(snapshot.annotations);
    setTranslations(snapshot.translations);
  }, []);

  const reload = useCallback(async () => {
    setStatus('loading');
    setError(null);
    try {
      const snapshot = await libraryService.fetchLibrary();
      applySnapshot(snapshot);
      setStatus('ready');
    } catch (cause) {
      setError(describeError(cause));
      setStatus('error');
    }
  }, [applySnapshot]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const authorsById = useMemo(() => Object.fromEntries(authors.map((a) => [a.id, a])) as Record<string, Author>, [authors]);
  const tagsById = useMemo(() => Object.fromEntries(tags.map((t) => [t.id, t])) as Record<string, Tag>, [tags]);
  const progressByBookId = useMemo(
    () => Object.fromEntries(progress.map((p) => [p.bookId, p])) as Record<string, ReadingProgress | undefined>,
    [progress],
  );

  const requireBook = useCallback(
    (bookId: string): Book => {
      const book = books.find((item) => item.id === bookId);
      if (!book) throw new Error('El libro ya no está en tu biblioteca.');
      return book;
    },
    [books],
  );

  const toggleFavorite = useCallback(
    async (bookId: string) => {
      const updated = await libraryService.toggleFavorite(requireBook(bookId));
      setBooks((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      return updated.favorite;
    },
    [requireBook],
  );

  const setReadingStatus = useCallback(
    async (bookId: string, nextStatus: ReadingStatus) => {
      const book = requireBook(bookId);
      const { book: updatedBook, progress: updatedProgress } = await libraryService.setReadingStatus(
        book,
        progressByBookId[bookId],
        nextStatus,
      );
      setBooks((prev) => prev.map((item) => (item.id === updatedBook.id ? updatedBook : item)));
      setProgress((prev) => [...prev.filter((item) => item.bookId !== updatedProgress.bookId), updatedProgress]);
    },
    [requireBook, progressByBookId],
  );

  const addToCollection = useCallback(
    async (collectionId: string, bookId: string) => {
      const collection = collections.find((item) => item.id === collectionId);
      if (!collection) throw new Error('La colección ya no existe.');
      const updated = await libraryService.addBookToCollection(collection, bookId);
      setCollections((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    },
    [collections],
  );

  const removeFromCollection = useCallback(
    async (collectionId: string, bookId: string) => {
      const collection = collections.find((item) => item.id === collectionId);
      if (!collection) throw new Error('La colección ya no existe.');
      const updated = await libraryService.removeBookFromCollection(collection, bookId);
      setCollections((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    },
    [collections],
  );

  const createCollection = useCallback(async (input: { name: string; description?: string }) => {
    const collection = await libraryService.createCollection(input);
    setCollections((prev) => [...prev, collection]);
    return collection;
  }, []);

  const renameCollection = useCallback(
    async (collectionId: string, name: string) => {
      const collection = collections.find((item) => item.id === collectionId);
      if (!collection) throw new Error('La colección ya no existe.');
      const updated = await libraryService.renameCollection(collection, name);
      setCollections((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    },
    [collections],
  );

  const deleteCollection = useCallback(async (collectionId: string) => {
    await libraryService.deleteCollection(collectionId);
    setCollections((prev) => prev.filter((item) => item.id !== collectionId));
  }, []);

  const removeBook = useCallback(async (bookId: string) => {
    await libraryService.removeBook(bookId);
    setBooks((prev) => prev.filter((item) => item.id !== bookId));
    setProgress((prev) => prev.filter((item) => item.bookId !== bookId));
    setAnnotations((prev) => prev.filter((item) => item.bookId !== bookId));
    setCollections((prev) =>
      prev.map((collection) =>
        collection.bookIds.includes(bookId)
          ? { ...collection, bookIds: collection.bookIds.filter((id) => id !== bookId) }
          : collection,
      ),
    );
  }, []);

  const loadDemo = useCallback(async () => {
    const snapshot = await libraryService.loadDemoLibrary();
    applySnapshot(snapshot);
  }, [applySnapshot]);

  const removeDemo = useCallback(async () => {
    const snapshot = await libraryService.removeDemoLibrary();
    applySnapshot(snapshot);
  }, [applySnapshot]);

  const clearAll = useCallback(async () => {
    const snapshot = await libraryService.clearEverything();
    applySnapshot(snapshot);
  }, [applySnapshot]);

  const value = useMemo<LibraryContextValue>(
    () => ({
      status,
      error,
      books,
      authors,
      collections,
      tags,
      sources,
      progress,
      annotations,
      translations,
      authorsById,
      tagsById,
      progressByBookId,
      reload,
      toggleFavorite,
      setReadingStatus,
      addToCollection,
      removeFromCollection,
      createCollection,
      renameCollection,
      deleteCollection,
      removeBook,
      loadDemo,
      removeDemo,
      clearAll,
    }),
    [
      status,
      error,
      books,
      authors,
      collections,
      tags,
      sources,
      progress,
      annotations,
      translations,
      authorsById,
      tagsById,
      progressByBookId,
      reload,
      toggleFavorite,
      setReadingStatus,
      addToCollection,
      removeFromCollection,
      createCollection,
      renameCollection,
      deleteCollection,
      removeBook,
      loadDemo,
      removeDemo,
      clearAll,
    ],
  );

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): LibraryContextValue {
  const context = useContext(LibraryContext);
  if (!context) throw new Error('useLibrary debe usarse dentro de <LibraryProvider>');
  return context;
}
