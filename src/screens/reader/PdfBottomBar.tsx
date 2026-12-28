import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
} from 'lucide-react';
import { IconButton } from '@/components/ui/Button';
import { cn } from '@/utils/cn';

export interface PdfBottomBarProps {
  visible: boolean;
  currentPage: number;
  pageCount: number;
  /** Porcentaje de progreso (0–100) que se muestra junto al deslizador. */
  percent: number;
  /** Zoom efectivo en % (100 = tamaño original). */
  zoomPercent: number;
  immersive: boolean;
  onGoToPage: (page: number) => void;
  onPrev: () => void;
  onNext: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onToggleImmersive: () => void;
}

const SEEK_DELAY_MS = 220;

/** Barra inferior del lector PDF: progreso, número de página, navegación, zoom e inmersivo. */
export function PdfBottomBar({
  visible,
  currentPage,
  pageCount,
  percent,
  zoomPercent,
  immersive,
  onGoToPage,
  onPrev,
  onNext,
  onZoomIn,
  onZoomOut,
  onToggleImmersive,
}: PdfBottomBarProps) {
  const [dragPage, setDragPage] = useState<number | null>(null);
  const [pageInput, setPageInput] = useState(String(currentPage));
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const goRef = useRef(onGoToPage);
  goRef.current = onGoToPage;

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  const commit = (page: number) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    goRef.current(page);
  };

  const handleSlide = (page: number) => {
    setDragPage(page);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      goRef.current(page);
    }, SEEK_DELAY_MS);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = Number.parseInt(pageInput, 10);
    if (!Number.isFinite(parsed)) {
      setPageInput(String(currentPage));
      return;
    }
    const target = Math.min(pageCount, Math.max(1, parsed));
    setPageInput(String(target));
    commit(target);
    // Al confirmar con Intro el foco sale del campo para que los atajos de teclado
    // (flechas, Inicio, Fin) sigan pasando páginas en lugar de editar el número.
    if (event.currentTarget.contains(document.activeElement)) {
      (document.activeElement as HTMLElement | null)?.blur();
    }
  };

  const shownPage = dragPage ?? currentPage;
  const atStart = currentPage <= 1;
  const atEnd = currentPage >= pageCount;

  return (
    <footer
      className={cn('reader-bottom pdf-bottom', !visible && 'is-hidden')}
      aria-hidden={!visible}
      inert={!visible ? true : undefined}
    >
      <div className="reader-bottom__seek">
        <input
          type="range"
          className="reader-bottom__range"
          min={1}
          max={Math.max(1, pageCount)}
          step={1}
          value={shownPage}
          disabled={pageCount < 1}
          aria-label="Página del documento"
          aria-valuetext={`Página ${shownPage} de ${pageCount}`}
          onChange={(event) => handleSlide(Number(event.currentTarget.value))}
          onPointerUp={() => dragPage != null && commit(dragPage)}
          onKeyUp={() => dragPage != null && commit(dragPage)}
          onBlur={() => dragPage != null && commit(dragPage)}
        />
        <span className="reader-bottom__percent" aria-live="off">
          {Math.round(percent)} %
        </span>
      </div>
      <div className="reader-bottom__controls pdf-bottom__controls">
        <IconButton label="Primera página" variant="ghost" disabled={atStart} onClick={() => onGoToPage(1)}>
          <ChevronsLeft size={20} strokeWidth={1.9} />
        </IconButton>
        <IconButton label="Página anterior" variant="ghost" disabled={atStart} onClick={onPrev}>
          <ChevronLeft size={21} strokeWidth={1.9} />
        </IconButton>
        <form className="pdf-bottom__page" noValidate onSubmit={handleSubmit}>
          <label className="sr-only" htmlFor="pdf-page-input">
            Ir a la página
          </label>
          <input
            id="pdf-page-input"
            className="pdf-bottom__page-input"
            type="number"
            inputMode="numeric"
            min={1}
            max={Math.max(1, pageCount)}
            value={pageInput}
            disabled={pageCount < 1}
            onChange={(event) => setPageInput(event.currentTarget.value)}
            onBlur={() => {
              if (Number.parseInt(pageInput, 10) !== currentPage) setPageInput(String(currentPage));
            }}
          />
          <span className="reader-bottom__page">de {pageCount}</span>
        </form>
        <IconButton label="Página siguiente" variant="ghost" disabled={atEnd} onClick={onNext}>
          <ChevronRight size={21} strokeWidth={1.9} />
        </IconButton>
        <IconButton label="Última página" variant="ghost" disabled={atEnd} onClick={() => onGoToPage(pageCount)}>
          <ChevronsRight size={20} strokeWidth={1.9} />
        </IconButton>
        <span className="pdf-bottom__sep" aria-hidden="true" />
        <div className="pdf-bottom__zoom" role="group" aria-label="Zoom">
          <IconButton label="Reducir zoom" variant="ghost" onClick={onZoomOut}>
            <Minus size={19} strokeWidth={2} />
          </IconButton>
          <span className="pdf-bottom__zoom-value" aria-live="off">
            {zoomPercent} %
          </span>
          <IconButton label="Aumentar zoom" variant="ghost" onClick={onZoomIn}>
            <Plus size={19} strokeWidth={2} />
          </IconButton>
        </div>
        <IconButton
          label={immersive ? 'Salir del modo inmersivo' : 'Modo inmersivo'}
          variant={immersive ? 'soft' : 'ghost'}
          active={immersive}
          onClick={onToggleImmersive}
        >
          {immersive ? <Minimize2 size={19} strokeWidth={1.9} /> : <Maximize2 size={19} strokeWidth={1.9} />}
        </IconButton>
      </div>
    </footer>
  );
}
