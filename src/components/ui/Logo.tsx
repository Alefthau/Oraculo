import { cn } from '@/utils/cn';

interface LogoMarkProps {
  size?: number;
  className?: string;
}

/** Marca de Pliego: una hoja con la esquina doblada sobre una segunda hoja. */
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
      <rect width="48" height="48" rx="13" fill="var(--logo-tile)" />
      <path
        d="M21 14h11.2l6.8 6.8V36a3 3 0 0 1-3 3H21a3 3 0 0 1-3-3V17a3 3 0 0 1 3-3Z"
        fill="var(--logo-back)"
        opacity="0.92"
      />
      <path
        d="M16.6 9.5h11.6l7.2 7.2V34a3 3 0 0 1-3 3H16.6a3 3 0 0 1-3-3V12.5a3 3 0 0 1 3-3Z"
        fill="var(--logo-sheet)"
      />
      <path d="M28.2 9.5v4.2a3 3 0 0 0 3 3h4.2Z" fill="var(--logo-fold)" />
      <path
        d="M18.2 22.6h11.2M18.2 27.2h11.2M18.2 31.8h6.8"
        stroke="var(--logo-lines)"
        strokeWidth="2.2"
        strokeLinecap="round"
        fill="none"
      />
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
