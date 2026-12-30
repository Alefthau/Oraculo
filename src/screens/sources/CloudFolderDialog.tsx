import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Cloud, Folder, FolderOpen, RefreshCw, TriangleAlert } from 'lucide-react';
import { Box as BoxIcon } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { CloudError, getCloudProvider, toCloudError, type CloudProviderId, type RemoteFolder } from '@/cloud';
import type { LibrarySource } from '@/models';
import {
  addCloudFolderSource,
  defaultCloudFolderId,
  listCloudSubfolders,
  updateCloudSourceFolder,
} from '@/services/sources/cloudSources';

interface CloudFolderDialogProps {
  open: boolean;
  provider: CloudProviderId;
  mode: 'add' | 'change';
  source: LibrarySource | null;
  onClose: () => void;
  onDone: (source: LibrarySource, mode: 'add' | 'change') => void;
  onReconnect?: () => void;
}

interface Crumb {
  id: string;
  name: string;
}

function rootName(provider: CloudProviderId): string {
  return provider === 'googleDrive' ? 'Mi unidad' : 'Todos los archivos';
}

/**
 * Elegir una carpeta de Google Drive o Box: se navega por las subcarpetas
 * reales (con paginación completa) o se pega su ID o enlace. Al confirmar se
 * comprueba el acceso de verdad antes de guardar la fuente.
 */
