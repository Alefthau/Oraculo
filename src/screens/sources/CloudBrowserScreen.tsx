import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  BookOpen,
  Box as BoxIcon,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Download,
  FileText,
  Folder,
  FolderOpen,
  FolderSync,
  LoaderCircle,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import { StatusPill } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { PageHeader } from '@/components/layout/PageHeader';
import { useLibrary } from '@/library/LibraryContext';
import { ROUTES } from '@/navigation/routes';
import { BOOK_FORMAT_LABELS, SOURCE_STATUS_LABELS, type LibrarySource, type SourceStatus } from '@/models';
import { CloudError, toCloudError, type CloudProviderId, type RemoteFile } from '@/cloud';
import {
  checkCloudSource,
  cloudProviderOf,
  connectCloudProvider,
  defaultCloudFolderId,
  importCloudFile,
  isCloudProvider,
  listCloudFolder,
} from '@/services/sources/cloudSources';
import { formatBytes, formatDate } from '@/utils/format';
import { cn } from '@/utils/cn';

interface Crumb {
  id: string;
  name: string;
}

type DownloadStatus = 'downloading' | 'importing' | 'done' | 'duplicate' | 'error';

interface DownloadState {
  status: DownloadStatus;
  progress?: number;
  loaded?: number;
  total?: number | null;
  message?: string;
  bookId?: string;
  bookTitle?: string;
}

const SOURCE_STATUS_TONE: Record<SourceStatus, 'success' | 'neutral' | 'warning' | 'danger'> = {
  connected: 'success',
  syncing: 'warning',
  error: 'danger',
  disconnected: 'neutral',
  unchecked: 'neutral',
};

function fileKindLabel(file: RemoteFile): string {
  if (file.nativeDocument) return 'Documento de Google';
  if (file.format) return BOOK_FORMAT_LABELS[file.format] ?? file.format;
  return 'Formato no admitido';
}

/**
 * Explorador de una carpeta de Google Drive o Box: navega por subcarpetas,
 * pagina los archivos y los descarga e importa con el flujo real de la
 * biblioteca (progreso, duplicados, errores claros y Reconectar si caduca).
 */
