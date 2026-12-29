import { Minus, Plus, RotateCcw } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { SegmentedControl, Switch } from '@/components/ui/Controls';
import {
  COMIC_DIRECTION_LABELS,
  COMIC_DIRECTIONS,
  COMIC_FIT_LABELS,
  COMIC_FITS,
  type ComicDirection,
  type ComicFit,
  type ComicPreferences,
} from '@/models';
import { COMIC_DOUBLE_MIN_WIDTH, COMIC_ZOOM_LIMITS } from './useComicReader';

export interface ComicSettingsPanelProps {
  comic: ComicPreferences;
  /** ¿La ventana es lo bastante ancha para dos páginas? */
  wideEnough: boolean;
  doubleActive: boolean;
  zoomPercent: number;
  onFit: (fit: ComicFit) => void;
  onDoublePage: (enabled: boolean) => void;
  onDirection: (direction: ComicDirection) => void;
  onZoomPercent: (percent: number) => void;
  onZoomBy: (direction: 1 | -1) => void;
  onResetZoom: () => void;
}

const FIT_HINTS: Record<ComicFit, string> = {
  width: 'La página ocupa todo el ancho disponible; si es muy alta, se desplaza en vertical.',
  page: 'La página entera cabe en la ventana, sin recortes.',
  original: 'Tamaño real de la imagen (100 %). Si es más grande que la pantalla, se desplaza.',
};

/** Ajustes de vista del cómic: encaje, doble página, sentido de lectura y zoom. */
export function ComicSettingsPanel({
  comic,
  wideEnough,
  doubleActive,
  zoomPercent,
  onFit,
  onDoublePage,
  onDirection,
  onZoomPercent,
  onZoomBy,
  onResetZoom,
}: ComicSettingsPanelProps) {
  const { min, max, step } = COMIC_ZOOM_LIMITS;
  return (
    <div className="reader-settings">
      <section className="reader-field">
        <h3 className="reader-field__label">Encaje de la página</h3>
        <SegmentedControl<ComicFit>
          ariaLabel="Encaje de la página"
          value={comic.fit}
          options={COMIC_FITS.map((fit) => ({ value: fit, label: COMIC_FIT_LABELS[fit] }))}
          onChange={onFit}
        />
        <p className="reader-field__hint">{FIT_HINTS[comic.fit]}</p>
      </section>
      <section className="reader-field">
        <h3 className="reader-field__label">Doble página</h3>
        <Switch
          checked={comic.doublePage}
          onChange={onDoublePage}
          label="Mostrar dos páginas a la vez"
          description={`La portada se muestra sola y después se emparejan las páginas. Solo se aplica si la ventana tiene al menos ${COMIC_DOUBLE_MIN_WIDTH} px de ancho.`}
        />
        <p className="reader-field__hint">
          {!comic.doublePage
            ? 'Ahora se ve una página cada vez.'
            : doubleActive
              ? 'Doble página activa: se ven dos páginas seguidas en cada pliego.'
              : !wideEnough
                ? `La ventana es más estrecha que ${COMIC_DOUBLE_MIN_WIDTH} px, así que ahora se ve una página cada vez.`
                : 'La portada se muestra sola y las páginas se emparejan.'}
        </p>
      </section>
      <section className="reader-field">
        <h3 className="reader-field__label">Sentido de lectura</h3>
        <SegmentedControl<ComicDirection>
          ariaLabel="Sentido de lectura"
          value={comic.direction}
          options={COMIC_DIRECTIONS.map((direction) => ({ value: direction, label: COMIC_DIRECTION_LABELS[direction] }))}
          onChange={onDirection}
        />
        <p className="reader-field__hint">
          {comic.direction === 'ltr'
            ? 'Occidental: se avanza tocando el lado derecho o pulsando →.'
            : 'Japonés (manga): se avanza tocando el lado izquierdo o pulsando ←; las páginas dobles se ordenan de derecha a izquierda.'}
        </p>
      </section>
      <section className="reader-field">
        <h3 className="reader-field__label">Zoom</h3>
        <div className="reader-field__row">
          <IconButton label="Reducir zoom" variant="soft" disabled={zoomPercent <= min} onClick={() => onZoomBy(-1)}>
            <Minus size={18} strokeWidth={2} />
          </IconButton>
          <input
            type="range"
            className="reader-range"
            min={min}
            max={max}
            step={step}
            value={zoomPercent}
            aria-label="Zoom del cómic"
            onChange={(event) => onZoomPercent(Number(event.currentTarget.value))}
          />
          <IconButton label="Aumentar zoom" variant="soft" disabled={zoomPercent >= max} onClick={() => onZoomBy(1)}>
            <Plus size={18} strokeWidth={2} />
          </IconButton>
        </div>
        <p className="reader-field__hint">Zoom actual: {zoomPercent} % sobre el encaje elegido. Con dos dedos o Ctrl + rueda también se acerca.</p>
      </section>
      <div className="reader-settings__foot">
        <Button variant="ghost" size="sm" icon={<RotateCcw size={15} />} disabled={zoomPercent === 100} onClick={onResetZoom}>
          Volver al zoom del 100 %
        </Button>
      </div>
    </div>
  );
}
