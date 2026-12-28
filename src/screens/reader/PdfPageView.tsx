import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { StickyNote } from 'lucide-react';
import type { PdfEngine, PdfLink } from '@/reader/pdf/PdfEngine';
import {
  rectToBox,
  type PdfAnnotationClick,
  type PdfAnnotationMark,
} from '@/reader/pdf/pdfAnnotations';
import type { PdfSearchMatch } from '@/reader/pdf/pdfText';
import { scaledPageSize, type PdfRotation } from '@/reader/pdf/pdfView';
import type { ReaderTapZone } from '@/reader/epub/readerKeys';
import { cn } from '@/utils/cn';

/** Tope de píxeles del lienzo: evita que un zoom enorme agote la memoria del móvil. */
const MAX_CANVAS_PIXELS = 16_777_216;
/** Retardo del toque cuando cae sobre la capa de texto (para no romper el doble clic). */
const TEXT_TAP_DELAY_MS = 260;

interface RenderTaskLike {
  promise: Promise<void>;
  cancel: () => void;
}
interface TextLayerLike {
  render: () => Promise<unknown>;
  cancel: () => void;
}
type TextLayerConstructor = new (params: { textContentSource: unknown; container: HTMLDivElement; viewport: unknown }) => TextLayerLike;

export interface PdfPageViewProps {
  engine: PdfEngine;
  pageNumber: number;
  /** Escala del viewport de PDF.js (CSS px por unidad del PDF). */
  scale: number;
  /** Rotación extra del lector; se suma a la rotación propia de la página. */
  rotation: PdfRotation;
  /** Si es false solo se reserva el hueco con el tamaño de la página. */
  render: boolean;
  /** Zonas táctiles: laterales pasan de página (página individual) o solo centro (continuo). */
  tapZones?: 'edges' | 'center';
  onTap?: (zone: ReaderTapZone) => void;
  matches?: PdfSearchMatch[];
  activeMatchIndex?: number;
  loadLinks?: (page: number) => Promise<PdfLink[]>;
  onLinkPage?: (page: number) => void;
  onLinkUrl?: (url: string) => void;
  /** Anotaciones de esta página (resaltados, subrayados y notas). */
  annotations?: PdfAnnotationMark[];
  /** Anotación que se acaba de abrir desde el panel o la ficha. */
  activeAnnotationId?: string | null;
  onAnnotationClick?: (click: PdfAnnotationClick) => void;
}

