import { useEffect, useState } from 'react';
import { Star } from 'lucide-react';

export interface StarRatingProps {
  /** Estrellas actuales (0 = sin valorar). */
  value: number;
  /** Si se pasa, las estrellas se pueden pulsar. */
  onChange?: (value: number) => void;
  size?: 'sm' | 'md' | 'lg';
  /** Texto para lectores de pantalla sobre qué se valora. */
  label?: string;
  showValue?: boolean;
  className?: string;
}

const STARS = [1, 2, 3, 4, 5];

/** Estrellas de 1 a 5, de solo lectura o pulsables para valorar. */
export function StarRating({ value, onChange, size = 'md', label = 'Valoración', showValue = false, className }: StarRatingProps) {
  const [hover, setHover] = useState<number | null>(null);
  const interactive = typeof onChange === 'function';
  const shown = hover ?? Math.max(0, Math.min(5, Math.round(value)));
  // La vista previa al pasar el ratón (o al enfocar) se quita al hacer scroll:
  // si no, la página se mueve bajo el puntero y quedaría marcada otra estrella.
  useEffect(() => {
    if (hover === null) return;
    const clear = () => setHover(null);
    window.addEventListener('scroll', clear, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', clear, { capture: true });
  }, [hover]);
  const classes = ['star-rating', `star-rating--${size}`, interactive ? 'star-rating--interactive' : '', className]
    .filter(Boolean)
    .join(' ');

  if (!interactive) {
    return (
      <span className={classes} role="img" aria-label={`${label}: ${shown} de 5 estrellas`} data-rating={shown}>
        {STARS.map((star) => (
          <span key={star} className={`star-rating__star${star <= shown ? ' is-on' : ''}`} aria-hidden="true">
            <Star size={16} strokeWidth={1.8} fill={star <= shown ? 'currentColor' : 'none'} />
          </span>
        ))}
        {showValue && shown > 0 && <span className="star-rating__value">{shown}/5</span>}
      </span>
    );
  }

  return (
    <span className={classes} role="group" aria-label={label} data-rating={shown} onMouseLeave={() => setHover(null)}>
      {STARS.map((star) => {
        const on = star <= shown;
        return (
          <button
            key={star}
            type="button"
            className={`star-rating__star${on ? ' is-on' : ''}`}
            aria-label={`${star} ${star === 1 ? 'estrella' : 'estrellas'}`}
            aria-pressed={star <= Math.round(value)}
            onMouseEnter={() => setHover(star)}
            onFocus={() => setHover(star)}
            onBlur={() => setHover(null)}
            onClick={() => {
              setHover(null);
              onChange?.(star);
            }}
          >
            <Star size={16} strokeWidth={1.8} fill={on ? 'currentColor' : 'none'} aria-hidden="true" />
          </button>
        );
      })}
      {showValue && shown > 0 && <span className="star-rating__value">{shown}/5</span>}
    </span>
  );
}
