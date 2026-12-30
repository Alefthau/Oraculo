import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bookmark,
  CircleAlert,
  Headphones,
  Highlighter,
  List,
  LoaderCircle,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import type { Annotation, AnnotationColorKey, ReadingPreferences, ThemeName } from '@/models';
import { ROUTES } from '@/navigation/routes';
import type {
  EpubAnnotationClick,
  EpubSelectionInfo,
  ReaderPosition,
  ReaderSearchResult,
} from '@/reader/epub/EpubReaderEngine';
import { mapReaderKey, type ReaderKeyAction, type ReaderTapZone } from '@/reader/epub/readerKeys';
import { READER_THEME_COLORS } from '@/reader/epub/epubTheme';
import type { TocEntry } from '@/reader/epub/epubToc';
import { useKeepScreenAwake } from '@/reader/screen/useKeepScreenAwake';
import { bookTextAnnotations, isTextAnnotation } from '@/services/reading/annotationQueries';
import { bilingualEntries as buildBilingualEntries } from '@/services/translations/translationService';
import { DEFAULT_READING_PREFERENCES } from '@/settings/preferences';
import { usePreferences } from '@/settings/PreferencesContext';
import { copyTextToClipboard } from '@/utils/clipboard';
import { ReaderAnnotationEditor, type AnnotationEditorValues } from './ReaderAnnotationEditor';
import { ReaderAnnotationsPanel } from './ReaderAnnotationsPanel';
import { ReaderBookmarksPanel } from './ReaderBookmarksPanel';
import { ReaderBottomBar } from './ReaderBottomBar';
import { ReaderListenPanel } from './ReaderListenPanel';
import { ReaderSearchPanel } from './ReaderSearchPanel';
import { ReaderSelectionMenu, type SelectionAnchorRect } from './ReaderSelectionMenu';
import { ReaderSettingsPanel } from './ReaderSettingsPanel';
import { ReaderSheet } from './ReaderSheet';
import { ReaderTocPanel } from './ReaderTocPanel';
import { ReaderTopBar } from './ReaderTopBar';
import { ReaderTranslationPanel, type ReaderTranslationSource } from './ReaderTranslationPanel';
import { ReaderTtsBar } from './ReaderTtsBar';
import { readBilingualPreference, writeBilingualPreference } from './bilingualPreference';
import type { ReaderPanelKind } from './panels';
import { useEpubReader, type ReaderActions } from './useEpubReader';
import { useEpubTts } from './useEpubTts';

const HIGHLIGHT_MS = 6000;
const PAGE_TURN_MS = 460;

const PANEL_META: Record<ReaderPanelKind, { title: string; subtitle: string; icon: ReactNode }> = {
  toc: { title: 'Índice', subtitle: 'Capítulos y secciones del libro', icon: <List size={18} /> },
  search: { title: 'Buscar en el libro', subtitle: 'Palabras o frases en todo el texto', icon: <Search size={18} /> },
  bookmarks: { title: 'Marcadores', subtitle: 'Vuelve a los puntos que guardes', icon: <Bookmark size={18} /> },
  annotations: {
    title: 'Notas y anotaciones',
    subtitle: 'Resaltados, subrayados y notas del libro',
    icon: <Highlighter size={18} />,
  },
  settings: { title: 'Ajustes de lectura', subtitle: 'Tipografía, tema y disposición', icon: <SlidersHorizontal size={18} /> },
  listen: {
    title: 'Escuchar',
    subtitle: 'Lee el libro en voz alta con la voz de tu dispositivo',
    icon: <Headphones size={18} />,
  },
};

/**
 * Lector EPUB a pantalla completa: abre el archivo real guardado en IndexedDB,
 * muestra el contenido del libro y ofrece índice, búsqueda, marcadores, ajustes
 * y progreso persistente. Vive fuera de la estructura común de la app.
 */
