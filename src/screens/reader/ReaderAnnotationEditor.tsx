import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Check, Copy, Trash2, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import {
  ANNOTATION_COLORS,
  ANNOTATION_TYPE_LABELS,
  type AnnotationColorKey,
  type TextAnnotationType,
} from '@/models';
import { normalizeAnnotationColor } from '@/services/reading/annotationQueries';
import { cn } from '@/utils/cn';
import { AnnotationColorPicker } from './AnnotationColorPicker';
import type { SelectionAnchorRect } from './ReaderSelectionMenu';

export interface AnnotationEditorValues {
  note: string;
  color: AnnotationColorKey;
}

export interface ReaderAnnotationEditorProps {
  mode: 'create' | 'edit';
  type: TextAnnotationType;
  quote?: string;
  note?: string;
  color?: string;
  /** Rectángulo de la selección o de la marca pulsada (coordenadas de ventana). */
  rect?: SelectionAnchorRect | null;
  busy?: boolean;
  onSave: (values: AnnotationEditorValues) => void;
  onDelete?: () => void;
  onCopy?: () => void;
  onClose: () => void;
}

/**
 * Tarjeta para escribir una nota nueva o editar una anotación existente
 * (texto y color). En escritorio aparece junto a la cita; en móvil, como hoja
 * inferior para llegar a ella con el pulgar.
 */
export function ReaderAnnotationEditor({
  mode,
  type,
  quote,
  note: initialNote = '',
  color: initialColor,
  rect,
  busy = false,
  onSave,
  onDelete,
  onCopy,
  onClose,
}: ReaderAnnotationEditorProps) {
  const [note, setNote] = useState(initialNote);
  const [color, setColor] = useState<AnnotationColorKey>(normalizeAnnotationColor(initialColor));
  const [cardHeight, setCardHeight] = useState<number | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const requiresNote = type === 'note';
  const canSave = !busy && (!requiresNote || note.trim().length > 0);

  // La tarjeta se mide después de montarse para colocarla entera dentro de la ventana.
  useLayoutEffect(() => {
    const node = cardRef.current;
    if (!node) return undefined;
    const update = () => setCardHeight(node.offsetHeight);
    update();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const placement = useMemo(() => {
    if (typeof window === 'undefined') return { left: 640, top: 240, below: true };
    const width = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const cardWidth = Math.min(360, Math.max(260, width - 24));
    const center = rect ? (rect.left + rect.right) / 2 : width / 2;
    const left = Math.max(cardWidth / 2 + 8, Math.min(width - cardWidth / 2 - 8, center));
    const margin = 8;
    const gap = 12;
    const height = cardHeight ?? 340;
    if (!rect) {
      return { left, top: Math.max(margin, (viewportHeight - height) / 2), below: true };
    }
    const aboveTop = rect.top - gap - height;
    const belowTop = rect.bottom + gap;
    const fitsAbove = aboveTop >= margin;
    const fitsBelow = belowTop + height <= viewportHeight - margin;
    if (fitsAbove && !fitsBelow) return { left, top: rect.top - gap, below: false };
    if (fitsBelow) return { left, top: belowTop, below: true };
    if (fitsAbove) return { left, top: rect.top - gap, below: false };
    // No cabe entera ni arriba ni abajo: se ancla al borde superior visible.
    const clamped = Math.max(margin, viewportHeight - margin - height);
    return { left, top: clamped, below: true };
  }, [rect, cardHeight]);

  useEffect(() => {
    const target = requiresNote || mode === 'create' ? textareaRef.current : cardRef.current;
    target?.focus({ preventScroll: true });
  }, [mode, requiresNote]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const save = () => {
    if (!canSave) return;
    onSave({ note: note.trim(), color });
  };

  const title = mode === 'create' ? 'Añadir nota' : ANNOTATION_TYPE_LABELS[type];
  const style = {
    '--ann-left': `${placement.left}px`,
    '--ann-top': `${placement.top}px`,
  } as CSSProperties;

  return (
    <div className="reader-ann-modal" data-no-tap="true">
      <button
        type="button"
        className="reader-ann-modal__backdrop"
        aria-label="Cerrar el editor de anotaciones"
        tabIndex={-1}
        onClick={onClose}
      />
      <div
        ref={cardRef}
        className={cn('reader-ann-editor', placement.below && 'is-below', mode === 'create' && 'is-create')}
        style={style}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reader-ann-editor-title"
        tabIndex={-1}
      >
        <header className="reader-ann-editor__head">
          <div className="reader-ann-editor__heading">
            <span className="reader-ann-editor__eyebrow">
              {mode === 'create' ? 'Nueva anotación' : `${ANNOTATION_TYPE_LABELS[type]} · ${ANNOTATION_COLORS[color].label}`}
            </span>
            <h2 id="reader-ann-editor-title" className="reader-ann-editor__title">
              {title}
            </h2>
          </div>
          <IconButton label="Cerrar" size="sm" onClick={onClose} disabled={busy}>
            <X size={17} aria-hidden="true" />
          </IconButton>
        </header>

        {quote?.trim() && <blockquote className="reader-ann-editor__quote">{quote.trim()}</blockquote>}

        <label className="reader-ann-editor__label" htmlFor="reader-ann-note">
          {requiresNote ? 'Nota' : 'Nota (opcional)'}
        </label>
        <textarea
          ref={textareaRef}
          id="reader-ann-note"
          className="reader-ann-editor__textarea"
          value={note}
          rows={4}
          placeholder={requiresNote ? 'Escribe tu nota…' : 'Añade un comentario a esta cita…'}
          onChange={(event) => setNote(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              save();
            }
          }}
          disabled={busy}
        />

        <div className="reader-ann-editor__color-row">
          <span className="reader-ann-editor__label">Color</span>
          <AnnotationColorPicker
            value={color}
            labelFor={(value) =>
              value === 'all' ? 'Todos los colores' : `Color ${ANNOTATION_COLORS[value].label.toLowerCase()}`
            }
            onChange={(value) => {
              if (value !== 'all') setColor(value);
            }}
            disabled={busy}
          />
        </div>

        <footer className="reader-ann-editor__actions">
          {mode === 'edit' && onDelete && (
            <Button variant="ghost" size="sm" icon={<Trash2 size={16} aria-hidden="true" />} onClick={onDelete} disabled={busy}>
              Eliminar
            </Button>
          )}
          {onCopy && (
            <Button variant="ghost" size="sm" icon={<Copy size={16} aria-hidden="true" />} onClick={onCopy} disabled={busy}>
              Copiar
            </Button>
          )}
          <span className="reader-ann-editor__spacer" />
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={<Check size={16} aria-hidden="true" />}
            onClick={save}
            disabled={!canSave}
            loading={busy}
          >
            {mode === 'create' ? 'Guardar nota' : 'Guardar'}
          </Button>
        </footer>
      </div>
    </div>
  );
}
