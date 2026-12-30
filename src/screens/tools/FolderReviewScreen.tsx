import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CheckCircle2,
  CircleAlert,
  CopyCheck,
  FileWarning,
  FolderOpen,
  FolderSearch,
  LoaderCircle,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { PageHeader, SectionHeader } from '@/components/layout/PageHeader';
import { useLibrary } from '@/library/LibraryContext';
import {
  deleteDeviceFolderFile,
  pickDeviceFolder,
  supportsDeviceFolderReview,
  type DeviceFolderHandle,
} from '@/services/tools/deviceFolder';
import {
  analyzeDeviceFolder,
  extensionOf,
  type FolderReviewGroup,
  type FolderReviewGroupKind,
  type FolderReviewItem,
  type FolderReviewProgress,
  type FolderReviewReport,
} from '@/services/tools/folderReview';
import {
  applyFolderMetadataPlan,
  planFolderMetadata,
  type FolderEpubPlan,
  type FolderMetadataPlan,
  type FolderMetadataProgress,
} from '@/services/tools/folderMetadata';
import { formatMegabytes, formatSize } from '@/services/tools/libraryReview';
import { filesRepository } from '@/storage/repositories';
import { cn } from '@/utils/cn';

const GROUP_ICONS: Record<FolderReviewGroupKind, ReactNode> = {
  duplicate: <CopyCheck size={20} />,
  empty: <FileWarning size={20} />,
  damaged: <CircleAlert size={20} />,
};