export function EpubReaderScreen() {
  const { bookId = '' } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const { books, annotations, addAnnotation, addQuote, updateAnnotation, removeAnnotation, translationSegments } = useLibrary();
  const { preferences, updatePreferences, updateReading } = usePreferences();
  useKeepScreenAwake(preferences.reading.keepScreenAwake);
  const book = useMemo(() => books.find((item) => item.id === bookId), [books, bookId]);

  const [panel, setPanel] = useState<ReaderPanelKind | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [selection, setSelection] = useState<EpubSelectionInfo | null>(null);
  const [selectionBusy, setSelectionBusy] = useState(false);
  const [noteDraft, setNoteDraft] = useState<EpubSelectionInfo | null>(null);
  const [editing, setEditing] = useState<{ id: string; rect: SelectionAnchorRect | null } | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [translationSource, setTranslationSource] = useState<ReaderTranslationSource | null>(null);
  const [bilingualEnabled, setBilingualEnabled] = useState<boolean>(() => readBilingualPreference());
  const panelRef = useRef<ReaderPanelKind | null>(null);
  panelRef.current = panel;
  const prefsRef = useRef(preferences);
  prefsRef.current = preferences;
  const actionsRef = useRef<ReaderActions | null>(null);
  const positionRef = useRef<ReaderPosition | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const highlightApplyRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jumpedAnnRef = useRef<string | null>(null);
  const pageTurnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pageTurnKeyRef = useRef(0);
  const [pageTurn, setPageTurn] = useState<{ direction: 'next' | 'prev'; key: number } | null>(null);
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = Boolean(selection || noteDraft || editing || translationSource);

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

  useEffect(
    () => () => {
      if (pageTurnTimerRef.current) clearTimeout(pageTurnTimerRef.current);
    },
    [],
  );

  // Hoja que gira al pasar de página (solo EPUB paginado y sin movimiento reducido).
  const triggerPageTurn = useCallback((direction: 'next' | 'prev') => {
    pageTurnKeyRef.current += 1;
    setPageTurn({ direction, key: pageTurnKeyRef.current });
    if (pageTurnTimerRef.current) clearTimeout(pageTurnTimerRef.current);
    pageTurnTimerRef.current = setTimeout(() => {
      pageTurnTimerRef.current = null;
      setPageTurn(null);
    }, PAGE_TURN_MS);
  }, []);

  const turnPage = useCallback(
    (direction: 'next' | 'prev') => {
      const actions = actionsRef.current;
      if (!actions) return;
      const position = positionRef.current;
      if (direction === 'next' ? position?.atEnd : position?.atStart) return;
      const reading = prefsRef.current.reading;
      if (reading.pageTurnEffect && !prefsRef.current.reducedMotion && reading.layout === 'paginated') {
        triggerPageTurn(direction);
      }
      if (direction === 'next') actions.next();
      else actions.prev();
    },
    [triggerPageTurn],
  );

  // Toques en el área de lectura: laterales pasan de página, el centro oculta las barras.
  const handleTapZone = useCallback((zone: ReaderTapZone) => {
    if (!actionsRef.current) return;
    setSelection(null);
    if (prefsRef.current.reading.layout === 'scrolled') {
      setChromeVisible((visible) => !visible);
      return;
    }
    if (zone === 'left') turnPage('prev');
    else if (zone === 'right') turnPage('next');
    else setChromeVisible((visible) => !visible);
  }, [turnPage]);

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
    if (action === 'next') turnPage('next');
    else if (action === 'prev') turnPage('prev');
    else if (action === 'start') actions.goToStart();
    else if (action === 'end') actions.goToEnd();
  }, [turnPage]);

  const handleSelection = useCallback((next: EpubSelectionInfo | null) => {
    setSelection(next);
    if (next) setNoteDraft(null);
  }, []);

  const handleAnnotationClick = useCallback((click: EpubAnnotationClick) => {
    setSelection(null);
    setNoteDraft(null);
    setEditing({ id: click.id, rect: click.rect });
  }, []);

  const languageTo = preferences.translation.targetLanguage;
  const languageFrom = useMemo(() => {
    const code = (book?.language ?? '').trim().toLowerCase();
    return /^[a-z]{2}$/.test(code) ? code : 'auto';
  }, [book?.language]);
  const bilingualList = useMemo(
    () => buildBilingualEntries(translationSegments, bookId, languageTo),
    [translationSegments, bookId, languageTo],
  );

  const reader = useEpubReader(bookId, {
    onTapZone: handleTapZone,
    onKey: handleKeyAction,
    onSelection: handleSelection,
    onAnnotationClick: handleAnnotationClick,
    bilingualEnabled,
    bilingualEntries: bilingualList,
  });
  actionsRef.current = reader.actions;
  positionRef.current = reader.position;

  const tts = useEpubTts(reader.actions, {
    sectionIndex: reader.position?.sectionIndex ?? null,
    language: book?.language,
    ready: reader.status === 'ready',
  });

  // Un error de la voz se avisa con un toast si el panel de escuchar está cerrado.
  useEffect(() => {
    if (!tts.error) return;
    if (panelRef.current === 'listen') return;
    toast(tts.error, { tone: 'error' });
  }, [tts.error, toast]);

  // Al cambiar de página o de capítulo se oculta el menú de selección.
  const positionCfi = reader.position?.cfi ?? null;
  useEffect(() => {
    setSelection(null);
  }, [positionCfi]);

  const editingAnnotation = useMemo(() => {
    if (!editing) return null;
    return bookTextAnnotations(annotations, bookId).find((item) => item.id === editing.id) ?? null;
  }, [annotations, bookId, editing]);

  useEffect(() => {
    if (editing && !editingAnnotation) setEditing(null);
  }, [editing, editingAnnotation]);

  // Salto directo desde la ficha: /read/:id?ann=<id>
  const targetAnnotationId = searchParams.get('ann');
  useEffect(() => {
    if (reader.status !== 'ready' || !targetAnnotationId || jumpedAnnRef.current === targetAnnotationId) return;
    const target = annotations.find(
      (item) => item.id === targetAnnotationId && item.bookId === bookId && isTextAnnotation(item),
    );
    if (!target) return;
    jumpedAnnRef.current = targetAnnotationId;
    void reader.actions.goToCfi(target.locator);
  }, [annotations, bookId, reader.actions, reader.status, targetAnnotationId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (overlayOpenRef.current) return; // El menú de selección y el editor gestionan sus propias teclas.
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
    setSelection(null);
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

  const dismissSelection = useCallback(() => {
    setSelection(null);
    actionsRef.current?.clearSelection();
  }, []);

  const createSelectionAnnotation = useCallback(
    async (type: 'highlight' | 'underline', color: AnnotationColorKey) => {
      const current = selection;
      if (!current || selectionBusy) return;
      setSelectionBusy(true);
      try {
        await addAnnotation({
          bookId,
          type,
          locator: current.cfi,
          quote: current.text,
          color,
          chapter: current.chapterLabel ?? undefined,
          percentage: current.percentage,
        });
        toast(type === 'highlight' ? 'Resaltado guardado.' : 'Subrayado guardado.');
        setSelection(null);
        actionsRef.current?.clearSelection();
      } catch {
        toast('No se pudo guardar la anotación.', { tone: 'error' });
      } finally {
        setSelectionBusy(false);
      }
    },
    [addAnnotation, bookId, selection, selectionBusy, toast],
  );

  const handleSaveQuote = useCallback(async () => {
    const current = selection;
    if (!current || selectionBusy) return;
    setSelectionBusy(true);
    try {
      await addQuote({
        bookId,
        text: current.text,
        source: 'selection',
        locator: current.cfi,
        chapter: current.chapterLabel ?? undefined,
        percentage: current.percentage,
      });
      toast('Cita guardada. Se muestra en la portada y en la ficha del libro.');
      setSelection(null);
      actionsRef.current?.clearSelection();
    } catch {
      toast('No se pudo guardar la cita.', { tone: 'error' });
    } finally {
      setSelectionBusy(false);
    }
  }, [addQuote, bookId, selection, selectionBusy, toast]);
  const handleStartNote = useCallback(() => {
    if (!selection) return;
    setNoteDraft(selection);
    setSelection(null);
  }, [selection]);

  const handleSaveNoteDraft = useCallback(
    async (values: AnnotationEditorValues) => {
      const draft = noteDraft;
      if (!draft || editBusy) return;
      setEditBusy(true);
      try {
        await addAnnotation({
          bookId,
          type: 'note',
          locator: draft.cfi,
          quote: draft.text,
          note: values.note,
          color: values.color,
          chapter: draft.chapterLabel ?? undefined,
          percentage: draft.percentage,
        });
        toast('Nota guardada.');
        setNoteDraft(null);
        actionsRef.current?.clearSelection();
      } catch {
        toast('No se pudo guardar la nota.', { tone: 'error' });
      } finally {
        setEditBusy(false);
      }
    },
    [addAnnotation, bookId, editBusy, noteDraft, toast],
  );

  const handleCancelNoteDraft = useCallback(() => {
    setNoteDraft(null);
    actionsRef.current?.clearSelection();
  }, []);

  const handleStartTranslation = useCallback(() => {
    const current = selection;
    if (!current) return;
    setTranslationSource({
      selectionText: current.markup || current.text,
      selectionPlain: current.text,
      paragraph: current.paragraph,
      chapter: current.chapterLabel,
      location: current.cfi,
    });
    setSelection(null);
    actionsRef.current?.clearSelection();
  }, [selection]);

  const handleCloseTranslation = useCallback(() => {
    setTranslationSource(null);
  }, []);

  const handleBilingualToggle = useCallback(
    (enabled: boolean) => {
      setBilingualEnabled(enabled);
      writeBilingualPreference(enabled);
      if (enabled && bilingualList.length === 0) {
        toast('Aún no hay párrafos traducidos guardados en este libro.', { tone: 'info' });
      }
    },
    [bilingualList.length, toast],
  );

  const handleCopySelection = useCallback(async () => {
    if (!selection) return;
    const ok = await copyTextToClipboard(selection.text);
    toast(ok ? 'Texto copiado.' : 'No se pudo copiar al portapapeles.', { tone: ok ? 'success' : 'error' });
    if (ok) dismissSelection();
  }, [dismissSelection, selection, toast]);

  const handleCopyAnnotation = useCallback(
    async (annotation: Annotation) => {
      const ok = await copyTextToClipboard(annotation.quote?.trim() || annotation.note?.trim() || '');
      toast(ok ? 'Texto copiado.' : 'No se pudo copiar al portapapeles.', { tone: ok ? 'success' : 'error' });
    },
    [toast],
  );

  const handleSaveEdit = useCallback(
    async (values: AnnotationEditorValues) => {
      const target = editingAnnotation;
      if (!target || editBusy) return;
      setEditBusy(true);
      try {
        await updateAnnotation(target.id, { note: values.note, color: values.color });
        toast('Anotación actualizada.');
        setEditing(null);
      } catch {
        toast('No se pudo guardar la anotación.', { tone: 'error' });
      } finally {
        setEditBusy(false);
      }
    },
    [editBusy, editingAnnotation, toast, updateAnnotation],
  );

  const handleDeleteEditing = useCallback(async () => {
    const target = editingAnnotation;
    if (!target || editBusy) return;
    setEditBusy(true);
    try {
      await removeAnnotation(target.id);
      toast('Anotación eliminada.');
      setEditing(null);
    } catch {
      toast('No se pudo eliminar la anotación.', { tone: 'error' });
    } finally {
      setEditBusy(false);
    }
  }, [editBusy, editingAnnotation, removeAnnotation, toast]);

  const handleJumpToAnnotation = useCallback(async (annotation: Annotation) => {
    const actions = actionsRef.current;
    if (!actions) return;
    setPanel(null);
    setSelection(null);
    await actions.goToCfi(annotation.locator);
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

      {pageTurn && (
        <div key={pageTurn.key} className="reader-page-turn" data-direction={pageTurn.direction} aria-hidden="true">
          <div className="reader-page-turn__sheet" />
        </div>
      )}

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
            onPrev={() => turnPage('prev')}
            onNext={() => turnPage('next')}
            onPrevChapter={() => reader.actions.previousChapter()}
            onNextChapter={() => reader.actions.nextChapter()}
            onOpenToc={() => openPanel('toc')}
            onSeek={(percent) => {
              void reader.actions.goToPercentage(percent);
            }}
          />
          <ReaderTtsBar
            status={tts.status}
            raised={chromeVisible}
            onPause={tts.pause}
            onResume={tts.resume}
            onStop={tts.stop}
            onOpen={() => openPanel('listen')}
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
        {panel === 'annotations' && (
          <ReaderAnnotationsPanel
            bookId={bookId}
            format="epub"
            onJump={(annotation) => void handleJumpToAnnotation(annotation)}
          />
        )}
        {panel === 'settings' && (
          <ReaderSettingsPanel
            reading={preferences.reading}
            theme={preferences.theme}
            onReading={handleReadingChange}
            onTheme={handleThemeChange}
            onReset={handleResetSettings}
            bilingualEnabled={bilingualEnabled}
            onBilingual={handleBilingualToggle}
          />
        )}
        {panel === 'listen' && <ReaderListenPanel tts={tts} />}
      </ReaderSheet>

      {reader.status === 'ready' && selection && !noteDraft && !editing && (
        <ReaderSelectionMenu
          rect={selection.rect}
          onHighlight={(color) => void createSelectionAnnotation('highlight', color)}
          onUnderline={(color) => void createSelectionAnnotation('underline', color)}
          onNote={handleStartNote}
          onCopy={() => void handleCopySelection()}
          onQuote={handleSaveQuote}
          onTranslate={handleStartTranslation}
          onClose={dismissSelection}
          busy={selectionBusy}
        />
      )}

      <ReaderTranslationPanel
        open={Boolean(translationSource)}
        bookId={bookId}
        bookTitle={book?.title}
        source={translationSource}
        languageFrom={languageFrom}
        onClose={handleCloseTranslation}
        bilingual={{ enabled: bilingualEnabled, onToggle: handleBilingualToggle }}
      />

      {noteDraft && (
        <ReaderAnnotationEditor
          key={`note-${noteDraft.cfi}`}
          mode="create"
          type="note"
          quote={noteDraft.text}
          color="yellow"
          rect={noteDraft.rect}
          busy={editBusy}
          onSave={(values) => void handleSaveNoteDraft(values)}
          onClose={handleCancelNoteDraft}
        />
      )}

      {editingAnnotation && (
        <ReaderAnnotationEditor
          key={editingAnnotation.id}
          mode="edit"
          type={editingAnnotation.type}
          quote={editingAnnotation.quote}
          note={editingAnnotation.note}
          color={editingAnnotation.color}
          rect={editing?.rect ?? null}
          busy={editBusy}
          onSave={(values) => void handleSaveEdit(values)}
          onDelete={() => void handleDeleteEditing()}
          onCopy={() => void handleCopyAnnotation(editingAnnotation)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
