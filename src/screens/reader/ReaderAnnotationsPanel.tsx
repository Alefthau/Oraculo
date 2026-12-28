import { useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import {
  Check,
  Copy,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import {
  ANNOTATION_COLORS,
  ANNOTATION_TYPE_LABELS,
  type Annotation,
  type AnnotationColorKey,
} from '@/models';
import {
  pageChapterLabel,
  pageLocator,
  pagePercentage,
} from '@/reader/pdf/pdfLocator';
import {
  annotationColorLabel,
  annotationSnippet,
  bookTextAnnotations,
  filterAnnotations,
  groupAnnotationsByPosition,
  normalizeAnnotationColor,
  type AnnotationColorFilter,
  type AnnotationTypeFilter,
} from '@/services/reading/annotationQueries';
import { copyTextToClipboard } from '@/utils/clipboard';
import { cn } from '@/utils/cn';
import { formatRelativeDate } from '@/utils/format';
import { AnnotationColorPicker } from './AnnotationColorPicker';

export interface ReaderAnnotationsPanelProps {
  bookId: string;
  format: 'epub' | 'pdf';
  /** Lleva el lector a la anotación (capítulo/página). */
  onJump: (annotation: Annotation) => void;
  /** Página actual (solo PDF), para ofrecer la creación de notas de página. */
  currentPage?: number;
  pageCount?: number;
}

const TYPE_FILTERS: Array<{ value: AnnotationTypeFilter; label: string }> = [
  { value: 'all', label: 'Todas' },
  { value: 'highlight', label: 'Resaltados' },
  { value: 'underline', label: 'Subrayados' },
  { value: 'note', label: 'Notas' },
];

/**
 * Panel «Notas y anotaciones» compartido por el lector EPUB y el PDF:
 * filtros por tipo y color, búsqueda interna, agrupación por capítulo o página
 * y acciones para ir, editar la nota/color, copiar o eliminar.
 * Los marcadores siguen viviendo en su propio panel.
 */
export function ReaderAnnotationsPanel({
  bookId,
  format,
  onJump,
  currentPage,
  pageCount,
}: ReaderAnnotationsPanelProps) {
  const { annotations, addAnnotation, updateAnnotation, removeAnnotation } = useLibrary();
  const { toast } = useToast();

  const [typeFilter, setTypeFilter] = useState<AnnotationTypeFilter>('all');
  const [colorFilter, setColorFilter] = useState<AnnotationColorFilter>('all');
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editNote, setEditNote] = useState('');
  const [editColor, setEditColor] = useState<AnnotationColorKey>('yellow');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [noteText, setNoteText] = useState('');
  const [noteColor, setNoteColor] = useState<AnnotationColorKey>('yellow');
  const [noteBusy, setNoteBusy] = useState(false);

  const all = useMemo(() => bookTextAnnotations(annotations, bookId), [annotations, bookId]);
  const filtered = useMemo(
    () => filterAnnotations(all, { type: typeFilter, color: colorFilter, query }),
    [all, typeFilter, colorFilter, query],
  );
  const groups = useMemo(() => groupAnnotationsByPosition(filtered), [filtered]);
  const counts = useMemo(
    () => ({
      all: all.length,
      highlight: all.filter((item) => item.type === 'highlight').length,
      underline: all.filter((item) => item.type === 'underline').length,
      note: all.filter((item) => item.type === 'note').length,
    }),
    [all],
  );
  const hasFilters = typeFilter !== 'all' || colorFilter !== 'all' || query.trim().length > 0;

  const startEdit = (annotation: Annotation) => {
    setEditingId(annotation.id);
    setEditNote(annotation.note ?? '');
    setEditColor(normalizeAnnotationColor(annotation.color));
  };

  const saveEdit = async (annotation: Annotation) => {
    if (annotation.type === 'note' && !editNote.trim()) return;
    setBusyId(annotation.id);
    try {
      await updateAnnotation(annotation.id, { note: editNote, color: editColor });
      setEditingId(null);
      toast('Anotación actualizada.');
    } catch {
      toast('No se pudo guardar la anotación.', { tone: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (annotation: Annotation) => {
    setBusyId(annotation.id);
    try {
      await removeAnnotation(annotation.id);
      if (editingId === annotation.id) setEditingId(null);
      toast('Anotación eliminada.');
    } catch {
      toast('No se pudo eliminar la anotación.', { tone: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const handleCopy = async (annotation: Annotation) => {
    const ok = await copyTextToClipboard(annotation.quote?.trim() || annotation.note?.trim() || '');
    toast(ok ? 'Texto copiado.' : 'No se pudo copiar al portapapeles.', { tone: ok ? 'success' : 'error' });
  };

  const handleAddPageNote = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const page = currentPage && currentPage > 0 ? currentPage : 1;
    const text = noteText.trim();
    if (!text || noteBusy) return;
    const total = pageCount && pageCount > 0 ? pageCount : page;
    setNoteBusy(true);
    try {
      await addAnnotation({
        bookId,
        type: 'note',
        locator: pageLocator(page),
        page,
        note: text,
        color: noteColor,
        chapter: pageChapterLabel(page, total),
        percentage: pagePercentage(page, total),
      });
      setNoteText('');
      toast(`Nota añadida en la página ${page}.`);
    } catch {
      toast('No se pudo guardar la nota.', { tone: 'error' });
    } finally {
      setNoteBusy(false);
    }
  };

  return (
    <div className="reader-ann-panel">
      {format === 'pdf' && currentPage != null && (
        <form className="reader-ann-add" onSubmit={(event) => void handleAddPageNote(event)}>
          <div className="reader-ann-add__head">
            <span className="reader-ann-add__icon" aria-hidden="true">
              <Plus size={16} />
            </span>
            <div>
              <p className="reader-ann-add__title">Añadir nota en la página {currentPage}</p>
              <p className="reader-ann-add__hint">
                Se guarda en esta página aunque no hayas seleccionado texto.
              </p>
            </div>
          </div>
          <label className="sr-only" htmlFor="reader-ann-page-note">
            Nota de la página {currentPage}
          </label>
          <textarea
            id="reader-ann-page-note"
            className="reader-ann-add__textarea"
            rows={2}
            value={noteText}
            placeholder="Escribe una nota sobre esta página…"
            onChange={(event) => setNoteText(event.currentTarget.value)}
            disabled={noteBusy}
          />
          <div className="reader-ann-add__foot">
            <AnnotationColorPicker
              value={noteColor}
              labelFor={(value) =>
                value === 'all' ? 'Todos los colores' : `Color ${ANNOTATION_COLORS[value].label.toLowerCase()}`
              }
              onChange={(value) => {
                if (value !== 'all') setNoteColor(value);
              }}
              disabled={noteBusy}
            />
            <Button
              variant="primary"
              size="sm"
              icon={<Plus size={16} aria-hidden="true" />}
              type="submit"
              disabled={!noteText.trim() || noteBusy}
              loading={noteBusy}
            >
              Añadir nota
            </Button>
          </div>
        </form>
      )}

      <div className="reader-ann-tools">
        <div className="reader-ann-search">
          <Search size={16} className="reader-ann-search__icon" aria-hidden="true" />
          <label className="sr-only" htmlFor="reader-ann-search">
            Buscar en las anotaciones
          </label>
          <input
            id="reader-ann-search"
            className="reader-ann-search__input"
            type="search"
            value={query}
            placeholder="Buscar en las anotaciones"
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          {query && (
            <IconButton
              label="Limpiar búsqueda"
              size="sm"
              variant="ghost"
              className="reader-ann-search__clear"
              onClick={() => setQuery('')}
            >
              <X size={15} aria-hidden="true" />
            </IconButton>
          )}
        </div>

        <div className="reader-ann-filters" role="group" aria-label="Filtrar por tipo">
          {TYPE_FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              className={cn('reader-ann-filter', typeFilter === filter.value && 'is-active')}
              aria-pressed={typeFilter === filter.value}
              onClick={() => setTypeFilter(filter.value)}
            >
              {filter.label}
              <span className="reader-ann-filter__count">{counts[filter.value]}</span>
            </button>
          ))}
        </div>

        <div className="reader-ann-colors">
          <span className="reader-ann-colors__label">Color</span>
          <AnnotationColorPicker
            value={colorFilter}
            allowAll
            labelFor={(value) =>
              value === 'all' ? 'Todos los colores' : `Filtrar por color ${ANNOTATION_COLORS[value].label.toLowerCase()}`
            }
            onChange={setColorFilter}
          />
        </div>
      </div>

      <p className="reader-ann-summary" aria-live="polite">
        {hasFilters
          ? `${filtered.length} de ${all.length} ${all.length === 1 ? 'anotación' : 'anotaciones'}`
          : `${all.length} ${all.length === 1 ? 'anotación' : 'anotaciones'}`}
      </p>

      {all.length === 0 ? (
        <div className="reader-ann-empty">
          <p className="reader-ann-empty__title">Aún no hay anotaciones en este libro.</p>
          <p className="reader-ann-empty__text">
            {format === 'epub'
              ? 'Selecciona un texto mientras lees para resaltarlo, subrayarlo o añadir una nota.'
              : 'Selecciona un texto sobre la página para resaltarlo, subrayarlo o añadir una nota; también puedes crear una nota de página arriba.'}
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="reader-ann-empty">
          <p className="reader-ann-empty__title">Ninguna anotación coincide con los filtros.</p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setTypeFilter('all');
              setColorFilter('all');
              setQuery('');
            }}
          >
            Quitar filtros
          </Button>
        </div>
      ) : (
        <div className="reader-ann-groups">
          {groups.map((group) => (
            <section key={group.key} className="reader-ann-group" aria-label={group.label}>
              <h3 className="reader-ann-group__title">
                {group.label}
                <span className="reader-ann-group__count">{group.items.length}</span>
              </h3>
              <ul className="reader-ann-list">
                {group.items.map((annotation) => {
                  const colorKey = normalizeAnnotationColor(annotation.color);
                  const colorMeta = ANNOTATION_COLORS[colorKey];
                  const typeLabel = ANNOTATION_TYPE_LABELS[annotation.type];
                  const snippet = annotationSnippet(annotation);
                  const editing = editingId === annotation.id;
                  const busy = busyId === annotation.id;
                  const where =
                    annotation.chapter?.trim() ||
                    (annotation.page != null ? `Página ${annotation.page}` : 'Sin ubicar');
                  const swatchStyle = { '--swatch': colorMeta.hex } as CSSProperties;
                  return (
                    <li
                      key={annotation.id}
                      className={cn('reader-ann', editing && 'is-editing')}
                      data-annotation-id={annotation.id}
                      data-type={annotation.type}
                      data-color={colorKey}
                    >
                      <div className="reader-ann__head">
                        <span className="reader-ann__type">
                          <span className="reader-ann__dot" style={swatchStyle} aria-hidden="true" />
                          {typeLabel}
                        </span>
                        <span className="reader-ann__where">
                          {where}
                          {annotation.percentage != null ? ` · ${Math.round(annotation.percentage)} %` : ''}
                        </span>
                      </div>

                      {annotation.quote?.trim() && (
                        <blockquote className="reader-ann__quote">“{annotation.quote.trim()}”</blockquote>
                      )}

                      {editing ? (
                        <form
                          className="reader-ann-edit"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void saveEdit(annotation);
                          }}
                        >
                          <label className="sr-only" htmlFor={`reader-ann-edit-${annotation.id}`}>
                            Nota de la anotación
                          </label>
                          <textarea
                            id={`reader-ann-edit-${annotation.id}`}
                            className="reader-ann-edit__textarea"
                            rows={3}
                            value={editNote}
                            placeholder={annotation.type === 'note' ? 'Escribe tu nota…' : 'Nota (opcional)'}
                            onChange={(event) => setEditNote(event.currentTarget.value)}
                            disabled={busy}
                            autoFocus
                          />
                          <div className="reader-ann-edit__row">
                            <AnnotationColorPicker
                              value={editColor}
                              labelFor={(value) =>
                                value === 'all'
                                  ? 'Todos los colores'
                                  : `Color ${ANNOTATION_COLORS[value].label.toLowerCase()}`
                              }
                              onChange={(value) => {
                                if (value !== 'all') setEditColor(value);
                              }}
                              disabled={busy}
                            />
                            <div className="reader-ann-edit__actions">
                              <Button
                                variant="primary"
                                size="sm"
                                icon={<Check size={16} aria-hidden="true" />}
                                type="submit"
                                disabled={busy || (annotation.type === 'note' && !editNote.trim())}
                                loading={busy}
                              >
                                Guardar
                              </Button>
                              <IconButton
                                label="Cancelar edición"
                                variant="ghost"
                                size="sm"
                                onClick={() => setEditingId(null)}
                                disabled={busy}
                              >
                                <X size={17} aria-hidden="true" />
                              </IconButton>
                            </div>
                          </div>
                        </form>
                      ) : (
                        <>
                          {annotation.note?.trim() && <p className="reader-ann__note">{annotation.note.trim()}</p>}
                          <p className="reader-ann__date">
                            {formatRelativeDate(annotation.createdAt)}
                            {annotation.color ? ` · ${annotationColorLabel(annotation.color)}` : ''}
                          </p>
                          <div className="reader-ann__actions">
                            <Button variant="secondary" size="sm" onClick={() => onJump(annotation)}>
                              Ir
                            </Button>
                            <IconButton
                              label={`Editar ${typeLabel.toLowerCase()} «${snippet}»`}
                              variant="ghost"
                              onClick={() => startEdit(annotation)}
                              disabled={busy}
                            >
                              <Pencil size={16} aria-hidden="true" />
                            </IconButton>
                            <IconButton
                              label={`Copiar ${typeLabel.toLowerCase()} «${snippet}»`}
                              variant="ghost"
                              onClick={() => void handleCopy(annotation)}
                              disabled={busy}
                            >
                              <Copy size={16} aria-hidden="true" />
                            </IconButton>
                            <IconButton
                              label={`Eliminar ${typeLabel.toLowerCase()} «${snippet}»`}
                              variant="ghost"
                              onClick={() => void handleRemove(annotation)}
                              disabled={busy}
                            >
                              <Trash2 size={16} aria-hidden="true" />
                            </IconButton>
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
