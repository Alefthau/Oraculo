import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import {
  CheckCircle2,
  CircleAlert,
  CopyCheck,
  FileWarning,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { PageHeader, SectionHeader } from '@/components/layout/PageHeader';
import { useLibrary } from '@/library/LibraryContext';
import { fetchLibrary } from '@/services/library/libraryService';
import {
  analyzeLibrary,
  deleteBooks,
  formatMegabytes,
  formatSize,
  type DeleteBooksResult,
  type ReviewGroup,
  type ReviewGroupKind,
  type ReviewItem,
  type ReviewProgress,
  type ReviewReport,
} from '@/services/tools/libraryReview';
import { cn } from '@/utils/cn';

const GROUP_ICONS: Record<ReviewGroupKind, ReactNode> = {
  duplicate: <CopyCheck size={20} />,
  empty: <FileWarning size={20} />,
  damaged: <CircleAlert size={20} />,
  small: <Sparkles size={20} />,
};

function itemBytes(item: ReviewItem): number {
  return item.fileSize ?? 0;
}

function GroupCard({
  group,
  selected,
  onToggle,
  onSelectAll,
  onClear,
}: {
  group: ReviewGroup;
  selected: Set<string>;
  onToggle: (bookId: string) => void;
  onSelectAll: (group: ReviewGroup) => void;
  onClear: (group: ReviewGroup) => void;
}) {
  const selectable = group.kind === 'duplicate' ? group.items.filter((item) => !item.recommendedKeep) : group.items;
  const selectedInGroup = group.items.filter((item) => selected.has(item.bookId)).length;
  return (
    <section className={cn('review-group', `review-group--${group.kind}`)} data-testid={`review-group-${group.kind}`} data-group-id={group.id}>
      <header className="review-group__head">
        <span className="review-group__icon" aria-hidden="true">
          {GROUP_ICONS[group.kind]}
        </span>
        <div className="review-group__heading">
          <h3 className="review-group__title">
            {group.title} <span className="review-group__count">{group.items.length}</span>
          </h3>
          <p className="review-group__desc">{group.description}</p>
        </div>
        <div className="review-group__actions">
          <Button variant="ghost" size="sm" onClick={() => onSelectAll(group)} disabled={selectable.length === 0}>
            Seleccionar todos
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onClear(group)} disabled={selectedInGroup === 0}>
            Quitar selección
          </Button>
        </div>
      </header>

      <ul className="review-items">
        {group.items.map((item) => {
          const checked = selected.has(item.bookId);
          const inputId = `review-${group.id}-${item.bookId}`;
          return (
            <li key={item.bookId} className={cn('review-item', checked && 'is-checked', item.recommendedKeep && 'is-keep')} data-testid="review-item" data-book-id={item.bookId}>
              <input
                id={inputId}
                type="checkbox"
                className="review-item__check"
                checked={checked}
                onChange={() => onToggle(item.bookId)}
              />
              <label htmlFor={inputId} className="review-item__label">
                <span className="review-item__title-row">
                  <span className="review-item__title">{item.title}</span>
                  {item.recommendedKeep && (
                    <Badge tone="success" icon={<CheckCircle2 size={13} />}>
                      Conservar
                    </Badge>
                  )}
                  <Badge tone="outline">{item.format.toUpperCase()}</Badge>
                  {item.hasCover && <Badge tone="neutral">Con portada</Badge>}
                </span>
                <span className="review-item__meta">
                  {item.author ? `${item.author} · ` : ''}
                  {formatSize(item.fileSize ?? 0)}
                  {item.detail ? ` · ${item.detail}` : ''}
                </span>
                <span className="review-item__reason">{item.reason}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Revisión de la biblioteca: duplicados, vacíos, deteriorados y aviso de muy
 * pequeños, con selección y borrado en lote usando los servicios existentes.
 */
export function LibraryReviewScreen() {
  const { books, authorsById, reload } = useLibrary();
  const { toast } = useToast();
  const location = useLocation();
  const autoStarted = useRef(false);

  const [report, setReport] = useState<ReviewReport | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState<ReviewProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState<ReviewProgress | null>(null);
  const [lastResult, setLastResult] = useState<DeleteBooksResult | null>(null);
  const runningRef = useRef(false);

  const runAnalysis = useCallback(
    async (snapshot?: { books: typeof books; authorsById: typeof authorsById }) => {
      if (runningRef.current) return;
      runningRef.current = true;
      setAnalyzing(true);
      setError(null);
      setProgress({ done: 0, total: (snapshot?.books ?? books).filter((book) => !book.isDemo).length });
      try {
        const sourceBooks = snapshot?.books ?? books;
        const sourceAuthors = snapshot?.authorsById ?? authorsById;
        const next = await analyzeLibrary({
          books: sourceBooks,
          authorsById: sourceAuthors,
          onProgress: (value) => setProgress(value),
        });
        setReport(next);
        const initial = new Set<string>();
        for (const group of next.groups) {
          for (const item of group.items) {
            if (item.checked) initial.add(item.bookId);
          }
        }
        setSelected(initial);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No se pudo analizar la biblioteca.');
      } finally {
        runningRef.current = false;
        setAnalyzing(false);
        setProgress(null);
      }
    },
    [authorsById, books],
  );

  useEffect(() => {
    const state = location.state as { autoStart?: boolean } | null;
    if (state?.autoStart && !autoStarted.current) {
      autoStarted.current = true;
      void runAnalysis();
    }
  }, [location.state, runAnalysis]);

  const allItems = useMemo(() => {
    if (!report) return [] as Array<{ group: ReviewGroup; item: ReviewItem }>;
    return report.groups.flatMap((group) => group.items.map((item) => ({ group, item })));
  }, [report]);

  const selectedItems = useMemo(() => allItems.filter(({ item }) => selected.has(item.bookId)), [allItems, selected]);
  const selectedBytes = useMemo(() => selectedItems.reduce((sum, { item }) => sum + itemBytes(item), 0), [selectedItems]);

  const toggle = (bookId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  };

  const selectAll = (group: ReviewGroup) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const item of group.items) {
        if (group.kind === 'duplicate' && item.recommendedKeep) continue;
        next.add(item.bookId);
      }
      return next;
    });
  };

  const clearGroup = (group: ReviewGroup) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const item of group.items) next.delete(item.bookId);
      return next;
    });
  };

  const handleDelete = async () => {
    if (deleting) return;
    const ids = selectedItems.map(({ item }) => item.bookId);
    if (ids.length === 0) return;
    setDeleting(true);
    setDeleteProgress({ done: 0, total: ids.length });
    try {
      const result = await deleteBooks(ids, { onProgress: (value) => setDeleteProgress(value) });
      setLastResult(result);
      setConfirmOpen(false);
      await reload();
      const removed = result.deletedIds.length;
      const summary =
        removed === 0
          ? 'No se pudo eliminar ningún libro.'
          : `Se ${removed === 1 ? 'eliminó 1 libro' : `eliminaron ${removed} libros`} y se liberaron ${formatMegabytes(result.freedBytes)}.`;
      toast(result.failed.length > 0 ? `${summary} ${result.failed.length} no se pudieron borrar.` : summary, {
        tone: result.failed.length > 0 ? 'error' : 'success',
      });
      const snapshot = await fetchLibrary();
      const freshAuthors = Object.fromEntries(snapshot.authors.map((author) => [author.id, author]));
      await runAnalysis({ books: snapshot.books, authorsById: freshAuthors });
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : 'No se pudo completar el borrado.', { tone: 'error' });
    } finally {
      setDeleting(false);
      setDeleteProgress(null);
    }
  };

  const problemCount = report ? report.groups.reduce((sum, group) => sum + group.items.length, 0) : 0;
  const healthy = report !== null && report.groups.length === 0;
  const initial = report === null && !analyzing;

  return (
    <div className="review-screen" data-testid="review-screen">
      <PageHeader
        eyebrow="Herramientas"
        title="Revisar la biblioteca"
        subtitle="Duplicados, vacíos, deteriorados y libros muy pequeños. Nada se borra hasta que lo confirmes."
        actions={
          <Button
            variant={report ? 'secondary' : 'primary'}
            icon={analyzing ? <LoaderCircle size={17} className="spin" /> : report ? <RefreshCw size={17} /> : <ShieldCheck size={17} />}
            onClick={() => void runAnalysis()}
            disabled={analyzing || deleting}
            data-testid="review-analyze"
          >
            {analyzing ? 'Analizando…' : report ? 'Analizar de nuevo' : 'Analizar biblioteca'}
          </Button>
        }
      />

      {analyzing && (
        <div className="review-progress" role="status" aria-live="polite" data-testid="review-progress">
          <div className="review-progress__head">
            <LoaderCircle size={17} className="spin" aria-hidden="true" />
            <span>
              Analizando {progress?.label ? `«${progress.label}»` : 'tu biblioteca'}… {progress ? `${progress.done} de ${progress.total}` : ''}
            </span>
            <span className="review-progress__percent">
              {progress && progress.total > 0 ? `${Math.min(100, Math.round((progress.done / progress.total) * 100))} %` : ''}
            </span>
          </div>
          <div className="review-progress__bar" aria-hidden="true">
            <span style={{ width: `${progress && progress.total > 0 ? Math.min(100, (progress.done / progress.total) * 100) : 5}%` }} />
          </div>
        </div>
      )}

      {error && <ErrorState title="No se pudo analizar la biblioteca" text={error} />}

      {initial && !error && (
        <EmptyState
          icon={<ShieldCheck size={26} />}
          title="Comprueba el estado de tus libros"
          text="El análisis lee los archivos guardados en Pliego y busca duplicados, libros vacíos, deteriorados y muy pequeños. Los libros de demostración no se incluyen."
          actions={
            <Button variant="primary" icon={<ShieldCheck size={17} />} onClick={() => void runAnalysis()}>
              Analizar biblioteca
            </Button>
          }
        />
      )}

      {lastResult && (
        <div className="review-result" role="status" data-testid="review-result">
          <CheckCircle2 size={18} aria-hidden="true" />
          <span>
            Última limpieza: {lastResult.deletedIds.length} {lastResult.deletedIds.length === 1 ? 'libro eliminado' : 'libros eliminados'} ·{' '}
            {formatMegabytes(lastResult.freedBytes)} liberados
            {lastResult.removedCovers > 0 ? ` · ${lastResult.removedCovers} ${lastResult.removedCovers === 1 ? 'portada huérfana retirada' : 'portadas huérfanas retiradas'}` : ''}
            {lastResult.failed.length > 0 ? ` · ${lastResult.failed.length} con error` : ''}.
          </span>
        </div>
      )}

      {report && !analyzing && (
        <>
          <div className="review-summary" data-testid="review-summary">
            <div className="review-summary__stat">
              <span className="review-summary__value">{report.analyzed}</span>
              <span className="review-summary__label">{report.analyzed === 1 ? 'libro analizado' : 'libros analizados'}</span>
            </div>
            <div className="review-summary__stat">
              <span className="review-summary__value">{report.groups.length}</span>
              <span className="review-summary__label">{report.groups.length === 1 ? 'grupo con avisos' : 'grupos con avisos'}</span>
            </div>
            <div className="review-summary__stat">
              <span className="review-summary__value">{problemCount}</span>
              <span className="review-summary__label">{problemCount === 1 ? 'libro señalado' : 'libros señalados'}</span>
            </div>
            {report.excludedDemo > 0 && (
              <p className="review-summary__note">{report.excludedDemo} {report.excludedDemo === 1 ? 'libro de demostración excluido' : 'libros de demostración excluidos'} del análisis.</p>
            )}
          </div>

          {healthy ? (
            <EmptyState
              icon={<ShieldCheck size={26} />}
              title="Tu biblioteca está sana"
              text="No hay duplicados, libros vacíos, deteriorados ni archivos muy pequeños. No hay nada que limpiar."
            />
          ) : (
            <>
              <SectionHeader title="Avisos encontrados" count={problemCount} />
              <div className="review-groups">
                {report.groups.map((group) => (
                  <GroupCard
                    key={group.id}
                    group={group}
                    selected={selected}
                    onToggle={toggle}
                    onSelectAll={selectAll}
                    onClear={clearGroup}
                  />
                ))}
              </div>

              <div className={cn('review-bar', selectedItems.length > 0 && 'is-active')} data-testid="review-bar">
                <div className="review-bar__info">
                  <strong>{selectedItems.length}</strong> {selectedItems.length === 1 ? 'libro seleccionado' : 'libros seleccionados'}
                  <span className="review-bar__sep">·</span>
                  {formatMegabytes(selectedBytes)} a liberar
                </div>
                <Button
                  variant="danger"
                  icon={<Trash2 size={17} />}
                  disabled={selectedItems.length === 0 || deleting}
                  onClick={() => setConfirmOpen(true)}
                  data-testid="review-delete-button"
                >
                  Eliminar seleccionados{selectedItems.length > 0 ? ` (${selectedItems.length})` : ''}
                </Button>
              </div>
            </>
          )}
        </>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title="¿Eliminar los libros seleccionados?"
        description={
          <>
            <p>
              Se eliminarán <strong>{selectedItems.length}</strong> {selectedItems.length === 1 ? 'libro' : 'libros'} de Pliego y se
              liberarán <strong>{formatMegabytes(selectedBytes)}</strong>.
            </p>
            <p>
              Se borran también su archivo, su portada si ya no la usa nadie, su progreso, sus anotaciones y sus traducciones
              guardadas. Los archivos originales fuera de Pliego no se tocan.
            </p>
          </>
        }
        confirmLabel={deleting && deleteProgress ? `Eliminando ${deleteProgress.done} de ${deleteProgress.total}…` : selectedItems.length === 1 ? 'Eliminar 1 libro' : `Eliminar ${selectedItems.length} libros`}
        cancelLabel="Cancelar"
        tone="danger"
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => {
          if (!deleting) setConfirmOpen(false);
        }}
      />
    </div>
  );
}
