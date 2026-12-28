import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Bookmark, CircleAlert, List, LoaderCircle, RotateCcw, Search, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import type { ReadingPreferences, ThemeName } from '@/models';
import { ROUTES } from '@/navigation/routes';
import type { ReaderSearchResult } from '@/reader/epub/EpubReaderEngine';
import { mapReaderKey, type ReaderKeyAction, type ReaderTapZone } from '@/reader/epub/readerKeys';
import { READER_THEME_COLORS } from '@/reader/epub/epubTheme';
import type { TocEntry } from '@/reader/epub/epubToc';
import { DEFAULT_READING_PREFERENCES } from '@/settings/preferences';
import { usePreferences } from '@/settings/PreferencesContext';
import { ReaderBookmarksPanel } from './ReaderBookmarksPanel';
import { ReaderBottomBar } from './ReaderBottomBar';
import { ReaderSearchPanel } from './ReaderSearchPanel';
import { ReaderSettingsPanel } from './ReaderSettingsPanel';
import { ReaderSheet } from './ReaderSheet';
import { ReaderTocPanel } from './ReaderTocPanel';
import { ReaderTopBar } from './ReaderTopBar';
import type { ReaderPanelKind } from './panels';
import { useEpubReader, type ReaderActions } from './useEpubReader';

const HIGHLIGHT_MS = 6000;

const PANEL_META: Record<ReaderPanelKind, { title: string; subtitle: string; icon: ReactNode }> = {
  toc: { title: 'Índice', subtitle: 'Capítulos y secciones del libro', icon: <List size={18} /> },
  search: { title: 'Buscar en el libro', subtitle: 'Palabras o frases en todo el texto', icon: <Search size={18} /> },
  bookmarks: { title: 'Marcadores', subtitle: 'Vuelve a los puntos que guardes', icon: <Bookmark size={18} /> },
  settings: { title: 'Ajustes de lectura', subtitle: 'Tipografía, tema y disposición', icon: <SlidersHorizontal size={18} /> },
};

/**
 * Lector EPUB a pantalla completa: abre el archivo real guardado en IndexedDB,
 * muestra el contenido del libro y ofrece índice, búsqueda, marcadores, ajustes
 * y progreso persistente. Vive fuera de la estructura común de la app.
 */
