import type { CSSProperties, ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { cn } from '@/utils/cn';
import { Button } from './Button';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  text?: ReactNode;
  actions?: ReactNode;
  className?: string;
}

/** Estado vacío reutilizable (biblioteca, búsqueda, colecciones…). */
export function EmptyState({ icon, title, text, actions, className }: EmptyStateProps) {
  return (
    <div className={cn('empty', className)}>
      {icon && (
        <span className="empty__icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <h2 className="empty__title">{title}</h2>
      {text && <div className="empty__text">{text}</div>}
      {actions && <div className="empty__actions">{actions}</div>}
    </div>
  );
}

/** Estado de error con reintento. */
export function ErrorState({
  title = 'Algo no ha ido bien',
  text,
  onRetry,
  retryLabel = 'Reintentar',
}: {
  title?: string;
  text?: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="empty empty--error" role="alert">
      <span className="empty__icon" aria-hidden="true">
        <TriangleAlert size={26} />
      </span>
      <h2 className="empty__title">{title}</h2>
      {text && <p className="empty__text">{text}</p>}
      {onRetry && (
        <div className="empty__actions">
          <Button variant="primary" onClick={onRetry}>
            {retryLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Bloque de carga con brillo suave. */
export function Skeleton({
  width,
  height,
  radius,
  className,
  style,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number | string;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      className={cn('skeleton', className)}
      aria-hidden="true"
      style={{ width, height, borderRadius: radius, ...style }}
    />
  );
}
