import { useEffect, useRef, type ReactNode } from 'react';
import { CheckCircle2, CircleAlert, CopyCheck, FileWarning, FolderPlus, FolderSearch, LoaderCircle, Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { supportsAndroidFolderPicker } from '@/services/tools/androidFolderPicker';
import type { FolderImportSummary } from '@/services/tools/folderImport';
import { cn } from '@/utils/cn';
import { useFolderImport, type FolderImportState } from './useFolderImport';

/** Bloque de progreso mientras se recorre o importa la carpeta. */
export function FolderImportProgressView({ state }: { state: FolderImportState }) {
  if (state.status === 'picking') {
    const download = state.download;
    if (download) {
      const percent = download.total > 0 ? Math.min(100, Math.round((download.done / download.total) * 100)) : 0;
      return (
        <div className="folder-import__progress" role="status" aria-live="polite" data-testid="folder-progress" data-phase="fetching">
          <div className="folder-import__progress-head">
            <LoaderCircle size={17} className="spin" aria-hidden="true" />
            <span>
              Preparando archivos de la carpeta… {download.done} de {download.total}
            </span>
            <span className="folder-import__progress-count">{percent} %</span>
          </div>
          <div className="folder-import__bar" aria-hidden="true">
            <span style={{ width: `${percent}%` }} />
          </div>
          <p className="folder-import__progress-meta" data-testid="folder-fetch-counts">
            {download.done} de {download.total} archivos listos{download.path ? ` · ${download.path}` : ''}
          </p>
        </div>
      );
    }
    return (
      <div className="folder-import__status" role="status" aria-live="polite" data-testid="folder-progress">
        <LoaderCircle size={18} className="spin" aria-hidden="true" />
        <span>Abriendo el selector de carpetas…</span>
      </div>
    );
  }
  if (state.status === 'scanning') {
    const scan = state.scan;
    const folders = scan?.folders ?? 0;
    const files = scan?.files ?? 0;
    const books = scan?.books ?? 0;
    return (
      <div className="folder-import__progress" role="status" aria-live="polite" data-testid="folder-progress" data-phase="scanning">
        <div className="folder-import__progress-head">
          <LoaderCircle size={17} className="spin" aria-hidden="true" />
          <span>Buscando libros en la carpeta y subcarpetas…</span>
          <span className="folder-import__progress-count">{books} libros</span>
        </div>
        <div className="folder-import__bar is-indeterminate" aria-hidden="true">
          <span />
        </div>
        <p className="folder-import__progress-meta" data-testid="folder-scan-counts">
          {folders} {folders === 1 ? 'carpeta' : 'carpetas'} · {files} {files === 1 ? 'archivo revisado' : 'archivos revisados'} ·{' '}
          {books} {books === 1 ? 'libro encontrado' : 'libros encontrados'}
        </p>
        {scan?.path && <p className="folder-import__progress-path">{scan.path}</p>}
      </div>
    );
  }
  if (state.status === 'walking' || state.status === 'importing') {
    const progress = state.progress;
    const total = progress?.total ?? 0;
    const index = progress?.index ?? 0;
    const percent = total > 0 ? Math.min(100, Math.round((index / total) * 100)) : 0;
    const folders = progress?.folders ?? 0;
    const books = progress?.books ?? total;
    const reviewed = progress?.reviewed ?? progress?.total ?? 0;
    return (
      <div
        className="folder-import__progress"
        role="status"
        aria-live="polite"
        data-testid="folder-progress"
        data-phase={state.status}
      >
        <div className="folder-import__progress-head">
          <LoaderCircle size={17} className="spin" aria-hidden="true" />
          <span>
            {state.status === 'walking'
              ? 'Buscando libros en la carpeta y subcarpetas…'
              : `Importando ${Math.min(index + 1, Math.max(total, 1))} de ${total}${progress?.fileName ? ` · ${progress.fileName}` : ''}`}
          </span>
          <span className="folder-import__progress-count">{state.status === 'walking' ? `${books} libros` : `${percent} %`}</span>
        </div>
        <div className={cn('folder-import__bar', state.status === 'walking' && 'is-indeterminate')} aria-hidden="true">
          <span style={{ width: `${percent}%` }} />
        </div>
        {progress && (
          <p className="folder-import__progress-meta" data-testid="folder-import-counts">
            {folders > 0 ? `${folders} ${folders === 1 ? 'carpeta' : 'carpetas'} · ` : ''}
            {reviewed} {reviewed === 1 ? 'archivo revisado' : 'archivos revisados'} · {books}{' '}
            {books === 1 ? 'libro encontrado' : 'libros encontrados'} · {progress.imported} añadidos · {progress.duplicates}{' '}
            duplicados · {progress.unsupported} no admitidos · {progress.errors} con error
          </p>
        )}
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="folder-import__error" role="alert" data-testid="folder-error">
        <CircleAlert size={18} aria-hidden="true" />
        <span>{state.error ?? 'No se pudo importar la carpeta.'}</span>
      </div>
    );
  }
  return null;
}

function DetailList({ title, items, testId }: { title: string; items: Array<{ path: string; message: string }>; testId: string }) {
  if (items.length === 0) return null;
  return (
    <details className="folder-import__details" data-testid={testId}>
      <summary>
        {title} ({items.length})
      </summary>
      <ul>
        {items.map((item) => (
          <li key={item.path}>
            <span className="folder-import__path">{item.path}</span>
            <span className="folder-import__message">{item.message}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Resumen de la importación de una carpeta: añadidos, duplicados, no admitidos y errores. */
export function FolderImportSummaryView({ summary }: { summary: FolderImportSummary }) {
  const stats: Array<{ kind: string; label: string; count: number; icon: ReactNode; tone: string }> = [
    { kind: 'imported', label: 'Añadidos', count: summary.imported, icon: <CheckCircle2 size={18} />, tone: 'success' },
    { kind: 'duplicates', label: 'Duplicados omitidos', count: summary.duplicates, icon: <CopyCheck size={18} />, tone: 'neutral' },
    { kind: 'unsupported', label: 'Formato no admitido', count: summary.unsupported, icon: <FileWarning size={18} />, tone: 'warning' },
    { kind: 'errors', label: 'Con error', count: summary.errors, icon: <CircleAlert size={18} />, tone: 'danger' },
  ];
  return (
    <div className="folder-import__summary" data-testid="folder-summary">
      <p className="folder-import__folder">
        {summary.folderName ? (
          <>
            Carpeta <strong>«{summary.folderName}»</strong>: {summary.total}{' '}
            {summary.total === 1 ? 'archivo encontrado' : 'archivos encontrados'}
            {summary.folders !== undefined && summary.folders > 0
              ? ` en ${summary.folders} ${summary.folders === 1 ? 'carpeta' : 'carpetas'} (incluidas subcarpetas)`
              : ''}
            {summary.ignored > 0
              ? ` · ${summary.ignored === 1 ? '1 oculto o del sistema ignorado' : `${summary.ignored} ocultos o del sistema ignorados`}`
              : ''}.
          </>
        ) : (
          <>Se encontraron {summary.total} archivos.</>
        )}
      </p>
      <p className="folder-import__books" data-testid="folder-books-found">
        {summary.supported === 0 ? (
          <>
            No se encontraron libros en la carpeta ni en sus subcarpetas ({summary.total}{' '}
            {summary.total === 1 ? 'archivo revisado' : 'archivos revisados'}). Formatos admitidos: EPUB, PDF, TXT, MD, FB2,
            CBZ, CBR, DOCX y RTF.
          </>
        ) : (
          <>
            <strong>{summary.supported}</strong> {summary.supported === 1 ? 'libro encontrado' : 'libros encontrados'} en la
            carpeta y subcarpetas; <strong>{summary.imported}</strong> {summary.imported === 1 ? 'añadido' : 'añadidos'}.
          </>
        )}
      </p>
      <div className="folder-import__stats">
        {stats.map((stat) => (
          <div key={stat.kind} className={cn('folder-import__stat', `is-${stat.tone}`)} data-kind={stat.kind}>
            <span className="folder-import__stat-icon" aria-hidden="true">
              {stat.icon}
            </span>
            <span className="folder-import__stat-count">{stat.count}</span>
            <span className="folder-import__stat-label">{stat.label}</span>
          </div>
        ))}
      </div>
      {summary.total === 0 && (
        <p className="folder-import__empty">
          La carpeta no tiene archivos. Elige otra carpeta o añade los libros con «Elegir archivos».
        </p>
      )}
      <div className="folder-import__detail-list">
        <DetailList title="Errores" items={summary.errorDetails} testId="folder-details-errors" />
        <DetailList title="Duplicados omitidos" items={summary.duplicateDetails} testId="folder-details-duplicates" />
        <DetailList title="Formatos no admitidos" items={summary.unsupportedDetails} testId="folder-details-unsupported" />
      </div>
    </div>
  );
}

/**
 * Diálogo «Añadir una carpeta» de Herramientas. En web y Electron usa un
 * `<input type="file" webkitdirectory multiple>`; en el APK usa el selector
 * del sistema a través de PliegoAndroid.pickFolder.
 */
export function FolderImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, busy, startWithFiles, startAndroid, reset } = useFolderImport();
  const inputRef = useRef<HTMLInputElement>(null);
  const android = supportsAndroidFolderPicker();

  useEffect(() => {
    if (!open) return;
    const input = inputRef.current;
    if (input) {
      input.setAttribute('webkitdirectory', '');
      input.setAttribute('directory', '');
    }
  }, [open]);

  useEffect(() => {
    if (open) reset();
    // Al cerrar se limpia el estado para la próxima apertura.
    return () => reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleClose = () => {
    if (busy) return;
    reset();
    onClose();
  };

  const pick = () => {
    if (busy) return;
    if (android) {
      void startAndroid();
      return;
    }
    inputRef.current?.click();
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title="Añadir una carpeta"
      description="Se recorren todas las subcarpetas y se importan los libros con formatos admitidos."
      icon={<FolderPlus size={20} />}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={handleClose} disabled={busy}>
            Cerrar
          </Button>
          <Button
            variant="primary"
            icon={state.status === 'done' ? <FolderSearch size={17} /> : <Upload size={17} />}
            onClick={pick}
            loading={busy}
          >
            {state.status === 'done' ? 'Elegir otra carpeta' : 'Elegir carpeta'}
          </Button>
        </>
      }
    >
      <div className="folder-import">
        <input
          ref={inputRef}
          className="sr-only"
          type="file"
          multiple
          data-testid="folder-input"
          aria-label="Elegir una carpeta"
          tabIndex={-1}
          disabled={busy}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (files.length > 0) void startWithFiles(files);
          }}
        />
        <p className="folder-import__lead">
          Elige una carpeta de tu dispositivo: Pliego recorre también todas sus subcarpetas e importa los archivos EPUB, PDF,
          TXT, MD, FB2, CBZ, CBR, DOCX y RTF. Los duplicados y los archivos dañados se detectan igual que en «Añadir libros».
          Los formatos MOBI y AZW3 no se importan.
        </p>
        {android && (
          <p className="folder-import__note">
            En Android se abre el selector de carpetas del sistema y solo se leen los archivos de la carpeta que elijas.
          </p>
        )}
        <FolderImportProgressView state={state} />
        {state.status === 'done' && state.summary && <FolderImportSummaryView summary={state.summary} />}
      </div>
    </Dialog>
  );
}
