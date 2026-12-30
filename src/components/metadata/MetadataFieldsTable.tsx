import { useMemo, useState } from 'react';
import { Check, Lock, LockOpen, Pencil, X } from 'lucide-react';
import type { Book, FieldSource, MetadataField } from '@/models';
import { BOOK_CATEGORIES, METADATA_FIELDS, METADATA_FIELD_LABELS } from '@/models';
import { useLibrary } from '@/library/LibraryContext';
import { useToast } from '@/components/ui/Toast';
import { Badge } from '@/components/ui/Badge';
import { IconButton } from '@/components/ui/Button';
import { fieldSourceLabel, saveManualField, saveManualSeries, toggleFieldLock } from '@/services/metadata/apply';
import { notifyLibraryChanged } from '@/services/metadata/events';
import { seriesSummaryForBook } from '@/services/metadata/seriesSelectors';
import { formatLanguage } from '@/utils/format';
import { cn } from '@/utils/cn';

/** Idiomas ofrecidos en el desplegable de la tabla (se añade el actual si no está). */
const LANGUAGE_CODES = ['es', 'en', 'fr', 'de', 'it', 'pt', 'ca', 'gl', 'eu', 'ru', 'ja', 'zh', 'ar', 'la', 'nl', 'sv', 'pl', 'ro', 'el', 'tr', 'ko'];

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}
function displayValue(field: MetadataField, raw: string): string {
  if (!raw) return '—';
  if (field === 'description') return truncate(raw, 170);
  if (field === 'language') return formatLanguage(raw);
  return raw;
}

interface SeriesDraftState {
  name: string;
  position: string;
  total: string;
  isComplete: boolean;
}

/**
 * Tabla campo → valor → fuente → bloqueo de la ficha. Todos los campos se
 * pueden editar en línea; al guardar a mano el campo queda bloqueado
 * automáticamente para que una búsqueda posterior no lo pise. La serie se
 * edita con su propio formulario (nombre, posición, total y terminada).
 */
