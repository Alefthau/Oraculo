import { cn } from '@/utils/cn';

interface LogoMarkProps {
  size?: number;
  className?: string;
}

/**
 * Marca de Pliego: un pliego abierto (hoja plegada por la mitad) con dos líneas
 * de tinta verde del original, dos de latón de la traducción y un marcapáginas
 * dorado asomando por el pliegue. Es la misma marca que el icono de la app
 * (ver scripts/generate-icons.py).
 */
export function LogoMark({ size = 34, className }: LogoMarkProps) {
  return (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      className={cn('logo-mark', className)}
      aria-hidden="true"
      focusable="false"
    >
      <rect width="48" height="48" rx="11.5" fill="var(--logo-tile)" />
      <path
        d="M10.3 10.0 C14.6 9.2 19.8 10.2 24 12.6 L24 37.0 C19.8 35.0 14.6 34.3 10.3 34.8 C9.2 34.9 8.6 34.4 8.6 33.4 L8.6 11.4 C8.6 10.5 9.2 10.1 10.3 10.0 Z"
        fill="var(--logo-sheet)"
      />
      <path
        d="M37.7 10.0 C33.4 9.2 28.2 10.2 24 12.6 L24 37.0 C28.2 35.0 33.4 34.3 37.7 34.8 C38.8 34.9 39.4 34.4 39.4 33.4 L39.4 11.4 C39.4 10.5 38.8 10.1 37.7 10.0 Z"
        fill="var(--logo-sheet-2)"
      />
      <path
        d="M24 12.9 L24 36.6"
        stroke="var(--logo-back)"
        strokeWidth="0.6"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M12.2 19.6 H20.6 M12.2 24.0 H17.6"
        stroke="var(--logo-lines)"
        strokeWidth="1.7"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M35.8 20.0 H27.4 M35.8 24.4 H30.4"
        stroke="var(--logo-brass)"
        strokeWidth="1.7"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M22.4 29.8 L25.6 29.8 L25.6 41.6 L24 39.3 L22.4 41.6 Z" fill="var(--logo-back)" />
    </svg>
  );
}

interface LogoProps {
  /** Oculta el texto y deja solo la marca. */
  compact?: boolean;
  size?: number;
  className?: string;
}

export function Logo({ compact = false, size = 34, className }: LogoProps) {
  return (
    <span className={cn('logo', className)}>
      <LogoMark size={size} />
      {!compact && (
        <span className="logo__text">
          <span className="logo__name">Pliego</span>
          <span className="logo__tag">Biblioteca personal</span>
        </span>
      )}
    </span>
  );
}
