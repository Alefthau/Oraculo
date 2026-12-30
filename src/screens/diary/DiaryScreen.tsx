import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { NotebookPen, Plus, Search, Trash2 } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { PageHeader } from '@/components/layout/PageHeader';
import type { DiaryEntry } from '@/models';
import {
  deleteDiaryEntry,
  diaryDisplayTitle,
  diaryExcerpt,
  listDiaryEntries,
  searchDiaryEntries,
} from '@/services/diary/diaryService';
import { ROUTES } from '@/navigation/routes';
import { formatDate, formatRelativeDate } from '@/utils/format';

/** Listado del diario: buscar, abrir, crear y eliminar entradas. */
export function DiaryScreen() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState<DiaryEntry | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const list = await listDiaryEntries();
      setEntries(list);
      setStatus('ready');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : null);
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => searchDiaryEntries(entries, query), [entries, query]);
  const trimmedQuery = query.trim();

  const confirmDelete = useCallback(async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteDiaryEntry(pendingDelete.id);
      setEntries((prev) => prev.filter((entry) => entry.id !== pendingDelete.id));
      toast('Entrada eliminada.', { tone: 'success' });
      setPendingDelete(null);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'No se pudo eliminar la entrada.', { tone: 'error' });
    } finally {
      setDeleting(false);
    }
  }, [pendingDelete, toast]);

  if (status === 'loading') {
    return (
      <div className="diary-page" aria-busy="true" aria-label="Cargando el diario">
        <div className="skeleton-head">
          <Skeleton width={120} height={14} radius={6} />
          <Skeleton width={220} height={40} radius={10} />
          <Skeleton width={340} height={18} radius={8} />
        </div>
        <div className="diary-list">
          {[0, 1, 2].map((index) => (
            <div key={index} className="diary-card diary-card--skeleton">
              <Skeleton width="45%" height={24} radius={8} />
              <Skeleton width="85%" height={16} radius={6} />
              <Skeleton width="70%" height={16} radius={6} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return <ErrorState title="No se pudo abrir el diario" text={error ?? undefined} onRetry={() => void load()} />;
  }

  const subtitle =
    entries.length === 0
      ? 'Un cuaderno personal para escribir con calma lo que quieras contar. Se guarda solo en este dispositivo.'
      : `${entries.length} ${entries.length === 1 ? 'entrada' : 'entradas'} · lo que escribes se guarda solo en este dispositivo`;

  return (
    <div className="diary-page">
      <PageHeader
        eyebrow="Diario"
        title="Diario"
        subtitle={subtitle}
        actions={
          <Button
            variant="primary"
            icon={<Plus size={18} />}
            onClick={() => navigate(ROUTES.diaryNew)}
            data-testid="diary-new"
          >
            Nueva entrada
          </Button>
        }
      />

      {entries.length === 0 ? (
        <EmptyState
          icon={<NotebookPen size={28} />}
          title="Tu diario está en blanco"
          text="Empieza con una página nueva: puedes usar negritas, listas, casillas para marcar y opciones para elegir. Cada entrada se guarda sola mientras escribes."
          actions={
            <Button
              variant="primary"
              icon={<Plus size={18} />}
              onClick={() => navigate(ROUTES.diaryNew)}
              data-testid="diary-empty-new"
            >
              Escribir la primera entrada
            </Button>
          }
        />
      ) : (
        <>
          <div className="diary-search">
            <Search size={18} aria-hidden="true" />
            <input
              className="input diary-search__input"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar por título o texto…"
              aria-label="Buscar en el diario"
              data-testid="diary-search"
            />
          </div>
          {visible.length === 0 ? (
            <EmptyState
              icon={<Search size={28} />}
              title="Sin resultados"
              text={`No hay entradas que coincidan con «${trimmedQuery}».`}
              actions={
                <Button variant="ghost" onClick={() => setQuery('')}>
                  Limpiar búsqueda
                </Button>
              }
            />
          ) : (
            <ul className="diary-list" data-testid="diary-list">
              {visible.map((entry) => {
                const title = diaryDisplayTitle(entry);
                return (
                  <li key={entry.id} className="diary-card" data-testid="diary-card">
                    <Link to={ROUTES.diaryEntry(entry.id)} className="diary-card__link" data-testid="diary-card-link">
                      <h2 className="diary-card__title">{title}</h2>
                      <p className="diary-card__meta">
                        <time dateTime={entry.updatedAt}>{formatDate(entry.updatedAt)}</time>
                        <span aria-hidden="true">·</span>
                        <span>{formatRelativeDate(entry.updatedAt)}</span>
                      </p>
                      <p className="diary-card__excerpt">{diaryExcerpt(entry)}</p>
                    </Link>
                    <IconButton
                      label={`Eliminar la entrada «${title}»`}
                      size="sm"
                      variant="ghost"
                      className="diary-card__delete"
                      data-testid="diary-delete"
                      onClick={() => setPendingDelete(entry)}
                    >
                      <Trash2 size={17} />
                    </IconButton>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      <ConfirmDialog
        open={pendingDelete != null}
        title="¿Eliminar esta entrada?"
        description={
          pendingDelete
            ? `«${diaryDisplayTitle(pendingDelete)}» se borrará para siempre. Esta acción no se puede deshacer.`
            : undefined
        }
        confirmLabel="Eliminar entrada"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deleting) setPendingDelete(null);
        }}
      />
    </div>
  );
}
