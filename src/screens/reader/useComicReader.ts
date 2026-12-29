import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import type { ReaderErrorInfo } from '@/reader/epub/epubErrors';
import { ReaderError } from '@/reader/epub/epubErrors';
import { openComicArchive, type ComicArchive, type ComicArchiveKind } from '@/reader/comic/comicArchive';
import { describeComicError } from '@/reader/comic/comicErrors';
import { buildSpreads, spreadIndexForPage } from '@/reader/comic/comicPages';
import { pageChapterLabel, pageLocator, pagePercentage, parsePageLocator } from '@/reader/pdf/pdfLocator';
import {
  PROGRESS_WRITE_DELAY_MS,
  createProgressWriter,
  loadResumePoint,
  writeProgressMirror,
  type ProgressSnapshot,
  type ProgressWriter,
} from '@/services/reading/readingProgressService';
import { usePreferences } from '@/settings/PreferencesContext';
import { filesRepository } from '@/storage/repositories';

export type ComicReaderStatus = 'loading' | 'ready' | 'error';

/** Ancho mínimo de ventana para mostrar dos páginas a la vez. */
export const COMIC_DOUBLE_MIN_WIDTH = 700;
export const COMIC_ZOOM_LIMITS = { min: 50, max: 400, step: 25 } as const;

export interface ComicPageDims {
  width: number;
  height: number;
}

export interface ComicReaderActions {
  next: () => void;
  prev: () => void;
  goToStart: () => void;
  goToEnd: () => void;
  goToPage: (page: number) => void;
  setZoomPercent: (percent: number) => void;
  zoomBy: (direction: 1 | -1) => void;
  resetZoom: () => void;
  setPageDims: (index: number, width: number, height: number) => void;
  retry: () => void;
}

export interface ComicReaderResult {
  status: ComicReaderStatus;
  errorInfo: ReaderErrorInfo | null;
  /** Archivo de cómic abierto (para las miniaturas del panel de navegación). */
  archive: ComicArchive | null;
  pageCount: number;
  /** Página actual (1-based): la última del pliego visible. */
  currentPage: number;
  /** Índices (0-based) de las páginas del pliego visible. */
  spread: number[];
  spreadIndex: number;
  spreadCount: number;
  /** true si se están mostrando dos páginas a la vez de verdad. */
  doubleActive: boolean;
  zoomPercent: number;
  /** Object URLs de las páginas cargadas (actual y contiguas). */
  urls: Record<number, string>;
  /** Tamaño natural de las imágenes ya cargadas. */
  dims: Record<number, ComicPageDims>;
  saveFailed: boolean;
  percent: number;
  positionLabel: string | null;
  actions: ComicReaderActions;
}

function clampPage(page: number, total: number): number {
  if (!Number.isFinite(page) || total < 1) return 1;
  return Math.min(total, Math.max(1, Math.floor(page)));
}

function lastPageOfSpread(spreads: number[][], index: number): number {
  const spread = spreads[index];
  if (!spread || spread.length === 0) return 1;
  return spread[spread.length - 1] + 1;
}

/**
 * Abre un cómic CBZ/CBR guardado en IndexedDB, mantiene las páginas contiguas
 * precargadas (y libera las que quedan lejos) y guarda el progreso por página
 * con el mismo sistema que el lector PDF.
 */
