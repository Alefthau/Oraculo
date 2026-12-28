import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  Check,
  Cloud,
  Globe,
  HardDrive,
  PlugZap,
  RefreshCw,
  Server,
  Settings2,
  Unplug,
  type LucideIcon,
} from 'lucide-react';
import { Badge, StatusPill } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { PageHeader, SectionHeader } from '@/components/layout/PageHeader';
import { PendingFeatureDialog } from '@/components/feedback/PendingFeatureDialog';
import { useLibrary } from '@/library/LibraryContext';
import { ROUTES } from '@/navigation/routes';
import {
  SOURCE_PROVIDER_ORDER,
  SOURCE_PROVIDERS_INFO,
  type SourceProviderInfo,
} from '@/services/sources/sourceRegistry';
import { SOURCE_STATUS_LABELS, type SourceProvider } from '@/models';
import type { FeatureId } from '@/translations';
import { formatRelativeDate } from '@/utils/format';
import { cn } from '@/utils/cn';

const PROVIDER_ICONS: Record<SourceProvider, LucideIcon> = {
  local: HardDrive,
  googleDrive: Cloud,
  box: Box,
  opds: Globe,
  calibre: Server,
};

const PROVIDER_FEATURES: Record<Exclude<SourceProvider, 'local'>, FeatureId> = {
  googleDrive: 'drive',
  box: 'box',
  opds: 'opds',
  calibre: 'calibre',
};

function providerIcon(provider: SourceProvider) {
  const Icon = PROVIDER_ICONS[provider];
  return <Icon size={22} strokeWidth={1.7} aria-hidden="true" />;
}

export function SourcesScreen() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { status, error, books, sources, reload } = useLibrary();
  const [addOpen, setAddOpen] = useState(false);
  const [pending, setPending] = useState<FeatureId | null>(null);
  const [statusInfo, setStatusInfo] = useState<SourceProviderInfo | null>(null);
  const [syncing, setSyncing] = useState(false);

  const localSource = useMemo(
    () => sources.find((source) => source.provider === 'local') ?? sources[0],
    [sources],
  );
  const upcoming = useMemo(
    () => SOURCE_PROVIDER_ORDER.filter((provider) => provider !== 'local').map((provider) => SOURCE_PROVIDERS_INFO[provider]),
    [],
  );
  const demoCount = useMemo(() => books.filter((book) => book.isDemo).length, [books]);

  const handleRefresh = async () => {
    setSyncing(true);
    try {
      await reload();
      toast('Biblioteca local actualizada.');
    } catch {
      toast('No se pudo actualizar la biblioteca local.', { tone: 'error' });
    } finally {
      setSyncing(false);
    }
  };

  const openFeature = (feature: FeatureId) => {
    setAddOpen(false);
    setStatusInfo(null);
    setPending(feature);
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
        subtitle="De dónde vienen tus libros. La biblioteca local ya funciona en este dispositivo; el resto de conectores se activa por fases."
        actions={
          <Button variant="primary" icon={<PlugZap size={17} />} onClick={() => setAddOpen(true)}>
            Añadir nueva fuente
          </Button>
        }
      />

      <section aria-labelledby="active-sources-title">
        <SectionHeader title="Fuentes activas" count={1} id="active-sources-title" />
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
              <Button variant="ghost" icon={<RefreshCw size={16} className={cn(syncing && 'spin')} />} loading={syncing} onClick={() => void handleRefresh()}>
                Actualizar
              </Button>
            </div>
          </div>
        </article>
      </section>

      <section aria-labelledby="upcoming-sources-title">
        <SectionHeader
          title="Próximos conectores"
          count={upcoming.length}
          id="upcoming-sources-title"
        />
        <p className="section-lead">
          Cada conector es independiente y se activa en su fase. Ninguno está conectado todavía y Pliego no simula conexiones.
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
                  <StatusPill tone="neutral">No conectada</StatusPill>
                  <span className="source-card__status-note">
                    {info.oauth ? 'OAuth oficial' : 'URL del catálogo'} · sin credenciales guardadas
                  </span>
                </div>
                <div className="source-card__actions">
                  <Button
                    variant="secondary"
                    icon={<PlugZap size={16} />}
                    phase={info.phase}
                    onClick={() => openFeature(PROVIDER_FEATURES[info.provider as Exclude<SourceProvider, 'local'>])}
                  >
                    Conectar
                  </Button>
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
        description="Elige de dónde quieres traer tus libros"
        icon={<PlugZap size={20} />}
        size="md"
        footer={
          <Button variant="primary" onClick={() => setAddOpen(false)}>
            Entendido
          </Button>
        }
      >
        <ul className="source-options">
          {upcoming.map((info) => (
            <li key={info.provider} className="source-option">
              <span className="source-option__icon">{providerIcon(info.provider)}</span>
              <span className="source-option__text">
                <span className="source-option__name">
                  {info.name}
                  <Badge tone="brass">Fase {info.phase}</Badge>
                </span>
                <span className="source-option__desc">{info.tagline}</span>
              </span>
              <Button
                variant="secondary"
                size="sm"
                phase={info.phase}
                onClick={() => openFeature(PROVIDER_FEATURES[info.provider as Exclude<SourceProvider, 'local'>])}
              >
                Conectar
              </Button>
            </li>
          ))}
        </ul>
        <p className="source-options__note">
          La biblioteca local ya está activa: no necesita configuración ni cuenta. Los catálogos OPDS y Calibre se añadirán en la
          Fase 9; Google Drive en la Fase 7 y Box en la Fase 8.
        </p>
      </Dialog>

      <Dialog
        open={statusInfo !== null}
        onClose={() => setStatusInfo(null)}
        title={statusInfo ? `Estado de ${statusInfo.name}` : 'Estado de la fuente'}
        description={statusInfo ? `Fase ${statusInfo.phase} · Próximamente` : undefined}
        icon={statusInfo ? providerIcon(statusInfo.provider) : undefined}
        size="sm"
        footer={
          statusInfo ? (
            <>
              <Button onClick={() => setStatusInfo(null)}>Cerrar</Button>
              <Button
                variant="primary"
                phase={statusInfo.phase}
                onClick={() => openFeature(PROVIDER_FEATURES[statusInfo.provider as Exclude<SourceProvider, 'local'>])}
              >
                Conectar
              </Button>
            </>
          ) : undefined
        }
      >
        {statusInfo && (
          <>
            <dl className="detail-list detail-list--compact">
              <div className="detail-list__row">
                <dt>Estado</dt>
                <dd>
                  <StatusPill tone="neutral">{SOURCE_STATUS_LABELS.disconnected}</StatusPill>
                </dd>
              </div>
              <div className="detail-list__row">
                <dt>Autenticación</dt>
                <dd>{statusInfo.oauth ? 'OAuth oficial del proveedor' : 'URL pública del catálogo'}</dd>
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
              Cuando el conector esté disponible podrás configurarlo, sincronizarlo y desconectarlo desde esta ficha:
            </p>
            <div className="source-status__disabled" aria-label="Acciones disponibles al conectar la fuente">
              <Button variant="secondary" size="sm" icon={<Settings2 size={15} />} disabled>
                Configurar
              </Button>
              <Button variant="secondary" size="sm" icon={<RefreshCw size={15} />} disabled>
                Sincronizar
              </Button>
              <Button variant="ghost" size="sm" icon={<Unplug size={15} />} disabled>
                Desconectar
              </Button>
            </div>
          </>
        )}
      </Dialog>

      <PendingFeatureDialog feature={pending} onClose={() => setPending(null)} />
    </div>
  );
}
