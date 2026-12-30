import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import type { Annotation } from '@/models';
import { ReaderError, describeReaderError, toReaderError, type ReaderErrorInfo } from '@/reader/epub/epubErrors';
import type {
  EpubAnnotationClick,
  EpubAnnotationMark,
  EpubBilingualEntry,
  EpubReaderEngine,
  EpubSelectionInfo,
  ReaderPosition,
  ReaderSearchOptions,
  ReaderSearchResult,
} from '@/reader/epub/EpubReaderEngine';
import type { ReaderKeyAction, ReaderTapZone } from '@/reader/epub/readerKeys';
import type { TocEntry } from '@/reader/epub/epubToc';
import type { SpeechChunk } from '@/reader/tts/speechText';
import {
  PROGRESS_WRITE_DELAY_MS,
  createProgressWriter,
  loadResumePoint,
  writeProgressMirror,
  type ProgressSnapshot,
  type ProgressWriter,
} from '@/services/reading/readingProgressService';
import { filesRepository } from '@/storage/repositories';
import { usePreferences } from '@/settings/PreferencesContext';
import { isTextAnnotation, normalizeAnnotationColor } from '@/services/reading/annotationQueries';

export type ReaderStatus = 'loading' | 'ready' | 'error';

export interface ReaderActions {
  next: () => void;
  prev: () => void;
  goToEntry: (entry: TocEntry) => Promise<boolean>;
  goToCfi: (cfi: string) => Promise<boolean>;
  goToPercentage: (percent: number) => Promise<boolean>;
  nextChapter: () => Promise<boolean>;
  previousChapter: () => Promise<boolean>;
  goToStart: () => void;
  goToEnd: () => void;
  search: (query: string, options?: ReaderSearchOptions) => Promise<ReaderSearchResult[]>;
  highlightSearch: (cfi: string) => void;
  clearSearchHighlight: () => void;
  clearSelection: () => void;
  /** Bloques con texto del capítulo visible, para la lectura en voz alta. */
  speechChunks: () => SpeechChunk[];
  /** Primer bloque visible en la página actual. */
  speechStartIndex: () => number;
  /** Resalta el bloque que se escucha y pasa página si hace falta mostrarlo. */
  revealSpeechChunk: (element: Element | null) => Promise<void>;
  clearSpeechHighlight: () => void;
}

export interface ReaderHandlers {
  onTapZone?: (zone: ReaderTapZone) => void;
  onKey?: (action: ReaderKeyAction) => void;
  onSelection?: (selection: EpubSelectionInfo | null) => void;
  onAnnotationClick?: (click: EpubAnnotationClick) => void;
  /** Vista bilingüe: traducciones guardadas que se pintan bajo su párrafo. */
  bilingualEnabled?: boolean;
  bilingualEntries?: EpubBilingualEntry[];
}

export interface UseEpubReaderResult {
  containerRef: RefObject<HTMLDivElement | null>;
  status: ReaderStatus;
  error: ReaderError | null;
  errorInfo: ReaderErrorInfo | null;
  position: ReaderPosition | null;
  toc: TocEntry[];
  /** true si el último guardado de posición falló. */
  saveFailed: boolean;
  retry: () => void;
  actions: ReaderActions;
}

/** Convierte las anotaciones de texto del libro en marcas que pinta el motor. */
export function toEpubAnnotationMarks(annotations: Annotation[], bookId: string): EpubAnnotationMark[] {
  const marks: EpubAnnotationMark[] = [];
  for (const annotation of annotations) {
    if (annotation.bookId !== bookId || !isTextAnnotation(annotation)) continue;
    if (!annotation.locator) continue;
    marks.push({
      id: annotation.id,
      cfi: annotation.locator,
      type: annotation.type,
      color: normalizeAnnotationColor(annotation.color),
    });
  }
  return marks;
}

/**
 * Abre el EPUB real guardado en IndexedDB con el motor EPUB.js y mantiene la
 * posición, el progreso persistente y los ajustes de lectura sincronizados.
 */
