import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bookmark,
  CircleAlert,
  Highlighter,
  LayoutGrid,
  LoaderCircle,
  Lock,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import type { Annotation, AnnotationColorKey } from '@/models';
import { ROUTES } from '@/navigation/routes';
import type { PdfEngine, PdfLink } from '@/reader/pdf/PdfEngine';
import type { PdfAnnotationClick, PdfAnnotationMark } from '@/reader/pdf/pdfAnnotations';
import { pageChapterLabel, pageLocator, pagePercentage, parsePageLocator } from '@/reader/pdf/pdfLocator';
import { capturePdfParagraph, capturePdfSelection, type PdfSelectionInfo } from '@/reader/pdf/pdfSelection';
import { READER_THEME_COLORS } from '@/reader/epub/epubTheme';
import { mapReaderKey, type ReaderTapZone } from '@/reader/epub/readerKeys';
import type { PdfSearchMatch } from '@/reader/pdf/pdfText';
import {
  computePdfScale,
  scaleToZoomPercent,
  type PdfRotation,
  type PdfZoomMode,
} from '@/reader/pdf/pdfView';
import { bookTextAnnotations, normalizeAnnotationColor } from '@/services/reading/annotationQueries';
import { usePreferences } from '@/settings/PreferencesContext';
import { useKeepScreenAwake } from '@/reader/screen/useKeepScreenAwake';
import { copyTextToClipboard } from '@/utils/clipboard';
import { PdfBookmarksPanel } from './PdfBookmarksPanel';
import { PdfBottomBar } from './PdfBottomBar';
import { PdfNavigationPanel } from './PdfNavigationPanel';
import { PdfPageView } from './PdfPageView';
import { PdfSearchBar } from './PdfSearchBar';
import { PdfSearchPanel } from './PdfSearchPanel';
import { PdfSettingsPanel } from './PdfSettingsPanel';
import { PdfTopBar } from './PdfTopBar';
import { ReaderAnnotationEditor, type AnnotationEditorValues } from './ReaderAnnotationEditor';
import { ReaderAnnotationsPanel } from './ReaderAnnotationsPanel';
import { ReaderSheet } from './ReaderSheet';
import { ReaderSelectionMenu, type SelectionAnchorRect } from './ReaderSelectionMenu';
import { ReaderTranslationPanel, type ReaderTranslationSource } from './ReaderTranslationPanel';
import { escapeHtmlText } from '@/services/translations/translationFormat';
import type { PdfPanelKind } from './pdfPanels';
import { usePdfReader } from './usePdfReader';

/** Franja superior que ocupan la barra y el margen de la página. */
const TOP_INSET = 56;
/** Franja inferior que ocupa la barra inferior. */
const BOTTOM_INSET = 88;
/** Retardo para navegar con la rueda en modo página individual. */
const WHEEL_NAV_DELAY_MS = 350;

const PANEL_META: Record<PdfPanelKind, { title: string; subtitle: string; icon: ReactNode }> = {
  nav: { title: 'Navegación', subtitle: 'Índice del PDF y miniaturas', icon: <LayoutGrid size={18} /> },
  search: { title: 'Buscar en el PDF', subtitle: 'Palabras o frases en todas las páginas', icon: <Search size={18} /> },
  bookmarks: { title: 'Marcadores', subtitle: 'Vuelve a las páginas que guardes', icon: <Bookmark size={18} /> },
  annotations: {
    title: 'Notas y anotaciones',
    subtitle: 'Resaltados, subrayados y notas del PDF',
    icon: <Highlighter size={18} />,
  },
  settings: { title: 'Ajustes de vista', subtitle: 'Disposición, zoom y rotación', icon: <SlidersHorizontal size={18} /> },
};

interface PdfContinuousListProps {
  engine: PdfEngine;
  pageCount: number;
  rotation: PdfRotation;
  zoomMode: PdfZoomMode;
  zoomPercent: number;
  availableWidth: number;
  availableHeight: number;
  visiblePages: Set<number>;
  matchesByPage: Map<number, PdfSearchMatch[]>;
  activeMatchIndex: number;
  loadLinks: (page: number) => Promise<PdfLink[]>;
  onLinkPage: (page: number) => void;
  onLinkUrl: (url: string) => void;
  onTap: (zone: ReaderTapZone) => void;
  annotationsByPage: Map<number, PdfAnnotationMark[]>;
  activeAnnotationId: string | null;
  onAnnotationClick: (click: PdfAnnotationClick) => void;
}

/**
 * Lista de páginas en desplazamiento continuo. Se memoriza para que el paso de
 * página no vuelva a construir la lista de un PDF largo: solo cambia qué
 * páginas están en la ventana de render.
 */
