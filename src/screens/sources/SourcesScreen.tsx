import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BookOpen,
  Box,
  Check,
  Cloud,
  Globe,
  HardDrive,
  LockOpen,
  Pencil,
  PlugZap,
  RefreshCw,
  Server,
  Share2,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { Badge, StatusPill } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { PageHeader, SectionHeader } from '@/components/layout/PageHeader';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { useLibrary } from '@/library/LibraryContext';
import { ROUTES } from '@/navigation/routes';
import { SOURCE_PROVIDERS_INFO } from '@/services/sources/sourceRegistry';
import {
  checkOpdsSource,
  createOpdsSource,
  deleteOpdsSource,
  describeSourceAuth,
  isOpdsProvider,
  normalizeSourceUrl,
  toOpdsError,
  updateOpdsSource,
  type OpdsSourcePatch,
} from '@/services/sources/opdsSources';
import {
  checkCloudSource,
  cloudProviderLabel,
  completeBoxWebConnectAndSave,
  connectCloudProvider,
  disconnectCloudProvider,
  getCloudProviderStatus,
  isCloudProvider,
  openCloudPermissionsPage,
  removeCloudSource,
} from '@/services/sources/cloudSources';
import {
  clearPendingBoxCallback,
  getPendingBoxCallback,
  toCloudError,
  type BoxCallbackParams,
  type CloudConnectionStatus,
  type CloudProviderId,
} from '@/cloud';
import { secretVault } from '@/services/security/secretVault';
import { describeVaultError } from '@/screens/settings/openrouter/useOpenRouterVault';
import { SOURCE_STATUS_LABELS, type LibrarySource, type SourceProvider, type SourceStatus } from '@/models';
import { formatRelativeDate } from '@/utils/format';
import { cn } from '@/utils/cn';
import { CloudProviderCard } from './CloudProviderCard';
import { CloudFolderDialog } from './CloudFolderDialog';

const PROVIDER_ICONS: Record<SourceProvider, LucideIcon> = {
  local: HardDrive,
  googleDrive: Cloud,
  box: Box,
  opds: Globe,
  calibre: Server,
};

const STATUS_TONE: Record<SourceStatus, 'success' | 'neutral' | 'warning' | 'danger'> = {
  connected: 'success',
  syncing: 'warning',
  error: 'danger',
  disconnected: 'neutral',
  unchecked: 'neutral',
};

const PROVIDER_KIND_LABEL: Record<'opds' | 'calibre', string> = {
  opds: 'Catálogo OPDS',
  calibre: 'Servidor Calibre',
};

const CLOUD_PROVIDER_IDS: CloudProviderId[] = ['googleDrive', 'box'];

function providerIcon(provider: SourceProvider) {
  const Icon = PROVIDER_ICONS[provider];
  return <Icon size={22} strokeWidth={1.7} aria-hidden="true" />;
}

interface SourceFormValues {
  name: string;
  url: string;
  username: string;
  password: string;
  clearPassword: boolean;
}

interface SourceFormDialogProps {
  open: boolean;
  provider: 'opds' | 'calibre';
  editing: LibrarySource | null;
  busy: boolean;
  error: string | null;
  onSubmit: (values: SourceFormValues) => void;
  onBack?: () => void;
  onClose: () => void;
}

