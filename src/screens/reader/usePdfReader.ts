import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import { PdfEngine } from '@/reader/pdf/PdfEngine';
import type { PdfLink, PdfSearchProgress, PdfSearchResponse } from '@/reader/pdf/PdfEngine';
import { PdfReaderError, describePdfError, toPdfReaderError, type PdfErrorInfo } from '@/reader/pdf/pdfErrors';
import type { PdfOutlineEntry } from '@/reader/pdf/pdfOutline';
import { pageChapterLabel, pageLocator, pagePercentage, parsePageLocator } from '@/reader/pdf/pdfLocator';
import {
  DEFAULT_PDF_VIEW_SETTINGS,
  PDF_ZOOM_LIMITS,
  normalizePdfViewSettings,
  rotatePdfView,
  stepZoomPercent,
  type PdfLayout,
  type PdfViewSettings,
  type PdfZoomMode,
} from '@/reader/pdf/pdfView';
import type { PdfSearchMatch } from '@/reader/pdf/pdfText';
import {
  PROGRESS_WRITE_DELAY_MS,
  createProgressWriter,
  loadResumePoint,
  writeProgressMirror,
  type ProgressSnapshot,
  type ProgressWriter,
} from '@/services/reading/readingProgressService';
import { SETTING_KEYS, getSetting, setSetting } from '@/storage/settingsStorage';
import { filesRepository } from '@/storage/repositories';

export type PdfReaderStatus = 'loading' | 'ready' | 'error' | 'password';

export interface PdfSearchState {
  query: string;
  matches: PdfSearchMatch[];
  truncated: boolean;
  activeIndex: number;
}

export interface PdfSearchOptions {
  limit?: number;
  signal?: AbortSignal;
  onProgress?: (progress: PdfSearchProgress) => void;
}

/** Petición explícita de desplazamiento a una página (cada llamada tiene un id nuevo). */
export interface PdfScrollRequest {
  page: number;
  id: number;
}

export interface PdfReaderActions {
  next: () => void;
  prev: () => void;
  goToStart: () => void;
  goToEnd: () => void;
  goToPage: (page: number) => void;
  /** Página dominante que detecta el observador al desplazarse (sin ordenar salto). */
  reportVisiblePage: (page: number) => void;
  setView: (patch: Partial<PdfViewSettings>) => void;
  setLayout: (layout: PdfLayout) => void;
  setZoomMode: (mode: PdfZoomMode) => void;
  setZoomPercent: (percent: number) => void;
  /** Acerca o aleja partiendo del zoom efectivo que se está viendo (en %). */
  zoomBy: (direction: 1 | -1, effectivePercent: number) => void;
  rotate: (direction: 1 | -1) => void;
  resetView: () => void;
  search: (query: string, options?: PdfSearchOptions) => Promise<PdfSearchResponse>;
  clearSearch: () => void;
  setActiveMatch: (index: number) => void;
  nextMatch: () => void;
  prevMatch: () => void;
  getLinks: (page: number) => Promise<PdfLink[]>;
  submitPassword: (password: string) => void;
  retry: () => void;
}

export interface UsePdfReaderResult {
  status: PdfReaderStatus;
  error: PdfReaderError | null;
  errorInfo: PdfErrorInfo | null;
  engine: PdfEngine | null;
  pageCount: number;
  currentPage: number;
  /** Página inicial guardada (para colocarse al abrir). */
  initialPage: number;
  scrollRequest: PdfScrollRequest;
  hasText: boolean;
  outline: PdfOutlineEntry[];
  view: PdfViewSettings;
  search: PdfSearchState;
  /** true si el último guardado de posición falló. */
  saveFailed: boolean;
  actions: PdfReaderActions;
}

const EMPTY_SEARCH: PdfSearchState = { query: '', matches: [], truncated: false, activeIndex: 0 };

function clampPage(page: number, total: number): number {
  if (!Number.isFinite(page) || total < 1) return 1;
  return Math.min(total, Math.max(1, Math.round(page)));
}

function clampZoom(percent: number): number {
  if (!Number.isFinite(percent)) return 100;
  return Math.min(PDF_ZOOM_LIMITS.max, Math.max(PDF_ZOOM_LIMITS.min, Math.round(percent)));
}

/**
 * Abre el PDF real guardado en IndexedDB con PDF.js y mantiene la página
 * actual, el progreso persistente, la vista (zoom, rotación, disposición),
 * el índice interno, los enlaces y la búsqueda.
 */