const PdfContinuousList = memo(function PdfContinuousList({
  engine,
  pageCount,
  rotation,
  zoomMode,
  zoomPercent,
  availableWidth,
  availableHeight,
  visiblePages,
  matchesByPage,
  activeMatchIndex,
  loadLinks,
  onLinkPage,
  onLinkUrl,
  onTap,
  annotationsByPage,
  activeAnnotationId,
  onAnnotationClick,
}: PdfContinuousListProps) {
  const pages = useMemo(() => Array.from({ length: pageCount }, (_, index) => index + 1), [pageCount]);
  return (
    <>
      {pages.map((pageNumber) => {
        const metrics = engine.getPageMetrics(pageNumber);
        const totalRotation = (((metrics.rotation + rotation) % 360) + 360) % 360;
        const scale = computePdfScale({
          zoomMode,
          zoomPercent,
          availableWidth,
          availableHeight,
          pageWidth: metrics.width,
          pageHeight: metrics.height,
          rotation: totalRotation as PdfRotation,
          userUnit: metrics.userUnit,
        });
        const pageMatches = matchesByPage.get(pageNumber);
        return (
          <div className="pdf-slot" data-page={pageNumber} key={pageNumber}>
            <PdfPageView
              engine={engine}
              pageNumber={pageNumber}
              scale={scale}
              rotation={rotation}
              render={visiblePages.has(pageNumber)}
              tapZones="center"
              onTap={onTap}
              matches={pageMatches}
              activeMatchIndex={pageMatches ? activeMatchIndex : -1}
              loadLinks={loadLinks}
              onLinkPage={onLinkPage}
              onLinkUrl={onLinkUrl}
              annotations={annotationsByPage.get(pageNumber)}
              activeAnnotationId={activeAnnotationId}
              onAnnotationClick={onAnnotationClick}
            />
          </div>
        );
      })}
    </>
  );
});

/**
 * Lector PDF a pantalla completa: abre el archivo real guardado en IndexedDB
 * con PDF.js y ofrece navegación por páginas, miniaturas, índice interno,
 * enlaces, búsqueda, zoom, rotación, marcadores y progreso persistente.
 */