export function CloudBrowserScreen() {
  const { sourceId } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { status, sources, reload } = useLibrary();

  const source = useMemo(() => sources.find((item) => item.id === sourceId) ?? null, [sources, sourceId]);
  const providerId = source && isCloudProvider(source.provider) ? (source.provider as CloudProviderId) : null;

  const [stack, setStack] = useState<Crumb[] | null>(null);
  const [items, setItems] = useState<RemoteFile[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [moreLoading, setMoreLoading] = useState(false);
  const [error, setError] = useState<CloudError | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [downloads, setDownloads] = useState<Record<string, DownloadState>>({});
  const [checking, setChecking] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const controllers = useRef(new Map<string, AbortController>());
  const sourceRef = useRef<LibrarySource | null>(source);
  sourceRef.current = source;

  // Al entrar en una fuente se parte de su carpeta raíz.
  useEffect(() => {
    if (!source || !isCloudProvider(source.provider)) {
      setStack(null);
      return;
    }
    setStack([{ id: source.folderId ?? defaultCloudFolderId(source.provider), name: source.displayName }]);
    setDownloads({});
  }, [source?.id]);

  const currentFolder = stack && stack.length > 0 ? stack[stack.length - 1] : null;

  useEffect(() => {
    const currentSource = sourceRef.current;
    if (!currentSource || !currentFolder || !isCloudProvider(currentSource.provider)) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setItems([]);
    setNextPageToken(undefined);
    listCloudFolder(currentSource, undefined, currentFolder.id)
      .then((page) => {
        if (cancelled) return;
        setItems(page.items);
        setNextPageToken(page.nextPageToken);
      })
      .catch((cause) => {
        if (cancelled) return;
        setError(toCloudError(cause, currentSource.provider as CloudProviderId));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [source?.id, currentFolder?.id, reloadToken]);

  useEffect(
    () => () => {
      for (const controller of controllers.current.values()) controller.abort();
      controllers.current.clear();
    },
    [],
  );

  const goTo = (index: number) => {
    setStack((previous) => (previous ? previous.slice(0, index + 1) : previous));
  };

  const enterFolder = (folder: RemoteFile) => {
    setStack((previous) => [...(previous ?? []), { id: folder.id, name: folder.name }]);
  };

  const handleMore = async () => {
    const currentSource = sourceRef.current;
    if (!currentSource || !nextPageToken) return;
    setMoreLoading(true);
    try {
      const page = await listCloudFolder(currentSource, nextPageToken, currentFolder?.id);
      setItems((previous) => {
        const known = new Set(previous.map((item) => item.id));
        return [...previous, ...page.items.filter((item) => !known.has(item.id))];
      });
      setNextPageToken(page.nextPageToken);
    } catch (cause) {
      const cloudError = toCloudError(cause, currentSource.provider as CloudProviderId);
      toast(cloudError.message, { tone: 'error' });
      if (cloudError.code === 'expired' || cloudError.code === 'auth-required') setError(cloudError);
    } finally {
      setMoreLoading(false);
    }
  };

  const setDownload = useCallback((key: string, state: DownloadState | null) => {
    setDownloads((current) => {
      const next = { ...current };
      if (state) next[key] = state;
      else delete next[key];
      return next;
    });
  }, []);

  const handleImport = async (file: RemoteFile) => {
    const currentSource = sourceRef.current;
    if (!currentSource) return;
    const key = file.id;
    const controller = new AbortController();
    controllers.current.set(key, controller);
    setDownload(key, { status: 'downloading', progress: 0, loaded: 0, total: file.size ?? null });
    try {
      const result = await importCloudFile(currentSource, file, {
        signal: controller.signal,
        onProgress: (loaded, total) => {
          setDownload(key, {
            status: 'downloading',
            progress: total && total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : undefined,
            loaded,
            total,
          });
        },
      });
      if (result.status === 'imported') {
        setDownload(key, {
          status: 'done',
          message: result.message,
          bookId: result.book?.id,
          bookTitle: result.book?.title,
        });
        toast(result.message || `«${file.name}» añadido a tu biblioteca.`, { tone: 'success' });
        await reload().catch(() => undefined);
      } else if (result.status === 'duplicate') {
        setDownload(key, { status: 'duplicate', message: result.message });
      } else {
        setDownload(key, { status: 'error', message: result.message });
      }
    } catch (cause) {
      const cloudError = toCloudError(cause, currentSource.provider as CloudProviderId);
      if (cloudError.code === 'cancelled') {
        setDownload(key, null);
        toast('Descarga cancelada.');
      } else {
        setDownload(key, { status: 'error', message: cloudError.message });
        if (cloudError.code === 'expired' || cloudError.code === 'auth-required') setError(cloudError);
      }
    } finally {
      controllers.current.delete(key);
    }
  };

  const handleCheck = async () => {
    const currentSource = sourceRef.current;
    if (!currentSource) return;
    setChecking(true);
    try {
      await checkCloudSource(currentSource);
      toast(`«${currentSource.displayName}» responde: la carpeta es accesible.`, { tone: 'success' });
      await reload().catch(() => undefined);
      setReloadToken((value) => value + 1);
    } catch (cause) {
      toast(toCloudError(cause, currentSource.provider as CloudProviderId).message, { tone: 'error' });
      await reload().catch(() => undefined);
    } finally {
      setChecking(false);
    }
  };

  const handleReconnect = async () => {
    if (!providerId) return;
    setReconnecting(true);
    try {
      const label = await connectCloudProvider(providerId);
      toast(`Cuenta reconectada: ${label}.`, { tone: 'success' });
      await reload().catch(() => undefined);
      setError(null);
      setReloadToken((value) => value + 1);
    } catch (cause) {
      const cloudError = toCloudError(cause, providerId);
      setError(cloudError);
      toast(cloudError.message, { tone: 'error' });
    } finally {
      setReconnecting(false);
    }
  };

  if (status === 'ready' && (!source || !providerId)) {
    return (
      <div className="cloud-page">
        <EmptyState
          icon={<Cloud size={26} />}
          title="No encontramos esta fuente"
          text="Puede que la hayas quitado de Fuentes o que el enlace esté incompleto. Vuelve a Fuentes para elegir una carpeta."
          actions={
            <Button variant="primary" icon={<ChevronLeft size={16} />} onClick={() => navigate(ROUTES.sources)}>
              Volver a Fuentes
            </Button>
          }
        />
      </div>
    );
  }

  if (!source || !providerId) {
    return (
      <div className="cloud-page">
        <div className="opds-loading" role="status">
          <LoaderCircle size={22} className="opds-spin" aria-hidden="true" />
          <span>Abriendo la carpeta…</span>
        </div>
      </div>
    );
  }

  const provider = cloudProviderOf(source);
  const providerName = providerId === 'googleDrive' ? 'Google Drive' : 'Box';
  const ProviderIcon = providerId === 'googleDrive' ? Cloud : BoxIcon;
  const folders = items.filter((item) => item.isFolder);
  const files = items.filter((item) => !item.isFolder);
  const reconnectable = error && (error.code === 'expired' || error.code === 'auth-required');
  const editUrl = `${ROUTES.sources}?change=${encodeURIComponent(source.id)}`;

  return (
    <div className="cloud-page" data-cloud-browser={providerId}>
      <nav className="opds-crumbs" aria-label="Migas de pan">
        <Link to={ROUTES.sources} className="opds-crumbs__back">
          <ChevronLeft size={16} aria-hidden="true" />
          Fuentes
        </Link>
        {(stack ?? []).map((crumb, index) => {
          const isLast = index === (stack?.length ?? 0) - 1;
          return (
            <Fragment key={`${crumb.id}-${index}`}>
              <span className="opds-crumbs__sep" aria-hidden="true">
                /
              </span>
              <button
                type="button"
                className={cn('opds-crumbs__item', isLast && 'is-current')}
                onClick={() => goTo(index)}
                disabled={isLast}
                aria-current={isLast ? 'page' : undefined}
              >
                {crumb.name}
              </button>
            </Fragment>
          );
        })}
      </nav>

      <PageHeader
        eyebrow={`${providerName} · Carpeta`}
        title={source.displayName}
        subtitle={
          <span className="opds-page__subtitle">
            <span>
              {source.accountLabel ? `Cuenta: ${source.accountLabel}` : 'Cuenta conectada'} · {providerName}
            </span>
            <StatusPill tone={SOURCE_STATUS_TONE[source.status]}>{SOURCE_STATUS_LABELS[source.status]}</StatusPill>
          </span>
        }
        actions={
          <>
            <Button variant="ghost" icon={<RefreshCw size={16} />} loading={checking} onClick={() => void handleCheck()}>
              Comprobar
            </Button>
            <Button variant="secondary" icon={<FolderSync size={16} />} onClick={() => navigate(editUrl)}>
              Cambiar carpeta
            </Button>
          </>
        }
      />

      {error && (
        <div className="cloud-browser__error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div className="cloud-browser__error-text">
            <p className="cloud-browser__error-title">{reconnectable ? 'La sesión de la nube ha caducado' : 'No se pudo leer la carpeta'}</p>
            <p>{error.message}</p>
          </div>
          <div className="cloud-browser__error-actions">
            {reconnectable ? (
              <Button variant="primary" icon={<RefreshCw size={16} />} loading={reconnecting} onClick={() => void handleReconnect()}>
                Reconectar
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => setReloadToken((value) => value + 1)}>
                Reintentar
              </Button>
            )}
            {error.code === 'vault-locked' && (
              <Button variant="secondary" onClick={() => navigate(ROUTES.settingsSection('nube'))}>
                Ir a Ajustes › Nube
              </Button>
            )}
          </div>
        </div>
      )}

      {loading && (
        <div className="opds-loading" role="status">
          <LoaderCircle size={22} className="opds-spin" aria-hidden="true" />
          <span>Leyendo la carpeta de {providerName}…</span>
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <EmptyState
          icon={<FolderOpen size={26} />}
          title="Esta carpeta está vacía"
          text="No hay archivos ni subcarpetas aquí. Puedes cambiar de carpeta desde Fuentes o subir un nivel."
        />
      )}

      {!loading && items.length > 0 && (
        <div className="cloud-items">
          {folders.length > 0 && (
            <ul className="cloud-folder-rows" aria-label="Subcarpetas">
              {folders.map((folder) => (
                <li key={folder.id}>
                  <button type="button" className="cloud-folder-row" onClick={() => enterFolder(folder)}>
                    <span className="cloud-folder-row__icon" aria-hidden="true">
                      <Folder size={19} />
                    </span>
                    <span className="cloud-folder-row__name">{folder.name}</span>
                    <ChevronRight size={17} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {files.length > 0 && (
            <ul className="cloud-file-list" aria-label="Archivos">
              {files.map((file) => {
                const state = downloads[file.id];
                const supported = Boolean(file.format) && !file.nativeDocument;
                const total = state?.total ?? file.size ?? null;
                return (
                  <li key={file.id} className="cloud-file" data-file-id={file.id}>
                    <div className="cloud-file__main">
                      <span className="cloud-file__icon" aria-hidden="true">
                        {file.format === 'epub' || file.format === 'pdf' ? <BookOpen size={19} /> : <FileText size={19} />}
                      </span>
                      <div className="cloud-file__text">
                        <p className="cloud-file__name">{file.name}</p>
                        <p className="cloud-file__meta">
                          {fileKindLabel(file)}
                          {file.size !== undefined ? ` · ${formatBytes(file.size)}` : ''}
                          {file.modifiedAt ? ` · ${formatDate(file.modifiedAt)}` : ''}
                        </p>
                      </div>
                    </div>

                    {!supported ? (
                      <p className="cloud-file__unsupported">
                        {file.nativeDocument
                          ? 'Documento nativo de Google: no se puede descargar como libro. Expórtalo a EPUB o PDF.'
                          : 'Formato no admitido por Pliego (EPUB, PDF, TXT, MD, FB2, CBZ, CBR, DOCX y RTF).'}
                      </p>
                    ) : !state ? (
                      <Button variant="primary" size="sm" icon={<Download size={15} />} onClick={() => void handleImport(file)}>
                        Añadir a la biblioteca
                      </Button>
                    ) : state.status === 'downloading' ? (
                      <div className="cloud-download" role="status">
                        <div
                          className="cloud-download__bar"
                          role="progressbar"
                          aria-label={`Descargando ${file.name}`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={state.progress ?? 0}
                        >
                          <span
                            className={cn('cloud-download__fill', state.progress === undefined && 'cloud-download__fill--indeterminate')}
                            style={state.progress !== undefined ? { width: `${state.progress}%` } : undefined}
                          />
                        </div>
                        <p className="cloud-download__text">
                          Descargando de {providerName}
                          {state.progress !== undefined ? ` · ${state.progress} %` : '…'}
                          {state.loaded !== undefined && total ? ` · ${formatBytes(state.loaded)} de ${formatBytes(total)}` : ''}
                        </p>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => controllers.current.get(file.id)?.abort()}
                        >
                          Cancelar
                        </Button>
                      </div>
                    ) : state.status === 'done' ? (
                      <div className="cloud-download cloud-download--done" role="status">
                        <p className="cloud-download__text">{state.message ?? 'Añadido a tu biblioteca.'}</p>
                        <div className="cloud-download__actions">
                          {state.bookId && (
                            <Button variant="primary" size="sm" icon={<BookOpen size={15} />} onClick={() => navigate(ROUTES.reader(state.bookId as string))}>
                              Leer
                            </Button>
                          )}
                          {state.bookId && (
                            <Button variant="secondary" size="sm" onClick={() => navigate(ROUTES.book(state.bookId as string))}>
                              Ver ficha
                            </Button>
                          )}
                        </div>
                      </div>
                    ) : state.status === 'duplicate' ? (
                      <div className="cloud-download cloud-download--duplicate" role="status">
                        <p className="cloud-download__text">{state.message ?? 'Este libro ya está en tu biblioteca.'}</p>
                      </div>
                    ) : (
                      <div className="cloud-download cloud-download--error" role="alert">
                        <p className="cloud-download__text cloud-download__text--error">{state.message ?? 'No se pudo descargar el archivo.'}</p>
                        <Button variant="secondary" size="sm" onClick={() => void handleImport(file)}>
                          Reintentar
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {nextPageToken && !loading && !error && (
        <div className="opds-more">
          <Button variant="secondary" loading={moreLoading} onClick={() => void handleMore()}>
            Más archivos
          </Button>
        </div>
      )}

      {provider && (
        <p className="cloud-page__source">
          <ProviderIcon size={14} aria-hidden="true" /> Carpeta de {providerName} ·{' '}
          {source.folderId ? (
            <code className="code-inline">{source.folderId}</code>
          ) : (
            <code className="code-inline">{defaultCloudFolderId(providerId)}</code>
          )}
        </p>
      )}
    </div>
  );
}
