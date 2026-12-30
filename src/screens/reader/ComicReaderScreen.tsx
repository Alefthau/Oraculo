import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Bookmark, CircleAlert, LayoutGrid, LoaderCircle, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useLibrary } from '@/library/LibraryContext';
import type { ComicFit } from '@/models';
import { ROUTES } from '@/navigation/routes';
import { READER_THEME_COLORS } from '@/reader/epub/epubTheme';
import { usePreferences } from '@/settings/PreferencesContext';
import { useKeepScreenAwake } from '@/reader/screen/useKeepScreenAwake';
import { COMIC_DOUBLE_MIN_WIDTH, useComicReader, type ComicPageDims } from './useComicReader';
import type { ComicPanelKind } from './comicPanels';
import { ComicSettingsPanel } from './ComicSettingsPanel';
import { ComicThumbnailsPanel } from './ComicThumbnailsPanel';
import { ComicTopBar } from './ComicTopBar';
import { PdfBookmarksPanel } from './PdfBookmarksPanel';
import { PdfBottomBar } from './PdfBottomBar';
import { ReaderSheet } from './ReaderSheet';

const PANEL_META: Record<ComicPanelKind, { title: string; subtitle: string; icon: ReactNode }> = {
  nav: { title: 'Miniaturas', subtitle: 'Todas las páginas del cómic', icon: <LayoutGrid size={18} /> },
  bookmarks: { title: 'Marcadores', subtitle: 'Vuelve a las páginas que guardes', icon: <Bookmark size={18} /> },
  settings: { title: 'Ajustes de vista', subtitle: 'Encaje, doble página, sentido y zoom', icon: <SlidersHorizontal size={18} /> },
};

/** Separación entre las dos páginas de un pliego doble. */
const SPREAD_GAP = 6;
/** Retardo para navegar con la rueda. */
const WHEEL_NAV_DELAY_MS = 350;
/** Movimiento máximo (px) para considerar un toque como clic y no un arrastre. */
const TAP_SLOP = 12;

interface ComicPageProps {
  index: number;
  url: string | undefined;
  dims: ComicPageDims | undefined;
  fit: ComicFit;
  zoom: number;
  cellWidth: number;
  cellHeight: number;
  onDims: (index: number, width: number, height: number) => void;
}

/** Calcula el tamaño en pantalla de una página según el encaje y el zoom. */
function pageStyle(dims: ComicPageDims, fit: ComicFit, zoom: number, cellWidth: number, cellHeight: number) {
  const { width: naturalWidth, height: naturalHeight } = dims;
  let scale: number;
  if (fit === 'original') scale = zoom;
  else if (fit === 'width') scale = (cellWidth / naturalWidth) * zoom;
  else scale = Math.min(cellWidth / naturalWidth, cellHeight / naturalHeight) * zoom;
  return { width: Math.max(1, Math.round(naturalWidth * scale)), height: Math.max(1, Math.round(naturalHeight * scale)) };
}