/** Formulario común para añadir o editar un catálogo OPDS o un servidor Calibre. */
function SourceFormDialog({ open, provider, editing, busy, error, onSubmit, onBack, onClose }: SourceFormDialogProps) {
  const formId = useId();
  const [values, setValues] = useState<SourceFormValues>({
    name: '',
    url: '',
    username: '',
    password: '',
    clearPassword: false,
  });

  useEffect(() => {
    if (!open) return;
    setValues({
      name: editing?.displayName ?? '',
      url: editing?.rootUrl ?? '',
      username: editing?.accountLabel ?? '',
      password: '',
      clearPassword: false,
    });
  }, [open, editing]);

  const isCalibre = provider === 'calibre';
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit(values);
  };

  return (
    <Dialog
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={editing ? 'Editar fuente' : isCalibre ? 'Añadir servidor Calibre' : 'Añadir catálogo OPDS'}
      description={
        isCalibre
          ? 'Calibre-Web y Calibre Content Server publican su catálogo en /opds. Se comprueba la dirección antes de guardarla.'
          : 'OPDS 1.2 (Atom/XML) u OPDS 2.0 (JSON). Se comprueba que la dirección responde como catálogo antes de guardarla.'
      }
      icon={isCalibre ? <Server size={20} /> : <Globe size={20} />}
      size="md"
      footer={
        <>
          {onBack && (
            <Button variant="ghost" disabled={busy} onClick={onBack}>
              Volver
            </Button>
          )}
          <Button onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button variant="primary" type="submit" form={formId} loading={busy}>
            {editing ? 'Guardar cambios' : 'Añadir fuente'}
          </Button>
        </>
      }
    >
      <form id={formId} className="source-form" noValidate onSubmit={handleSubmit}>
        <div className="field">
          <label className="field__label" htmlFor={`${formId}-name`}>
            Nombre <span className="field__optional">(opcional)</span>
          </label>
          <input
            id={`${formId}-name`}
            name="name"
            className="input"
            type="text"
            autoComplete="off"
            placeholder="Mi biblioteca"
            value={values.name}
            disabled={busy}
            onChange={(event) => setValues((current) => ({ ...current, name: event.target.value }))}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={`${formId}-url`}>
            Dirección del catálogo
          </label>
          <input
            id={`${formId}-url`}
            name="url"
            className="input"
            type="url"
            inputMode="url"
            autoComplete="url"
            spellCheck={false}
            placeholder={isCalibre ? 'https://mi-calibre:8081/opds' : 'https://www.gutenberg.org/ebooks.opds/'}
            value={values.url}
            disabled={busy}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? `${formId}-error` : undefined}
            onChange={(event) => setValues((current) => ({ ...current, url: event.target.value }))}
          />
          <p className="field__hint">
            {isCalibre
              ? 'Si escribes solo el servidor (https://mi-calibre:8081), se usa su ruta /opds.'
              : 'Copia la dirección del catálogo tal como la publica la biblioteca o la tienda. Si alguien te ha compartido una biblioteca de Pliego, pega el enlace de su catálogo (termina en /opds/catalog.xml) o abre su enlace de «Abrir en Pliego».'}
          </p>
        </div>
        <div className="source-form__auth">
          <div className="field">
            <label className="field__label" htmlFor={`${formId}-username`}>
              Usuario <span className="field__optional">(opcional)</span>
            </label>
            <input
              id={`${formId}-username`}
              name="username"
              className="input"
              type="text"
              autoComplete="username"
              placeholder="Sin usuario"
              value={values.username}
              disabled={busy}
              onChange={(event) => setValues((current) => ({ ...current, username: event.target.value }))}
            />
          </div>
          <div className="field">
            <label className="field__label" htmlFor={`${formId}-password`}>
              Contraseña <span className="field__optional">(opcional)</span>
            </label>
            <input
              id={`${formId}-password`}
              name="password"
              className="input"
              type="password"
              autoComplete="current-password"
              placeholder={editing?.hasPassword ? 'Dejar en blanco para no cambiarla' : 'Sin contraseña'}
              value={values.password}
              disabled={busy || values.clearPassword}
              onChange={(event) => setValues((current) => ({ ...current, password: event.target.value }))}
            />
          </div>
        </div>
        {editing?.hasPassword && (
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={values.clearPassword}
              disabled={busy}
              onChange={(event) => setValues((current) => ({ ...current, clearPassword: event.target.checked }))}
            />
            <span>Quitar la contraseña guardada</span>
          </label>
        )}
        <p className="field__hint">
          La contraseña nunca se guarda en claro: se cifra en este dispositivo si la bóveda está desbloqueada y, si no, solo vive en
          memoria hasta cerrar la app.
        </p>
        {error && (
          <p className="field__error" id={`${formId}-error`} role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

interface FolderDialogState {
  provider: CloudProviderId;
  mode: 'add' | 'change';
  source: LibrarySource | null;
}

export function SourcesScreen() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { status, error, books, sources, reload } = useLibrary();
  const [searchParams, setSearchParams] = useSearchParams();
  const [addOpen, setAddOpen] = useState(false);
  const [addProvider, setAddProvider] = useState<'opds' | 'calibre' | null>(null);
  const [editing, setEditing] = useState<LibrarySource | null>(null);
  const [deleting, setDeleting] = useState<LibrarySource | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  // Nube (Google Drive y Box)
  const [statuses, setStatuses] = useState<Record<CloudProviderId, CloudConnectionStatus | null>>({ googleDrive: null, box: null });
  const [cloudBusy, setCloudBusy] = useState<CloudProviderId | null>(null);
  const [disconnectingCloud, setDisconnectingCloud] = useState<CloudProviderId | null>(null);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [folderDialog, setFolderDialog] = useState<FolderDialogState | null>(null);
  const [boxCallback, setBoxCallback] = useState<BoxCallbackParams | null>(() => getPendingBoxCallback());
  const [boxBusy, setBoxBusy] = useState(false);
  const [boxError, setBoxError] = useState<string | null>(null);
  const [boxErrorCode, setBoxErrorCode] = useState<string | null>(null);
  const [boxUnlockPassword, setBoxUnlockPassword] = useState('');

  const localSource = useMemo(() => sources.find((source) => source.provider === 'local') ?? sources[0], [sources]);
  const catalogSources = useMemo(() => sources.filter((source) => isOpdsProvider(source.provider)), [sources]);
  const cloudSources = useMemo(() => sources.filter((source) => isCloudProvider(source.provider)), [sources]);
  const activeCount = 1 + catalogSources.length + cloudSources.length;
  const demoCount = useMemo(() => books.filter((book) => book.isDemo).length, [books]);
  const booksBySource = useMemo(() => {
    const counts = new Map<string, number>();
    for (const book of books) {
      const key = book.sourceId ?? 'local';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [books]);

  const refreshCloudStatuses = useCallback(async () => {
    try {
      const [google, box] = await Promise.all([getCloudProviderStatus('googleDrive'), getCloudProviderStatus('box')]);
      setStatuses({ googleDrive: google, box });
    } catch {
      setStatuses({ googleDrive: null, box: null });
    }
  }, []);

  // Al entrar se refresca el estado real de las fuentes (por si se comprobaron al navegar).
  useEffect(() => {
    void reload().catch(() => undefined);
  }, [reload]);

  useEffect(() => {
    void refreshCloudStatuses();
  }, [refreshCloudStatuses, sources]);

  // «Editar fuente» desde el navegador OPDS: /sources?edit=<id>
  const editParam = searchParams.get('edit');
  useEffect(() => {
    if (!editParam) return;
    const target = sources.find((source) => source.id === editParam && isOpdsProvider(source.provider));
    if (target) {
      setAddOpen(false);
      setAddProvider(null);
      setEditing(target);
      setFormError(null);
    }
    setSearchParams({}, { replace: true });
  }, [editParam, sources, setSearchParams]);

  // «Cambiar carpeta» desde el navegador de una carpeta: /sources?change=<id>
  const changeParam = searchParams.get('change');
  useEffect(() => {
    if (!changeParam) return;
    const target = sources.find((source) => source.id === changeParam && isCloudProvider(source.provider));
    if (target && isCloudProvider(target.provider)) {
      setFolderDialog({ provider: target.provider, mode: 'change', source: target });
    }
    setSearchParams({}, { replace: true });
  }, [changeParam, sources, setSearchParams]);

  const handleRefresh = async () => {
    setSyncing(true);
    try {
      await reload();
      await refreshCloudStatuses();
      toast('Fuentes actualizadas.');
    } catch {
      toast('No se pudo actualizar la biblioteca local.', { tone: 'error' });
    } finally {
      setSyncing(false);
    }
  };

  const openAdd = () => {
    setAddProvider(null);
    setFormError(null);
    setAddOpen(true);
  };

  const chooseProvider = (provider: 'opds' | 'calibre') => {
    setFormError(null);
    setAddProvider(provider);
  };

  const handleCreate = async (values: SourceFormValues) => {
    if (!addProvider) return;
    setFormBusy(true);
    setFormError(null);
    try {
      normalizeSourceUrl(addProvider, values.url);
      const source = await createOpdsSource({
        provider: addProvider,
        url: values.url,
        name: values.name,
        username: values.username,
        password: values.password,
      });
      await reload();
      toast(`Fuente «${source.displayName}» añadida.`);
      setAddOpen(false);
      setAddProvider(null);
    } catch (caught) {
      setFormError(toOpdsError(caught).message);
    } finally {
      setFormBusy(false);
    }
  };

  const handleUpdate = async (values: SourceFormValues) => {
    if (!editing) return;
    setFormBusy(true);
    setFormError(null);
    try {
      const patch: OpdsSourcePatch = {
        name: values.name,
        url: values.url,
        username: values.username,
        clearPassword: values.clearPassword,
      };
      if (values.password) patch.password = values.password;
      const updated = await updateOpdsSource(editing, patch);
      await reload();
      toast(`Fuente «${updated.displayName}» actualizada.`);
      setEditing(null);
    } catch (caught) {
      setFormError(toOpdsError(caught).message);
    } finally {
      setFormBusy(false);
    }
  };

  const handleCheck = async (source: LibrarySource) => {
    setCheckingId(source.id);
    try {
      if (isCloudProvider(source.provider)) {
        await checkCloudSource(source);
        toast(`«${source.displayName}» responde: la carpeta es accesible.`);
        await reload();
        await refreshCloudStatuses();
      } else {
        const feed = await checkOpdsSource(source);
        toast(`«${source.displayName}» responde: ${feed.title}.`);
        await reload();
      }
    } catch (caught) {
      toast(isCloudProvider(source.provider) ? toCloudError(caught, source.provider as CloudProviderId).message : toOpdsError(caught).message, {
        tone: 'error',
      });
      await reload().catch(() => undefined);
      await refreshCloudStatuses();
    } finally {
      setCheckingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      if (isCloudProvider(deleting.provider)) {
        await removeCloudSource(deleting.id);
        toast(`Carpeta «${deleting.displayName}» quitada de Fuentes. Los libros importados siguen en tu biblioteca.`);
      } else {
        await deleteOpdsSource(deleting.id);
        toast(`Fuente «${deleting.displayName}» eliminada. Los libros descargados siguen en tu biblioteca.`);
      }
      setDeleting(null);
      await reload();
      await refreshCloudStatuses();
    } catch {
      toast('No se pudo eliminar la fuente.', { tone: 'error' });
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleCloudConnect = async (providerId: CloudProviderId) => {
    setCloudBusy(providerId);
    try {
      const label = await connectCloudProvider(providerId);
      toast(`Cuenta conectada: ${label}.`, { tone: 'success' });
      await reload().catch(() => undefined);
      await refreshCloudStatuses();
    } catch (caught) {
      toast(toCloudError(caught, providerId).message, { tone: 'error' });
      await refreshCloudStatuses();
    } finally {
      setCloudBusy(null);
    }
  };

  const handleCloudDisconnect = async () => {
    if (!disconnectingCloud) return;
    setDisconnectBusy(true);
    try {
      await disconnectCloudProvider(disconnectingCloud);
      toast('Cuenta desconectada. Los tokens se borraron de este dispositivo.', { tone: 'success' });
      setDisconnectingCloud(null);
      await reload().catch(() => undefined);
      await refreshCloudStatuses();
    } catch (caught) {
      toast(toCloudError(caught, disconnectingCloud).message, { tone: 'error' });
    } finally {
      setDisconnectBusy(false);
    }
  };

  const handleCloudRevoke = (providerId: CloudProviderId) => {
    const url = openCloudPermissionsPage(providerId);
    toast(`Se abrió la página de permisos (${url}) en una pestaña nueva. Revoca allí el acceso de Pliego si quieres.`);
  };

  const handleFolderDone = async (saved: LibrarySource, mode: 'add' | 'change') => {
    setFolderDialog(null);
    await reload().catch(() => undefined);
    await refreshCloudStatuses();
    toast(mode === 'add' ? `Carpeta «${saved.displayName}» añadida a tus fuentes.` : `Carpeta cambiada a «${saved.displayName}».`, {
      tone: 'success',
    });
  };

  const completeBox = async (callback: BoxCallbackParams) => {
    setBoxBusy(true);
    setBoxError(null);
    setBoxErrorCode(null);
    try {
      const label = await completeBoxWebConnectAndSave(callback);
      toast(`Cuenta de Box conectada: ${label}.`, { tone: 'success' });
      clearPendingBoxCallback();
      setBoxCallback(null);
      setBoxUnlockPassword('');
      await reload().catch(() => undefined);
      await refreshCloudStatuses();
    } catch (caught) {
      const cloudError = toCloudError(caught, 'box');
      setBoxError(cloudError.message);
      setBoxErrorCode(cloudError.code);
      // Si se acaba de desbloquear la bóveda en el diálogo, las tarjetas de
      // Fuentes tienen que reflejar el estado real (sin conectar / conectada).
      await refreshCloudStatuses().catch(() => undefined);
    } finally {
      setBoxBusy(false);
    }
  };

  const handleBoxUnlock = async () => {
    if (!boxCallback) return;
    if (!boxUnlockPassword) {
      setBoxError('Escribe tu contraseña de desbloqueo de la bóveda.');
      return;
    }
    try {
      await secretVault.unlock(boxUnlockPassword);
      setBoxUnlockPassword('');
      await completeBox(boxCallback);
    } catch (caught) {
      setBoxError(describeVaultError(caught));
    }
  };

  const closeBoxDialog = () => {
    clearPendingBoxCallback();
    setBoxCallback(null);
    setBoxError(null);
    setBoxErrorCode(null);
    setBoxUnlockPassword('');
  };

  if (status === 'error') {
    return <ErrorState title="No se pudieron cargar las fuentes" text={error ?? undefined} onRetry={() => void reload()} />;
  }

  const bookCount = books.length;
  const cloudNeedsVault = boxErrorCode === 'vault-locked';

  return (
    <div className="sources-page">
      <PageHeader
        eyebrow="Conectores"
        title="Fuentes"
        subtitle="De dónde vienen tus libros. La biblioteca local guarda lo que descargas; los catálogos OPDS, los servidores Calibre y tus carpetas de Google Drive o Box se añaden de verdad y se comprueban."
        actions={
          <>
            <Button variant="secondary" icon={<Share2 size={17} />} onClick={() => navigate(ROUTES.sharedLibrary)}>
              Compartir biblioteca
            </Button>
            <Button variant="primary" icon={<PlugZap size={17} />} onClick={openAdd}>
              Añadir nueva fuente
            </Button>
          </>
        }
      />

      <section aria-labelledby="active-sources-title">
        <SectionHeader title="Fuentes activas" count={activeCount} id="active-sources-title" />
        <div className="source-grid source-grid--single">
          <article className="source-card source-card--active">
            <div className="source-card__icon">{providerIcon('local')}</div>
            <div className="source-card__main">
              <div className="source-card__head">
                <div>
                  <h3 className="source-card__name">{SOURCE_PROVIDERS_INFO.local.name}</h3>
                  <p className="source-card__tagline">{SOURCE_PROVIDERS_INFO.local.tagline}</p>
                </div>
                <StatusPill tone="success">Conectada</StatusPill>
              </div>
              <p className="source-card__desc">{SOURCE_PROVIDERS_INFO.local.description}</p>

              <dl className="source-stats">
                <div>
                  <dt>Libros</dt>
                  <dd>{bookCount}</dd>
                </div>
                <div>
                  <dt>De demostración</dt>
                  <dd>{demoCount}</dd>
                </div>
                <div>
                  <dt>Última actualización</dt>
                  <dd>{localSource?.lastSyncAt ? formatRelativeDate(localSource.lastSyncAt) : 'Al abrir la app'}</dd>
                </div>
                <div>
                  <dt>Ubicación</dt>
                  <dd>IndexedDB · este dispositivo</dd>
                </div>
              </dl>

              <ul className="capability-list" aria-label="Capacidades de la biblioteca local">
                {SOURCE_PROVIDERS_INFO.local.capabilities.map((item) => (
                  <li key={item}>
                    <Check size={14} strokeWidth={2.4} aria-hidden="true" />
                    {item}
                  </li>
                ))}
              </ul>

              <div className="source-card__actions">
                <Button variant="secondary" onClick={() => navigate(ROUTES.library)}>
                  Ver libros
                </Button>
                <Button
                  variant="ghost"
                  icon={<RefreshCw size={16} className={cn(syncing && 'spin')} />}
                  loading={syncing}
                  onClick={() => void handleRefresh()}
                >
                  Actualizar
                </Button>
              </div>
            </div>
          </article>

          {catalogSources.map((source) => (
            <article
              key={source.id}
              className={cn('source-card', 'source-card--active', source.status === 'error' && 'source-card--error')}
              data-source-id={source.id}
            >
              <div className="source-card__icon">{providerIcon(source.provider)}</div>
              <div className="source-card__main">
                <div className="source-card__head">
                  <div>
                    <h3 className="source-card__name">{source.displayName}</h3>
                    <p className="source-card__tagline">
                      {PROVIDER_KIND_LABEL[source.provider === 'calibre' ? 'calibre' : 'opds']}
                      {source.catalogVersion ? ` · OPDS ${source.catalogVersion}` : ''}
                    </p>
                  </div>
                  <StatusPill tone={STATUS_TONE[source.status]}>{SOURCE_STATUS_LABELS[source.status]}</StatusPill>
                </div>
                <p className="source-card__desc">
                  {source.catalogTitle ? `Catálogo «${source.catalogTitle}»` : 'Catálogo OPDS'}
                </p>
                <p className="source-card__url">{source.rootUrl}</p>
                {source.status === 'error' && source.errorMessage && (
                  <p className="source-card__error" role="alert">
                    <TriangleAlert size={15} aria-hidden="true" />
                    <span>{source.errorMessage}</span>
                  </p>
                )}
                <dl className="source-stats">
                  <div>
                    <dt>Protocolo</dt>
                    <dd>{source.catalogVersion ? `OPDS ${source.catalogVersion}` : 'Sin comprobar'}</dd>
                  </div>
                  <div>
                    <dt>Autenticación</dt>
                    <dd>{describeSourceAuth(source)}</dd>
                  </div>
                  <div>
                    <dt>Última comprobación</dt>
                    <dd>{source.lastCheckedAt ? formatRelativeDate(source.lastCheckedAt) : 'Nunca'}</dd>
                  </div>
                  <div>
                    <dt>Libros descargados</dt>
                    <dd>{booksBySource.get(source.id) ?? 0}</dd>
                  </div>
                </dl>
                <div className="source-card__actions">
                  <Button
                    variant="primary"
                    icon={<BookOpen size={16} />}
                    onClick={() => navigate(ROUTES.sourceBrowser(source.id))}
                  >
                    Explorar catálogo
                  </Button>
                  <Button
                    variant="secondary"
                    icon={<RefreshCw size={16} className={cn(checkingId === source.id && 'spin')} />}
                    loading={checkingId === source.id}
                    onClick={() => void handleCheck(source)}
                  >
                    Comprobar
                  </Button>
                  <Button
                    variant="ghost"
                    icon={<Pencil size={16} />}
                    onClick={() => {
                      setFormError(null);
                      setEditing(source);
                    }}
                  >
                    Editar
                  </Button>
                  <Button variant="ghost" icon={<Trash2 size={16} />} onClick={() => setDeleting(source)}>
                    Eliminar
                  </Button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="cloud-sources-title">
        <SectionHeader title="Cuentas en la nube" count={CLOUD_PROVIDER_IDS.length} id="cloud-sources-title" />
        <p className="section-lead">
          Google Drive y Box se conectan con el inicio de sesión oficial (OAuth) usando tu propia aplicación gratuita: guarda tus
          credenciales cifradas en Ajustes › Nube y elige aquí la carpeta que quieras explorar. Si falta algo, la tarjeta lo dice y no se
          simula ninguna conexión.
        </p>
        <div className="source-grid">
          {CLOUD_PROVIDER_IDS.map((providerId) => (
            <CloudProviderCard
              key={providerId}
              provider={providerId}
              status={statuses[providerId]}
              sources={cloudSources.filter((source) => source.provider === providerId)}
              booksBySource={booksBySource}
              connecting={cloudBusy === providerId}
              checkingId={checkingId}
              onConfigure={() => navigate(ROUTES.settingsSection('nube'))}
              onConnect={() => void handleCloudConnect(providerId)}
              onDisconnect={() => setDisconnectingCloud(providerId)}
              onRevoke={() => handleCloudRevoke(providerId)}
              onAddFolder={() => setFolderDialog({ provider: providerId, mode: 'add', source: null })}
              onExplore={(source) => navigate(ROUTES.cloudBrowser(source.id))}
              onChangeFolder={(source) => setFolderDialog({ provider: providerId, mode: 'change', source })}
              onCheck={(source) => void handleCheck(source)}
              onRemove={(source) => setDeleting(source)}
            />
          ))}
        </div>
      </section>

      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Añadir nueva fuente"
        description="Elige qué tipo de fuente quieres añadir"
        icon={<PlugZap size={20} />}
        size="md"
        footer={
          <Button variant="primary" onClick={() => setAddOpen(false)}>
            Entendido
          </Button>
        }
      >
        <ul className="source-options">
          {CLOUD_PROVIDER_IDS.map((providerId) => {
            const cloudStatus = statuses[providerId];
            const connected = Boolean(cloudStatus?.connected && !cloudStatus.expired && !cloudStatus.vaultLocked);
            return (
              <li className="source-option" key={providerId}>
                <span className="source-option__icon">{providerIcon(providerId)}</span>
                <span className="source-option__text">
                  <span className="source-option__name">
                    {cloudProviderLabel(providerId)}
                    <Badge tone={connected ? 'success' : 'outline'}>{connected ? 'Conectada' : 'OAuth oficial'}</Badge>
                  </span>
                  <span className="source-option__desc">
                    {providerId === 'googleDrive'
                      ? 'Conecta tu cuenta de Google con tu propio Client ID y elige una carpeta de Drive para explorarla y descargar sus libros.'
                      : 'Conecta tu cuenta de Box con tu propia Custom App (OAuth 2.0 + PKCE) y elige una carpeta para explorarla y descargar sus libros.'}
                  </span>
                </span>
                {connected ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setAddOpen(false);
                      setFolderDialog({ provider: providerId, mode: 'add', source: null });
                    }}
                  >
                    Añadir carpeta
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setAddOpen(false);
                      navigate(ROUTES.settingsSection('nube'));
                    }}
                  >
                    Configurar
                  </Button>
                )}
              </li>
            );
          })}
          <li className="source-option">
            <span className="source-option__icon">{providerIcon('opds')}</span>
            <span className="source-option__text">
              <span className="source-option__name">
                Catálogo OPDS
                <Badge tone="success">Disponible</Badge>
              </span>
              <span className="source-option__desc">
                OPDS 1.2 (Atom/XML) u OPDS 2.0 (JSON): bibliotecas públicas, tiendas sin DRM o catálogos propios.
              </span>
            </span>
            <Button variant="secondary" size="sm" onClick={() => chooseProvider('opds')}>
              Añadir
            </Button>
          </li>
          <li className="source-option">
            <span className="source-option__icon">{providerIcon('calibre')}</span>
            <span className="source-option__text">
              <span className="source-option__name">
                Servidor Calibre
                <Badge tone="success">Disponible</Badge>
              </span>
              <span className="source-option__desc">
                Calibre-Web (/opds) o Calibre Content Server (/opds), con usuario y contraseña si lo protege.
              </span>
            </span>
            <Button variant="secondary" size="sm" onClick={() => chooseProvider('calibre')}>
              Añadir
            </Button>
          </li>
        </ul>
        <p className="source-options__note">
          La biblioteca local ya está activa y no necesita configuración. Google Drive y Box necesitan tu propia aplicación gratuita:
          guarda las credenciales cifradas en Ajustes › Nube y vuelve aquí para elegir la carpeta.
        </p>
      </Dialog>

      {addProvider && (
        <SourceFormDialog
          open={addOpen && addProvider !== null}
          provider={addProvider}
          editing={null}
          busy={formBusy}
          error={formError}
          onSubmit={(values) => void handleCreate(values)}
          onBack={() => {
            setFormError(null);
            setAddProvider(null);
          }}
          onClose={() => setAddOpen(false)}
        />
      )}

      {editing && (
        <SourceFormDialog
          open={editing !== null}
          provider={editing.provider === 'calibre' ? 'calibre' : 'opds'}
          editing={editing}
          busy={formBusy}
          error={formError}
          onSubmit={(values) => void handleUpdate(values)}
          onClose={() => setEditing(null)}
        />
      )}

      {folderDialog && (
        <CloudFolderDialog
          open={folderDialog !== null}
          provider={folderDialog.provider}
          mode={folderDialog.mode}
          source={folderDialog.source}
          onClose={() => setFolderDialog(null)}
          onDone={(saved, mode) => void handleFolderDone(saved, mode)}
          onReconnect={() => void handleCloudConnect(folderDialog.provider)}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title={
          deleting
            ? isCloudProvider(deleting.provider)
              ? `Quitar «${deleting.displayName}»`
              : `Eliminar «${deleting.displayName}»`
            : 'Eliminar fuente'
        }
        description={
          deleting && isCloudProvider(deleting.provider) ? (
            <p>
              Se quitará la carpeta de Fuentes. Los libros que ya importaste siguen en tu biblioteca local y se pueden leer como cualquier
              otro. La cuenta de {cloudProviderLabel(deleting.provider)} seguirá conectada.
            </p>
          ) : (
            <p>
              Se quitará la fuente y su contraseña guardada. Los libros que ya descargaste siguen en tu biblioteca local y se pueden leer
              como cualquier otro.
            </p>
          )
        }
        confirmLabel={deleting && isCloudProvider(deleting.provider) ? 'Quitar carpeta' : 'Eliminar fuente'}
        busy={deleteBusy}
        onConfirm={() => void handleDelete()}
        onClose={() => setDeleting(null)}
      />

      <ConfirmDialog
        open={disconnectingCloud !== null}
        title={`¿Desconectar ${disconnectingCloud ? cloudProviderLabel(disconnectingCloud) : 'la cuenta'}?`}
        description={
          <>
            <p>Se revocan los tokens y se borran de este dispositivo. Las carpetas añadidas siguen en Fuentes como «No conectada».</p>
            <p>Los libros que ya importaste siguen en tu biblioteca y se pueden leer como cualquier otro.</p>
          </>
        }
        confirmLabel="Desconectar"
        busy={disconnectBusy}
        onConfirm={() => void handleCloudDisconnect()}
        onClose={() => setDisconnectingCloud(null)}
      />

      <Dialog
        open={boxCallback !== null}
        onClose={boxBusy ? () => undefined : closeBoxDialog}
        title="Completar conexión con Box"
        description="Box ha devuelto el control a Pliego. Falta canjear el código de autorización para guardar el acceso cifrado."
        icon={<Box size={20} />}
        size="md"
        footer={
          <>
            <Button onClick={closeBoxDialog} disabled={boxBusy}>
              Cancelar
            </Button>
            {cloudNeedsVault ? (
              <Button variant="primary" icon={<LockOpen size={16} />} loading={boxBusy} onClick={() => void handleBoxUnlock()}>
                Desbloquear y completar
              </Button>
            ) : (
              <Button
                variant="primary"
                loading={boxBusy}
                onClick={() => {
                  if (boxCallback) void completeBox(boxCallback);
                }}
              >
                Completar conexión
              </Button>
            )}
          </>
        }
      >
        {cloudNeedsVault && (
          <div className="field">
            <label className="field__label" htmlFor="box-callback-vault-password">
              Contraseña de la bóveda
            </label>
            <input
              id="box-callback-vault-password"
              className="input"
              type="password"
              autoComplete="current-password"
              placeholder="Tu contraseña de desbloqueo"
              value={boxUnlockPassword}
              disabled={boxBusy}
              onChange={(event) => setBoxUnlockPassword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void handleBoxUnlock();
              }}
            />
            <p className="field__hint">
              El verificador PKCE de esta autorización está cifrado en la bóveda. Desbloquéala para terminar la conexión; la contraseña no se
              guarda ni se envía a Box.
            </p>
          </div>
        )}
        {boxError && (
          <p className="cloud-notice cloud-notice--danger" role="alert">
            <TriangleAlert size={16} aria-hidden="true" />
            <span>{boxError}</span>
          </p>
        )}
      </Dialog>
    </div>
  );
}
