import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  BookOpen,
  Box,
  Check,
  Cloud,
  Globe,
  HardDrive,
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
import {
  SOURCE_PROVIDER_ORDER,
  SOURCE_PROVIDERS_INFO,
  type SourceProviderInfo,
} from '@/services/sources/sourceRegistry';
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
import { SOURCE_STATUS_LABELS, type LibrarySource, type SourceProvider, type SourceStatus } from '@/models';
import { formatRelativeDate } from '@/utils/format';
import { cn } from '@/utils/cn';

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
  const [statusInfo, setStatusInfo] = useState<SourceProviderInfo | null>(null);
  const [syncing, setSyncing] = useState(false);

  const localSource = useMemo(
    () => sources.find((source) => source.provider === 'local') ?? sources[0],
    [sources],
  );
  const catalogSources = useMemo(() => sources.filter((source) => isOpdsProvider(source.provider)), [sources]);
  const activeCount = 1 + catalogSources.length;
  const upcoming = useMemo(
    () =>
      SOURCE_PROVIDER_ORDER.filter((provider) => provider === 'googleDrive' || provider === 'box').map(
        (provider) => SOURCE_PROVIDERS_INFO[provider],
      ),
    [],
  );
  const demoCount = useMemo(() => books.filter((book) => book.isDemo).length, [books]);
  const booksBySource = useMemo(() => {
    const counts = new Map<string, number>();
    for (const book of books) {
      const key = book.sourceId ?? 'local';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [books]);

  // Al entrar se refresca el estado real de las fuentes (por si se comprobaron al navegar).
  useEffect(() => {
    void reload().catch(() => undefined);
  }, [reload]);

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

  const handleRefresh = async () => {
    setSyncing(true);
    try {
      await reload();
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
      const feed = await checkOpdsSource(source);
      toast(`«${source.displayName}» responde: ${feed.title}.`);
      await reload();
    } catch (caught) {
      toast(toOpdsError(caught).message, { tone: 'error' });
      await reload().catch(() => undefined);
    } finally {
      setCheckingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await deleteOpdsSource(deleting.id);
      toast(`Fuente «${deleting.displayName}» eliminada. Los libros descargados siguen en tu biblioteca.`);
      setDeleting(null);
      await reload();
    } catch {
      toast('No se pudo eliminar la fuente.', { tone: 'error' });
    } finally {
      setDeleteBusy(false);
    }
  };

  if (status === 'error') {
    return <ErrorState title="No se pudieron cargar las fuentes" text={error ?? undefined} onRetry={() => void reload()} />;
  }

  const bookCount = books.length;

  return (
    <div className="sources-page">
      <PageHeader
        eyebrow="Conectores"
        title="Fuentes"
        subtitle="De dónde vienen tus libros. La biblioteca local guarda lo que descargas; los catálogos OPDS y los servidores Calibre se añaden con su dirección y se comprueban de verdad."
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

      <section aria-labelledby="upcoming-sources-title">
        <SectionHeader title="Próximos conectores" count={upcoming.length} id="upcoming-sources-title" />
        <p className="section-lead">
          Google Drive y Box necesitan el inicio de sesión oficial (OAuth) de cada proveedor. Hasta que esté disponible, quedan
          pendientes de conectar con tu cuenta; la app no simula conexiones.
        </p>
        <div className="source-grid">
          {upcoming.map((info) => (
            <article key={info.provider} className="source-card source-card--upcoming">
              <div className="source-card__icon">{providerIcon(info.provider)}</div>
              <div className="source-card__main">
                <div className="source-card__head">
                  <div>
                    <h3 className="source-card__name">{info.name}</h3>
                    <p className="source-card__tagline">{info.tagline}</p>
                  </div>
                  <Badge tone="brass">Fase {info.phase}</Badge>
                </div>
                <p className="source-card__desc">{info.description}</p>
                <div className="source-card__status">
                  <StatusPill tone="neutral">Pendiente de conectar con tu cuenta</StatusPill>
                  <span className="source-card__status-note">OAuth oficial · sin credenciales guardadas</span>
                </div>
                <div className="source-card__actions">
                  <Button variant="ghost" onClick={() => setStatusInfo(info)}>
                    Ver estado
                  </Button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Añadir nueva fuente"
        description="Elige qué tipo de catálogo quieres añadir"
        icon={<PlugZap size={20} />}
        size="md"
        footer={
          <Button variant="primary" onClick={() => setAddOpen(false)}>
            Entendido
          </Button>
        }
      >
        <ul className="source-options">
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
          La biblioteca local ya está activa y no necesita configuración. Google Drive y Box necesitan el inicio de sesión oficial
          (OAuth) de cada proveedor y siguen pendientes de conectar con tu cuenta.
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

      <ConfirmDialog
        open={deleting !== null}
        title={deleting ? `Eliminar «${deleting.displayName}»` : 'Eliminar fuente'}
        description={
          <p>
            Se quitará la fuente y su contraseña guardada. Los libros que ya descargaste siguen en tu biblioteca local y se pueden
            leer como cualquier otro.
          </p>
        }
        confirmLabel="Eliminar fuente"
        busy={deleteBusy}
        onConfirm={() => void handleDelete()}
        onClose={() => setDeleting(null)}
      />

      <Dialog
        open={statusInfo !== null}
        onClose={() => setStatusInfo(null)}
        title={statusInfo ? `Estado de ${statusInfo.name}` : 'Estado de la fuente'}
        description={statusInfo ? `Fase ${statusInfo.phase} · Pendiente de conectar con tu cuenta` : undefined}
        icon={statusInfo ? providerIcon(statusInfo.provider) : undefined}
        size="sm"
        footer={<Button onClick={() => setStatusInfo(null)}>Cerrar</Button>}
      >
        {statusInfo && (
          <>
            <dl className="detail-list detail-list--compact">
              <div className="detail-list__row">
                <dt>Estado</dt>
                <dd>
                  <StatusPill tone="neutral">Pendiente de conectar con tu cuenta</StatusPill>
                </dd>
              </div>
              <div className="detail-list__row">
                <dt>Autenticación</dt>
                <dd>OAuth oficial del proveedor (aún no disponible en la app)</dd>
              </div>
              <div className="detail-list__row">
                <dt>Última sincronización</dt>
                <dd>Nunca</dd>
              </div>
              <div className="detail-list__row">
                <dt>Credenciales guardadas</dt>
                <dd>Ninguna</dd>
              </div>
            </dl>
            <p className="source-status__note">
              Cuando el conector tenga su inicio de sesión oficial podrás conectar tu cuenta y elegir una carpeta. Mientras tanto no
              se puede configurar ni sincronizar, y no se muestra ninguna conexión ficticia.
            </p>
          </>
        )}
      </Dialog>
    </div>
  );
}
