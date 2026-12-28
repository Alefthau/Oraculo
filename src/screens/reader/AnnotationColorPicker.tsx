import type { CSSProperties } from 'react';
import { Palette } from 'lucide-react';
import {
  ANNOTATION_COLOR_KEYS,
  ANNOTATION_COLORS,
  type AnnotationColorKey,
} from '@/models';
import { cn } from '@/utils/cn';

export interface AnnotationColorPickerProps {
  /** Color activo (o `all` si se permite «todos»); sin valor, ninguno resaltado. */
  value?: AnnotationColorKey | 'all';
  onChange: (value: AnnotationColorKey | 'all') => void;
  /** Etiqueta accesible de cada opción («Resaltar en amarillo», «Color amarillo»…). */
  labelFor: (value: AnnotationColorKey | 'all') => string;
  allowAll?: boolean;
  disabled?: boolean;
  className?: string;
}

/** Fila de muestras de color para resaltar, editar o filtrar anotaciones. */
export function AnnotationColorPicker({
  value,
  onChange,
  labelFor,
  allowAll = false,
  disabled = false,
  className,
}: AnnotationColorPickerProps) {
  return (
    <div className={cn('ann-colors', className)} role="group" aria-label="Colores">
      {allowAll && (
        <button
          type="button"
          className={cn('ann-colors__swatch', 'ann-colors__swatch--all', value === 'all' && 'is-selected')}
          aria-label={labelFor('all')}
          title={labelFor('all')}
          aria-pressed={value === 'all'}
          disabled={disabled}
          onClick={() => onChange('all')}
        >
          <Palette size={14} aria-hidden="true" />
        </button>
      )}
      {ANNOTATION_COLOR_KEYS.map((color) => {
        const meta = ANNOTATION_COLORS[color];
        const selected = value === color;
        return (
          <button
            key={color}
            type="button"
            className={cn('ann-colors__swatch', selected && 'is-selected')}
            style={{ '--swatch': meta.hex } as CSSProperties}
            aria-label={labelFor(color)}
            title={labelFor(color)}
            aria-pressed={selected}
            disabled={disabled}
            onClick={() => onChange(color)}
          >
            <span className="ann-colors__dot" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
