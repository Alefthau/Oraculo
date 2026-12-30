import { useCallback, useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { BookPlus, CheckCircle2, CircleAlert, CopyCheck, FileText, FolderPlus, LoaderCircle, Upload } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import { SUPPORTED_IMPORT_ACCEPT, importLocalFiles, type ImportResult } from '@/services/import/localImporter';
import { IMPORT_FORMATS_READY } from '@/services/library/importFormats';
import { ROUTES } from '@/navigation/routes';
import { supportsAndroidFolderPicker } from '@/services/tools/androidFolderPicker';
import { cn } from '@/utils/cn';
import { FolderImportProgressView, FolderImportSummaryView } from './FolderImportDialog';
import { useFolderImport } from './useFolderImport';

type QueueStatus = 'queued' | 'importing' | 'imported' | 'duplicate' | 'error';

interface QueueItem {
  key: string;
  fileName: string;
  status: QueueStatus;
  message?: string;
}

const STATUS_LABELS: Record<QueueStatus, string> = {
  queued: 'En cola',
  importing: 'Importando…',
  imported: 'Añadido',
  duplicate: 'Ya estaba en tu biblioteca',
  error: 'No se pudo importar',
};

function statusFromResult(result: ImportResult): QueueStatus {
  return result.status;
}

function summarize(results: ImportResult[]): string {
  const imported = results.filter((item) => item.status === 'imported').length;
  const duplicates = results.filter((item) => item.status === 'duplicate').length;
  const failed = results.filter((item) => item.status === 'error').length;
  const parts: string[] = [];
  if (imported > 0) parts.push(imported === 1 ? '1 libro añadido' : `${imported} libros añadidos`);
  if (duplicates > 0) parts.push(duplicates === 1 ? '1 duplicado omitido' : `${duplicates} duplicados omitidos`);
  if (failed > 0) parts.push(failed === 1 ? '1 archivo con error' : `${failed} archivos con error`);
  return parts.join(' · ') || 'No se importó ningún archivo.';
}

/**
 * «Añadir libros»: importador local real. Lee cada archivo, extrae portada y
 * metadatos, lo guarda en IndexedDB y lo añade a la biblioteca. Los formatos
 * admitidos se importan de verdad (EPUB, PDF, TXT, Markdown, FB2, cómics
 * CBZ/CBR, DOCX y RTF); cualquier otro archivo se rechaza con un aviso breve.
 */
export function AddBooksDialog({
  open,
  onClose,
  initialFiles,
}: {
  open: boolean;
  onClose: () => void;
  /** Archivos que llegan desde fuera (menú Archivo › Importar libros… en escritorio). */
  initialFiles?: File[];
}) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { reload } = useLibrary();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const folderModeRef = useRef(false);
  const folder = useFolderImport();
  const folderAndroid = supportsAndroidFolderPicker();
  const [items, setItems] = useState<QueueItem[]>([]);
  const [running, setRunning] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const runningRef = useRef(false);
  const autoImportedRef = useRef<File[] | null>(null);

  const reset = useCallback(() => {
    setItems([]);
    setRunning(false);
    setDragOver(false);
    setSummary(null);
    runningRef.current = false;
    if (inputRef.current) {
      inputRef.current.value = '';
      inputRef.current.removeAttribute('webkitdirectory');
      inputRef.current.removeAttribute('directory');
    }
    folderModeRef.current = false;
    folder.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder.reset]);

  const busy = running || folder.busy;

  const handleClose = () => {
    if (runningRef.current || folder.busy) return;
    reset();
    onClose();
  };

  // Un mismo input sirve para archivos o para carpeta: se activa webkitdirectory
  // solo al pulsar «Añadir una carpeta», para no romper el selector de archivos.
  const pickFiles = () => {
    if (busy) return;
    const input = inputRef.current;
    if (!input) return;
    folderModeRef.current = false;
    input.removeAttribute('webkitdirectory');
    input.removeAttribute('directory');
    input.setAttribute('accept', SUPPORTED_IMPORT_ACCEPT);
    input.value = '';
    input.click();
  };

  const pickFolder = () => {
    if (busy) return;
    if (folderAndroid) {
      void folder.startAndroid();
      return;
    }
    const input = inputRef.current;
    if (!input) return;
    folderModeRef.current = true;
    input.setAttribute('webkitdirectory', '');
    input.setAttribute('directory', '');
    input.removeAttribute('accept');
    input.value = '';
    input.click();
  };

  const importFiles = async (fileList: FileList | File[] | null) => {
    if (!fileList || runningRef.current) return;
    const all = Array.from(fileList);
    if (all.length === 0) return;
    // Un mismo archivo elegido dos veces en el lote solo se procesa una vez.
    const seen = new Set<string>();
    const files = all.filter((file) => {
      const key = `${file.name}:${file.size}:${file.lastModified}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    runningRef.current = true;
    setRunning(true);
    setSummary(null);
    setItems(files.map((file, index) => ({ key: `${index}-${file.name}`, fileName: file.name, status: 'queued' })));

    try {
      const results = await importLocalFiles(files, (progress) => {
        setItems((current) =>
          current.map((item, index) => {
            if (index !== progress.index) return item;
            if (progress.result) {
              return {
                ...item,
                status: statusFromResult(progress.result),
                message: progress.result.message,
              };
            }
            return { ...item, status: 'importing' };
          }),
        );
      });
      const text = summarize(results);
      setSummary(text);
      if (results.some((item) => item.status === 'imported')) {
        await reload();
        toast(text);
      } else {
        toast(text, { tone: results.some((item) => item.status === 'error') ? 'error' : 'info' });
      }
    } catch {
      setSummary('No se pudo completar la importación.');
      toast('No se pudo completar la importación.', { tone: 'error' });
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  };

  // En escritorio, «Archivo › Importar libros…» abre este diálogo con los
  // archivos ya elegidos en el diálogo nativo: se importan al momento.
  useEffect(() => {
    if (!open || !initialFiles || initialFiles.length === 0) return;
    if (autoImportedRef.current === initialFiles) return;
    autoImportedRef.current = initialFiles;
    void importFiles(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialFiles]);

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    void importFiles(event.dataTransfer.files);
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title="Añadir libros"
      description="Importación local · EPUB, PDF, TXT, Markdown, FB2, cómics, DOCX y RTF"
      icon={<BookPlus size={20} />}
      size="md"
      footer={
        <>
          <Button
            variant="ghost"
            icon={<FileText size={16} />}
            disabled={busy}
            onClick={() => {
              handleClose();
              navigate(ROUTES.sources);
            }}
          >
            Explorar fuentes
          </Button>
          <Button variant="primary" disabled={busy} onClick={handleClose}>
            Listo
          </Button>
        </>
      }
    >
      <div
        className={cn('import-drop', dragOver && 'is-over')}
        onDragOver={(event) => {
          event.preventDefault();
          if (!running) setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
      >
        <input
          ref={inputRef}
          id={inputId}
          className="sr-only"
          type="file"
          accept={SUPPORTED_IMPORT_ACCEPT}
          multiple
          disabled={busy}
          data-testid="add-file-input"
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (folderModeRef.current) {
              folderModeRef.current = false;
              if (files.length > 0) void folder.startWithFiles(files);
            } else {
              void importFiles(files);
            }
          }}
        />
        <span className="import-drop__icon" aria-hidden="true">
          {running ? <LoaderCircle size={26} className="spin" /> : <Upload size={26} strokeWidth={1.7} />}
        </span>
        <p className="import-drop__title">Arrastra aquí tus libros o cómics</p>
        <p className="import-drop__text">
          EPUB, PDF, TXT, Markdown, FB2, DOCX, RTF y cómics CBZ/CBR. Se guardan solo en este dispositivo, con su portada y
          sus metadatos; Pliego detecta duplicados y archivos dañados.
        </p>
        <div className="import-drop__actions">
          <button
            type="button"
            className={cn('btn btn--secondary btn--sm', busy && 'is-disabled')}
            disabled={busy}
            onClick={pickFiles}
          >
            <Upload size={16} aria-hidden="true" />
            <span className="btn__label">Elegir archivos</span>
          </button>
          <button
            type="button"
            className={cn('btn btn--secondary btn--sm', busy && 'is-disabled')}
            disabled={busy}
            onClick={pickFolder}
          >
            <FolderPlus size={16} aria-hidden="true" />
            <span className="btn__label">Añadir una carpeta</span>
          </button>
        </div>
        <p className="import-drop__hint">También puedes elegir una carpeta entera: se recorren sus subcarpetas.</p>
      </div>

      <FolderImportProgressView state={folder.state} />
      {folder.state.status === 'done' && folder.state.summary && <FolderImportSummaryView summary={folder.state.summary} />}

      {items.length > 0 && (
        <div className="import-queue" aria-live="polite">
          <ul className="import-queue__list">
            {items.map((item) => (
              <li key={item.key} className={cn('import-queue__item', `is-${item.status}`)}>
                <span className="import-queue__icon" aria-hidden="true">
                  {item.status === 'imported' ? (
                    <CheckCircle2 size={18} />
                  ) : item.status === 'duplicate' ? (
                    <CopyCheck size={18} />
                  ) : item.status === 'error' ? (
                    <CircleAlert size={18} />
                  ) : item.status === 'importing' ? (
                    <LoaderCircle size={18} className="spin" />
                  ) : (
                    <FileText size={18} />
                  )}
                </span>
                <span className="import-queue__body">
                  <span className="import-queue__name">{item.fileName}</span>
                  <span className="import-queue__status">{item.message ?? STATUS_LABELS[item.status]}</span>
                </span>
              </li>
            ))}
          </ul>
          {summary && <p className="import-queue__summary">{summary}</p>}
        </div>
      )}

      <div className="format-groups">
        <div className="format-group">
          <div className="format-group__head">
            <span className="format-group__title">Disponible ahora</span>
            <Badge tone="success">Importación local</Badge>
          </div>
          <ul className="format-list">
            {IMPORT_FORMATS_READY.map((format) => (
              <li key={format.format} className="format-list__item">
                <span className="format-list__label">{format.label}</span>
                <span className="format-list__ext">{format.extensions.join(' · ')}</span>
                {format.note && <span className="format-list__note">{format.note}</span>}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Dialog>
  );
}
