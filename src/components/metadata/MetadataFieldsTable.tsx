import { useMemo, useState } from 'react';
import { Lock, LockOpen } from 'lucide-react';
import type { Book, FieldSource, MetadataField } from '@/models';
import { METADATA_FIELDS, METADATA_FIELD_LABELS } from '@/models';
import { useLibrary } from '@/library/LibraryContext';
import { useToast } from '@/components/ui/Toast';
import { Badge } from '@/components/ui/Badge';
import { fieldSourceLabel, toggleFieldLock } from '@/services/metadata/apply';
import { notifyLibraryChanged } from '@/services/metadata/events';
import { cn } from '@/utils/cn';

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}
function displayValue(row: FieldSource): string {
  const value = row.value ?? '';
  if (!value) return '—';
  if (row.field === 'description') return truncate(value, 170);
  if (row.field === 'cover') return 'Portada descargada';
  return value;
}
/**
 * Tabla campo → valor → fuente de la ficha, con el bloqueo por campo.
 * Los campos bloqueados nunca se sobrescriben al aplicar metadatos.
 */
export function MetadataFieldsTable({ book }: { book: Book }) {
  const { fieldSources } = useLibrary();
  const { toast } = useToast();
  const [busyField, setBusyField] = useState<MetadataField | null>(null);
  const rows = useMemo(
    () =>
      fieldSources
        .filter((row) => row.bookId === book.id && row.value)
        .sort((left, right) => METADATA_FIELDS.indexOf(left.field) - METADATA_FIELDS.indexOf(right.field)),
    [fieldSources, book.id],
  );
  const locked = useMemo(() => new Set(book.lockedFields ?? []), [book.lockedFields]);
  const hasProvider = rows.some((row) => row.source === 'provider');

  if (rows.length === 0) {
    return (
      <p className="detail__muted">
        Aún no hay metadatos de Internet en este libro. Pulsa «Buscar metadatos en Internet» para consultar Open Library y aplicar
        los campos que elijas; aquí verás de dónde viene cada uno.
      </p>
    );
  }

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
            {rows.map((row) => {
              const isLocked = locked.has(row.field);
              const label = METADATA_FIELD_LABELS[row.field] ?? row.field;
              return (
                <tr key={row.id} className={cn(isLocked && 'is-locked')} data-field={row.field}>
                  <th scope="row" data-label="Campo">
                    {label}
                  </th>
                  <td data-label="Valor" className="metadata-table__value" title={row.field === 'description' ? row.value : undefined}>
                    {displayValue(row)}
                  </td>
                  <td data-label="Fuente">
                    <span className="metadata-table__source">
                      <Badge tone={row.source === 'provider' ? 'accent' : row.source === 'manual' ? 'brass' : 'outline'}>
                        {fieldSourceLabel(row.source)}
                      </Badge>
                      {row.confidence != null && <span className="metadata-table__confidence">{Math.round(row.confidence)} %</span>}
                    </span>
                  </td>
                  <td data-label="Bloqueo" className="metadata-table__lock">
                    <button
                      type="button"
                      className={cn('lock-btn', isLocked && 'is-locked')}
                      aria-pressed={isLocked}
                      aria-label={isLocked ? `Desbloquear ${label}` : `Bloquear ${label}`}
                      disabled={busyField === row.field}
                      onClick={() => void handleLock(row.field, !isLocked)}
                    >
                      {isLocked ? <Lock size={13} aria-hidden="true" /> : <LockOpen size={13} aria-hidden="true" />}
                      <span>{isLocked ? 'Bloqueado' : 'Bloquear'}</span>
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="metadata-attribution">
        {hasProvider ? 'Datos: Open Library · portadas desde covers.openlibrary.org' : 'Campos editados en Pliego.'}
      </p>
    </div>
  );
}