export function useEpubReader(bookId: string, handlers?: ReaderHandlers): UseEpubReaderResult {
  const { books, annotations, recordProgress, status: libraryStatus } = useLibrary();
  const { preferences } = usePreferences();
  const { toast } = useToast();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<EpubReaderEngine | null>(null);
  const writerRef = useRef<ProgressWriter | null>(null);
  const [status, setStatus] = useState<ReaderStatus>('loading');
  const [error, setError] = useState<ReaderError | null>(null);
  const [position, setPosition] = useState<ReaderPosition | null>(null);
  const [toc, setToc] = useState<TocEntry[]>([]);
  const [saveFailed, setSaveFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Los callbacks del motor se crean una vez; leen siempre el valor más reciente.
  const booksRef = useRef(books);
  booksRef.current = books;
  const prefsRef = useRef(preferences);
  prefsRef.current = preferences;
  const recordRef = useRef(recordProgress);
  recordRef.current = recordProgress;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;

  useEffect(() => {
    let cancelled = false;
    const container = containerRef.current;
    setStatus('loading');
    setError(null);
    setSaveFailed(false);

    // Al recargar directamente en la ruta del lector, la biblioteca aún se está
    // leyendo de IndexedDB: hay que esperar antes de buscar el libro.
    if (libraryStatus === 'loading') return undefined;

    const run = async () => {
      if (!container) throw new ReaderError('load-failed', 'El área de lectura no está lista.');
      if (libraryStatus === 'error') {
        throw new ReaderError('load-failed', 'No se pudo leer la biblioteca guardada en este dispositivo.');
      }
      const book = booksRef.current.find((item) => item.id === bookId);
      if (!book) throw new ReaderError('book-not-found');
      // El motor EPUB abre EPUB nativos y también los formatos reflowables que
      // se convirtieron a EPUB al importarlos (TXT, Markdown, FB2, DOCX, RTF):
      // en esos casos se lee la copia convertida y el original queda intacto.
      const convertedRef = book.metadata?.convertedFileRef;
      const readable = book.format === 'epub' || Boolean(convertedRef);
      if (!readable) throw new ReaderError('unsupported');
      const fileRef = book.format === 'epub' ? book.fileRef : convertedRef;
      if (book.isDemo || !fileRef) throw new ReaderError('file-missing');
      let file: Awaited<ReturnType<typeof filesRepository.get>>;
      try {
        file = await filesRepository.get(fileRef);
      } catch (cause) {
        throw new ReaderError('file-missing', undefined, { cause });
      }
      if (!file?.blob) throw new ReaderError('file-missing');

      let buffer: ArrayBuffer;
      try {
        buffer = await file.blob.arrayBuffer();
      } catch (cause) {
        throw new ReaderError('file-missing', 'No se pudo leer el archivo guardado en este dispositivo.', { cause });
      }
      if (cancelled) return;

      const resume = await loadResumePoint(book.id);
      if (cancelled) return;

      const { EpubReaderEngine: Engine } = await import('@/reader/epub/EpubReaderEngine');
      if (cancelled) return;

      // Un reintento debe empezar con el área de lectura limpia.
      container.replaceChildren();

      const engine = await Engine.open({
        container,
        buffer,
        reading: prefsRef.current.reading,
        theme: prefsRef.current.theme,
        initialLocator: resume.locator,
        onRelocated: (next) => {
          setPosition(next);
          const snapshot: ProgressSnapshot = {
            locator: next.cfi,
            chapter: next.chapterLabel ?? undefined,
            percentage: next.percentage,
          };
          writeProgressMirror({ bookId, ...snapshot, at: new Date().toISOString() });
          writerRef.current?.schedule(snapshot);
        },
        onError: (readerError) => {
          setError(readerError);
          setStatus('error');
        },
        onTapZone: (zone) => handlersRef.current?.onTapZone?.(zone),
        onKey: (action) => handlersRef.current?.onKey?.(action),
        onSelection: (selection) => handlersRef.current?.onSelection?.(selection),
        onAnnotationClick: (click) => handlersRef.current?.onAnnotationClick?.(click),
      });

      if (cancelled) {
        engine.destroy();
        return;
      }
      engineRef.current = engine;
      engine.setAnnotations(toEpubAnnotationMarks(annotationsRef.current, bookId));
      engine.setBilingual(
        Boolean(handlersRef.current?.bilingualEnabled),
        handlersRef.current?.bilingualEntries ?? [],
      );
      setToc(engine.getToc());

      const writer = createProgressWriter({
        save: async (snapshot) => {
          await recordRef.current(bookId, {
            locator: snapshot.locator,
            chapter: snapshot.chapter,
            percentage: snapshot.percentage,
          });
        },
        delay: PROGRESS_WRITE_DELAY_MS,
        onSaved: () => setSaveFailed(false),
        onError: () => {
          setSaveFailed(true);
          toastRef.current('No se pudo guardar la posición de lectura.', { tone: 'error' });
        },
      });
      writerRef.current = writer;

      const initial = engine.getPosition();
      setPosition(initial);
      if (initial) {
        writer.schedule({
          locator: initial.cfi,
          chapter: initial.chapterLabel ?? undefined,
          percentage: initial.percentage,
        });
      }
      setStatus('ready');
    };

    run().catch((cause) => {
      if (cancelled) return;
      setError(toReaderError(cause));
      setStatus('error');
    });

    return () => {
      cancelled = true;
      const writer = writerRef.current;
      writerRef.current = null;
      if (writer) {
        void writer.flush().catch(() => undefined);
        writer.dispose();
      }
      const engine = engineRef.current;
      engineRef.current = null;
      if (engine) engine.destroy();
    };
  }, [bookId, attempt, libraryStatus]);

  // Guardar lo pendiente si la pestaña se oculta o se cierra de forma inesperada.
  useEffect(() => {
    const flush = () => {
      void writerRef.current?.flush().catch(() => undefined);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Ajustes de lectura y tema: se aplican al área de lectura sin recargar.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || engine.isDestroyed()) return;
    engine.applyPreferences(preferences.reading, preferences.theme);
  }, [preferences.reading, preferences.theme]);

  // Anotaciones del libro: se repintan en el capítulo sin recargar el EPUB.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || engine.isDestroyed()) return;
    engine.setAnnotations(toEpubAnnotationMarks(annotations, bookId));
  }, [annotations, bookId]);

  // Vista bilingüe: al activarla o al guardar una traducción nueva de párrafo,
  // se insertan o retiran las traducciones bajo su párrafo original.
  const bilingualEnabled = Boolean(handlers?.bilingualEnabled);
  const bilingualEntries = handlers?.bilingualEntries;
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || engine.isDestroyed()) return;
    engine.setBilingual(bilingualEnabled, bilingualEntries ?? []);
  }, [bilingualEnabled, bilingualEntries, status]);

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  // Las acciones solo usan referencias estables, así que pueden compartirse.
  const actionsRef = useRef<ReaderActions | null>(null);
  if (!actionsRef.current) {
    const actions: ReaderActions = {
      next: () => {
        engineRef.current?.next();
      },
      prev: () => {
        engineRef.current?.prev();
      },
      goToEntry: async (entry) => {
        const engine = engineRef.current;
        return engine ? engine.goToEntry(entry) : false;
      },
      goToCfi: async (cfi) => {
        const engine = engineRef.current;
        return engine ? engine.goToCfi(cfi) : false;
      },
      goToPercentage: async (percent) => {
        const engine = engineRef.current;
        return engine ? engine.goToPercentage(percent) : false;
      },
      nextChapter: () => {
        const engine = engineRef.current;
        return engine ? engine.nextChapter() : Promise.resolve(false);
      },
      previousChapter: () => {
        const engine = engineRef.current;
        return engine ? engine.previousChapter() : Promise.resolve(false);
      },
      goToStart: () => {
        void engineRef.current?.goToStart();
      },
      goToEnd: () => {
        void engineRef.current?.goToEnd();
      },
      search: async (query, options) => {
        const engine = engineRef.current;
        return engine ? engine.search(query, options) : [];
      },
      highlightSearch: (cfi) => {
        engineRef.current?.highlightSearch(cfi);
      },
      clearSearchHighlight: () => {
        engineRef.current?.clearSearchHighlight();
      },
      clearSelection: () => {
        engineRef.current?.clearSelection();
      },
      speechChunks: () => {
        const engine = engineRef.current;
        return engine ? engine.getSpeechChunks() : [];
      },
      speechStartIndex: () => {
        const engine = engineRef.current;
        return engine ? engine.getSpeechStartIndex() : 0;
      },
      revealSpeechChunk: async (element) => {
        const engine = engineRef.current;
        if (engine) await engine.revealSpeechChunk(element);
      },
      clearSpeechHighlight: () => {
        engineRef.current?.clearSpeechHighlight();
      },
    };
    actionsRef.current = actions;
  }
  const actions = actionsRef.current;

  const errorInfo = error ? describeReaderError(error) : null;

  return {
    containerRef,
    status,
    error,
    errorInfo,
    position,
    toc,
    saveFailed,
    retry,
    actions,
  };
}