export function EpubReaderScreen() {
  const { bookId = '' } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { books } = useLibrary();
  const { preferences, updatePreferences, updateReading } = usePreferences();
  const book = useMemo(() => books.find((item) => item.id === bookId), [books, bookId]);

  const [panel, setPanel] = useState<ReaderPanelKind | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const panelRef = useRef<ReaderPanelKind | null>(null);
  panelRef.current = panel;
  const prefsRef = useRef(preferences);
  prefsRef.current = preferences;
  const actionsRef = useRef<ReaderActions | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlightApplyRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHighlightTimers = useCallback(() => {
    if (highlightApplyRef.current) {
      clearTimeout(highlightApplyRef.current);
      highlightApplyRef.current = null;
    }
    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearHighlightTimers, [clearHighlightTimers]);

  // Toques en el área de lectura: laterales pasan de página, el centro oculta las barras.
  const handleTapZone = useCallback((zone: ReaderTapZone) => {
    const actions = actionsRef.current;
    if (!actions) return;
    if (prefsRef.current.reading.layout === 'scrolled') {
      setChromeVisible((visible) => !visible);
      return;
    }
    if (zone === 'left') actions.prev();
    else if (zone === 'right') actions.next();
    else setChromeVisible((visible) => !visible);
  }, []);

  // Teclado (dentro del iframe del libro y en la ventana).
  const handleKeyAction = useCallback((action: ReaderKeyAction) => {
    const actions = actionsRef.current;
    if (!actions) return;
    if (action === 'escape') {
      if (panelRef.current) setPanel(null);
      else setChromeVisible((visible) => !visible);
      return;
    }
    if (panelRef.current) return;
    if (action === 'next') actions.next();
    else if (action === 'prev') actions.prev();
    else if (action === 'start') actions.goToStart();
    else if (action === 'end') actions.goToEnd();
  }, []);

  const reader = useEpubReader(bookId, { onTapZone: handleTapZone, onKey: handleKeyAction });
  actionsRef.current = reader.actions;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = mapReaderKey(event);
      if (!action) return;
      if (action === 'escape' && panelRef.current) return; // Lo cierra el propio panel.
      event.preventDefault();
      handleKeyAction(action);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleKeyAction]);

  const handleBack = useCallback(() => {
    navigate(book ? ROUTES.book(book.id) : ROUTES.library);
  }, [book, navigate]);

  const openPanel = useCallback((kind: ReaderPanelKind) => {
    setChromeVisible(true);
    setPanel(kind);
  }, []);

  const closePanel = useCallback(() => {
    setPanel(null);
  }, []);

  const handleSelectToc = useCallback(
    async (entry: TocEntry) => {
      const actions = actionsRef.current;
      if (!actions) return;
      await actions.goToEntry(entry);
      setPanel(null);
    },
    [],
  );

  const handleJumpToResult = useCallback(
    async (result: ReaderSearchResult) => {
      const actions = actionsRef.current;
      if (!actions) return;
      clearHighlightTimers();
      setPanel(null);
      const ok = await actions.goToCfi(result.cfi);
      if (!ok) return;
      highlightApplyRef.current = setTimeout(() => {
        highlightApplyRef.current = null;
        actions.highlightSearch(result.cfi);
        highlightTimerRef.current = setTimeout(() => {
          highlightTimerRef.current = null;
          actions.clearSearchHighlight();
        }, HIGHLIGHT_MS);
      }, 180);
    },
    [clearHighlightTimers],
  );

  const handleJumpToBookmark = useCallback(async (locator: string) => {
    const actions = actionsRef.current;
    if (!actions) return;
    const ok = await actions.goToCfi(locator);
    if (ok) setPanel(null);
  }, []);

  const handleReadingChange = useCallback(
    (patch: Partial<ReadingPreferences>) => {
      void updateReading(patch).catch(() => {
        toast('No se pudieron guardar los ajustes de lectura.', { tone: 'error' });
      });
    },
    [toast, updateReading],
  );

  const handleThemeChange = useCallback(
    (theme: ThemeName) => {
      void updatePreferences({ theme }).catch(() => {
        toast('No se pudo guardar el tema.', { tone: 'error' });
      });
    },
    [toast, updatePreferences],
  );

  const handleResetSettings = useCallback(() => {
    handleReadingChange({ ...DEFAULT_READING_PREFERENCES });
  }, [handleReadingChange]);

  const colors = READER_THEME_COLORS[preferences.theme];
  const themeStyle = {
    '--reader-paper': colors.paper,
    '--reader-ink': colors.ink,
    '--reader-ink-soft': colors.inkSoft,
    '--reader-rule': colors.rule,
    '--reader-link': colors.link,
    '--reader-highlight': colors.highlight,
    '--reader-selection': colors.selection,
  } as CSSProperties;

  const meta = panel ? PANEL_META[panel] : null;

  return (
    <div className="reader" data-reader-theme={preferences.theme} data-reader-layout={preferences.reading.layout} style={themeStyle}>
      <div className="reader__viewport" data-margin={preferences.reading.margin}>
        <div ref={reader.containerRef} className="reader__stage" />
      </div>

      {reader.status === 'loading' && (
        <div className="reader-overlay reader-overlay--loading" role="status" aria-live="polite">
          <LoaderCircle size={30} className="spin reader-overlay__spinner" aria-hidden="true" />
          <p className="reader-overlay__title">Abriendo «{book?.title ?? 'tu libro'}»…</p>
          <p className="reader-overlay__text">Preparando el texto y recuperando tu posición.</p>
        </div>
      )}

      {reader.status === 'error' && reader.errorInfo && (
        <div className="reader-overlay reader-overlay--error">
          <div className="reader-error" role="alert">
            <span className="reader-error__icon" aria-hidden="true">
              <CircleAlert size={26} />
            </span>
            <h1 className="reader-error__title">{reader.errorInfo.title}</h1>
            {book && <p className="reader-error__book">«{book.title}»</p>}
            <p className="reader-error__message">{reader.errorInfo.message}</p>
            {reader.errorInfo.hint && <p className="reader-error__hint">{reader.errorInfo.hint}</p>}
            <div className="reader-error__actions">
              {reader.errorInfo.canRetry && (
                <Button variant="primary" icon={<RotateCcw size={16} />} onClick={reader.retry}>
                  Reintentar
                </Button>
              )}
              <Button
                variant={reader.errorInfo.canRetry ? 'secondary' : 'primary'}
                icon={<ArrowLeft size={16} />}
                onClick={() => navigate(ROUTES.library)}
              >
                Volver a la biblioteca
              </Button>
            </div>
          </div>
        </div>
      )}

      {reader.status === 'ready' && (
        <>
          <ReaderTopBar
            visible={chromeVisible}
            title={book?.title ?? 'Lectura'}
            chapter={reader.position?.chapterLabel ?? null}
            activePanel={panel}
            onBack={handleBack}
            onOpenPanel={openPanel}
          />
          {reader.saveFailed && (
            <p className="reader-save-warning" role="status">
              No se pudo guardar la posición. Se volverá a intentar al pasar de página.
            </p>
          )}
          <ReaderBottomBar
            visible={chromeVisible}
            position={reader.position}
            onPrev={() => reader.actions.prev()}
            onNext={() => reader.actions.next()}
            onPrevChapter={() => reader.actions.previousChapter()}
            onNextChapter={() => reader.actions.nextChapter()}
            onOpenToc={() => openPanel('toc')}
            onSeek={(percent) => {
              void reader.actions.goToPercentage(percent);
            }}
          />
        </>
      )}

      <ReaderSheet
        open={panel !== null}
        title={meta?.title ?? ''}
        subtitle={panel === 'toc' ? book?.title : meta?.subtitle}
        icon={meta?.icon}
        onClose={closePanel}
        className={panel ? `reader-sheet--${panel}` : undefined}
      >
        {panel === 'toc' && (
          <ReaderTocPanel
            entries={reader.toc}
            sectionIndex={reader.position?.sectionIndex ?? null}
            onSelect={(entry) => void handleSelectToc(entry)}
          />
        )}
        {panel === 'search' && (
          <ReaderSearchPanel onSearch={reader.actions.search} onJump={(result) => void handleJumpToResult(result)} />
        )}
        {panel === 'bookmarks' && (
          <ReaderBookmarksPanel
            bookId={bookId}
            position={reader.position}
            onJump={(locator) => void handleJumpToBookmark(locator)}
          />
        )}
        {panel === 'settings' && (
          <ReaderSettingsPanel
            reading={preferences.reading}
            theme={preferences.theme}
            onReading={handleReadingChange}
            onTheme={handleThemeChange}
            onReset={handleResetSettings}
          />
        )}
      </ReaderSheet>
    </div>
  );
}
