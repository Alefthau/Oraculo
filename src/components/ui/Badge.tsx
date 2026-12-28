import type { ReactNode } from 'react';
import { cn } from '@/utils/cn';

export type BadgeTone = 'neutral' | 'accent' | 'brass' | 'danger' | 'success' | 'warning' | 'outline';

export function Badge({
  tone = 'neutral',
  icon,
  children,
  className,
}: {
  tone?: BadgeTone;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn('badge', `badge--${tone}`, className)}>
      {icon && <span className="badge__icon">{icon}</span>}
      {children}
    </span>
  );
}

/** Etiqueta pulsable para filtros. */
export function Chip({
  active = false,
  count,
  onClick,
  children,
  className,
}: {
  active?: boolean;
  count?: number;
  onClick?: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={cn('chip', active && 'is-active', className)}
      aria-pressed={active}
      onClick={onClick}
    >
      <span>{children}</span>
      {count != null && <span className="chip__count">{count}</span>}
    </button>
  );
}

/** Indicador de estado con punto de color. */
export function StatusPill({
  tone = 'neutral',
  children,
}: {
  tone?: 'success' | 'neutral' | 'warning' | 'danger';
  children: ReactNode;
}) {
  return (
    <span className={cn('status-pill', `status-pill--${tone}`)}>
      <span className="status-pill__dot" aria-hidden="true" />
      {children}
    </span>
  );
}
