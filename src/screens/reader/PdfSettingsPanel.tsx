import { useEffect, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw, RotateCw } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { SegmentedControl } from '@/components/ui/Controls';
import {
  DEFAULT_PDF_VIEW_SETTINGS,
  PDF_LAYOUT_OPTIONS,
  PDF_ZOOM_LIMITS,
  PDF_ZOOM_OPTIONS,
  type PdfLayout,
  type PdfViewSettings,
  type PdfZoomMode,
} from '@/reader/pdf/pdfView';

export interface PdfSettingsPanelProps {
  view: PdfViewSettings;
  /** Zoom efectivo en % (el que se ve, también en ajustes automáticos). */
  effectiveZoomPercent: number;
  onLayout: (layout: PdfLayout) => void;
  onZoomMode: (mode: PdfZoomMode) => void;
  onZoomPercent: (percent: number) => void;
  onZoomBy: (direction: 1 | -1) => void;
  onRotate: (direction: 1 | -1) => void;
  onReset: () => void;
}

const ZOOM_DELAY_MS = 140;

/** Ajustes de vista del PDF: disposición, zoom, rotación y restablecimiento. */
export function PdfSettingsPanel({
  view,
  effectiveZoomPercent,
  onLayout,
  onZoomMode,
  onZoomPercent,
  onZoomBy,
  onRotate,
  onReset,
}: PdfSettingsPanelProps) {
  const [zoom, setZoom] = useState(view.zoomMode === 'custom' ? view.zoomPercent : effectiveZoomPercent);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef(false);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const onZoomPercentRef = useRef(onZoomPercent);
  onZoomPercentRef.current = onZoomPercent;

  useEffect(() => {
    setZoom(view.zoomMode === 'custom' ? view.zoomPercent : effectiveZoomPercent);
  }, [view.zoomMode, view.zoomPercent, effectiveZoomPercent]);

  // Al cerrar el panel con un cambio pendiente, se aplica en vez de perderse.
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (pendingRef.current) {
        pendingRef.current = false;
        onZoomPercentRef.current(zoomRef.current);
      }
    },
    [],
  );

  const commitZoom = (raw: number) => {
    const { min, max, step } = PDF_ZOOM_LIMITS;
    const next = Math.min(max, Math.max(min, Math.round(raw / step) * step));
    setZoom(next);
    zoomRef.current = next;
    pendingRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      pendingRef.current = false;
      onZoomPercentRef.current(next);
    }, ZOOM_DELAY_MS);
  };

  const isDefault =
    view.layout === DEFAULT_PDF_VIEW_SETTINGS.layout &&
    view.zoomMode === DEFAULT_PDF_VIEW_SETTINGS.zoomMode &&
    view.rotation === DEFAULT_PDF_VIEW_SETTINGS.rotation &&
    (view.zoomMode !== 'custom' || view.zoomPercent === DEFAULT_PDF_VIEW_SETTINGS.zoomPercent);

  const { min, max, step } = PDF_ZOOM_LIMITS;
  const ZOOM_HINTS: Record<PdfZoomMode, string> = {
    'fit-width': 'La página ocupa todo el ancho disponible.',
    'fit-page': 'La página entera cabe en la ventana.',
    original: 'Tamaño original del documento (100 %).',
    custom: 'Zoom manual: usa el deslizador o los botones.',
  };
  const zoomHint = ZOOM_HINTS[view.zoomMode];

  return (
    <div className="reader-settings">
      <section className="reader-field">
        <h3 className="reader-field__label">Disposición</h3>
        <SegmentedControl<PdfLayout>
          ariaLabel="Disposición de las páginas"
          value={view.layout}
          options={PDF_LAYOUT_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
          onChange={onLayout}
        />
        <p className="reader-field__hint">
          {view.layout === 'continuous'
            ? 'Desplazamiento continuo: todas las páginas seguidas, una debajo de otra.'
            : 'Página individual: se ve una página cada vez y se pasa con los botones o los laterales.'}
        </p>
      </section>
      <section className="reader-field">
        <h3 className="reader-field__label">Ajuste de zoom</h3>
        <SegmentedControl<PdfZoomMode>
          ariaLabel="Ajuste de zoom"
          value={view.zoomMode}
          options={PDF_ZOOM_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
          onChange={onZoomMode}
        />
        {zoomHint && <p className="reader-field__hint">{zoomHint}</p>}
      </section>
      <section className="reader-field">
        <h3 className="reader-field__label">Zoom manual</h3>
        <div className="reader-field__row">
          <IconButton label="Reducir zoom" variant="soft" disabled={zoom <= min} onClick={() => commitZoom(zoom - step)}>
            <Minus size={18} strokeWidth={2} />
          </IconButton>
          <input
            type="range"
            className="reader-range"
            min={min}
            max={max}
            step={step}
            value={zoom}
            aria-label="Zoom"
            aria-valuetext={`${zoom} por ciento`}
            onChange={(event) => commitZoom(Number(event.currentTarget.value))}
          />
          <IconButton label="Aumentar zoom" variant="soft" disabled={zoom >= max} onClick={() => commitZoom(zoom + step)}>
            <Plus size={18} strokeWidth={2} />
          </IconButton>
        </div>
        <div className="reader-field__row pdf-zoom-row">
          <span className="reader-field__value">{zoom} %</span>
          <div className="pdf-zoom-row__quick">
            <Button variant="ghost" size="sm" onClick={() => onZoomBy(-1)}>
              −10 %
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onZoomBy(1)}>
              +10 %
            </Button>
          </div>
        </div>
        <p className="reader-field__hint">Zoom actual: {effectiveZoomPercent} %. Toca «−» o «+» para acercar o alejar sin salir del ajuste.</p>
      </section>
      <section className="reader-field">
        <h3 className="reader-field__label">Rotación</h3>
        <div className="reader-field__row pdf-rotate-row">
          <Button variant="secondary" size="sm" icon={<RotateCcw size={15} />} onClick={() => onRotate(-1)}>
            Girar a la izquierda
          </Button>
          <Button variant="secondary" size="sm" icon={<RotateCw size={15} />} onClick={() => onRotate(1)}>
            Girar a la derecha
          </Button>
        </div>
        <p className="reader-field__hint">Orientación añadida: {view.rotation}°.</p>
      </section>
      <div className="reader-settings__foot">
        <Button variant="ghost" size="sm" icon={<RotateCcw size={15} />} disabled={isDefault} onClick={onReset}>
          Restablecer ajustes de vista
        </Button>
      </div>
    </div>
  );
}