function isCancelledError(error: unknown): boolean {
  const name = (error as { name?: string } | null)?.name;
  return name === 'RenderingCancelledException' || name === 'AbortException';
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Una página real del PDF: dibuja el lienzo con PDF.js a la escala pedida, añade
 * la capa de texto seleccionable, los resaltados de búsqueda y los enlaces de
 * la página. Al dejar de mostrarse libera el lienzo y los recursos de la página.
 */
function PdfPageViewComponent({
  engine,
  pageNumber,
  scale,
  rotation,
  render,
  tapZones = 'center',
  onTap,
  matches,
  activeMatchIndex = -1,
  loadLinks,
  onLinkPage,
  onLinkUrl,
  annotations,
  activeAnnotationId = null,
  onAnnotationClick,
}: PdfPageViewProps) {
  const metrics = engine.getPageMetrics(pageNumber);
  const totalRotation = ((metrics.rotation + rotation) % 360 + 360) % 360;
  const { width, height } = scaledPageSize(metrics.width, metrics.height, totalRotation, scale, metrics.userUnit);

  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadLinksRef = useRef(loadLinks);
  loadLinksRef.current = loadLinks;

  const [transform, setTransform] = useState<number[] | null>(null);
  const [links, setLinks] = useState<PdfLink[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // La matriz del viewport queda en el DOM para poder convertir una selección
  // de texto en coordenadas del PDF (ver pdfSelection.ts).
  useEffect(() => {
    const element = pageRef.current;
    if (!element) return;
    if (transform) element.dataset.pdfTransform = transform.join(',');
    else delete element.dataset.pdfTransform;
  }, [transform]);

  const clearTapTimer = useCallback(() => {
    if (tapTimerRef.current) {
      clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
    }
  }, []);
  useEffect(() => clearTapTimer, [clearTapTimer]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const textContainer = textRef.current;
    if (!canvas || !textContainer) return undefined;

    const release = () => {
      textContainer.replaceChildren();
      canvas.width = 0;
      canvas.height = 0;
      engine.releasePage(pageNumber);
    };

    if (!render) {
      release();
      setTransform(null);
      return undefined;
    }

    let cancelled = false;
    let renderTask: RenderTaskLike | null = null;
    let textLayer: TextLayerLike | null = null;
    setFailed(false);

    const run = async () => {
      try {
        const page = await engine.getPage(pageNumber);
        if (cancelled) return;
        const viewport = page.getViewport({ scale, rotation: totalRotation });
        const cssWidth = Math.max(1, viewport.width);
        const cssHeight = Math.max(1, viewport.height);
        const devicePixelRatio = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
        const budgetRatio = Math.sqrt(MAX_CANVAS_PIXELS / (cssWidth * cssHeight));
        const ratio = Math.max(0.25, Math.min(devicePixelRatio, 2, budgetRatio));
        canvas.width = Math.max(1, Math.round(cssWidth * ratio));
        canvas.height = Math.max(1, Math.round(cssHeight * ratio));
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;
        const context = canvas.getContext('2d', { alpha: false });
        if (context) {
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        renderTask = page.render({
          canvas,
          viewport,
          transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
          background: '#ffffff',
        }) as unknown as RenderTaskLike;
        await renderTask.promise;
        renderTask = null;
        if (cancelled) return;
        setTransform(viewport.transform);

        // Capa de texto seleccionable (solo si la página tiene texto).
        try {
          const textContent = await page.getTextContent();
          if (cancelled) return;
          textContainer.replaceChildren();
          const TextLayerCtor = engine.textLayerClass as unknown as TextLayerConstructor;
          textLayer = new TextLayerCtor({ textContentSource: textContent, container: textContainer, viewport });
          await textLayer.render();
          textLayer = null;
        } catch (error) {
          if (!isCancelledError(error) && !cancelled) {
            // Sin capa de texto la página sigue siendo legible como imagen.
            textContainer.replaceChildren();
          }
        }
      } catch (error) {
        if (cancelled || isCancelledError(error)) return;
        setFailed(true);
      }
    };
    void run();

    let linksCancelled = false;
    const loader = loadLinksRef.current;
    if (loader) {
      loader(pageNumber)
        .then((found) => {
          if (!linksCancelled) setLinks(found);
        })
        .catch(() => {
          if (!linksCancelled) setLinks([]);
        });
    }

    return () => {
      cancelled = true;
      linksCancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // La tarea ya había terminado.
        }
      }
      if (textLayer) {
        try {
          textLayer.cancel();
        } catch {
          // La capa ya había terminado.
        }
      }
      release();
    };
  }, [engine, pageNumber, scale, totalRotation, render, attempt]);

  const highlightBoxes = useMemo(() => {
    if (!transform || !matches || matches.length === 0) return [] as Array<Box & { key: string; active: boolean }>;
    const boxes: Array<Box & { key: string; active: boolean }> = [];
    for (const match of matches) {
      const active = match.index === activeMatchIndex;
      match.rects.forEach((rect, rectIndex) => {
        const box = rectToBox(rect, transform);
        if (box) boxes.push({ ...box, key: `${match.index}-${rectIndex}`, active });
      });
    }
    return boxes;
  }, [transform, matches, activeMatchIndex]);

  const linkBoxes = useMemo(() => {
    if (!transform || links.length === 0) return [] as Array<Box & { key: string; link: PdfLink }>;
    const boxes: Array<Box & { key: string; link: PdfLink }> = [];
    links.forEach((link, index) => {
      const box = rectToBox(link.rect, transform);
      if (box) boxes.push({ ...box, key: `link-${index}`, link });
    });
    return boxes;
  }, [transform, links]);

  const annotationBoxes = useMemo(() => {
    if (!transform || !annotations || annotations.length === 0) {
      return [] as Array<Box & { key: string; annotation: PdfAnnotationMark; active: boolean }>;
    }
    const boxes: Array<Box & { key: string; annotation: PdfAnnotationMark; active: boolean }> = [];
    for (const annotation of annotations) {
      if (!annotation.rects || annotation.rects.length === 0) continue;
      annotation.rects.forEach((rect, rectIndex) => {
        const box = rectToBox(rect, transform);
        if (box) {
          boxes.push({
            ...box,
            key: `${annotation.id}-${rectIndex}`,
            annotation,
            active: annotation.id === activeAnnotationId,
          });
        }
      });
    }
    return boxes;
  }, [transform, annotations, activeAnnotationId]);

  const pageNotes = useMemo(
    () => (annotations ?? []).filter((annotation) => !annotation.rects || annotation.rects.length === 0),
    [annotations],
  );

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!onTap) return;
    const target = event.target as HTMLElement;
    if (target.closest('a, button, .pdf-link, .pdf-page__error')) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) return;
    const rect = pageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    let zone: ReaderTapZone = 'center';
    if (tapZones === 'edges') {
      const ratio = (event.clientX - rect.left) / rect.width;
      zone = ratio < 0.3 ? 'left' : ratio > 0.7 ? 'right' : 'center';
    }
    const inTextLayer = Boolean(target.closest('.textLayer'));
    clearTapTimer();
    if (inTextLayer) {
      tapTimerRef.current = setTimeout(() => {
        tapTimerRef.current = null;
        onTap(zone);
      }, TEXT_TAP_DELAY_MS);
    } else {
      onTap(zone);
    }
  };

  const pageStyle = {
    width: `${width}px`,
    height: `${height}px`,
    '--scale-factor': String(scale),
    '--user-unit': String(metrics.userUnit),
    '--total-scale-factor': `calc(${scale} * ${metrics.userUnit})`,
    '--scale-round-x': '1px',
    '--scale-round-y': '1px',
  } as CSSProperties;

  return (
    <div
      ref={pageRef}
      className={cn('pdf-page', !render && 'is-placeholder', failed && 'is-failed')}
      style={pageStyle}
      data-page-number={pageNumber}
      data-rendered={render ? 'true' : 'false'}
      onClick={handleClick}
      onDoubleClick={clearTapTimer}
    >
      <canvas ref={canvasRef} className="pdf-page__canvas" aria-label={`Página ${pageNumber}`} role="img" />
      <div ref={textRef} className="textLayer" />
      {highlightBoxes.length > 0 && (
        <div className="pdf-highlights" aria-hidden="true">
          {highlightBoxes.map((box) => (
            <span
              key={box.key}
              className={cn('pdf-highlight', box.active && 'is-active')}
              style={{ left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` }}
            />
          ))}
        </div>
      )}
      {render && transform && (annotationBoxes.length > 0 || pageNotes.length > 0) && (
        <div className="pdf-annotations">
          {annotationBoxes.map(({ key, annotation, active, ...box }) => {
            const typeLabel =
              annotation.type === 'note' ? 'Nota' : annotation.type === 'underline' ? 'Subrayado' : 'Resaltado';
            const snippet = (annotation.quote || annotation.note || '').replace(/\s+/g, ' ').trim();
            const label = `${typeLabel}${snippet ? `: ${snippet.slice(0, 60)}` : ''}`;
            return (
              <button
                key={key}
                type="button"
                className={cn(
                  'pdf-annotation',
                  `pdf-annotation--${annotation.type}`,
                  `pdf-annotation--${annotation.color}`,
                  active && 'is-active',
                )}
                style={{ left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` }}
                aria-label={label}
                title={label}
                data-annotation-id={annotation.id}
                onClick={(event) => {
                  event.stopPropagation();
                  const rect = event.currentTarget.getBoundingClientRect();
                  onAnnotationClick?.({
                    id: annotation.id,
                    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
                  });
                }}
              />
            );
          })}
          {pageNotes.map((annotation, index) => {
            const snippet = (annotation.note || '').replace(/\s+/g, ' ').trim();
            const label = `Nota en la página ${pageNumber}${snippet ? `: ${snippet.slice(0, 60)}` : ''}`;
            return (
              <button
                key={annotation.id}
                type="button"
                className={cn(
                  'pdf-annotation-note',
                  `pdf-annotation-note--${annotation.color}`,
                  annotation.id === activeAnnotationId && 'is-active',
                )}
                style={{ top: `${10 + index * 36}px` }}
                aria-label={label}
                title={label}
                data-annotation-id={annotation.id}
                onClick={(event) => {
                  event.stopPropagation();
                  const rect = event.currentTarget.getBoundingClientRect();
                  onAnnotationClick?.({
                    id: annotation.id,
                    rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
                  });
                }}
              >
                <StickyNote size={16} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
      {linkBoxes.length > 0 && (
        <div className="pdf-links">
          {linkBoxes.map(({ key, link, ...box }) => {
            const label = link.page ? `Ir a la página ${link.page}` : link.url ? `Abrir ${link.url}` : 'Enlace';
            return (
              <button
                key={key}
                type="button"
                className="pdf-link"
                style={{ left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` }}
                aria-label={label}
                title={label}
                onClick={(event) => {
                  event.stopPropagation();
                  if (link.page) onLinkPage?.(link.page);
                  else if (link.url) onLinkUrl?.(link.url);
                }}
              />
            );
          })}
        </div>
      )}
      {render && failed && (
        <div className="pdf-page__error" role="alert">
          <p>No se pudo dibujar esta página.</p>
          <button
            type="button"
            className="pdf-page__retry"
            onClick={() => {
              setFailed(false);
              setAttempt((value) => value + 1);
            }}
          >
            Reintentar
          </button>
        </div>
      )}
    </div>
  );
}

export const PdfPageView = memo(PdfPageViewComponent);
