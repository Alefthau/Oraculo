import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Cloud, Lock, LockOpen, TriangleAlert } from 'lucide-react';
import { Badge, StatusPill } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { useLibrary } from '@/library/LibraryContext';
import { ROUTES } from '@/navigation/routes';
import { cloudCredentials } from '@/cloud/cloudCredentials';
import { toCloudError, type CloudConnectionStatus, type CloudProviderId } from '@/cloud';
import {
  connectCloudProvider,
  disconnectCloudProvider,
  getCloudProviderStatus,
  openCloudPermissionsPage,
} from '@/services/sources/cloudSources';
import { secretVault } from '@/services/security/secretVault';
import { SettingsBlock } from '../usePreferenceActions';
import { describeVaultError } from '../openrouter/useOpenRouterVault';
import { ProviderSetupCard, type CloudVaultUi } from '../cloud/ProviderSetupCard';

/**
 * Ajustes › Nube: credenciales propias de Google Drive y Box (cifradas en la
 * bóveda), estado real de cada conexión e instrucciones honestas para
 * conseguir las credenciales gratis. No hay servidor de Pliego.
 */
export function NubeSection() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { reload } = useLibrary();

  const [vaultUi, setVaultUi] = useState<CloudVaultUi>('loading');
  const [statuses, setStatuses] = useState<Record<CloudProviderId, CloudConnectionStatus | null>>({ googleDrive: null, box: null });
  const [connecting, setConnecting] = useState<CloudProviderId | null>(null);
  const [disconnecting, setDisconnecting] = useState<CloudProviderId | null>(null);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{ provider: CloudProviderId; message: string } | null>(null);

  const refreshAll = useCallback(async () => {
    if (!cloudCredentials.isAvailable()) {
      setVaultUi('unavailable');
      const [google, box] = await Promise.all([getCloudProviderStatus('googleDrive'), getCloudProviderStatus('box')]);
      setStatuses({ googleDrive: google, box: box });
      return;
    }
    const unlocked = cloudCredentials.isUnlocked();
    const stored = await cloudCredentials.hasAnyStored();
    setVaultUi(unlocked ? 'unlocked' : stored ? 'locked' : 'none');
    const [google, box] = await Promise.all([getCloudProviderStatus('googleDrive'), getCloudProviderStatus('box')]);
    setStatuses({ googleDrive: google, box: box });
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const handleUnlock = async () => {
    if (!unlockPassword) {
      setUnlockError('Escribe tu contraseña de desbloqueo.');
      return;
    }
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      await secretVault.unlock(unlockPassword);
      setUnlockPassword('');
      toast('Bóveda desbloqueada para esta sesión.', { tone: 'success' });
      await refreshAll();
    } catch (cause) {
      setUnlockError(describeVaultError(cause));
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleLock = async () => {
    secretVault.lock();
    await refreshAll();
    toast('Bóveda bloqueada. Se pedirá la contraseña para volver a usarla.');
  };

  const handleConnect = async (provider: CloudProviderId) => {
    setActionError(null);
    setConnecting(provider);
    try {
      const label = await connectCloudProvider(provider);
      toast(`Cuenta conectada: ${label}.`, { tone: 'success' });
      await reload().catch(() => undefined);
      await refreshAll();
    } catch (cause) {
      const cloudError = toCloudError(cause, provider);
      setActionError({ provider, message: cloudError.message });
      toast(cloudError.message, { tone: 'error' });
      await refreshAll().catch(() => undefined);
    } finally {
      setConnecting(null);
    }
  };

  const handleDisconnect = async () => {
    if (!disconnecting) return;
    setDisconnectBusy(true);
    setActionError(null);
    try {
      await disconnectCloudProvider(disconnecting);
      toast('Cuenta desconectada. Los tokens se borraron de este dispositivo.', { tone: 'success' });
      setDisconnecting(null);
      await reload().catch(() => undefined);
      await refreshAll();
    } catch (cause) {
      const cloudError = toCloudError(cause, disconnecting);
      setActionError({ provider: disconnecting, message: cloudError.message });
      toast(cloudError.message, { tone: 'error' });
    } finally {
      setDisconnectBusy(false);
    }
  };

  const handleRevoke = (provider: CloudProviderId) => {
    const url = openCloudPermissionsPage(provider);
    toast(`Se abrió la página de permisos (${url}) en una pestaña nueva. Revoca allí el acceso de Pliego si quieres.`);
  };

  const disconnectName = disconnecting === 'googleDrive' ? 'Google Drive' : 'Box';

  return (
    <>
      <SettingsBlock
        title="Cuentas en la nube"
        description="Pliego no tiene servidor: cada usuario registra su propia aplicación gratuita de Google o Box y pega aquí sus credenciales. Se guardan cifradas en la bóveda de este dispositivo, nunca en claro ni en el código."
      >
        <div className="cloud-vault" data-vault-ui={vaultUi}>
          {vaultUi === 'loading' && <p className="settings-hint">Comprobando la bóveda cifrada…</p>}

          {vaultUi === 'unavailable' && (
            <p className="cloud-notice cloud-notice--danger" role="alert">
              <TriangleAlert size={17} aria-hidden="true" />
              <span>
                Este navegador no ofrece Web Crypto e IndexedDB en un contexto seguro (HTTPS o localhost). Sin la bóveda cifrada no se pueden
                guardar credenciales ni tokens de Google Drive o Box.
              </span>
            </p>
          )}

          {vaultUi === 'none' && (
            <div className="cloud-vault__row">
              <Badge tone="neutral" icon={<Lock size={12} />}>
                Bóveda sin crear
              </Badge>
              <span className="cloud-vault__text">
                Al guardar tus primeras credenciales se crea la bóveda cifrada con la contraseña que elijas (mínimo 8 caracteres). Es la misma
                bóveda que usa la clave de OpenRouter.
              </span>
            </div>
          )}

          {vaultUi === 'locked' && (
            <div className="cloud-vault__unlock">
              <div className="cloud-vault__row">
                <StatusPill tone="warning">Bóveda bloqueada</StatusPill>
                <span className="cloud-vault__text">
                  Hay credenciales de nube cifradas en este dispositivo. Escribe tu contraseña de desbloqueo para usarlas durante esta sesión.
                </span>
              </div>
              <div className="field">
                <label className="field__label" htmlFor="cloud-vault-unlock">
                  Contraseña de desbloqueo
                </label>
                <div className="cloud-vault__form">
                  <input
                    id="cloud-vault-unlock"
                    className="input"
                    type="password"
                    autoComplete="current-password"
                    placeholder="Tu contraseña de la bóveda"
                    value={unlockPassword}
                    disabled={unlockBusy}
                    onChange={(event) => {
                      setUnlockPassword(event.target.value);
                      setUnlockError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void handleUnlock();
                    }}
                  />
                  <Button variant="primary" icon={<LockOpen size={16} />} loading={unlockBusy} onClick={() => void handleUnlock()}>
                    Desbloquear
                  </Button>
                </div>
                {unlockError && (
                  <p className="field__error" role="alert">
                    {unlockError}
                  </p>
                )}
              </div>
            </div>
          )}

          {vaultUi === 'unlocked' && (
            <div className="cloud-vault__row">
              <Badge tone="success" icon={<LockOpen size={12} />}>
                Bóveda desbloqueada
              </Badge>
              <span className="cloud-vault__text">
                Credenciales y tokens cifrados con AES-GCM 256 (clave derivada con PBKDF2-SHA256, 310.000 iteraciones). Al volver a abrir
                Pliego la bóveda queda bloqueada hasta que escribas tu contraseña.
              </span>
              <Button variant="ghost" size="sm" icon={<Lock size={14} />} onClick={() => void handleLock()}>
                Bloquear bóveda
              </Button>
            </div>
          )}
        </div>

        {actionError && (
          <p className="cloud-notice cloud-notice--danger" role="alert" data-cloud-action-error={actionError.provider}>
            <TriangleAlert size={16} aria-hidden="true" />
            <span>{actionError.message}</span>
          </p>
        )}

        <div className="cloud-grid">
          <ProviderSetupCard
            provider="googleDrive"
            status={statuses.googleDrive}
            vaultUi={vaultUi}
            busyAction={connecting === 'googleDrive' ? 'connect' : null}
            onConnect={() => void handleConnect('googleDrive')}
            onDisconnect={() => setDisconnecting('googleDrive')}
            onRevoke={() => handleRevoke('googleDrive')}
            onChanged={() => void refreshAll()}
          />
          <ProviderSetupCard
            provider="box"
            status={statuses.box}
            vaultUi={vaultUi}
            busyAction={connecting === 'box' ? 'connect' : null}
            onConnect={() => void handleConnect('box')}
            onDisconnect={() => setDisconnecting('box')}
            onRevoke={() => handleRevoke('box')}
            onChanged={() => void refreshAll()}
          />
        </div>

        <p className="settings-hint">
          Las carpetas que añadas se exploran y se descargan bajo demanda desde Fuentes. Pliego no sincroniza ni copia nada automáticamente:
          lo que importas queda en tu biblioteca local. Si un permiso caduca, la tarjeta lo dice y tendrás que reconectar.
        </p>

        <div className="settings-actions">
          <Button variant="secondary" icon={<Cloud size={16} />} iconRight={<ArrowRight size={16} />} onClick={() => navigate(ROUTES.sources)}>
            Gestionar carpetas en Fuentes
          </Button>
        </div>
      </SettingsBlock>

      <ConfirmDialog
        open={disconnecting !== null}
        title={`¿Desconectar ${disconnectName}?`}
        description={
          <>
            <p>Se revocan los tokens y se borran de este dispositivo. Las carpetas que añadiste siguen en Fuentes como «No conectada».</p>
            <p>Los libros que ya importaste siguen en tu biblioteca y se pueden leer como cualquier otro.</p>
          </>
        }
        confirmLabel="Desconectar"
        busy={disconnectBusy}
        onConfirm={() => void handleDisconnect()}
        onClose={() => setDisconnecting(null)}
      />
    </>
  );
}