export function MetadataFieldsTable({ book }: { book: Book }) {
  const { fieldSources, authorsById, series, workSeries } = useLibrary();
  const { toast } = useToast();
  const [busyField, setBusyField] = useState<MetadataField | null>(null);
  const [editing, setEditing] = useState<MetadataField | null>(null);
  const [draft, setDraft] = useState('');
  const [seriesDraft, setSeriesDraft] = useState<SeriesDraftState>({ name: '', position: '', total: '', isComplete: false });
  const [formError, setFormError] = useState<string | null>(null);

  const sourcesByField = useMemo(() => {
    const map = new Map<MetadataField, FieldSource>();
    for (const row of fieldSources) {
      if (row.bookId === book.id && row.value) map.set(row.field, row);
    }
    return map;
  }, [fieldSources, book.id]);
  const seriesSummary = useMemo(() => seriesSummaryForBook(book, series, workSeries), [book, series, workSeries]);
  const locked = useMemo(() => new Set(book.lockedFields ?? []), [book.lockedFields]);

  const valueFor = (field: MetadataField): string => {
    switch (field) {
      case 'title':
        return book.title ?? '';
      case 'subtitle':
        return book.subtitle ?? '';
      case 'authors':
        return book.authorIds
          .map((id) => authorsById[id]?.name)
          .filter((name): name is string => Boolean(name))
          .join(', ');
      case 'publisher':
        return book.publisher ?? '';
      case 'publicationDate':
        return book.publicationDate ?? (book.publishYear ? String(book.publishYear) : '');
      case 'language':
        return book.language ?? '';
      case 'isbn':
        return book.isbn ?? '';
      case 'description':
        return book.description ?? '';
      case 'pageCount':
        return book.metadata?.pageCount ? String(book.metadata.pageCount) : '';
      case 'category':
        return book.category ?? '';
      case 'cover':
        return book.coverRef ? 'Portada descargada' : '';
      case 'series':
        return seriesSummary ? `${seriesSummary.series.name} · ${seriesSummary.label}` : '';
      default:
        return '';
    }
  };
  const rows = useMemo(
    () =>
      METADATA_FIELDS.map((field) => ({
        field,
        label: METADATA_FIELD_LABELS[field],
        value: valueFor(field),
        source: sourcesByField.get(field),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book, authorsById, seriesSummary, sourcesByField],
  );
  const hasProvider = rows.some((row) => row.source?.source === 'provider');

  const startEdit = (field: MetadataField) => {
    setEditing(field);
    setFormError(null);
    if (field === 'series') {
      const link = seriesSummary?.link;
      const total = link?.totalBooks ?? seriesSummary?.series.totalBooks;
      setSeriesDraft({
        name: seriesSummary?.series.name ?? '',
        position: link?.position != null ? String(link.position) : '',
        total: total ? String(total) : '',
        isComplete: Boolean(link?.isComplete ?? seriesSummary?.series.isComplete),
      });
      return;
    }
    setDraft(valueFor(field));
  };
  const cancelEdit = () => {
    setEditing(null);
    setFormError(null);
  };

  const handleLock = async (field: MetadataField, nextLocked: boolean) => {
    setBusyField(field);
    try {
      await toggleFieldLock(book.id, field, nextLocked);
      notifyLibraryChanged();
      toast(
        nextLocked
          ? `«${METADATA_FIELD_LABELS[field]}» bloqueado: no se sobrescribirá.`
          : `«${METADATA_FIELD_LABELS[field]}» desbloqueado.`,
      );
    } catch {
      toast('No se pudo cambiar el bloqueo del campo.', { tone: 'error' });
    } finally {
      setBusyField(null);
    }
  };

  const save = async (field: MetadataField) => {
    setBusyField(field);
    setFormError(null);
    try {
      if (field === 'series') {
        const positionValue = seriesDraft.position.trim() === '' ? null : Number.parseFloat(seriesDraft.position.replace(',', '.'));
        const totalValue = seriesDraft.total.trim() === '' ? undefined : Number.parseInt(seriesDraft.total.replace(/[^0-9]/g, ''), 10);
        const result = await saveManualSeries(book.id, {
          name: seriesDraft.name,
          position: positionValue != null && Number.isFinite(positionValue) ? positionValue : null,
          total: totalValue && Number.isFinite(totalValue) ? totalValue : undefined,
          isComplete: seriesDraft.isComplete,
        });
        notifyLibraryChanged();
        setEditing(null);
        if (result.series && result.label) {
          toast(`Serie guardada: ${result.series.name} · ${result.label}. Campo bloqueado.`);
        } else {
          toast('Serie quitada del libro.');
        }
        return;
      }
      await saveManualField(book.id, field, draft);
      notifyLibraryChanged();
      setEditing(null);
      toast(`«${METADATA_FIELD_LABELS[field]}» guardado a mano y bloqueado.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No se pudo guardar el campo.';
      setFormError(message);
      toast(message, { tone: 'error' });
    } finally {
      setBusyField(null);
    }
  };

  const renderEditor = (field: MetadataField) => {
    if (field === 'series') {
      return (
        <div className="metadata-edit metadata-edit--series" data-testid="metadata-editor-series">
          <label className="metadata-edit__field">
            <span>Serie</span>
            <input
              className="input input--sm"
              data-testid="metadata-edit-series-name"
              value={seriesDraft.name}
              onChange={(event) => setSeriesDraft((prev) => ({ ...prev, name: event.target.value }))}
              placeholder="Nombre de la serie"
              autoFocus
            />
          </label>
          <div className="metadata-edit__row">
            <label className="metadata-edit__field metadata-edit__field--num">
              <span>Posición</span>
              <input
                className="input input--sm"
                data-testid="metadata-edit-series-position"
                inputMode="decimal"
                value={seriesDraft.position}
                onChange={(event) => setSeriesDraft((prev) => ({ ...prev, position: event.target.value }))}
                placeholder="N.º"
              />
            </label>
            <label className="metadata-edit__field metadata-edit__field--num">
              <span>Total</span>
              <input
                className="input input--sm"
                data-testid="metadata-edit-series-total"
                inputMode="numeric"
                value={seriesDraft.total}
                onChange={(event) => setSeriesDraft((prev) => ({ ...prev, total: event.target.value }))}
                placeholder="Libros"
              />
            </label>
          </div>
          <label className="metadata-edit__check">
            <input
              type="checkbox"
              data-testid="metadata-edit-series-complete"
              checked={seriesDraft.isComplete}
              onChange={(event) => setSeriesDraft((prev) => ({ ...prev, isComplete: event.target.checked }))}
            />
            <span>Serie terminada</span>
          </label>
        </div>
      );
    }
    const label = METADATA_FIELD_LABELS[field];
    if (field === 'category') {
      return (
        <select
          className="input input--sm metadata-edit__input"
          aria-label={label}
          data-testid={`metadata-edit-input-${field}`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        >
          <option value="">Sin categoría</option>
          {BOOK_CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </select>
      );
    }
    if (field === 'language') {
      const codes = draft && !LANGUAGE_CODES.includes(draft) ? [draft, ...LANGUAGE_CODES] : LANGUAGE_CODES;
      return (
        <select
          className="input input--sm metadata-edit__input"
          aria-label={label}
          data-testid={`metadata-edit-input-${field}`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        >
          <option value="">Sin idioma</option>
          {codes.map((code) => (
            <option key={code} value={code}>
              {formatLanguage(code)}
            </option>
          ))}
        </select>
      );
    }
    if (field === 'description') {
      return (
        <textarea
          className="input input--textarea metadata-edit__input"
          aria-label={label}
          data-testid={`metadata-edit-input-${field}`}
          rows={5}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      );
    }
    return (
      <input
        className="input input--sm metadata-edit__input"
        aria-label={label}
        data-testid={`metadata-edit-input-${field}`}
        type={field === 'pageCount' ? 'number' : 'text'}
        inputMode={field === 'pageCount' ? 'numeric' : undefined}
        min={field === 'pageCount' ? 1 : undefined}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
    );
  };

  return (
    <div className="metadata-table-block" data-testid="metadata-table">
      <div className="metadata-table-wrap">
        <table className="metadata-table">
          <thead>
            <tr>
              <th scope="col">Campo</th>
              <th scope="col">Valor</th>
              <th scope="col">Fuente</th>
              <th scope="col" className="metadata-table__lock-col">
                Bloqueo
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ field, label, value, source }) => {
              const isLocked = locked.has(field);
              const isEditing = editing === field;
              const editable = field !== 'cover';
              return (
                <tr key={field} className={cn(isLocked && 'is-locked', isEditing && 'is-editing')} data-field={field}>
                  <th scope="row" data-label="Campo">
                    {label}
                  </th>
                  <td data-label="Valor" className="metadata-table__value" title={field === 'description' ? value : undefined}>
                    {isEditing ? (
                      <div className="metadata-edit-wrap">
                        {renderEditor(field)}
                        {formError && (
                          <p className="metadata-edit__error" role="alert">
                            {formError}
                          </p>
                        )}
                        <div className="metadata-edit__actions">
                          <IconButton
                            label={`Guardar ${label}`}
                            variant="solid"
                            size="sm"
                            data-testid={`metadata-save-${field}`}
                            disabled={busyField === field}
                            onClick={() => void save(field)}
                          >
                            <Check size={15} aria-hidden="true" />
                          </IconButton>
                          <IconButton
                            label={`Cancelar la edición de ${label}`}
                            variant="outline"
                            size="sm"
                            data-testid={`metadata-cancel-${field}`}
                            onClick={cancelEdit}
                          >
                            <X size={15} aria-hidden="true" />
                          </IconButton>
                        </div>
                      </div>
                    ) : (
                      <span className="metadata-table__text">{displayValue(field, value)}</span>
                    )}
                  </td>
                  <td data-label="Fuente">
                    {source ? (
                      <span className="metadata-table__source">
                        <Badge tone={source.source === 'provider' ? 'accent' : source.source === 'manual' ? 'brass' : 'outline'}>
                          {fieldSourceLabel(source.source)}
                        </Badge>
                        {source.confidence != null && (
                          <span className="metadata-table__confidence">{Math.round(source.confidence)} %</span>
                        )}
                      </span>
                    ) : value ? (
                      <span className="metadata-table__source">
                        <Badge tone="outline">Propio del libro</Badge>
                      </span>
                    ) : (
                      <span className="metadata-table__empty">—</span>
                    )}
                  </td>
                  <td data-label="Bloqueo" className="metadata-table__lock">
                    <div className="metadata-table__actions">
                      <button
                        type="button"
                        className={cn('lock-btn', isLocked && 'is-locked')}
                        aria-pressed={isLocked}
                        aria-label={isLocked ? `Desbloquear ${label}` : `Bloquear ${label}`}
                        disabled={busyField === field}
                        onClick={() => void handleLock(field, !isLocked)}
                      >
                        {isLocked ? <Lock size={13} aria-hidden="true" /> : <LockOpen size={13} aria-hidden="true" />}
                        <span>{isLocked ? 'Bloqueado' : 'Bloquear'}</span>
                      </button>
                      {editable && !isEditing && (
                        <IconButton
                          label={`Editar ${label}`}
                          variant="ghost"
                          size="sm"
                          className="metadata-edit-btn"
                          data-testid={`metadata-edit-${field}`}
                          onClick={() => startEdit(field)}
                        >
                          <Pencil size={14} aria-hidden="true" />
                        </IconButton>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="metadata-attribution">
        {hasProvider
          ? 'Datos: Open Library · portadas desde covers.openlibrary.org'
          : 'Campos editados en Pliego.'}
      </p>
    </div>
  );
}