export function PdfReaderScreen() {
  const { bookId = '' } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const { books, annotations, addAnnotation, addQuote, updateAnnotation, removeAnnotation } = useLibrary();
  const { preferences } = usePreferences();
  useKeepScreenAwake(preferences.reading.keepScreenAwake);
  const book = useMemo(() => books.find((item) => item.id === bookId), [books, bookId]);

  const reader = usePdfReader(bookId);
  const { status, engine, pageCount, currentPage, view, search, actions } = reader;

  const [panel, setPanel] = useState<PdfPanelKind | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [immersive, setImmersive] = useState(false);
  const [selection, setSelection] = useState<PdfSelectionInfo | null>(null);
  const [selectionBusy, setSelectionBusy] = useState(false);
  const [noteDraft, setNoteDraft] = useState<PdfSelectionInfo | null>(null);
  const [editing, setEditing] = useState<{ id: string; rect: SelectionAnchorRect | null } | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [translationSource, setTranslationSource] = useState<ReaderTranslationSource | null>(null);
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(null);
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set());
  const [passwordInput, setPasswordInput] = useState('');
  const [avail, setAvail] = useState(() => ({
    width: Math.max(160, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 20),
    height: Math.max(180, (typeof window !== 'undefined' ? window.innerHeight : 768) - TOP_INSET - BOTTOM_INSET),
  }));

  const scrollerRef = useRef<HTMLDivElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const scrollRafRef = useRef<number | null>(null);
  const lastWheelNavRef = useRef(0);
  const panelRef = useRef<PdfPanelKind | null>(null);
  panelRef.current = panel;
  const layoutRef = useRef(view.layout);
  layoutRef.current = view.layout;
  const immersiveRef = useRef(immersive);
  immersiveRef.current = immersive;
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;
  const jumpedAnnRef = useRef<string | null>(null);
  const overlayOpenRef = useRef(false);
  overlayOpenRef.current = Boolean(selection || noteDraft || editing || translationSource);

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

  // --- Escala efectiva (según la página de referencia actual) ---
  const scaleOf = useCallback(
    (pageNumber: number): number => {
      if (!engine) return 1;
      const metrics = engine.getPageMetrics(pageNumber);
      const totalRotation = (((metrics.rotation + view.rotation) % 360) + 360) % 360;
      return computePdfScale({
        zoomMode: view.zoomMode,
        zoomPercent: view.zoomPercent,
        availableWidth: avail.width,
        availableHeight: avail.height,
        pageWidth: metrics.width,
        pageHeight: metrics.height,
        rotation: totalRotation as PdfRotation,
        userUnit: metrics.userUnit,
      });
    },
    [engine, view.zoomMode, view.zoomPercent, view.rotation, avail.width, avail.height],
  );

  const effectiveZoomPercent = useMemo(() => {
    if (!engine || pageCount < 1) return 100;
    const reference = Math.min(Math.max(1, currentPage), pageCount);
    const metrics = engine.getPageMetrics(reference);
    return scaleToZoomPercent(scaleOf(reference), metrics.userUnit);
  }, [engine, pageCount, currentPage, scaleOf]);
  const zoomRef = useRef(effectiveZoomPercent);
  zoomRef.current = effectiveZoomPercent;

  // --- Medida del área visible ---
  useEffect(() => {
    if (status !== 'ready') return undefined;
    const scroller = scrollerRef.current;
    if (!scroller) return undefined;
    const measure = () => {
      const styles = window.getComputedStyle(scroller);
      const padX = (Number.parseFloat(styles.paddingLeft) || 0) + (Number.parseFloat(styles.paddingRight) || 0);
      const width = Math.max(160, scroller.clientWidth - padX);
      const height = Math.max(180, scroller.clientHeight - TOP_INSET - BOTTOM_INSET);
      setAvail((prev) => (Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5 ? prev : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [status]);

  // --- Desplazamiento a una página concreta ---
  const scrollToPage = useCallback((page: number) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (layoutRef.current === 'single') {
      scroller.scrollTop = 0;
      return;
    }
    const slot = scroller.querySelector<HTMLElement>(`.pdf-slot[data-page="${page}"]`);
    if (!slot) return;
    scroller.scrollTop = Math.max(0, slot.offsetTop - TOP_INSET);
  }, []);

  // Salto explícito (acciones, índice, miniaturas, búsqueda, marcadores).
  useEffect(() => {
    if (status !== 'ready') return;
    const page = reader.scrollRequest.page;
    setVisiblePages((prev) => (prev.has(page) ? prev : new Set(prev).add(page)));
    scrollToPage(page);
  }, [status, reader.scrollRequest, scrollToPage]);

  // Al cambiar zoom, rotación, disposición o tamaño de la ventana se vuelve a
  // colocar la página actual en su sitio.
  useEffect(() => {
    if (status !== 'ready') return undefined;
    const id = requestAnimationFrame(() => scrollToPage(currentPageRef.current));
    return () => cancelAnimationFrame(id);
  }, [status, view.layout, view.zoomMode, view.zoomPercent, view.rotation, avail.width, avail.height, scrollToPage]);

  // --- Anotaciones del libro agrupadas por página ---
  const bookAnnotations = useMemo(() => bookTextAnnotations(annotations, bookId), [annotations, bookId]);

  const annotationsByPage = useMemo(() => {
    const map = new Map<number, PdfAnnotationMark[]>();
    for (const annotation of bookAnnotations) {
      const page = annotation.page ?? parsePageLocator(annotation.locator);
      if (!page) continue;
      const mark: PdfAnnotationMark = {
        id: annotation.id,
        type: annotation.type,
        color: normalizeAnnotationColor(annotation.color),
        rects: annotation.rects ?? [],
        quote: annotation.quote,
        note: annotation.note,
      };
      const list = map.get(page);
      if (list) list.push(mark);
      else map.set(page, [mark]);
    }
    return map;
  }, [bookAnnotations]);

  const editingAnnotation = useMemo(() => {
    if (!editing) return null;
    return bookAnnotations.find((item) => item.id === editing.id) ?? null;
  }, [bookAnnotations, editing]);

  useEffect(() => {
    if (editing && !editingAnnotation) setEditing(null);
  }, [editing, editingAnnotation]);

  // La marca activa (recién abierta desde el panel o la ficha) se destaca unos segundos.
  useEffect(() => {
    if (!activeAnnotationId) return undefined;
    const timer = window.setTimeout(() => setActiveAnnotationId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [activeAnnotationId]);

  // Al cambiar de página se oculta el menú de selección.
  useEffect(() => {
    setSelection(null);
  }, [currentPage]);

  // --- Selección de texto sobre las páginas ---
  useEffect(() => {
    if (status !== 'ready') return undefined;
    const scroller = scrollerRef.current;
    if (!scroller) return undefined;
    let timer: number | null = null;
    const schedule = () => {
      if (timer != null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        setSelection(capturePdfSelection(scrollerRef.current));
      }, 220);
    };
    const onSelectionChange = () => {
      const current = window.getSelection();
      if (!current || current.isCollapsed) return; // Pulsar un botón del menú no debe cerrarlo.
      schedule();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target && typeof target.closest === 'function' && target.closest('.pdf-annotation, .pdf-annotation-note')) return;
      setSelection(null);
      setNoteDraft(null);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    scroller.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      scroller.removeEventListener('pointerdown', onPointerDown, true);
      if (timer != null) window.clearTimeout(timer);
    };
  }, [status]);

  // Salto directo desde la ficha: /read/:id?ann=<id>
  const targetAnnotationId = searchParams.get('ann');
  useEffect(() => {
    if (status !== 'ready' || !targetAnnotationId || jumpedAnnRef.current === targetAnnotationId) return;
    const target = bookAnnotations.find((item) => item.id === targetAnnotationId);
    if (!target) return;
    const page = target.page ?? parsePageLocator(target.locator);
    if (!page) return;
    jumpedAnnRef.current = targetAnnotationId;
    actionsRef.current.goToPage(page);
    setActiveAnnotationId(target.id);
  }, [bookAnnotations, status, targetAnnotationId]);

  // --- Páginas que se dibujan alrededor de la ventana visible (continuo) ---
  useEffect(() => {
    if (status !== 'ready' || view.layout !== 'continuous') return undefined;
    const scroller = scrollerRef.current;
    if (!scroller) return undefined;
    const slots = Array.from(scroller.querySelectorAll<HTMLElement>('.pdf-slot'));
    if (slots.length === 0) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setVisiblePages(new Set(slots.map((slot) => Number(slot.dataset.page)).filter((page) => Number.isFinite(page))));
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        let changed = false;
        const additions: number[] = [];
        const removals: number[] = [];
        for (const entry of entries) {
          const page = Number((entry.target as HTMLElement).dataset.page);
          if (!Number.isFinite(page)) continue;
          if (entry.isIntersecting) additions.push(page);
          else removals.push(page);
        }
        setVisiblePages((prev) => {
          let next = prev;
          for (const page of additions) {
            if (!next.has(page)) {
              if (next === prev) next = new Set(prev);
              next.add(page);
              changed = true;
            }
          }
          for (const page of removals) {
            if (next.has(page)) {
              if (next === prev) next = new Set(prev);
              next.delete(page);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      { root: scroller, rootMargin: '150% 0px', threshold: 0 },
    );
    slots.forEach((slot) => observer.observe(slot));
    return () => observer.disconnect();
  }, [status, engine, view.layout, pageCount]);

  // --- Página actual según el desplazamiento (continuo) ---
  const handleScroll = useCallback(() => {
    if (layoutRef.current !== 'continuous') return;
    if (scrollRafRef.current != null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const scroller = scrollerRef.current;
      if (!scroller) return;
      const slots = scroller.querySelectorAll<HTMLElement>('.pdf-slot');
      if (slots.length === 0) return;
      const probe = scroller.scrollTop + scroller.clientHeight * 0.4;
      let low = 0;
      let high = slots.length - 1;
      let found: number | null = null;
      while (low <= high) {
        const mid = (low + high) >> 1;
        const slot = slots[mid];
        const top = slot.offsetTop;
        const bottom = top + slot.offsetHeight;
        if (probe < top) high = mid - 1;
        else if (probe >= bottom) low = mid + 1;
        else {
          found = Number(slot.dataset.page);
          break;
        }
      }
      if (found == null) {
        const index = Math.min(slots.length - 1, Math.max(0, low));
        found = Number(slots[Math.max(0, index)]?.dataset.page);
      }
      if (Number.isFinite(found)) actionsRef.current.reportVisiblePage(found);
    });
  }, []);

  useEffect(
    () => () => {
      if (scrollRafRef.current != null) cancelAnimationFrame(scrollRafRef.current);
    },
    [],
  );

  // --- Gesto de pinza y rueda (Ctrl/⌘ + rueda acerca; rueda en modo página pasa) ---
  useEffect(() => {
    if (status !== 'ready') return undefined;
    const scroller = scrollerRef.current;
    if (!scroller) return undefined;
    let pinch: { distance: number; percent: number } | null = null;
    const touchDistance = (touches: TouchList) => {
      const first = touches[0];
      const second = touches[1];
      return Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
    };
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        pinch = { distance: Math.max(1, touchDistance(event.touches)), percent: zoomRef.current };
      }
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      const ratio = touchDistance(event.touches) / pinch.distance;
      actionsRef.current.setZoomPercent(pinch.percent * ratio);
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) pinch = null;
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        actionsRef.current.zoomBy(event.deltaY < 0 ? 1 : -1, zoomRef.current);
        return;
      }
      if (layoutRef.current !== 'single' || Math.abs(event.deltaY) < 1) return;
      const now = Date.now();
      if (now - lastWheelNavRef.current < WHEEL_NAV_DELAY_MS) return;
      const atTop = scroller.scrollTop <= 0;
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      if (event.deltaY > 0 && atBottom) {
        lastWheelNavRef.current = now;
        actionsRef.current.next();
      } else if (event.deltaY < 0 && atTop) {
        lastWheelNavRef.current = now;
        actionsRef.current.prev();
      }
    };
    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: false });
    scroller.addEventListener('touchend', onTouchEnd, { passive: true });
    scroller.addEventListener('touchcancel', onTouchEnd, { passive: true });
    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchEnd);
      scroller.removeEventListener('wheel', onWheel);
    };
  }, [status]);

  // --- Mostrar/ocultar barras y modo inmersivo ---
  const toggleBars = useCallback(() => {
    if (immersiveRef.current) setImmersive(false);
    else setChromeVisible((visible) => !visible);
  }, []);

  const toggleImmersive = useCallback(() => {
    setChromeVisible(true);
    setImmersive((value) => !value);
  }, []);

  const handleTap = useCallback(
    (zone: ReaderTapZone) => {
      setSelection(null);
      if (layoutRef.current === 'single') {
        if (zone === 'left') actionsRef.current.prev();
        else if (zone === 'right') actionsRef.current.next();
        else toggleBars();
      } else {
        toggleBars();
      }
    },
    [toggleBars],
  );

  const openPanel = useCallback((kind: PdfPanelKind) => {
    setChromeVisible(true);
    setImmersive(false);
    setSelection(null);
    setPanel(kind);
  }, []);

  const closePanel = useCallback(() => setPanel(null), []);

  // --- Teclado ---
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (status !== 'ready' || panelRef.current) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (overlayOpenRef.current) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const current = actionsRef.current;
      const key = event.key;
      if (key === '+' || key === '=') {
        event.preventDefault();
        current.zoomBy(1, zoomRef.current);
        return;
      }
      if (key === '-' || key === '_') {
        event.preventDefault();
        current.zoomBy(-1, zoomRef.current);
        return;
      }
      if (key === '0') {
        event.preventDefault();
        current.setZoomMode('fit-width');
        return;
      }
      if (key === 'r' || key === 'R') {
        event.preventDefault();
        current.rotate(1);
        return;
      }
      if (key === 'f' || key === 'F') {
        event.preventDefault();
        toggleImmersive();
        return;
      }
      if (key === 'ArrowDown') {
        event.preventDefault();
        current.next();
        return;
      }
      if (key === 'ArrowUp') {
        event.preventDefault();
        current.prev();
        return;
      }
      const action = mapReaderKey(event);
      if (!action) return;
      event.preventDefault();
      if (action === 'escape') {
        if (immersiveRef.current) setImmersive(false);
        else setChromeVisible((visible) => !visible);
      } else if (action === 'next') current.next();
      else if (action === 'prev') current.prev();
      else if (action === 'start') current.goToStart();
      else if (action === 'end') current.goToEnd();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [status, toggleImmersive]);

  // --- Búsqueda: llevar la coincidencia activa a la vista ---
  const revealActiveHighlight = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const node = scroller.querySelector<HTMLElement>('.pdf-highlight.is-active');
    node?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }, []);

  useEffect(() => {
    if (search.matches.length === 0) return undefined;
    const timers = [220, 520, 900].map((delay) => window.setTimeout(revealActiveHighlight, delay));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [search.activeIndex, search.matches, revealActiveHighlight]);

  // --- Enlaces de las páginas ---
  const handleLinkPage = useCallback((page: number) => {
    actionsRef.current.goToPage(page);
  }, []);
  const handleLinkUrl = useCallback(
    (url: string) => {
      const opened = window.open(url, '_blank', 'noopener,noreferrer');
      if (!opened) toast('No se pudo abrir el enlace en una pestaña nueva.', { tone: 'info' });
    },
    [toast],
  );

  const handleBack = useCallback(() => {
    navigate(book ? ROUTES.book(book.id) : ROUTES.library);
  }, [book, navigate]);

  const handleSelectPage = useCallback((page: number) => {
    actionsRef.current.goToPage(page);
    setPanel(null);
  }, []);

  const handleJumpToMatch = useCallback((_match: PdfSearchMatch, index: number) => {
    actionsRef.current.setActiveMatch(index);
    setPanel(null);
  }, []);

  const handleJumpToBookmark = useCallback((page: number) => {
    actionsRef.current.goToPage(page);
    setPanel(null);
  }, []);

  // --- Anotaciones: resaltar, subrayar, notas y edición ---
  const dismissSelection = useCallback(() => {
    setSelection(null);
    window.getSelection()?.removeAllRanges();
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
          locator: pageLocator(current.page),
          page: current.page,
          rects: current.rects,
          quote: current.text,
          color,
          chapter: pageChapterLabel(current.page, pageCount),
          percentage: pagePercentage(current.page, pageCount),
        });
        toast(type === 'highlight' ? 'Resaltado guardado.' : 'Subrayado guardado.');
        setSelection(null);
        window.getSelection()?.removeAllRanges();
      } catch {
        toast('No se pudo guardar la anotación.', { tone: 'error' });
      } finally {
        setSelectionBusy(false);
      }
    },
    [addAnnotation, bookId, pageCount, selection, selectionBusy, toast],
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
        locator: pageLocator(current.page),
        page: current.page,
        chapter: pageChapterLabel(current.page, pageCount),
        percentage: pagePercentage(current.page, pageCount),
      });
      toast('Cita guardada. Se muestra en la portada y en la ficha del libro.');
      setSelection(null);
      window.getSelection()?.removeAllRanges();
    } catch {
      toast('No se pudo guardar la cita.', { tone: 'error' });
    } finally {
      setSelectionBusy(false);
    }
  }, [addQuote, bookId, pageCount, selection, selectionBusy, toast]);
  const handleStartNote = useCallback(() => {
    if (!selection) return;
    setNoteDraft(selection);
    setSelection(null);
  }, [selection]);

  const handleCancelNoteDraft = useCallback(() => {
    setNoteDraft(null);
    window.getSelection()?.removeAllRanges();
  }, []);

  const handleSaveNoteDraft = useCallback(
    async (values: AnnotationEditorValues) => {
      const draft = noteDraft;
      if (!draft || editBusy) return;
      setEditBusy(true);
      try {
        await addAnnotation({
          bookId,
          type: 'note',
          locator: pageLocator(draft.page),
          page: draft.page,
          rects: draft.rects,
          quote: draft.text,
          note: values.note,
          color: values.color,
          chapter: pageChapterLabel(draft.page, pageCount),
          percentage: pagePercentage(draft.page, pageCount),
        });
        toast('Nota guardada.');
        setNoteDraft(null);
        window.getSelection()?.removeAllRanges();
      } catch {
        toast('No se pudo guardar la nota.', { tone: 'error' });
      } finally {
        setEditBusy(false);
      }
    },
    [addAnnotation, bookId, editBusy, noteDraft, pageCount, toast],
  );

  const handleStartTranslation = useCallback(() => {
    const current = selection;
    if (!current) return;
    const paragraph = capturePdfParagraph(scrollerRef.current);
    setTranslationSource({
      selectionText: escapeHtmlText(current.text),
      selectionPlain: current.text,
      paragraph: paragraph
        ? {
            text: escapeHtmlText(paragraph.text),
            plain: paragraph.text,
            contextBefore: paragraph.contextBefore,
            contextAfter: paragraph.contextAfter,
          }
        : null,
      chapter: pageChapterLabel(current.page, pageCount),
      page: current.page,
      location: pageLocator(current.page),
    });
    setSelection(null);
    window.getSelection()?.removeAllRanges();
  }, [pageCount, selection]);

  const handleCloseTranslation = useCallback(() => {
    setTranslationSource(null);
  }, []);

  const languageFrom = useMemo(() => {
    const code = (book?.language ?? '').trim().toLowerCase();
    return /^[a-z]{2}$/.test(code) ? code : 'auto';
  }, [book?.language]);

  const handleCopySelection = useCallback(async () => {
    if (!selection) return;
    const copied = await copyTextToClipboard(selection.text);
    toast(copied ? 'Texto copiado.' : 'No se pudo copiar el texto.', copied ? undefined : { tone: 'error' });
  }, [selection, toast]);

  const handleAnnotationClick = useCallback((click: PdfAnnotationClick) => {
    setSelection(null);
    setNoteDraft(null);
    setEditing({ id: click.id, rect: click.rect });
  }, []);

  const handleCopyAnnotation = useCallback(
    async (annotation: Annotation) => {
      const text = annotation.quote ?? annotation.note ?? '';
      if (!text) return;
      const copied = await copyTextToClipboard(text);
      toast(copied ? 'Texto copiado.' : 'No se pudo copiar el texto.', copied ? undefined : { tone: 'error' });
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
        toast('No se pudo actualizar la anotación.', { tone: 'error' });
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

  const handleJumpToAnnotation = useCallback((annotation: Annotation) => {
    const page = annotation.page ?? parsePageLocator(annotation.locator);
    setPanel(null);
    setSelection(null);
    if (page) actionsRef.current.goToPage(page);
    setActiveAnnotationId(annotation.id);
  }, []);

  const handleZoomIn = useCallback(() => actionsRef.current.zoomBy(1, zoomRef.current), []);
  const handleZoomOut = useCallback(() => actionsRef.current.zoomBy(-1, zoomRef.current), []);

  const matchesByPage = useMemo(() => {
    const map = new Map<number, PdfSearchMatch[]>();
    for (const match of search.matches) {
      const list = map.get(match.page);
      if (list) list.push(match);
      else map.set(match.page, [match]);
    }
    return map;
  }, [search.matches]);

  // --- Contraseña ---
  useEffect(() => {
    if (status === 'password') {
      if (reader.error?.incorrectPassword) setPasswordInput('');
      const id = window.setTimeout(() => passwordRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [status, reader.error]);

  const handlePasswordSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = passwordInput;
    if (!value) return;
    actionsRef.current.submitPassword(value);
  };

  const barsVisible = chromeVisible && !immersive;
  const meta = panel ? PANEL_META[panel] : null;
  const percent = pageCount > 0 ? Math.min(100, Math.max(0, (currentPage / pageCount) * 100)) : 0;
  const positionLabel = pageCount > 0 ? `Página ${currentPage} de ${pageCount}` : null;

  return (
    <div
      className="reader pdf-reader"
      data-reader-theme={preferences.theme}
      data-pdf-layout={view.layout}
      data-immersive={immersive ? 'true' : undefined}
      style={themeStyle}
    >
      {status === 'ready' && engine && (
        <>
          <div
            ref={scrollerRef}
            className={view.layout === 'single' ? 'pdf-viewport pdf-viewport--single' : 'pdf-viewport'}
            onScroll={handleScroll}
            tabIndex={-1}
          >
            {view.layout === 'single' ? (
              <div className="pdf-slot pdf-slot--single" data-page={currentPage}>
                <PdfPageView
                  engine={engine}
                  pageNumber={currentPage}
                  scale={scaleOf(currentPage)}
                  rotation={view.rotation}
                  render
                  tapZones="edges"
                  onTap={handleTap}
                  matches={matchesByPage.get(currentPage)}
                  activeMatchIndex={search.activeIndex}
                  loadLinks={actions.getLinks}
                  onLinkPage={handleLinkPage}
                  onLinkUrl={handleLinkUrl}
                  annotations={annotationsByPage.get(currentPage)}
                  activeAnnotationId={activeAnnotationId}
                  onAnnotationClick={handleAnnotationClick}
                />
              </div>
            ) : (
              <PdfContinuousList
                engine={engine}
                pageCount={pageCount}
                rotation={view.rotation}
                zoomMode={view.zoomMode}
                zoomPercent={view.zoomPercent}
                availableWidth={avail.width}
                availableHeight={avail.height}
                visiblePages={visiblePages}
                matchesByPage={matchesByPage}
                activeMatchIndex={search.activeIndex}
                loadLinks={actions.getLinks}
                onLinkPage={handleLinkPage}
                onLinkUrl={handleLinkUrl}
                onTap={handleTap}
                annotationsByPage={annotationsByPage}
                activeAnnotationId={activeAnnotationId}
                onAnnotationClick={handleAnnotationClick}
              />
            )}
          </div>

          <PdfTopBar
            visible={barsVisible}
            title={book?.title ?? 'Lectura'}
            position={positionLabel}
            activePanel={panel}
            onBack={handleBack}
            onOpenPanel={openPanel}
          />

          {search.matches.length > 0 && (
            <PdfSearchBar
              current={search.activeIndex + 1}
              total={search.matches.length}
              query={search.query}
              onPrev={actions.prevMatch}
              onNext={actions.nextMatch}
              onClose={actions.clearSearch}
            />
          )}

          {reader.saveFailed && (
            <p className="reader-save-warning" role="status">
              No se pudo guardar la página. Se volverá a intentar al cambiar de página.
            </p>
          )}

          <PdfBottomBar
            visible={barsVisible}
            currentPage={currentPage}
            pageCount={pageCount}
            percent={percent}
            zoomPercent={effectiveZoomPercent}
            immersive={immersive}
            onGoToPage={(page) => actions.goToPage(page)}
            onPrev={() => actions.prev()}
            onNext={() => actions.next()}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onToggleImmersive={toggleImmersive}
          />
        </>
      )}

      {status === 'loading' && (
        <div className="reader-overlay reader-overlay--loading" role="status" aria-live="polite">
          <LoaderCircle size={30} className="spin reader-overlay__spinner" aria-hidden="true" />
          <p className="reader-overlay__title">Abriendo «{book?.title ?? 'tu documento'}»…</p>
          <p className="reader-overlay__text">Preparando las páginas y recuperando tu posición.</p>
        </div>
      )}

      {status === 'password' && (
        <div className="reader-overlay reader-overlay--password">
          <form className="pdf-password" onSubmit={handlePasswordSubmit}>
            <span className="reader-error__icon" aria-hidden="true">
              <Lock size={26} />
            </span>
            <h1 className="reader-error__title">Este PDF está protegido</h1>
            {book && <p className="reader-error__book">«{book.title}»</p>}
            {reader.error?.incorrectPassword ? (
              <p className="pdf-password__error" role="alert">
                La contraseña no es correcta. Inténtalo de nuevo.
              </p>
            ) : (
              <p className="reader-error__message">Escribe la contraseña para abrirlo. Se usa solo en este dispositivo y no se guarda.</p>
            )}
            <label className="sr-only" htmlFor="pdf-password-input">
              Contraseña del PDF
            </label>
            <input
              ref={passwordRef}
              id="pdf-password-input"
              className="reader-input pdf-password__input"
              type="password"
              value={passwordInput}
              autoComplete="off"
              placeholder="Contraseña"
              onChange={(event) => setPasswordInput(event.currentTarget.value)}
            />
            <div className="reader-error__actions">
              <Button type="submit" variant="primary" icon={<Lock size={16} />} disabled={!passwordInput}>
                Abrir PDF
              </Button>
              <Button type="button" variant="secondary" icon={<ArrowLeft size={16} />} onClick={() => navigate(ROUTES.library)}>
                Volver a la biblioteca
              </Button>
            </div>
          </form>
        </div>
      )}

      {status === 'error' && reader.errorInfo && (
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
                <Button variant="primary" icon={<RotateCcw size={16} />} onClick={() => actions.retry()}>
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

      <ReaderSheet
        open={panel !== null}
        title={meta?.title ?? ''}
        subtitle={panel === 'nav' ? book?.title : meta?.subtitle}
        icon={meta?.icon}
        onClose={closePanel}
        className={panel ? `reader-sheet--pdf-${panel}` : undefined}
      >
        {panel === 'nav' && engine && (
          <PdfNavigationPanel
            engine={engine}
            outline={reader.outline}
            currentPage={currentPage}
            pageCount={pageCount}
            onSelectPage={handleSelectPage}
          />
        )}
        {panel === 'nav' && !engine && <p className="reader-empty">El documento aún se está abriendo.</p>}
        {panel === 'search' && (
          <PdfSearchPanel
            hasText={reader.hasText}
            activeIndex={search.activeIndex}
            onSearch={actions.search}
            onJump={handleJumpToMatch}
          />
        )}
        {panel === 'bookmarks' && (
          <PdfBookmarksPanel
            bookId={bookId}
            currentPage={currentPage}
            pageCount={pageCount}
            onJump={handleJumpToBookmark}
          />
        )}
        {panel === 'annotations' && (
          <ReaderAnnotationsPanel
            bookId={bookId}
            format="pdf"
            currentPage={currentPage}
            pageCount={pageCount}
            onJump={handleJumpToAnnotation}
          />
        )}
        {panel === 'settings' && (
          <PdfSettingsPanel
            view={view}
            effectiveZoomPercent={effectiveZoomPercent}
            onLayout={(layout) => actions.setLayout(layout)}
            onZoomMode={(mode) => actions.setZoomMode(mode)}
            onZoomPercent={(value) => actions.setZoomPercent(value)}
            onZoomBy={(direction) => actions.zoomBy(direction, zoomRef.current)}
            onRotate={(direction) => actions.rotate(direction)}
            onReset={() => actions.resetView()}
          />
        )}
      </ReaderSheet>

      {status === 'ready' && selection && !noteDraft && !editing && (
        <ReaderSelectionMenu
          rect={selection.rect}
          canMark={selection.rects.length > 0}
          onHighlight={(color) => void createSelectionAnnotation('highlight', color)}
          onUnderline={(color) => void createSelectionAnnotation('underline', color)}
          onNote={handleStartNote}
          onCopy={() => void handleCopySelection()}
          onQuote={handleSaveQuote}
          onTranslate={reader.hasText ? handleStartTranslation : undefined}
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
      />

      {noteDraft && (
        <ReaderAnnotationEditor
          key={`note-${noteDraft.page}-${noteDraft.text.slice(0, 24)}`}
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