function GroupCard({
  group,
  selected,
  onToggle,
  onSelectAll,
  onClear,
}: {
  group: FolderReviewGroup;
  selected: Set<number>;
  onToggle: (index: number) => void;
  onSelectAll: (group: FolderReviewGroup) => void;
  onClear: (group: FolderReviewGroup) => void;
}) {
  const selectable = group.kind === 'duplicate' ? group.items.filter((item) => !item.recommendedKeep) : group.items;
  const selectedInGroup = group.items.filter((item) => selected.has(item.entry.index)).length;
  return (
    <section
      className={cn('review-group', `review-group--${group.kind}`)}
      data-testid={`folder-group-${group.kind}`}
      data-group-id={group.id}
    >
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
          const checked = selected.has(item.entry.index);
          const inputId = `folder-${group.id}-${item.entry.index}`;
          return (
            <li
              key={item.entry.index}
              className={cn('review-item', checked && 'is-checked', item.recommendedKeep && 'is-keep')}
              data-testid="folder-item"
              data-path={item.entry.path}
            >
              <input
                id={inputId}
                type="checkbox"
                className="review-item__check"
                checked={checked}
                onChange={() => onToggle(item.entry.index)}
              />
              <label htmlFor={inputId} className="review-item__label">
                <span className="review-item__title-row">
                  <span className="review-item__title">{item.entry.name}</span>
                  {item.recommendedKeep && (
                    <Badge tone="success" icon={<CheckCircle2 size={13} />}>
                      Conservar
                    </Badge>
                  )}
                  <Badge tone="outline">{(extensionOf(item.entry.name) || 'archivo').toUpperCase()}</Badge>
                </span>
                <span className="review-item__meta">
                  {item.entry.path} · {formatSize(item.fileSize)}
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

function MetaCard({
  plan,
  checked,
  onToggle,
}: {
  plan: FolderEpubPlan;
  checked: boolean;
  onToggle: (index: number) => void;
}) {
  const inputId = `folder-meta-${plan.entry.index}`;
  return (
    <li
      className={cn('folder-meta-item', checked && 'is-checked')}
      data-testid="folder-meta-item"
      data-path={plan.entry.path}
    >
      <input
        id={inputId}
        type="checkbox"
        className="review-item__check"
        checked={checked}
        disabled={plan.changes.length === 0}
        onChange={() => onToggle(plan.entry.index)}
      />
      <label htmlFor={inputId} className="folder-meta-item__label">
        <span className="folder-meta-item__title-row">
          <span className="review-item__title">{plan.entry.name}</span>
          <Badge tone="accent">EPUB</Badge>
          <Badge tone="outline">
            {plan.matchReason === 'checksum'
              ? 'Mismo archivo'
              : plan.matchReason === 'fileName'
                ? 'Mismo nombre'
                : 'Mismo título y autoría'}
          </Badge>
          {plan.changes.length === 0 ? (
            <Badge tone="success" icon={<CheckCircle2 size={13} />}>
              Al día
            </Badge>
          ) : (
            <Badge tone="warning">
              {plan.changes.length} {plan.changes.length === 1 ? 'cambio' : 'cambios'}
            </Badge>
          )}
        </span>
        <span className="review-item__meta">
          Libro en Pliego: «{plan.book.title}»
          {plan.lockedFields.length > 0
            ? ` · ${plan.lockedFields.length} ${plan.lockedFields.length === 1 ? 'campo bloqueado sin tocar' : 'campos bloqueados sin tocar'}`
            : ''}
        </span>
        {plan.changes.length > 0 && (
          <ul className="folder-meta-item__changes">
            {plan.changes.map((change) => (
              <li key={change.field} data-field={change.field}>
                <strong>{change.label}:</strong>{' '}
                {change.from ? (
                  <>
                    <span className="folder-meta-item__from">{change.from}</span> →{' '}
                  </>
                ) : null}
                <span className="folder-meta-item__to">{change.to}</span>
              </li>
            ))}
          </ul>
        )}
        {plan.lockedChanges.length > 0 && (
          <ul className="folder-meta-item__locked">
            {plan.lockedChanges.map((change) => (
              <li key={change.field} data-locked-field={change.field}>
                <strong>{change.label}:</strong>{' '}
                {change.from ? <span className="folder-meta-item__from">«{change.from}»</span> : 'vacío'} se conserva porque
                está bloqueado (en Pliego: «{change.to}»)
              </li>
            ))}
          </ul>
        )}
      </label>
    </li>
  );
}

/**
 * Herramientas › Revisar una carpeta (solo APK Android y app Windows): elige
 * una carpeta del dispositivo sin importarla, busca duplicados, archivos de
 * 0 KB y dañados, permite borrarlos en lote y llevar los metadatos editados en
 * Pliego a los EPUB de esa carpeta escribiendo en los propios archivos.
 */
export function FolderReviewScreen() {
  const { books, authorsById, series } = useLibrary();
  const { toast } = useToast();
  const supported = supportsDeviceFolderReview();
  const runningRef = useRef(false);

  const [folder, setFolder] = useState<DeviceFolderHandle | null>(null);
  const [picking, setPicking] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState<FolderReviewProgress | null>(null);
  const [report, setReport] = useState<FolderReviewReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState<FolderReviewProgress | null>(null);
  const [lastDeleted, setLastDeleted] = useState<{ deleted: number; failed: number; bytes: number } | null>(null);

  const [plan, setPlan] = useState<FolderMetadataPlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planProgress, setPlanProgress] = useState<FolderMetadataProgress | null>(null);
  const [selectedMeta, setSelectedMeta] = useState<Set<number>>(new Set());
  const [metaConfirmOpen, setMetaConfirmOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyProgress, setApplyProgress] = useState<FolderMetadataProgress | null>(null);
  const [lastApplied, setLastApplied] = useState<{ written: number; failed: number; unchanged: number } | null>(null);

  const seriesById = useMemo(() => Object.fromEntries(series.map((item) => [item.id, item])), [series]);

  const runAnalysis = useCallback(
    async (target: DeviceFolderHandle, options: { keepSelection?: boolean } = {}) => {
      if (runningRef.current) return;
      runningRef.current = true;
      setAnalyzing(true);
      setError(null);
      setProgress({ done: 0, total: target.entries.length });
      try {
        const next = await analyzeDeviceFolder(target, { onProgress: (value) => setProgress(value) });
        setReport(next);
        if (!options.keepSelection) {
          const initial = new Set<number>();
          for (const group of next.groups) {
            for (const item of group.items) if (item.checked) initial.add(item.entry.index);
          }
          setSelected(initial);
        }
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No se pudo revisar la carpeta.');
      } finally {
        runningRef.current = false;
        setAnalyzing(false);
        setProgress(null);
      }
    },
    [],
  );

  const runPlan = useCallback(
    async (target: DeviceFolderHandle, booksSnapshot = books, authorsSnapshot = authorsById, seriesSnapshot = seriesById) => {
      setPlanning(true);
      setPlanProgress({ done: 0, total: 0 });
      try {
        let fileNames: Record<string, string> = {};
        try {
          const stored = await filesRepository.getAll();
          fileNames = Object.fromEntries(stored.map((file) => [file.id, file.name]));
        } catch {
          fileNames = {};
        }
        const next = await planFolderMetadata(target, {
          books: booksSnapshot,
          authorsById: authorsSnapshot,
          seriesById: seriesSnapshot,
          fileNames,
          onProgress: (value) => setPlanProgress(value),
        });
        setPlan(next);
        const initial = new Set<number>();
        for (const item of next.items) if (item.changes.length > 0) initial.add(item.entry.index);
        setSelectedMeta(initial);
      } catch (cause) {
        toast(cause instanceof Error ? cause.message : 'No se pudieron leer los metadatos de los EPUB.', { tone: 'error' });
      } finally {
        setPlanning(false);
        setPlanProgress(null);
      }
    },
    [authorsById, books, seriesById],
  );

  const analyzeAll = useCallback(
    async (target: DeviceFolderHandle, options: { keepSelection?: boolean } = {}) => {
      await runAnalysis(target, options);
      await runPlan(target);
    },
    [runAnalysis, runPlan],
  );

  const handlePick = async () => {
    if (picking) return;
    setPicking(true);
    setError(null);
    try {
      const picked = await pickDeviceFolder();
      if (!picked) return;
      setFolder(picked);
      setReport(null);
      setPlan(null);
      setLastDeleted(null);
      setLastApplied(null);
      setSelected(new Set());
      setSelectedMeta(new Set());
      await analyzeAll(picked);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo abrir el selector de carpetas.');
    } finally {
      setPicking(false);
    }
  };

  const allItems = useMemo(() => {
    if (!report) return [] as Array<{ group: FolderReviewGroup; item: FolderReviewItem }>;
    return report.groups.flatMap((group) => group.items.map((item) => ({ group, item })));
  }, [report]);

  const selectedItems = useMemo(() => allItems.filter(({ item }) => selected.has(item.entry.index)), [allItems, selected]);
  const selectedBytes = useMemo(() => selectedItems.reduce((sum, { item }) => sum + (item.fileSize ?? 0), 0), [selectedItems]);

  const toggle = (index: number) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const selectAll = (group: FolderReviewGroup) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const item of group.items) {
        if (group.kind === 'duplicate' && item.recommendedKeep) continue;
        next.add(item.entry.index);
      }
      return next;
    });
  };

  const clearGroup = (group: FolderReviewGroup) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const item of group.items) next.delete(item.entry.index);
      return next;
    });
  };

  const handleDelete = async () => {
    if (deleting || !folder) return;
    const items = selectedItems.map(({ item }) => item);
    if (items.length === 0) return;
    setDeleting(true);
    setDeleteProgress({ done: 0, total: items.length });
    let deleted = 0;
    let failed = 0;
    let bytes = 0;
    const removed = new Set<number>();
    let lastError: string | undefined;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      setDeleteProgress({ done: index, total: items.length, label: item.entry.path });
      const result = await deleteDeviceFolderFile(folder, item.entry);
      if (result.ok) {
        deleted += 1;
        bytes += item.fileSize ?? 0;
        removed.add(item.entry.index);
      } else {
        failed += 1;
        lastError = result.error ?? lastError;
      }
      setDeleteProgress({ done: index + 1, total: items.length, label: item.entry.path });
    }
    setConfirmOpen(false);
    setDeleting(false);
    setDeleteProgress(null);
    setLastDeleted({ deleted, failed, bytes });
    const summary =
      deleted === 0
        ? 'No se pudo borrar ningún archivo.'
        : `Se ${deleted === 1 ? 'borró 1 archivo' : `borraron ${deleted} archivos`} y se liberaron ${formatMegabytes(bytes)}.`;
    toast(failed > 0 ? `${summary} ${failed} no se pudieron borrar.${lastError ? ` ${lastError}` : ''}` : summary, {
      tone: failed > 0 ? 'error' : 'success',
    });
    if (removed.size > 0) {
      const nextFolder: DeviceFolderHandle = {
        ...folder,
        entries: folder.entries.filter((entry) => !removed.has(entry.index)),
      };
      setFolder(nextFolder);
      await analyzeAll(nextFolder);
    }
  };

  const selectedMetaItems = useMemo(() => (plan ? plan.items.filter((item) => selectedMeta.has(item.entry.index)) : []), [plan, selectedMeta]);

  const toggleMeta = (index: number) => {
    setSelectedMeta((current) => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const handleApplyMeta = async () => {
    if (applying || !folder) return;
    const items = selectedMetaItems;
    if (items.length === 0) return;
    setApplying(true);
    setApplyProgress({ done: 0, total: items.length });
    let written = 0;
    let failed = 0;
    let unchanged = 0;
    let lastError: string | undefined;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      setApplyProgress({ done: index, total: items.length, label: item.entry.path });
      if (item.changes.length === 0) {
        unchanged += 1;
        continue;
      }
      const result = await applyFolderMetadataPlan(folder, item, { authorsById, seriesById });
      if (result.ok) written += 1;
      else {
        failed += 1;
        lastError = result.error ?? lastError;
      }
      setApplyProgress({ done: index + 1, total: items.length, label: item.entry.path });
    }
    setMetaConfirmOpen(false);
    setApplying(false);
    setApplyProgress(null);
    setLastApplied({ written, failed, unchanged });
    const summary =
      written === 0
        ? failed > 0
          ? 'No se pudo aplicar ningún cambio.'
          : 'No había cambios que aplicar.'
        : `Metadatos escritos en ${written === 1 ? '1 EPUB' : `${written} EPUB`}.${failed > 0 ? ` ${failed} no se pudieron escribir.${lastError ? ` ${lastError}` : ''}` : ''}`;
    toast(summary, { tone: failed > 0 ? 'error' : 'success' });
    await runPlan(folder);
  };

  const problemCount = report ? report.groups.reduce((sum, group) => sum + group.items.length, 0) : 0;
  const healthy = report !== null && report.groups.length === 0;
  const busy = picking || analyzing || planning || deleting || applying;
  const writable = Boolean(folder?.writable);
  const pendingMeta = plan ? plan.items.filter((item) => item.changes.length > 0).length : 0;

  if (!supported) {
    return (
      <div className="review-screen" data-testid="folder-screen">
        <PageHeader eyebrow="Herramientas" title="Revisar una carpeta" subtitle="Solo disponible en la app Android y en la de Windows." />
        <EmptyState
          icon={<FolderSearch size={26} />}
          title="Esta utilidad necesita acceso a tus carpetas"
          text="Revisar una carpeta del dispositivo sin importarla solo está disponible en la app para Android y en la app para Windows. En el navegador puedes usar «Añadir una carpeta» para importar libros a tu biblioteca."
        />
      </div>
    );
  }

  return (
    <div className="review-screen folder-screen" data-testid="folder-screen">
      <PageHeader
        eyebrow="Herramientas"
        title="Revisar una carpeta"
        subtitle="Elige una carpeta del dispositivo sin importarla: Pliego busca duplicados, archivos de 0 KB y dañados, y puede escribir tus metadatos en sus EPUB. Nada se borra ni se cambia hasta que lo confirmes."
        actions={
          <Button
            variant={folder ? 'secondary' : 'primary'}
            icon={picking ? <LoaderCircle size={17} className="spin" /> : <FolderOpen size={17} />}
            onClick={() => void handlePick()}
            disabled={busy}
            data-testid="folder-pick"
          >
            {picking ? 'Abriendo…' : folder ? 'Elegir otra carpeta' : 'Elegir carpeta'}
          </Button>
        }
      />

      {error && <ErrorState title="No se pudo revisar la carpeta" text={error} />}

      {!folder && !error && (
        <EmptyState
          icon={<FolderSearch size={26} />}
          title="Elige una carpeta para revisarla"
          text="Pliego lee los archivos de la carpeta que elijas y de sus subcarpetas, sin añadir nada a tu biblioteca ni mover ningún archivo. Si quieres, después puedes borrar en lote lo que marques o escribir en los EPUB los metadatos que hayas editado en la app."
          actions={
            <Button variant="primary" icon={<FolderOpen size={17} />} onClick={() => void handlePick()} disabled={picking}>
              Elegir carpeta
            </Button>
          }
        />
      )}

      {folder && (
        <>
          <div className="folder-head" data-testid="folder-head">
            <span className="folder-head__icon" aria-hidden="true">
              <FolderOpen size={20} />
            </span>
            <div className="folder-head__body">
              <strong className="folder-head__name">{folder.name}</strong>
              <span className="folder-head__meta">
                {folder.entries.length} {folder.entries.length === 1 ? 'archivo' : 'archivos'} ·{' '}
                {folder.platform === 'android' ? 'App Android' : 'App Windows'}
              </span>
            </div>
            <div className="folder-head__actions">
              {writable ? (
                <Badge tone="success" icon={<CheckCircle2 size={13} />}>
                  Se puede borrar y escribir
                </Badge>
              ) : (
                <Badge tone="warning" icon={<CircleAlert size={13} />}>
                  Solo lectura
                </Badge>
              )}
              <Button
                variant="secondary"
                size="sm"
                icon={analyzing ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />}
                onClick={() => void analyzeAll(folder)}
                disabled={busy}
                data-testid="folder-analyze"
              >
                {analyzing ? 'Analizando…' : 'Analizar de nuevo'}
              </Button>
            </div>
          </div>

          {!writable && (
            <p className="folder-note" role="status" data-testid="folder-readonly-note">
              {folder.platform === 'android'
                ? 'Android no ha dado permiso de escritura para esta carpeta. Puedes revisarla, pero para borrar archivos o escribir metadatos vuelve a elegirla y acepta el aviso de permitir cambios. Si el sistema no lo ofrece, siempre puedes exportar una copia corregida.'
                : 'Esta carpeta se ha abierto en modo de solo lectura.'}
            </p>
          )}

          {(analyzing || planning) && (
            <div className="review-progress" role="status" aria-live="polite" data-testid="folder-progress">
              <div className="review-progress__head">
                <LoaderCircle size={17} className="spin" aria-hidden="true" />
                <span>
                  {analyzing
                    ? `Revisando ${progress?.label ? `«${progress.label}»` : 'la carpeta'}… ${progress ? `${progress.done} de ${progress.total}` : ''}`
                    : `Leyendo metadatos de los EPUB… ${planProgress ? `${planProgress.done} de ${planProgress.total}` : ''}`}
                </span>
                <span className="review-progress__percent">
                  {(() => {
                    const current = analyzing ? progress : planProgress;
                    return current && current.total > 0 ? `${Math.min(100, Math.round((current.done / current.total) * 100))} %` : '';
                  })()}
                </span>
              </div>
              <div className="review-progress__bar" aria-hidden="true">
                <span
                  style={{
                    width: `${(() => {
                      const current = analyzing ? progress : planProgress;
                      return current && current.total > 0 ? Math.min(100, (current.done / current.total) * 100) : 5;
                    })()}%`,
                  }}
                />
              </div>
            </div>
          )}

          {lastDeleted && (
            <div className="review-result" role="status" data-testid="folder-delete-result">
              <CheckCircle2 size={18} aria-hidden="true" />
              <span>
                Última limpieza: {lastDeleted.deleted} {lastDeleted.deleted === 1 ? 'archivo borrado' : 'archivos borrados'} ·{' '}
                {formatMegabytes(lastDeleted.bytes)} liberados
                {lastDeleted.failed > 0 ? ` · ${lastDeleted.failed} con error` : ''}.
              </span>
            </div>
          )}

          {report && !analyzing && (
            <>
              <div className="review-summary" data-testid="folder-summary">
                <div className="review-summary__stat">
                  <span className="review-summary__value">{report.analyzed}</span>
                  <span className="review-summary__label">{report.analyzed === 1 ? 'archivo analizado' : 'archivos analizados'}</span>
                </div>
                <div className="review-summary__stat">
                  <span className="review-summary__value">{report.groups.length}</span>
                  <span className="review-summary__label">{report.groups.length === 1 ? 'grupo con avisos' : 'grupos con avisos'}</span>
                </div>
                <div className="review-summary__stat">
                  <span className="review-summary__value">{problemCount}</span>
                  <span className="review-summary__label">{problemCount === 1 ? 'archivo señalado' : 'archivos señalados'}</span>
                </div>
                {report.skipped > 0 && (
                  <p className="review-summary__note">
                    {report.skipped} {report.skipped === 1 ? 'archivo omitido' : 'archivos omitidos'} (ocultos, copias de Pliego o formatos que no se revisan).
                  </p>
                )}
              </div>

              {healthy ? (
                <EmptyState
                  icon={<CheckCircle2 size={26} />}
                  title="Esta carpeta está ordenada"
                  text="No hay duplicados, archivos de 0 KB ni archivos dañados entre los formatos que Pliego sabe revisar."
                />
              ) : (
                <>
                  <SectionHeader title="Archivos con problemas" count={problemCount} />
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

                  <div className={cn('review-bar', selectedItems.length > 0 && 'is-active')} data-testid="folder-delete-bar">
                    <div className="review-bar__info">
                      <strong>{selectedItems.length}</strong>{' '}
                      {selectedItems.length === 1 ? 'archivo seleccionado' : 'archivos seleccionados'}
                      <span className="review-bar__sep">·</span>
                      {formatMegabytes(selectedBytes)} a liberar
                    </div>
                    <Button
                      variant="danger"
                      icon={<Trash2 size={17} />}
                      disabled={selectedItems.length === 0 || deleting || !writable}
                      onClick={() => setConfirmOpen(true)}
                      data-testid="folder-delete-button"
                    >
                      Borrar seleccionados{selectedItems.length > 0 ? ` (${selectedItems.length})` : ''}
                    </Button>
                  </div>
                </>
              )}
            </>
          )}

          <section className="folder-meta" data-testid="folder-meta">
            <SectionHeader
              title="Metadatos de los EPUB"
              count={plan ? plan.items.length : undefined}
            />
            <p className="folder-meta__intro">
              Pliego compara cada EPUB de la carpeta con los libros de tu biblioteca y te enseña qué cambiaría en sus
              metadatos (título, autoría, editorial, idioma, descripción, fecha, ISBN y serie). Al aplicar, se escriben en
              el propio archivo y se guarda una copia <code>.pliego-bak</code> al lado. Los campos que tengas bloqueados en
              la ficha del libro no se tocan.
            </p>

            {planning && !plan && (
              <div className="review-progress" role="status" aria-live="polite">
                <div className="review-progress__head">
                  <LoaderCircle size={17} className="spin" aria-hidden="true" />
                  <span>Leyendo los EPUB de la carpeta…</span>
                </div>
                <div className="review-progress__bar" aria-hidden="true">
                  <span style={{ width: '10%' }} />
                </div>
              </div>
            )}

            {plan && plan.items.length === 0 && (
              <p className="folder-meta__empty" data-testid="folder-meta-empty">
                Ningún EPUB de esta carpeta coincide con un libro de tu biblioteca
                {plan.unmatched > 0 ? ` (${plan.unmatched} sin coincidencia)` : ''}
                {plan.unreadable > 0 ? ` (${plan.unreadable} sin poder leer)` : ''}. Añade esos libros a Pliego o edita su
                ficha para poder llevar sus metadatos al archivo.
              </p>
            )}

            {plan && plan.items.length > 0 && (
              <>
                {plan.unmatched > 0 && (
                  <p className="folder-meta__note">
                    {plan.unmatched} {plan.unmatched === 1 ? 'EPUB no coincide' : 'EPUB no coinciden'} con ningún libro de tu
                    biblioteca y {plan.unmatched === 1 ? 'se queda' : 'se quedan'} como {plan.unmatched === 1 ? 'está' : 'están'}.
                  </p>
                )}
                <ul className="folder-meta__list">
                  {plan.items.map((item) => (
                    <MetaCard
                      key={item.entry.index}
                      plan={item}
                      checked={selectedMeta.has(item.entry.index)}
                      onToggle={toggleMeta}
                    />
                  ))}
                </ul>
                {lastApplied && (
                  <div className="review-result" role="status" data-testid="folder-meta-result">
                    <CheckCircle2 size={18} aria-hidden="true" />
                    <span>
                      Última escritura: {lastApplied.written} {lastApplied.written === 1 ? 'EPUB actualizado' : 'EPUB actualizados'}
                      {lastApplied.unchanged > 0 ? ` · ${lastApplied.unchanged} sin cambios` : ''}
                      {lastApplied.failed > 0 ? ` · ${lastApplied.failed} con error` : ''}.
                    </span>
                  </div>
                )}
                <div className={cn('review-bar', selectedMetaItems.length > 0 && 'is-active')} data-testid="folder-meta-bar">
                  <div className="review-bar__info">
                    <strong>{selectedMetaItems.length}</strong>{' '}
                    {selectedMetaItems.length === 1 ? 'EPUB seleccionado' : 'EPUB seleccionados'}
                    <span className="review-bar__sep">·</span>
                    {pendingMeta} {pendingMeta === 1 ? 'con cambios pendientes' : 'con cambios pendientes'}
                  </div>
                  <Button
                    variant="primary"
                    icon={<Upload size={17} />}
                    disabled={selectedMetaItems.length === 0 || applying || !writable}
                    onClick={() => setMetaConfirmOpen(true)}
                    data-testid="folder-meta-apply"
                  >
                    Escribir metadatos{selectedMetaItems.length > 0 ? ` (${selectedMetaItems.length})` : ''}
                  </Button>
                </div>
                {!writable && (
                  <p className="folder-meta__note" data-testid="folder-meta-readonly">
                    Para escribir en los archivos, Android necesita permiso de escritura sobre la carpeta: vuelve a elegirla y
                    acepta el aviso. Si el sistema no lo concede, no se puede modificar el archivo desde aquí.
                  </p>
                )}
              </>
            )}
          </section>
        </>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title="¿Borrar los archivos seleccionados de la carpeta?"
        description={
          <>
            <p>
              Se borrarán <strong>{selectedItems.length}</strong> {selectedItems.length === 1 ? 'archivo' : 'archivos'} de la
              carpeta elegida y se liberarán <strong>{formatMegabytes(selectedBytes)}</strong>.
            </p>
            <p>
              Esto borra los archivos de verdad, fuera de Pliego. No se puede deshacer. En Windows se envían a la papelera si
              el sistema lo permite.
            </p>
          </>
        }
        confirmLabel={
          deleting && deleteProgress
            ? `Borrando ${deleteProgress.done} de ${deleteProgress.total}…`
            : selectedItems.length === 1
              ? 'Borrar 1 archivo'
              : `Borrar ${selectedItems.length} archivos`
        }
        cancelLabel="Cancelar"
        tone="danger"
        busy={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => {
          if (!deleting) setConfirmOpen(false);
        }}
      />

      <ConfirmDialog
        open={metaConfirmOpen}
        title="¿Escribir los metadatos en los EPUB de la carpeta?"
        description={
          <>
            <p>
              Se modificarán <strong>{selectedMetaItems.length}</strong> {selectedMetaItems.length === 1 ? 'archivo EPUB' : 'archivos EPUB'} de
              la carpeta elegida escribiendo directamente en ellos.
            </p>
            <p>
              Antes de cada escritura se guarda una copia de seguridad con el sufijo <code>.pliego-bak</code> en la misma
              carpeta. Los campos bloqueados en Pliego no se cambian.
            </p>
          </>
        }
        confirmLabel={
          applying && applyProgress
            ? `Escribiendo ${applyProgress.done} de ${applyProgress.total}…`
            : selectedMetaItems.length === 1
              ? 'Escribir en 1 EPUB'
              : `Escribir en ${selectedMetaItems.length} EPUB`
        }
        cancelLabel="Cancelar"
        busy={applying}
        onConfirm={() => void handleApplyMeta()}
        onClose={() => {
          if (!applying) setMetaConfirmOpen(false);
        }}
      />
    </div>
  );
}
