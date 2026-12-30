import { BookOpen, Box as BoxIcon, Cloud, ExternalLink, FolderPlus, FolderSync, Link2, RefreshCw, Settings2, Trash2, TriangleAlert, Unlink } from 'lucide-react';
import { StatusPill } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { SOURCE_STATUS_LABELS, type LibrarySource, type SourceStatus } from '@/models';
import type { CloudConnectionStatus, CloudProviderId } from '@/cloud';
import { formatRelativeDate } from '@/utils/format';
import { cn } from '@/utils/cn';
import { canCloudStatusConnect, isCloudStatusConnected, describeCloudStatus } from '@/screens/settings/cloud/cloudStatusCopy';

const SOURCE_STATUS_TONE: Record<SourceStatus, 'success' | 'neutral' | 'warning' | 'danger'> = {
  connected: 'success',
  syncing: 'warning',
  error: 'danger',
  disconnected: 'neutral',
  unchecked: 'neutral',
};

interface CloudProviderCardProps {
  provider: CloudProviderId;
  status: CloudConnectionStatus | null;
  sources: LibrarySource[];
  booksBySource: Map<string, number>;
  connecting: boolean;
  checkingId: string | null;
  onConfigure: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onRevoke: () => void;
  onAddFolder: () => void;
  onExplore: (source: LibrarySource) => void;
  onChangeFolder: (source: LibrarySource) => void;
  onCheck: (source: LibrarySource) => void;
  onRemove: (source: LibrarySource) => void;
}

/**
 * Tarjeta real de una cuenta en la nube (Google Drive o Box) en Fuentes:
 * estado de la cuenta, carpetas añadidas y acciones Conectar / Añadir carpeta /
 * Explorar / Cambiar carpeta / Desconectar / Revocar acceso.
 */
export function CloudProviderCard({
  provider,
  status,
  sources,
  booksBySource,
  connecting,
  checkingId,
  onConfigure,
  onConnect,
  onDisconnect,
  onRevoke,
  onAddFolder,
  onExplore,
  onChangeFolder,
  onCheck,
  onRemove,
}: CloudProviderCardProps) {
  const name = provider === 'googleDrive' ? 'Google Drive' : 'Box';
  const Icon = provider === 'googleDrive' ? Cloud : BoxIcon;
  const copy = describeCloudStatus(status, provider);
  const connected = isCloudStatusConnected(status);
  const canConnect = canCloudStatusConnect(status);
  const configured = Boolean(status?.configured);
  const unavailable = Boolean(status?.unavailable);
  const vaultBlocked = Boolean(status?.vaultLocked || status?.vaultUnavailable);
  const state = unavailable ? 'unavailable' : connected ? 'connected' : configured ? 'configured' : 'unconfigured';

  return (
    <article className="source-card source-card--cloud" data-cloud-provider={provider} data-cloud-state={state}>
      <div className="source-card__icon">
        <Icon size={22} strokeWidth={1.7} aria-hidden="true" />
      </div>
      <div className="source-card__main">
        <div className="source-card__head">
          <div>
            <h3 className="source-card__name">{name}</h3>
            <p className="source-card__tagline">Cuenta en la nube · OAuth oficial · solo lectura</p>
          </div>
          <StatusPill tone={copy.tone}>{copy.label}</StatusPill>
        </div>
        <p className="source-card__desc">{copy.detail}</p>

        {sources.length > 0 && (
          <ul className="cloud-folder-list" aria-label={`Carpetas de ${name}`}>
            {sources.map((source) => (
              <li key={source.id} className={cn('cloud-folder', source.status === 'error' && 'cloud-folder--error')} data-source-id={source.id}>
                <div className="cloud-folder__head">
                  <div className="cloud-folder__text">
                    <p className="cloud-folder__name">{source.displayName}</p>
                    <p className="cloud-folder__meta">
                      {source.accountLabel ? `${source.accountLabel} · ` : ''}
                      {booksBySource.get(source.id) ?? 0} {(booksBySource.get(source.id) ?? 0) === 1 ? 'libro importado' : 'libros importados'}
                      {source.lastCheckedAt ? ` · comprobada ${formatRelativeDate(source.lastCheckedAt)}` : ''}
                    </p>
                  </div>
                  <StatusPill tone={SOURCE_STATUS_TONE[source.status]}>{SOURCE_STATUS_LABELS[source.status]}</StatusPill>
                </div>
                {source.status === 'error' && source.errorMessage && (
                  <p className="source-card__error" role="alert">
                    <TriangleAlert size={15} aria-hidden="true" />
                    <span>{source.errorMessage}</span>
                  </p>
                )}
                <div className="cloud-folder__actions">
                  <Button
                    variant="primary"
                    size="sm"
                    icon={<BookOpen size={15} />}
                    disabled={!connected}
                    title={connected ? undefined : 'Conecta la cuenta para explorar la carpeta'}
                    onClick={() => onExplore(source)}
                  >
                    Explorar carpeta
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<FolderSync size={15} />}
                    disabled={!connected}
                    onClick={() => onChangeFolder(source)}
                  >
                    Cambiar carpeta
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<RefreshCw size={15} className={cn(checkingId === source.id && 'spin')} />}
                    loading={checkingId === source.id}
                    onClick={() => onCheck(source)}
                  >
                    Comprobar
                  </Button>
                  <Button variant="ghost" size="sm" icon={<Trash2 size={15} />} onClick={() => onRemove(source)}>
                    Quitar
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="source-card__actions">
          {!unavailable && !configured && !vaultBlocked && (
            <Button variant="secondary" icon={<Settings2 size={16} />} onClick={onConfigure}>
              Configurar en Ajustes › Nube
            </Button>
          )}
          {!unavailable && vaultBlocked && (
            <Button variant="secondary" icon={<Settings2 size={16} />} onClick={onConfigure}>
              Desbloquear en Ajustes › Nube
            </Button>
          )}
          {canConnect && (
            <Button
              variant={connected ? 'secondary' : 'primary'}
              icon={connected || status?.expired ? <RefreshCw size={16} /> : <Link2 size={16} />}
              loading={connecting}
              onClick={onConnect}
            >
              {connected || status?.expired ? 'Reconectar' : 'Conectar'}
            </Button>
          )}
          {connected && (
            <Button variant="primary" icon={<FolderPlus size={16} />} onClick={onAddFolder}>
              Añadir carpeta
            </Button>
          )}
          {connected && (
            <Button variant="ghost" icon={<Unlink size={16} />} onClick={onDisconnect}>
              Desconectar
            </Button>
          )}
          {configured && !vaultBlocked && !unavailable && (
            <Button variant="ghost" icon={<ExternalLink size={16} />} onClick={onRevoke}>
              Revocar acceso
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}
