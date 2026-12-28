import type { ComponentPropsWithRef, ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import { cn } from '@/utils/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'soft' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  iconRight?: ReactNode;
  /** Muestra una etiqueta «Fase N» cuando la acción abre una función pendiente. */
  phase?: number;
  block?: boolean;
  loading?: boolean;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  iconRight,
  phase,
  block = false,
  loading = false,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn('btn', `btn--${variant}`, `btn--${size}`, block && 'btn--block', className)}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? (
        <LoaderCircle className="btn__icon btn__spinner" size={18} aria-hidden="true" />
      ) : (
        icon && <span className="btn__icon">{icon}</span>
      )}
      {children != null && <span className="btn__label">{children}</span>}
      {phase != null && <span className="btn__phase">Fase {phase}</span>}
      {iconRight && <span className="btn__icon btn__icon--right">{iconRight}</span>}
    </button>
  );
}

export interface IconButtonProps extends ComponentPropsWithRef<'button'> {
  /** Etiqueta accesible obligatoria; también se usa como tooltip nativo. */
  label: string;
  variant?: 'ghost' | 'soft' | 'outline' | 'solid';
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
}

export function IconButton({
  label,
  variant = 'ghost',
  size = 'md',
  active = false,
  className,
  children,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      aria-pressed={rest['aria-pressed'] ?? undefined}
      className={cn('icon-btn', `icon-btn--${variant}`, `icon-btn--${size}`, active && 'is-active', className)}
      {...rest}
    >
      {children}
    </button>
  );
}
