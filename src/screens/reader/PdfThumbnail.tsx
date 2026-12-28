import { useEffect, useRef, useState } from 'react';
import type { PdfEngine } from '@/reader/pdf/PdfEngine';
import { scaledPageSize } from '@/reader/pdf/pdfView';
import { cn } from '@/utils/cn';

/** Ancho de la miniatura en píxeles CSS. */
const THUMB_WIDTH = 118;
const MAX_THUMB_PIXELS = 1_000_000;

export interface PdfThumbnailProps {
  engine: PdfEngine;
  pageNumber: number;
  active: boolean;
  onSelect: (page: number) => void;
}

interface RenderTaskLike {
  promise: Promise<void>;
  cancel: () => void;
}

/**
 * Miniatura de una página: solo se dibuja cuando es visible en el panel y se
 * libera al salir de la vista, para que un PDF largo no acumule lienzos.
 */
export function PdfThumbnail({ engine, pageNumber, active, onSelect }: PdfThumbnailProps) {
  const metrics = engine.getPageMetrics(pageNumber);
  const rotation = metrics.rotation;
  const size = scaledPageSize(metrics.width, metrics.height, rotation, 1, metrics.userUnit);
  const scale = THUMB_WIDTH / Math.max(1, size.width);
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));

  const buttonRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);

  // Solo se dibuja la miniatura que está a la vista (con un margen de antelación).
  useEffect(() => {
    const node = buttonRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setVisible(Boolean(entry?.isIntersecting));
      },
      { root: null, rootMargin: '240px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    if (!visible) {
      canvas.width = 0;
      canvas.height = 0;
      engine.releasePage(pageNumber);
      return undefined;
    }
    let cancelled = false;
    let task: RenderTaskLike | null = null;
    setFailed(false);
    const run = async () => {
      try {
        const page = await engine.getPage(pageNumber);
        if (cancelled) return;
        const viewport = page.getViewport({ scale, rotation });
        const ratio = Math.max(1, Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(MAX_THUMB_PIXELS / (viewport.width * viewport.height))));
        canvas.width = Math.max(1, Math.round(viewport.width * ratio));
        canvas.height = Math.max(1, Math.round(viewport.height * ratio));
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        const context = canvas.getContext('2d', { alpha: false });
        if (context) {
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        task = page.render({
          canvas,
          viewport,
          transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
          background: '#ffffff',
        }) as unknown as RenderTaskLike;
        await task.promise;
        task = null;
      } catch (error) {
        if (cancelled) return;
        const name = (error as { name?: string } | null)?.name;
        if (name === 'RenderingCancelledException' || name === 'AbortException') return;
        setFailed(true);
      }
    };
    void run();
    return () => {
      cancelled = true;
      if (task) {
        try {
          task.cancel();
        } catch {
          // La tarea ya había terminado.
        }
      }
      canvas.width = 0;
      canvas.height = 0;
      engine.releasePage(pageNumber);
    };
  }, [engine, pageNumber, scale, rotation, visible]);

  return (
    <button
      ref={buttonRef}
      type="button"
      className={cn('pdf-thumb', active && 'is-active')}
      aria-label={`Página ${pageNumber}`}
      aria-current={active ? 'page' : undefined}
      onClick={() => onSelect(pageNumber)}
    >
      <span className="pdf-thumb__frame" style={{ width: `${width}px`, height: `${height}px` }}>
        <canvas ref={canvasRef} className="pdf-thumb__canvas" />
        {failed && <span className="pdf-thumb__error">Sin vista previa</span>}
      </span>
      <span className="pdf-thumb__number">{pageNumber}</span>
    </button>
  );
}