function ComicPage({ index, url, dims, fit, zoom, cellWidth, cellHeight, onDims }: ComicPageProps) {
  const pageNumber = index + 1;
  return (
    <figure className="comic-page" data-page={pageNumber}>
      {url ? (
        <img
          key={url}
          className="comic-page__img"
          src={url}
          alt={`Página ${pageNumber}`}
          draggable={false}
          decoding="async"
          style={
            dims
              ? pageStyle(dims, fit, zoom, cellWidth, cellHeight)
              : { width: Math.round(cellWidth), maxHeight: Math.round(cellHeight), opacity: 0 }
          }
          onLoad={(event) => onDims(index, event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
        />
      ) : (
        <div
          className="comic-page__placeholder"
          style={{ width: Math.round(cellWidth), height: Math.round(Math.min(cellHeight, cellWidth * 1.4)) }}
          role="status"
          aria-label={`Cargando página ${pageNumber}`}
        >
          <span>Cargando página {pageNumber}…</span>
        </div>
      )}
    </figure>
  );
}

/**
 * Lector de cómics CBZ/CBR: página a página (o doble página si cabe), encaje
 * ajustable, zoom, sentido LTR/RTL, miniaturas, marcadores y progreso
 * persistente con el mismo sistema que el lector PDF.
 */
export function ComicReaderScreen() {
  const { bookId = '' } = useParams();
  const navigate = useNavigate();
  const { books } = useLibrary();
  const book = useMemo(() => books.find((item) => item.id === bookId), [books, bookId]);

  const [avail, setAvail] = useState(() => ({
    width: Math.max(160, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 24),
    height: Math.max(180, (typeof window !== 'undefined' ? window.innerHeight : 768) - 120),
  }));
  const reader = useComicReader(bookId, avail.width);
  const { status, pageCount, currentPage, spread, zoomPercent, urls, dims, actions } = reader;
  const { preferences, updateComic } = usePreferences();
  const comic = preferences.comic;
  useKeepScreenAwake(preferences.reading.keepScreenAwake);
  const direction = comic.direction;

  const [panel, setPanel] = useState<ComicPanelKind | null>(null);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [immersive, setImmersive] = useState(false);

  const viewportRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<ComicPanelKind | null>(null);
  panelRef.current = panel;
  const immersiveRef = useRef(immersive);
  immersiveRef.current = immersive;
  const directionRef = useRef(direction);
  directionRef.current = direction;
  const zoomRef = useRef(zoomPercent);
  zoomRef.current = zoomPercent;
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastWheelNavRef = useRef(0);
  const spreadIndexRef = useRef(reader.spreadIndex);
  spreadIndexRef.current = reader.spreadIndex;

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

  // --- Medida del área visible (con la barra superior e inferior ya descontadas en CSS) ---
  useEffect(() => {
    if (status !== 'ready') return undefined;
    const node = viewportRef.current;
    if (!node) return undefined;
    const measure = () => {
      const styles = window.getComputedStyle(node);
      const padX = (Number.parseFloat(styles.paddingLeft) || 0) + (Number.parseFloat(styles.paddingRight) || 0);
      const padY = (Number.parseFloat(styles.paddingTop) || 0) + (Number.parseFloat(styles.paddingBottom) || 0);
      const width = Math.max(160, node.clientWidth - padX);
      const height = Math.max(180, node.clientHeight - padY);
      setAvail((prev) => (Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5 ? prev : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [status, immersive]);

  // Al cambiar de pliego se vuelve al principio de la página (encaje al ancho puede ser más alta que la pantalla).
  useEffect(() => {
    const node = viewportRef.current;
    if (node) node.scrollTo({ top: 0, left: 0 });
  }, [reader.spreadIndex]);

  // --- Pliego: tamaño de celda para cada página ---
  const pageCountInSpread = spread.length;
  const gap = pageCountInSpread > 1 ? SPREAD_GAP : 0;
  const cellWidth = Math.max(40, (avail.width - gap * (pageCountInSpread - 1)) / pageCountInSpread);
  const cellHeight = avail.height;
  const zoom = zoomPercent / 100;
  // En sentido japonés, la página menor va a la derecha: se invierte el orden visual del pliego.
  const shownSpread = direction === 'rtl' && spread.length > 1 ? [...spread].reverse() : spread;

  // --- Mostrar/ocultar barras y modo inmersivo ---
  const toggleBars = useCallback(() => {
    if (immersiveRef.current) setImmersive(false);
    else setChromeVisible((visible) => !visible);
  }, []);

  const toggleImmersive = useCallback(() => {
    setChromeVisible(true);
    setImmersive((value) => !value);
  }, []);

  const openPanel = useCallback((kind: ComicPanelKind) => {
    setChromeVisible(true);
    setImmersive(false);
    setPanel(kind);
  }, []);
  const closePanel = useCallback(() => setPanel(null), []);

  const handleBack = useCallback(() => {
    navigate(book ? ROUTES.book(book.id) : ROUTES.library);
  }, [book, navigate]);

  // --- Toques: laterales pasan de página (invertidos en RTL), centro muestra u oculta las barras ---
  const handlePointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    pointerStartRef.current = { x: event.clientX, y: event.clientY };
  }, []);

  const handleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const target = event.target as Element | null;
      if (target && typeof target.closest === 'function' && target.closest('button, a, input, select, textarea, [role="dialog"]')) return;
      const start = pointerStartRef.current;
      pointerStartRef.current = null;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > TAP_SLOP) return;
      const node = viewportRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const ratio = (event.clientX - rect.left) / Math.max(1, rect.width);
      if (ratio < 0.3) {
        if (directionRef.current === 'ltr') actionsRef.current.prev();
        else actionsRef.current.next();
      } else if (ratio > 0.7) {
        if (directionRef.current === 'ltr') actionsRef.current.next();
        else actionsRef.current.prev();
      } else {
        toggleBars();
      }
    },
    [toggleBars],
  );

  // --- Teclado ---
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (status !== 'ready' || panelRef.current) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const current = actionsRef.current;
      const rtl = directionRef.current === 'rtl';
      const key = event.key;
      if (key === '+' || key === '=') {
        event.preventDefault();
        current.zoomBy(1);
      } else if (key === '-' || key === '_') {
        event.preventDefault();
        current.zoomBy(-1);
      } else if (key === '0') {
        event.preventDefault();
        current.resetZoom();
      } else if (key === 'f' || key === 'F') {
        event.preventDefault();
        toggleImmersive();
      } else if (key === 'd' || key === 'D') {
        event.preventDefault();
        void updateComic({ doublePage: !comic.doublePage });
      } else if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'PageDown' || key === ' ' || key === 'Spacebar') {
        event.preventDefault();
        if (rtl) current.prev();
        else current.next();
      } else if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'PageUp') {
        event.preventDefault();
        if (rtl) current.next();
        else current.prev();
      } else if (key === 'Home') {
        event.preventDefault();
        current.goToStart();
      } else if (key === 'End') {
        event.preventDefault();
        current.goToEnd();
      } else if (key === 'Escape' || key === 'Esc') {
        event.preventDefault();
        if (immersiveRef.current) setImmersive(false);
        else setChromeVisible((visible) => !visible);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [status, toggleImmersive, updateComic, comic.doublePage]);

  // --- Rueda (pasa de página al llegar al borde), pinza y deslizamiento táctil ---
  useEffect(() => {
    if (status !== 'ready') return undefined;
    const node = viewportRef.current;
    if (!node) return undefined;
    let pinch: { distance: number; percent: number } | null = null;
    let swipe: { x: number; y: number; time: number } | null = null;
    const distance = (touches: TouchList) => {
      const first = touches[0];
      const second = touches[1];
      return Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
    };
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length === 2) {
        pinch = { distance: Math.max(1, distance(event.touches)), percent: zoomRef.current };
        swipe = null;
      } else if (event.touches.length === 1) {
        const touch = event.touches[0];
        swipe = { x: touch.clientX, y: touch.clientY, time: Date.now() };
      }
    };
    const onTouchMove = (event: TouchEvent) => {
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      actionsRef.current.setZoomPercent(pinch.percent * (distance(event.touches) / pinch.distance));
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) pinch = null;
      if (event.touches.length > 0 || !swipe) return;
      const start = swipe;
      swipe = null;
      const touch = event.changedTouches[0];
      if (!touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dx) < 56 || Math.abs(dy) > 64 || Date.now() - start.time > 700) return;
      // Si la página está ampliada y se puede desplazar en horizontal, el gesto desplaza.
      if (node.scrollWidth > node.clientWidth + 4) return;
      const rtl = directionRef.current === 'rtl';
      if (dx < 0) {
        if (rtl) actionsRef.current.prev();
        else actionsRef.current.next();
      } else if (rtl) actionsRef.current.next();
      else actionsRef.current.prev();
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        actionsRef.current.zoomBy(event.deltaY < 0 ? 1 : -1);
        return;
      }
      if (Math.abs(event.deltaY) < 1) return;
      const canScrollDown = node.scrollTop + node.clientHeight < node.scrollHeight - 2;
      const canScrollUp = node.scrollTop > 1;
      if (event.deltaY > 0 && canScrollDown) return;
      if (event.deltaY < 0 && canScrollUp) return;
      event.preventDefault();
      const now = Date.now();
      if (now - lastWheelNavRef.current < WHEEL_NAV_DELAY_MS) return;
      lastWheelNavRef.current = now;
      if (event.deltaY > 0) actionsRef.current.next();
      else actionsRef.current.prev();
    };
    node.addEventListener('touchstart', onTouchStart, { passive: true });
    node.addEventListener('touchmove', onTouchMove, { passive: false });
    node.addEventListener('touchend', onTouchEnd, { passive: true });
    node.addEventListener('touchcancel', onTouchEnd, { passive: true });
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      node.removeEventListener('touchstart', onTouchStart);
      node.removeEventListener('touchmove', onTouchMove);
      node.removeEventListener('touchend', onTouchEnd);
      node.removeEventListener('touchcancel', onTouchEnd);
      node.removeEventListener('wheel', onWheel);
    };
  }, [status]);

  const handleSelectPage = useCallback((page: number) => {
    actionsRef.current.goToPage(page);
    setPanel(null);
  }, []);

  const handleJumpToBookmark = useCallback((page: number) => {
    actionsRef.current.goToPage(page);
    setPanel(null);
  }, []);

  const barsVisible = chromeVisible && !immersive;
  const meta = panel ? PANEL_META[panel] : null;
  const wideEnough = avail.width >= COMIC_DOUBLE_MIN_WIDTH;

  return (
    <div
      className="reader comic-reader"
      data-reader-theme={preferences.theme}
      data-comic-direction={direction}
      data-comic-double={reader.doubleActive ? 'true' : undefined}
      data-immersive={immersive ? 'true' : undefined}
      style={themeStyle}
    >
      {status === 'ready' && (
        <>
          <div
            ref={viewportRef}
            className="comic-viewport"
            onClick={handleClick}
            onPointerDown={handlePointerDown}
            tabIndex={-1}
          >
            <div
              className="comic-stage"
              data-spread={reader.spreadIndex + 1}
              data-spread-count={reader.spreadCount}
            >
              {shownSpread.map((index) => (
                <ComicPage
                  key={index}
                  index={index}
                  url={urls[index]}
                  dims={dims[index]}
                  fit={comic.fit}
                  zoom={zoom}
                  cellWidth={cellWidth}
                  cellHeight={cellHeight}
                  onDims={actions.setPageDims}
                />
              ))}
            </div>
          </div>

          <ComicTopBar
            visible={barsVisible}
            title={book?.title ?? 'Lectura'}
            position={reader.positionLabel}
            activePanel={panel}
            onBack={handleBack}
            onOpenPanel={openPanel}
          />

          {reader.saveFailed && (
            <p className="reader-save-warning" role="status">
              No se pudo guardar la página. Se volverá a intentar al cambiar de página.
            </p>
          )}

          <PdfBottomBar
            visible={barsVisible}
            currentPage={currentPage}
            pageCount={pageCount}
            percent={reader.percent}
            zoomPercent={zoomPercent}
            immersive={immersive}
            onGoToPage={(page) => actions.goToPage(page)}
            onPrev={() => actions.prev()}
            onNext={() => actions.next()}
            onZoomIn={() => actions.zoomBy(1)}
            onZoomOut={() => actions.zoomBy(-1)}
            onToggleImmersive={toggleImmersive}
          />
        </>
      )}

      {status === 'loading' && (
        <div className="reader-overlay reader-overlay--loading" role="status" aria-live="polite">
          <LoaderCircle size={30} className="spin reader-overlay__spinner" aria-hidden="true" />
          <p className="reader-overlay__title">Abriendo «{book?.title ?? 'tu cómic'}»…</p>
          <p className="reader-overlay__text">Preparando las páginas y recuperando tu posición.</p>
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
        className={panel ? `reader-sheet--comic-${panel}` : undefined}
      >
        {panel === 'nav' && reader.archive && (
          <ComicThumbnailsPanel
            archive={reader.archive}
            pageCount={pageCount}
            currentPage={currentPage}
            onSelect={handleSelectPage}
          />
        )}
        {panel === 'nav' && !reader.archive && <p className="reader-empty">El cómic aún se está abriendo.</p>}
        {panel === 'bookmarks' && (
          <PdfBookmarksPanel
            bookId={bookId}
            currentPage={currentPage}
            pageCount={pageCount}
            onJump={handleJumpToBookmark}
            kindLabel="cómic"
          />
        )}
        {panel === 'settings' && (
          <ComicSettingsPanel
            comic={comic}
            wideEnough={wideEnough}
            doubleActive={reader.doubleActive}
            zoomPercent={zoomPercent}
            onFit={(fit: ComicFit) => void updateComic({ fit })}
            onDoublePage={(doublePage) => void updateComic({ doublePage })}
            onDirection={(value) => void updateComic({ direction: value })}
            onZoomPercent={(value) => actions.setZoomPercent(value)}
            onZoomBy={(value) => actions.zoomBy(value)}
            onResetZoom={() => actions.resetZoom()}
          />
        )}
      </ReaderSheet>
    </div>
  );
}
