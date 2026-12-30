import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  Annotation,
  Author,
  Book,
  BookRating,
  Collection,
  FieldSource,
  GlossaryEntry,
  LibrarySource,
  LoadStatus,
  Quote,
  ReadingProgress,
  ReadingStatus,
  Series,
  Tag,
  Translation,
  TranslationSegment,
  WorkSeries,
} from '@/models';
import { StorageError } from '@/storage/db';
import * as libraryService from '@/services/library/libraryService';
import { translationQueue } from '@/services/translations/book/queue';
import { metadataQueue } from '@/services/metadata/queue';
import { usePreferences } from '@/settings/PreferencesContext';
import { useProfiles } from '@/profiles/ProfilesContext';

export type AnnotationPatch = Partial<Pick<Annotation, 'note' | 'chapter' | 'percentage' | 'color'>>;
export type GlossaryImportInput = libraryService.GlossaryInput;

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
  /** Glosario de traducción (términos original → traducción preferida). */
  glossary: GlossaryEntry[];
  /** Traducciones breves guardadas (caché por libro y segmento). */
  translationSegments: TranslationSegment[];
  /** Series canonizadas (nombre normalizado + autoría principal). */
  series: Series[];
  /** Vínculos obra ↔ serie (posición real, total, terminada, origen). */
  workSeries: WorkSeries[];
  /** Procedencia de cada campo de la ficha (campo → valor → fuente). */
  fieldSources: FieldSource[];
  authorsById: Record<string, Author>;
  tagsById: Record<string, Tag>;
  progressByBookId: Record<string, ReadingProgress | undefined>;
  /** Citas guardadas del perfil activo. */
  quotes: Quote[];
  /** Valoraciones del perfil activo (una por libro). */
  ratings: BookRating[];
  /** Estrellas (1–5) por libro del perfil activo. */
  ratingsByBookId: Record<string, number | undefined>;
  reload: () => Promise<void>;
  toggleFavorite: (bookId: string) => Promise<boolean>;
  setReadingStatus: (bookId: string, status: ReadingStatus) => Promise<void>;
  addToCollection: (collectionId: string, bookId: string) => Promise<void>;
  removeFromCollection: (collectionId: string, bookId: string) => Promise<void>;
  createCollection: (input: { name: string; description?: string }) => Promise<Collection>;
  renameCollection: (collectionId: string, name: string) => Promise<void>;
  deleteCollection: (collectionId: string) => Promise<void>;
  /** Crea (si hace falta) una etiqueta y la asigna al libro; sin duplicados normalizados. */
  addTagToBook: (bookId: string, name: string) => Promise<{ tag: Tag; created: boolean; duplicate: boolean }>;
  /** Quita una etiqueta de un libro. */
  removeTagFromBook: (bookId: string, tagId: string) => Promise<void>;
  /** Renombra una etiqueta del catálogo (se refleja en todos los libros). */
  renameTag: (tagId: string, name: string) => Promise<Tag>;
  /** Elimina una etiqueta del catálogo y de todos los libros. */
  deleteTag: (tagId: string) => Promise<void>;
  removeBook: (bookId: string) => Promise<void>;
  /** Guarda la posición de lectura (locator, capítulo, porcentaje) y la refleja en el estado. */
  recordProgress: (bookId: string, position: libraryService.ReadingPositionInput) => Promise<ReadingProgress>;
  /** Añade una anotación (marcador, nota o resaltado) al libro. */
  addAnnotation: (input: libraryService.AnnotationInput) => Promise<Annotation>;
  /** Cambia el título/nota de una anotación existente. */
  updateAnnotation: (annotationId: string, patch: AnnotationPatch) => Promise<Annotation>;
  removeAnnotation: (annotationId: string) => Promise<void>;
  /** Guarda una cita del libro (seleccionada en el lector o escrita a mano). */
  addQuote: (input: libraryService.QuoteInput) => Promise<Quote>;
  /** Cambia el texto de una cita guardada. */
  updateQuote: (quoteId: string, text: string) => Promise<Quote>;
  removeQuote: (quoteId: string) => Promise<void>;
  /** Valora un libro (1–5 estrellas) o quita la valoración con `null`. */
  setRating: (bookId: string, rating: number | null) => Promise<BookRating | null>;
  /** Añade o actualiza un término del glosario. */
  saveGlossaryEntry: (input: libraryService.GlossaryInput) => Promise<GlossaryEntry>;
  removeGlossaryEntry: (entryId: string) => Promise<void>;
  /** Importa un glosario ya parseado (JSON, CSV o texto). */
  importGlossary: (drafts: GlossaryImportInput[], mode?: 'merge' | 'replace') => Promise<GlossaryEntry[]>;
  /** Guarda una traducción breve y la añade al estado. */
  saveTranslationSegment: (segment: TranslationSegment) => Promise<TranslationSegment>;
  removeTranslationSegment: (segmentId: string) => Promise<void>;
  /** Borra todas las traducciones guardadas de un libro. */
  clearBookTranslations: (bookId: string) => Promise<void>;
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
  const { preferences } = usePreferences();
  const { activeProfileId, reloadProfiles } = useProfiles();
  const [status, setStatus] = useState<LoadStatus>('loading');
  const hasLoadedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [authors, setAuthors] = useState<Author[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  // Espejo síncrono de las colecciones: createCollection y addToCollection pueden
  // encadenarse en el mismo evento (crear y añadir) antes de que React re-renderice.
  const collectionsRef = useRef<Collection[]>([]);
  collectionsRef.current = collections;
  const [tags, setTags] = useState<Tag[]>([]);
  // Espejos síncronos para encadenar acciones de etiquetas en el mismo evento.
  const booksRef = useRef<Book[]>([]);
  booksRef.current = books;
  const tagsRef = useRef<Tag[]>([]);
  tagsRef.current = tags;
  const [sources, setSources] = useState<LibrarySource[]>([]);
  const [progress, setProgress] = useState<ReadingProgress[]>([]);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [translations, setTranslations] = useState<Translation[]>([]);
  const [glossary, setGlossary] = useState<GlossaryEntry[]>([]);
  const [translationSegments, setTranslationSegments] = useState<TranslationSegment[]>([]);
  const [series, setSeries] = useState<Series[]>([]);
  const [workSeries, setWorkSeries] = useState<WorkSeries[]>([]);
  const [fieldSources, setFieldSources] = useState<FieldSource[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [ratings, setRatings] = useState<BookRating[]>([]);

  const applySnapshot = useCallback((snapshot: Awaited<ReturnType<typeof libraryService.fetchLibrary>>) => {
    setBooks(snapshot.books);
    setAuthors(snapshot.authors);
    setCollections(snapshot.collections);
    setTags(snapshot.tags);
    setSources(snapshot.sources);
    setProgress(snapshot.progress);
    setAnnotations(snapshot.annotations);
    setTranslations(snapshot.translations);
    setGlossary(snapshot.glossary);
    setTranslationSegments(snapshot.translationSegments);
    setSeries(snapshot.series);
    setWorkSeries(snapshot.workSeries);
    setFieldSources(snapshot.fieldSources);
    setQuotes(snapshot.quotes ?? []);
    setRatings(snapshot.ratings ?? []);
  }, []);

  const reload = useCallback(async () => {
    // Al cambiar de perfil se refresca sin volver a pintar el esqueleto de carga.
    if (!hasLoadedRef.current) setStatus('loading');
    setError(null);
    try {
      const snapshot = await libraryService.fetchLibrary(activeProfileId);
      applySnapshot(snapshot);
      hasLoadedRef.current = true;
      setStatus('ready');
    } catch (cause) {
      setError(describeError(cause));
      setStatus('error');
    }
  }, [applySnapshot, activeProfileId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Cola de traducción de libros completos (Fase 12): al abrir la app recupera
  // los trabajos guardados (los que quedaron «en marcha» pasan a pausa) y,
  // cuando la cola guarda un EPUB traducido o elimina un trabajo, se refresca
  // la biblioteca sin volver a pintar el esqueleto de carga.
  useEffect(() => {
    void translationQueue.init();
    // Cola de metadatos en lote (v6): recupera los trabajos guardados y sigue
    // con los que quedaron en cola.
    void metadataQueue.init();
    const handleLibraryChanged = () => {
      void libraryService
        .fetchLibrary(activeProfileId)
        .then((snapshot) => {
          applySnapshot(snapshot);
        })
        .catch(() => undefined);
    };
    window.addEventListener('pliego:library-changed', handleLibraryChanged);
    return () => window.removeEventListener('pliego:library-changed', handleLibraryChanged);
  }, [applySnapshot, activeProfileId]);

  // Migra una sola vez el glosario de texto de las preferencias (formato
  // «original = traducción» por línea) al glosario estructurado.
  const legacyGlossary = preferences.translation.glossary;
  useEffect(() => {
    if (status !== 'ready' || glossary.length > 0 || !legacyGlossary.trim()) return;
    let cancelled = false;
    void libraryService
      .migrateLegacyGlossary(legacyGlossary)
      .then((migrated) => {
        if (!cancelled && migrated && migrated.length > 0) {
          setGlossary((prev) => [...prev, ...migrated.filter((item) => !prev.some((old) => old.id === item.id))]);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [status, glossary.length, legacyGlossary]);

  const authorsById = useMemo(() => Object.fromEntries(authors.map((a) => [a.id, a])) as Record<string, Author>, [authors]);
  const tagsById = useMemo(() => Object.fromEntries(tags.map((t) => [t.id, t])) as Record<string, Tag>, [tags]);
  const progressByBookId = useMemo(
    () => Object.fromEntries(progress.map((p) => [p.bookId, p])) as Record<string, ReadingProgress | undefined>,
    [progress],
  );
  const ratingsByBookId = useMemo(
    () => Object.fromEntries(ratings.map((r) => [r.bookId, r.rating])) as Record<string, number | undefined>,
    [ratings],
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
      const collection = collectionsRef.current.find((item) => item.id === collectionId);
      if (!collection) throw new Error('La colección ya no existe.');
      const updated = await libraryService.addBookToCollection(collection, bookId);
      collectionsRef.current = collectionsRef.current.map((item) => (item.id === updated.id ? updated : item));
      setCollections((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    },
    [],
  );

  const removeFromCollection = useCallback(
    async (collectionId: string, bookId: string) => {
      const collection = collectionsRef.current.find((item) => item.id === collectionId);
      if (!collection) throw new Error('La colección ya no existe.');
      const updated = await libraryService.removeBookFromCollection(collection, bookId);
      collectionsRef.current = collectionsRef.current.map((item) => (item.id === updated.id ? updated : item));
      setCollections((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    },
    [],
  );

  const createCollection = useCallback(async (input: { name: string; description?: string }) => {
    const collection = await libraryService.createCollection(input);
    collectionsRef.current = [...collectionsRef.current, collection];
    setCollections((prev) => [...prev, collection]);
    return collection;
  }, []);

  const renameCollection = useCallback(
    async (collectionId: string, name: string) => {
      const collection = collectionsRef.current.find((item) => item.id === collectionId);
      if (!collection) throw new Error('La colección ya no existe.');
      const updated = await libraryService.renameCollection(collection, name);
      collectionsRef.current = collectionsRef.current.map((item) => (item.id === updated.id ? updated : item));
      setCollections((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    },
    [],
  );

  const deleteCollection = useCallback(async (collectionId: string) => {
    await libraryService.deleteCollection(collectionId);
    collectionsRef.current = collectionsRef.current.filter((item) => item.id !== collectionId);
    setCollections((prev) => prev.filter((item) => item.id !== collectionId));
  }, []);

  const addTagToBook = useCallback(async (bookId: string, name: string) => {
    const book = booksRef.current.find((item) => item.id === bookId);
    if (!book) throw new Error('El libro ya no existe.');
    const result = await libraryService.assignTagToBook(book, name);
    if (result.book !== book) {
      booksRef.current = booksRef.current.map((item) => (item.id === bookId ? result.book : item));
      setBooks((prev) => prev.map((item) => (item.id === bookId ? result.book : item)));
    }
    if (result.created) {
      tagsRef.current = [...tagsRef.current, result.tag];
      setTags((prev) => [...prev, result.tag]);
    }
    return { tag: result.tag, created: result.created, duplicate: result.duplicate };
  }, []);

  const removeTagFromBook = useCallback(async (bookId: string, tagId: string) => {
    const book = booksRef.current.find((item) => item.id === bookId);
    if (!book) throw new Error('El libro ya no existe.');
    const updated = await libraryService.removeTagFromBook(book, tagId);
    if (updated !== book) {
      booksRef.current = booksRef.current.map((item) => (item.id === bookId ? updated : item));
      setBooks((prev) => prev.map((item) => (item.id === bookId ? updated : item)));
    }
  }, []);

  const renameTag = useCallback(async (tagId: string, name: string) => {
    const tag = tagsRef.current.find((item) => item.id === tagId);
    if (!tag) throw new Error('La etiqueta ya no existe.');
    const updated = await libraryService.renameTag(tag, name);
    tagsRef.current = tagsRef.current.map((item) => (item.id === tagId ? updated : item));
    setTags((prev) => prev.map((item) => (item.id === tagId ? updated : item)));
    return updated;
  }, []);

  const deleteTag = useCallback(async (tagId: string) => {
    await libraryService.deleteTag(tagId);
    tagsRef.current = tagsRef.current.filter((item) => item.id !== tagId);
    setTags((prev) => prev.filter((item) => item.id !== tagId));
    booksRef.current = booksRef.current.map((book) =>
      (book.tagIds ?? []).includes(tagId) ? { ...book, tagIds: book.tagIds.filter((id) => id !== tagId) } : book,
    );
    setBooks((prev) =>
      prev.map((book) =>
        (book.tagIds ?? []).includes(tagId) ? { ...book, tagIds: book.tagIds.filter((id) => id !== tagId) } : book,
      ),
    );
  }, []);

  const removeBook = useCallback(async (bookId: string) => {
    await libraryService.removeBook(bookId);
    setBooks((prev) => prev.filter((item) => item.id !== bookId));
    setProgress((prev) => prev.filter((item) => item.bookId !== bookId));
    setAnnotations((prev) => prev.filter((item) => item.bookId !== bookId));
    setQuotes((prev) => prev.filter((item) => item.bookId !== bookId));
    setRatings((prev) => prev.filter((item) => item.bookId !== bookId));
    setTranslationSegments((prev) => prev.filter((item) => item.bookId !== bookId));
    setFieldSources((prev) => prev.filter((item) => item.bookId !== bookId));
    setCollections((prev) =>
      prev.map((collection) =>
        collection.bookIds.includes(bookId)
          ? { ...collection, bookIds: collection.bookIds.filter((id) => id !== bookId) }
          : collection,
      ),
    );
    // Los vínculos con series y los trabajos de metadatos se recargan tal
    // como quedaron tras el borrado.
    try {
      const snapshot = await libraryService.fetchLibrary();
      applySnapshot(snapshot);
    } catch {
      // La vista ya está actualizada con el libro retirado.
    }
  }, [applySnapshot]);

  const recordProgress = useCallback(
    async (bookId: string, position: libraryService.ReadingPositionInput) => {
      const book = requireBook(bookId);
      const { book: updatedBook, progress: updatedProgress } = await libraryService.saveReadingProgress(
        book,
        progressByBookId[bookId],
        position,
      );
      setBooks((prev) => prev.map((item) => (item.id === updatedBook.id ? updatedBook : item)));
      setProgress((prev) => [...prev.filter((item) => item.bookId !== updatedProgress.bookId), updatedProgress]);
      return updatedProgress;
    },
    [requireBook, progressByBookId],
  );

  const addAnnotation = useCallback(async (input: libraryService.AnnotationInput) => {
    const annotation = await libraryService.createAnnotation(input);
    setAnnotations((prev) => [...prev, annotation]);
    return annotation;
  }, []);

  const updateAnnotation = useCallback(
    async (annotationId: string, patch: AnnotationPatch) => {
      const annotation = annotations.find((item) => item.id === annotationId);
      if (!annotation) throw new Error('La anotación ya no existe.');
      const updated = await libraryService.updateAnnotation(annotation, patch);
      setAnnotations((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      return updated;
    },
    [annotations],
  );

  const removeAnnotation = useCallback(async (annotationId: string) => {
    await libraryService.deleteAnnotation(annotationId);
    setAnnotations((prev) => prev.filter((item) => item.id !== annotationId));
  }, []);

  const addQuote = useCallback(
    async (input: libraryService.QuoteInput) => {
      const quote = await libraryService.createQuote(input, activeProfileId);
      setQuotes((prev) => (prev.some((item) => item.id === quote.id) ? prev : [...prev, quote]));
      return quote;
    },
    [activeProfileId],
  );

  const updateQuote = useCallback(
    async (quoteId: string, text: string) => {
      const quote = quotes.find((item) => item.id === quoteId);
      if (!quote) throw new Error('La cita ya no existe.');
      const updated = await libraryService.updateQuote(quote, text);
      setQuotes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      return updated;
    },
    [quotes],
  );

  const removeQuote = useCallback(async (quoteId: string) => {
    await libraryService.deleteQuote(quoteId);
    setQuotes((prev) => prev.filter((item) => item.id !== quoteId));
  }, []);

  const setRating = useCallback(
    async (bookId: string, rating: number | null) => {
      const saved = await libraryService.setBookRating(bookId, rating, activeProfileId);
      setRatings((prev) => {
        const rest = prev.filter((item) => item.bookId !== bookId);
        return saved ? [...rest, saved] : rest;
      });
      return saved;
    },
    [activeProfileId],
  );

  const saveGlossaryEntry = useCallback(async (input: libraryService.GlossaryInput) => {
    const entry = await libraryService.saveGlossaryEntry(input);
    setGlossary((prev) => {
      const exists = prev.some((item) => item.id === entry.id);
      return exists ? prev.map((item) => (item.id === entry.id ? entry : item)) : [...prev, entry];
    });
    return entry;
  }, []);

  const removeGlossaryEntry = useCallback(async (entryId: string) => {
    await libraryService.deleteGlossaryEntry(entryId);
    setGlossary((prev) => prev.filter((item) => item.id !== entryId));
  }, []);

  const importGlossary = useCallback(async (drafts: libraryService.GlossaryInput[], mode: 'merge' | 'replace' = 'merge') => {
    const saved = await libraryService.importGlossaryEntries(drafts, mode);
    const refreshed = await libraryService.fetchLibrary();
    setGlossary(refreshed.glossary);
    return saved;
  }, []);

  const saveTranslationSegment = useCallback(async (segment: TranslationSegment) => {
    const saved = await libraryService.saveTranslationSegment(segment);
    setTranslationSegments((prev) => {
      const exists = prev.some((item) => item.id === saved.id);
      return exists ? prev.map((item) => (item.id === saved.id ? saved : item)) : [...prev, saved];
    });
    return saved;
  }, []);

  const removeTranslationSegment = useCallback(async (segmentId: string) => {
    await libraryService.deleteTranslationSegment(segmentId);
    setTranslationSegments((prev) => prev.filter((item) => item.id !== segmentId));
  }, []);

  const clearBookTranslations = useCallback(async (bookId: string) => {
    await libraryService.deleteBookTranslations(bookId);
    setTranslationSegments((prev) => prev.filter((item) => item.bookId !== bookId));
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
    await reloadProfiles();
    applySnapshot(snapshot);
  }, [applySnapshot, reloadProfiles]);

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
      glossary,
      translationSegments,
      series,
      workSeries,
      fieldSources,
      authorsById,
      tagsById,
      progressByBookId,
      quotes,
      ratings,
      ratingsByBookId,
      reload,
      toggleFavorite,
      setReadingStatus,
      addToCollection,
      removeFromCollection,
      createCollection,
      renameCollection,
      deleteCollection,
      addTagToBook,
      removeTagFromBook,
      renameTag,
      deleteTag,
      removeBook,
      recordProgress,
      addAnnotation,
      updateAnnotation,
      removeAnnotation,
      addQuote,
      updateQuote,
      removeQuote,
      setRating,
      saveGlossaryEntry,
      removeGlossaryEntry,
      importGlossary,
      saveTranslationSegment,
      removeTranslationSegment,
      clearBookTranslations,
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
      glossary,
      translationSegments,
      series,
      workSeries,
      fieldSources,
      authorsById,
      tagsById,
      progressByBookId,
      quotes,
      ratings,
      ratingsByBookId,
      reload,
      toggleFavorite,
      setReadingStatus,
      addToCollection,
      removeFromCollection,
      createCollection,
      renameCollection,
      deleteCollection,
      addTagToBook,
      removeTagFromBook,
      renameTag,
      deleteTag,
      removeBook,
      recordProgress,
      addAnnotation,
      updateAnnotation,
      removeAnnotation,
      addQuote,
      updateQuote,
      removeQuote,
      setRating,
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