export function useComicReader(bookId: string, availableWidth: number): ComicReaderResult {
  const { books, recordProgress, status: libraryStatus } = useLibrary();
  const { preferences } = usePreferences();
  const { toast } = useToast();

  const [status, setStatus] = useState<ComicReaderStatus>('loading');
  const [error, setError] = useState<unknown>(null);
  const [archive, setArchive] = useState<ComicArchive | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoomPercent, setZoomPercentState] = useState(100);
  const [urls, setUrls] = useState<Record<number, string>>({});
  const [dims, setDims] = useState<Record<number, ComicPageDims>>({});
  const [saveFailed, setSaveFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const archiveRef = useRef<ComicArchive | null>(null);
  const writerRef = useRef<ProgressWriter | null>(null);
  const urlsRef = useRef(new Map<number, string>());
  const wantedRef = useRef<Set<number>>(new Set());
  const loadingRef = useRef<Set<number>>(new Set());
  const failedRef = useRef<Set<number>>(new Set());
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
  const zoomRef = useRef(zoomPercent);
  zoomRef.current = zoomPercent;

  const doubleActive = preferences.comic.doublePage && availableWidth >= COMIC_DOUBLE_MIN_WIDTH;
  const spreads = useMemo(() => buildSpreads(pageCount, { doublePage: doubleActive }), [pageCount, doubleActive]);
  const spreadsRef = useRef(spreads);
  spreadsRef.current = spreads;
  const spreadIndex = spreads.length > 0 ? spreadIndexForPage(spreads, Math.min(pageCount - 1, Math.max(0, currentPage - 1))) : 0;
  const spread = spreads[spreadIndex] ?? [];

  // --- Apertura del archivo ---
  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError(null);
    setArchive(null);
    setSaveFailed(false);
    setPageCount(0);
    setCurrentPage(1);
    setUrls({});
    setDims({});
    if (libraryStatus === 'loading') return undefined;

    const run = async () => {
      if (libraryStatus === 'error') {
        throw new ReaderError('load-failed', 'No se pudo leer la biblioteca guardada en este dispositivo.');
      }
      const book = booksRef.current.find((item) => item.id === bookId);
      if (!book) throw new ReaderError('book-not-found');
      if (book.format !== 'cbz' && book.format !== 'cbr') throw new ReaderError('unsupported');
      if (book.isDemo || !book.fileRef) throw new ReaderError('file-missing');
      let file: Awaited<ReturnType<typeof filesRepository.get>>;
      try {
        file = await filesRepository.get(book.fileRef);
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
      const kind: ComicArchiveKind = book.format === 'cbr' ? 'cbr' : 'cbz';
      const archive = await openComicArchive(buffer, kind);
      if (cancelled) {
        archive.close();
        return;
      }
      archiveRef.current = archive;
      setArchive(archive);
      failedRef.current.clear();
      const total = archive.pages.length;
      const resume = await loadResumePoint(book.id);
      if (cancelled) {
        archive.close();
        archiveRef.current = null;
        return;
      }
      const savedPage = parsePageLocator(resume.locator) ?? resume.page ?? 1;
      setPageCount(total);
      setCurrentPage(clampPage(savedPage, total));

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
          toastRef.current('No se pudo guardar la página del cómic.', { tone: 'error' });
        },
      });
      writerRef.current = writer;
      setStatus('ready');
    };

    run().catch((cause) => {
      if (cancelled) return;
      setError(cause);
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
      const opened = archiveRef.current;
      archiveRef.current = null;
      setArchive(null);
      if (opened) opened.close();
      for (const url of urlsRef.current.values()) URL.revokeObjectURL(url);
      urlsRef.current.clear();
      loadingRef.current.clear();
      wantedRef.current = new Set();
    };
  }, [bookId, attempt, libraryStatus]);

  // --- Al cambiar el pliego (doble página, ancho…) se conserva la página visible ---
  useEffect(() => {
    if (pageCount < 1 || spreads.length === 0) return;
    setCurrentPage((prev) => {
      const target = lastPageOfSpread(spreads, spreadIndexForPage(spreads, Math.min(pageCount - 1, Math.max(0, prev - 1))));
      return target === prev ? prev : target;
    });
  }, [spreads, pageCount]);

  // --- Zoom: al cambiar el encaje se vuelve al 100 % ---
  const fitRef = useRef(preferences.comic.fit);
  useEffect(() => {
    if (fitRef.current === preferences.comic.fit) return;
    fitRef.current = preferences.comic.fit;
    setZoomPercentState(100);
  }, [preferences.comic.fit]);

  // --- Carga de páginas: pliego actual y contiguos; se revocan las lejanas ---
  const loadPage = useCallback(async (index: number) => {
    const archive = archiveRef.current;
    if (!archive) return;
    if (urlsRef.current.has(index) || loadingRef.current.has(index) || failedRef.current.has(index)) return;
    if (index < 0 || index >= archive.pages.length) return;
    loadingRef.current.add(index);
    try {
      const blob = await archive.readPage(archive.pages[index]);
      if (archiveRef.current !== archive) return;
      const url = URL.createObjectURL(blob);
      if (!wantedRef.current.has(index)) {
        URL.revokeObjectURL(url);
        return;
      }
      urlsRef.current.set(index, url);
      setUrls(Object.fromEntries(urlsRef.current));
    } catch {
      failedRef.current.add(index);
    } finally {
      loadingRef.current.delete(index);
    }
  }, []);

  useEffect(() => {
    if (status !== 'ready' || spreads.length === 0) return;
    const wanted = new Set<number>();
    for (const offset of [-1, 0, 1]) {
      const neighbour = spreads[spreadIndex + offset];
      if (neighbour) neighbour.forEach((index) => wanted.add(index));
    }
    wantedRef.current = wanted;
    for (const [index, url] of Array.from(urlsRef.current.entries())) {
      if (!wanted.has(index)) {
        URL.revokeObjectURL(url);
        urlsRef.current.delete(index);
        setUrls(Object.fromEntries(urlsRef.current));
      }
    }
    for (const index of wanted) void loadPage(index);
  }, [status, spreadIndex, spreads, loadPage]);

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

  // --- Acciones ---
  const actions = useMemo<ComicReaderActions>(() => {
    const jumpToSpread = (index: number) => {
      const list = spreadsRef.current;
      const total = pageCountRef.current;
      if (list.length === 0 || total < 1) return;
      const clamped = Math.min(list.length - 1, Math.max(0, index));
      setCurrentPage(lastPageOfSpread(list, clamped));
    };
    const goToPage = (page: number) => {
      const total = pageCountRef.current;
      const list = spreadsRef.current;
      if (total < 1 || list.length === 0) return;
      const target = clampPage(page, total);
      jumpToSpread(spreadIndexForPage(list, target - 1));
    };
    const setZoom = (value: number) => {
      const { min, max, step } = COMIC_ZOOM_LIMITS;
      const rounded = Math.round(value / step) * step;
      setZoomPercentState(Math.min(max, Math.max(min, rounded)));
    };
    return {
      next: () => {
        const list = spreadsRef.current;
        const index = spreadIndexForPage(list, Math.min(pageCountRef.current - 1, Math.max(0, currentPageRef.current - 1)));
        jumpToSpread(index + 1);
      },
      prev: () => {
        const list = spreadsRef.current;
        const index = spreadIndexForPage(list, Math.min(pageCountRef.current - 1, Math.max(0, currentPageRef.current - 1)));
        jumpToSpread(index - 1);
      },
      goToStart: () => goToPage(1),
      goToEnd: () => goToPage(pageCountRef.current),
      goToPage,
      setZoomPercent: setZoom,
      zoomBy: (direction) => setZoom(zoomRef.current + direction * COMIC_ZOOM_LIMITS.step),
      resetZoom: () => setZoomPercentState(100),
      setPageDims: (index, width, height) => {
        if (!(width > 0) || !(height > 0)) return;
        setDims((prev) => {
          const existing = prev[index];
          if (existing && existing.width === width && existing.height === height) return prev;
          return { ...prev, [index]: { width, height } };
        });
      },
      retry: () => {
        failedRef.current.clear();
        setAttempt((value) => value + 1);
      },
    };
  }, []);

  const errorInfo = status === 'error' ? describeComicError(error) : null;
  const percent = pageCount > 0 ? pagePercentage(currentPage, pageCount) : 0;
  let positionLabel: string | null = null;
  if (pageCount > 0) {
    if (spread.length > 1) {
      positionLabel = `Páginas ${spread[0] + 1}–${spread[spread.length - 1] + 1} de ${pageCount}`;
    } else {
      positionLabel = `Página ${currentPage} de ${pageCount}`;
    }
  }

  return {
    status,
    errorInfo,
    archive,
    pageCount,
    currentPage,
    spread,
    spreadIndex,
    spreadCount: spreads.length,
    doubleActive,
    zoomPercent,
    urls,
    dims,
    saveFailed,
    percent,
    positionLabel,
    actions,
  };
}