export function usePdfReader(bookId: string): UsePdfReaderResult {
  const { books, recordProgress, status: libraryStatus } = useLibrary();
  const { toast } = useToast();

  const engineRef = useRef<PdfEngine | null>(null);
  const writerRef = useRef<ProgressWriter | null>(null);
  const linksCacheRef = useRef(new Map<number, Promise<PdfLink[]>>());

  const [status, setStatus] = useState<PdfReaderStatus>('loading');
  const [error, setError] = useState<PdfReaderError | null>(null);
  const [engine, setEngine] = useState<PdfEngine | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [initialPage, setInitialPage] = useState(1);
  const [scrollRequest, setScrollRequest] = useState<PdfScrollRequest>({ page: 1, id: 0 });
  const [hasText, setHasText] = useState(true);
  const [outline, setOutline] = useState<PdfOutlineEntry[]>([]);
  const [view, setViewState] = useState<PdfViewSettings>(DEFAULT_PDF_VIEW_SETTINGS);
  const [search, setSearch] = useState<PdfSearchState>(EMPTY_SEARCH);
  const [saveFailed, setSaveFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [password, setPassword] = useState<string | null>(null);

  const booksRef = useRef(books);
  booksRef.current = books;
  const recordRef = useRef(recordProgress);
  recordRef.current = recordProgress;
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const pageCountRef = useRef(pageCount);
  pageCountRef.current = pageCount;
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;
  const scrollIdRef = useRef(0);

  // --- Vista (zoom, rotación, disposición): se guarda entre sesiones ---
  const viewLoadedRef = useRef(false);
  useEffect(() => {
    let cancelled = false;
    getSetting<unknown>(SETTING_KEYS.pdfView)
      .then((stored) => {
        if (cancelled) return;
        if (stored != null) setViewState(normalizePdfViewSettings(stored));
        viewLoadedRef.current = true;
      })
      .catch(() => {
        viewLoadedRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (!viewLoadedRef.current) return undefined;
    const timer = setTimeout(() => {
      void setSetting(SETTING_KEYS.pdfView, view).catch(() => undefined);
    }, 200);
    return () => clearTimeout(timer);
  }, [view]);

  // --- Apertura del documento ---
  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError(null);
    setSaveFailed(false);
    setEngine(null);
    engineRef.current = null;
    linksCacheRef.current = new Map();
    setSearch(EMPTY_SEARCH);

    if (libraryStatus === 'loading') return undefined;

    const run = async () => {
      if (libraryStatus === 'error') {
        throw new PdfReaderError('load-failed', 'No se pudo leer la biblioteca guardada en este dispositivo.');
      }
      const book = booksRef.current.find((item) => item.id === bookId);
      if (!book) throw new PdfReaderError('book-not-found');
      if (book.format !== 'pdf') throw new PdfReaderError('unsupported');
      if (book.isDemo || !book.fileRef) throw new PdfReaderError('file-missing');

      let file: Awaited<ReturnType<typeof filesRepository.get>>;
      try {
        file = await filesRepository.get(book.fileRef);
      } catch (cause) {
        throw new PdfReaderError('file-missing', undefined, { cause });
      }
      if (!file?.blob) throw new PdfReaderError('file-missing');

      let buffer: ArrayBuffer;
      try {
        buffer = await file.blob.arrayBuffer();
      } catch (cause) {
        throw new PdfReaderError('file-missing', 'No se pudo leer el archivo guardado en este dispositivo.', { cause });
      }
      if (cancelled) return;

      const resume = await loadResumePoint(book.id);
      if (cancelled) return;


      let opened: PdfEngine;
      try {
        opened = await PdfEngine.open(buffer, password ? { password } : {});
      } catch (cause) {
        if (cause instanceof PdfReaderError && cause.code === 'password') {
          setError(cause);
          setStatus('password');
          return;
        }
        throw cause;
      }
      if (cancelled) {
        opened.destroy();
        return;
      }

      engineRef.current = opened;
      linksCacheRef.current = new Map();
      setEngine(opened);
      setPageCount(opened.pageCount);
      setError(null);

      const writer = createProgressWriter({
        save: async (snapshot) => {
          await recordRef.current(bookId, {
            locator: snapshot.locator,
            chapter: snapshot.chapter,
            percentage: snapshot.percentage,
            page: snapshot.page,
            totalPages: snapshot.totalPages,
          });
        },
        delay: PROGRESS_WRITE_DELAY_MS,
        onSaved: () => setSaveFailed(false),
        onError: () => {
          setSaveFailed(true);
          toastRef.current('No se pudo guardar la página de lectura.', { tone: 'error' });
        },
      });
      writerRef.current = writer;

      const target = clampPage(parsePageLocator(resume.locator) ?? resume.page ?? 1, opened.pageCount);
      setInitialPage(target);
      setCurrentPage(target);
      scrollIdRef.current += 1;
      setScrollRequest({ page: target, id: scrollIdRef.current });

      const [textFound, entries] = await Promise.all([
        opened.probeText().catch(() => true),
        opened.getOutline().catch(() => [] as PdfOutlineEntry[]),
      ]);
      if (cancelled) return;
      setHasText(textFound);
      setOutline(entries);
      setStatus('ready');
    };

    run().catch((cause) => {
      if (cancelled) return;
      setError(toPdfReaderError(cause));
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
      const opened = engineRef.current;
      engineRef.current = null;
      if (opened) opened.destroy();
    };
  }, [bookId, attempt, password, libraryStatus]);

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

  // --- Progreso: cada cambio de página se refleja al instante y se guarda con retardo ---
  const scheduleProgress = useCallback(
    (page: number, total: number) => {
      if (total < 1) return;
      const clamped = clampPage(page, total);
      const snapshot: ProgressSnapshot = {
        locator: pageLocator(clamped),
        chapter: pageChapterLabel(clamped, total),
        percentage: pagePercentage(clamped, total),
        page: clamped,
        totalPages: total,
      };
      writeProgressMirror({ bookId, ...snapshot, at: new Date().toISOString() });
      writerRef.current?.schedule(snapshot);
    },
    [bookId],
  );

  useEffect(() => {
    if (status !== 'ready' || pageCount < 1) return;
    scheduleProgress(currentPage, pageCount);
  }, [status, currentPage, pageCount, scheduleProgress]);

  const searchRef = useRef(search);
  searchRef.current = search;

  // --- Acciones estables ---
  const actionsRef = useRef<PdfReaderActions | null>(null);
  if (!actionsRef.current) {
    const applyView = (updater: (current: PdfViewSettings) => PdfViewSettings) => {
      setViewState((current) => normalizePdfViewSettings(updater(current)));
    };
    const jumpTo = (page: number) => {
      const total = pageCountRef.current;
      if (total < 1) return;
      const target = clampPage(page, total);
      setCurrentPage(target);
      scrollIdRef.current += 1;
      setScrollRequest({ page: target, id: scrollIdRef.current });
    };
    const activateMatch = (index: number) => {
      const current = searchRef.current;
      if (current.matches.length === 0) return;
      const safe = ((index % current.matches.length) + current.matches.length) % current.matches.length;
      const match = current.matches[safe];
      setSearch({ ...current, activeIndex: safe });
      if (match) jumpTo(match.page);
    };
    actionsRef.current = {
      next: () => jumpTo(currentPageRef.current + 1),
      prev: () => jumpTo(currentPageRef.current - 1),
      goToStart: () => jumpTo(1),
      goToEnd: () => jumpTo(pageCountRef.current),
      goToPage: (page) => jumpTo(page),
      reportVisiblePage: (page) => {
        const total = pageCountRef.current;
        if (total < 1) return;
        const target = clampPage(page, total);
        setCurrentPage((current) => (current === target ? current : target));
      },
      setView: (patch) => applyView((current) => ({ ...current, ...patch })),
      setLayout: (layout) => applyView((current) => ({ ...current, layout })),
      setZoomMode: (mode) => applyView((current) => ({ ...current, zoomMode: mode })),
      setZoomPercent: (percent) =>
        applyView((current) => ({ ...current, zoomMode: 'custom', zoomPercent: clampZoom(percent) })),
      zoomBy: (direction, effectivePercent) =>
        applyView((current) => ({
          ...current,
          zoomMode: 'custom',
          zoomPercent: clampZoom(stepZoomPercent(effectivePercent, direction)),
        })),
      rotate: (direction) => applyView((current) => ({ ...current, rotation: rotatePdfView(current.rotation, direction) })),
      resetView: () => setViewState(DEFAULT_PDF_VIEW_SETTINGS),
      search: async (query, options) => {
        const opened = engineRef.current;
        if (!opened) return { matches: [], truncated: false, pagesScanned: 0 };
        const response = await opened.search(query, {
          limit: options?.limit ?? 200,
          signal: options?.signal,
          onProgress: options?.onProgress,
        });
        setSearch({ query, matches: response.matches, truncated: response.truncated, activeIndex: 0 });
        if (response.matches.length > 0) {
          const total = pageCountRef.current;
          const target = clampPage(response.matches[0].page, total);
          setCurrentPage(target);
          scrollIdRef.current += 1;
          setScrollRequest({ page: target, id: scrollIdRef.current });
        }
        return response;
      },
      clearSearch: () => setSearch(EMPTY_SEARCH),
      setActiveMatch: (index) => activateMatch(index),
      nextMatch: () => activateMatch(searchRef.current.activeIndex + 1),
      prevMatch: () => activateMatch(searchRef.current.activeIndex - 1),
      getLinks: (page) => {
        const cache = linksCacheRef.current;
        const cached = cache.get(page);
        if (cached) return cached;
        const opened = engineRef.current;
        if (!opened) return Promise.resolve([]);
        const request = opened.getPageLinks(page).catch(() => {
          cache.delete(page);
          return [] as PdfLink[];
        });
        cache.set(page, request);
        return request;
      },
      submitPassword: (next) => {
        setPassword(next);
        setAttempt((value) => value + 1);
      },
      retry: () => {
        setAttempt((value) => value + 1);
      },
    };
  }
  const actions = actionsRef.current;

  const errorInfo = error ? describePdfError(error) : null;

  return {
    status,
    error,
    errorInfo,
    engine,
    pageCount,
    currentPage,
    initialPage,
    scrollRequest,
    hasText,
    outline,
    view,
    search,
    saveFailed,
    actions,
  };
}