export function CloudFolderDialog({ open, provider, mode, source, onClose, onDone, onReconnect }: CloudFolderDialogProps) {
  const name = provider === 'googleDrive' ? 'Google Drive' : 'Box';
  const Icon = provider === 'googleDrive' ? Cloud : BoxIcon;
  const [stack, setStack] = useState<Crumb[]>([{ id: defaultCloudFolderId(provider), name: rootName(provider) }]);
  const [subfolders, setSubfolders] = useState<RemoteFolder[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<CloudError | null>(null);
  const [busy, setBusy] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualBusy, setManualBusy] = useState(false);

  const loadFolders = useCallback(
    async (folderId: string) => {
      setLoading(true);
      setError(null);
      try {
        setSubfolders(await listCloudSubfolders(provider, folderId));
      } catch (cause) {
        setSubfolders([]);
        setError(toCloudError(cause, provider));
      } finally {
        setLoading(false);
      }
    },
    [provider],
  );

  useEffect(() => {
    if (!open) return;
    const root: Crumb = { id: defaultCloudFolderId(provider), name: rootName(provider) };
    setStack([root]);
    setManualInput('');
    setManualError(null);
    setError(null);
    void loadFolders(root.id);
  }, [open, provider, loadFolders]);

  const current = stack[stack.length - 1] ?? { id: defaultCloudFolderId(provider), name: rootName(provider) };

  const enterFolder = (folder: RemoteFolder) => {
    setStack((previous) => [...previous, folder]);
    void loadFolders(folder.id);
  };

  const goTo = (index: number) => {
    const next = stack.slice(0, index + 1);
    setStack(next);
    const target = next[next.length - 1];
    if (target) void loadFolders(target.id);
  };

  const saveFolder = async (folderId: string, folderName?: string) => {
    if (mode === 'change' && source) {
      return updateCloudSourceFolder(source.id, folderId, folderName);
    }
    return addCloudFolderSource({ provider, folderId, name: folderName });
  };

  const handleUseCurrent = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await saveFolder(current.id, current.name);
      onDone(saved, mode);
    } catch (cause) {
      setError(toCloudError(cause, provider));
    } finally {
      setBusy(false);
    }
  };

  const handleManual = async () => {
    setManualError(null);
    const parsed = getCloudProvider(provider).parseFolderInput(manualInput);
    if (!parsed) {
      setManualError(
        provider === 'googleDrive'
          ? 'No parece un ID ni un enlace de carpeta de Google Drive. Ejemplo: https://drive.google.com/drive/folders/1AbC…'
          : 'No parece un ID ni un enlace de carpeta de Box. Ejemplo: https://app.box.com/folder/123456789',
      );
      return;
    }
    setManualBusy(true);
    try {
      const saved = await saveFolder(parsed);
      onDone(saved, mode);
    } catch (cause) {
      const cloudError = toCloudError(cause, provider);
      if (cloudError.code === 'expired' || cloudError.code === 'auth-required' || cloudError.code === 'vault-locked') {
        setError(cloudError);
      } else {
        setManualError(cloudError.message);
      }
    } finally {
      setManualBusy(false);
    }
  };

  const reconnectable = error && (error.code === 'expired' || error.code === 'auth-required' || error.code === 'vault-locked');

  return (
    <Dialog
      open={open}
      onClose={busy || manualBusy ? () => undefined : onClose}
      title={mode === 'change' ? `Cambiar carpeta de ${name}` : `Añadir carpeta de ${name}`}
      description={
        mode === 'change'
          ? 'Elige otra carpeta de tu cuenta. La fuente se actualizará tras comprobar que la cuenta tiene acceso.'
          : 'Navega por tus carpetas o pega su ID o enlace. Se comprueba el acceso real antes de guardarla.'
      }
      icon={<Icon size={20} />}
      size="lg"
      footer={
        <>
          <Button onClick={onClose} disabled={busy || manualBusy}>
            Cancelar
          </Button>
          <Button variant="primary" icon={<FolderOpen size={16} />} loading={busy} disabled={loading || Boolean(error) || manualBusy} onClick={() => void handleUseCurrent()}>
            Usar esta carpeta
          </Button>
        </>
      }
    >
      <div className="cloud-picker" data-cloud-picker={provider}>
        <nav className="cloud-crumbs" aria-label="Ruta de carpetas">
          {stack.map((crumb, index) => (
            <span key={`${crumb.id}-${index}`} className="cloud-crumbs__item">
              {index > 0 && <ChevronRight size={14} aria-hidden="true" />}
              <button
                type="button"
                className={index === stack.length - 1 ? 'cloud-crumbs__link is-current' : 'cloud-crumbs__link'}
                aria-current={index === stack.length - 1 ? 'location' : undefined}
                disabled={loading || busy}
                onClick={() => goTo(index)}
              >
                {crumb.name}
              </button>
            </span>
          ))}
        </nav>

        <p className="cloud-picker__current">
          Carpeta seleccionada: <strong>{current.name}</strong>
        </p>

        {loading && <p className="cloud-picker__state">Leyendo carpetas de {name}…</p>}

        {!loading && error && (
          <div className="cloud-notice cloud-notice--danger" role="alert">
            <TriangleAlert size={16} aria-hidden="true" />
            <span>{error.message}</span>
            {reconnectable && onReconnect && (
              <Button variant="secondary" size="sm" icon={<RefreshCw size={14} />} onClick={onReconnect}>
                Reconectar
              </Button>
            )}
          </div>
        )}

        {!loading && !error && subfolders.length === 0 && (
          <p className="cloud-picker__state">Esta carpeta no tiene subcarpetas. Puedes usar esta misma carpeta o subir un nivel.</p>
        )}

        {!loading && !error && subfolders.length > 0 && (
          <ul className="cloud-folder-picker">
            {subfolders.map((folder) => (
              <li key={folder.id}>
                <button type="button" className="cloud-folder-picker__item" disabled={busy} onClick={() => enterFolder(folder)}>
                  <Folder size={17} aria-hidden="true" />
                  <span>{folder.name}</span>
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="cloud-picker__manual">
          <label className="field__label" htmlFor={`cloud-folder-manual-${provider}`}>
            O pega el ID o el enlace de la carpeta
          </label>
          <div className="cloud-picker__manual-row">
            <input
              id={`cloud-folder-manual-${provider}`}
              className="input"
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder={provider === 'googleDrive' ? 'https://drive.google.com/drive/folders/…' : 'https://app.box.com/folder/…'}
              value={manualInput}
              disabled={busy || manualBusy}
              onChange={(event) => {
                setManualInput(event.target.value);
                setManualError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void handleManual();
                }
              }}
            />
            <Button variant="secondary" loading={manualBusy} disabled={busy || !manualInput.trim()} onClick={() => void handleManual()}>
              Comprobar y usar
            </Button>
          </div>
          {manualError && (
            <p className="field__error" role="alert">
              {manualError}
            </p>
          )}
        </div>
      </div>
    </Dialog>
  );
}
