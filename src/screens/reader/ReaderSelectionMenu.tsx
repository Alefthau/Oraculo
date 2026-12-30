import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { Copy, Languages, Quote, StickyNote, Underline } from 'lucide-react';
import { ANNOTATION_COLORS, type AnnotationColorKey } from '@/models';
import { cn } from '@/utils/cn';
import { AnnotationColorPicker } from './AnnotationColorPicker';

export interface SelectionAnchorRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ReaderSelectionMenuProps {
  /** Rectángulo de la selección en coordenadas de la ventana (para anclar el menú). */
  rect: SelectionAnchorRect | null;
  /** Si es false, solo se ofrecen nota y copiar (selecciones sin geometría guardable). */
  canMark?: boolean;
  onHighlight: (color: AnnotationColorKey) => void;
  onUnderline: (color: AnnotationColorKey) => void;
  onNote: () => void;
  onCopy: () => void;
  /** Guardar la selección como cita para la portada y la ficha del libro. */
  onQuote?: () => void;
  /** Traducir la selección o el párrafo (si el libro tiene texto). */
  onTranslate?: () => void;
  onClose: () => void;
  busy?: boolean;
}

/**
 * Menú flotante que aparece al seleccionar texto en el lector.
 * En escritorio se coloca junto a la selección; en móvil se ancla abajo para
 * usarlo con una sola mano. Se maneja con teclado (Tab y Escape).
 */
export function ReaderSelectionMenu({
  rect,
  canMark = true,
  onHighlight,
  onUnderline,
  onNote,
  onCopy,
  onQuote,
  onTranslate,
  onClose,
  busy = false,
}: ReaderSelectionMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  const placement = useMemo(() => {
    if (typeof window === 'undefined') return { left: 640, top: 120, below: false };
    const width = window.innerWidth;
    const menuWidth = Math.min(380, Math.max(260, width - 24));
    const center = rect ? (rect.left + rect.right) / 2 : width / 2;
    const left = Math.max(menuWidth / 2 + 8, Math.min(width - menuWidth / 2 - 8, center));
    const below = !rect || rect.top < 96;
    const top = below ? Math.min(window.innerHeight - 80, (rect?.bottom ?? 80) + 12) : rect.top - 12;
    return { left, top, below };
  }, [rect]);

  useEffect(() => {
    const node = menuRef.current;
    node?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    const onPointerDown = (event: PointerEvent) => {
      const node = menuRef.current;
      if (!node) return;
      const target = event.target as Node | null;
      if (target && node.contains(target)) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [onClose]);

  const style = {
    '--sel-left': `${placement.left}px`,
    '--sel-top': `${placement.top}px`,
  } as CSSProperties;

  return (
    <div
      ref={menuRef}
      className={cn('reader-selmenu', placement.below && 'is-below')}
      style={style}
      role="toolbar"
      aria-label="Acciones sobre el texto seleccionado"
      tabIndex={-1}
      data-no-tap="true"
    >
      {canMark && (
        <AnnotationColorPicker
          labelFor={(color) =>
            color === 'all'
              ? 'Todos los colores'
              : `Resaltar en ${ANNOTATION_COLORS[color].label.toLowerCase()}`
          }
          onChange={(color) => {
            if (color !== 'all') onHighlight(color);
          }}
          disabled={busy}
          className="reader-selmenu__colors"
        />
      )}
      {canMark && (
        <span className="reader-selmenu__divider" aria-hidden="true" />
      )}
      <div className="reader-selmenu__actions">
        {canMark && (
          <button
            type="button"
            className="reader-selmenu__btn"
            aria-label="Subrayar"
            title="Subrayar"
            disabled={busy}
            onClick={() => onUnderline('yellow')}
          >
            <Underline size={17} aria-hidden="true" />
            <span className="reader-selmenu__label">Subrayar</span>
          </button>
        )}
        <button
          type="button"
          className="reader-selmenu__btn"
          aria-label="Añadir nota"
          title="Añadir nota"
          disabled={busy}
          onClick={onNote}
        >
          <StickyNote size={17} aria-hidden="true" />
          <span className="reader-selmenu__label">Nota</span>
        </button>
        {onQuote && (
          <button
            type="button"
            className="reader-selmenu__btn"
            aria-label="Guardar cita"
            title="Guardar cita"
            disabled={busy}
            onClick={onQuote}
          >
            <Quote size={17} aria-hidden="true" />
            <span className="reader-selmenu__label">Cita</span>
          </button>
        )}
        <button
          type="button"
          className="reader-selmenu__btn"
          aria-label="Copiar texto"
          title="Copiar texto"
          disabled={busy}
          onClick={onCopy}
        >
          <Copy size={17} aria-hidden="true" />
          <span className="reader-selmenu__label">Copiar</span>
        </button>
        {onTranslate && (
          <button
            type="button"
            className="reader-selmenu__btn"
            aria-label="Traducir"
            title="Traducir"
            disabled={busy}
            onClick={onTranslate}
          >
            <Languages size={17} aria-hidden="true" />
            <span className="reader-selmenu__label">Traducir</span>
          </button>
        )}
      </div>
    </div>
  );
}
