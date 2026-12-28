import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { IconButton } from '@/components/ui/Button';
import { cn } from '@/utils/cn';

export interface ReaderSheetProps {
  open: boolean;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}

/**
 * Panel del lector: hoja inferior en móvil y cajón lateral en escritorio.
 * Se cierra con Escape, tocando fuera o con el botón de cerrar.
 */
export function ReaderSheet({ open, title, subtitle, icon, onClose, children, className }: ReaderSheetProps) {
  const panelRef = useRef<HTMLElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      restoreRef.current?.focus?.({ preventScroll: true });
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="reader-sheet">
      <div className="reader-sheet__backdrop" aria-hidden="true" onClick={onClose} />
      <section
        ref={panelRef}
        className={cn('reader-sheet__panel', className)}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <header className="reader-sheet__head">
          <div className="reader-sheet__heading">
            {icon && (
              <span className="reader-sheet__icon" aria-hidden="true">
                {icon}
              </span>
            )}
            <div>
              <h2 className="reader-sheet__title">{title}</h2>
              {subtitle && <p className="reader-sheet__subtitle">{subtitle}</p>}
            </div>
          </div>
          <IconButton label="Cerrar panel" onClick={onClose}>
            <X size={20} strokeWidth={1.9} />
          </IconButton>
        </header>
        <div className="reader-sheet__body">{children}</div>
      </section>
    </div>
  );
}
