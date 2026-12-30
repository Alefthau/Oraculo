import { useState, type FormEvent, type ReactNode } from 'react';
import {
  CheckCircle2,
  Cloud,
  ExternalLink,
  KeyRound,
  Link2,
  Lock,
  RefreshCw,
  TriangleAlert,
  Unlink,
  Box as BoxIcon,
} from 'lucide-react';
import { Badge, StatusPill } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { cloudCredentials } from '@/cloud/cloudCredentials';
import type { CloudConnectionStatus, CloudProviderId } from '@/cloud';
import { SecretVaultError, VAULT_MIN_PASSWORD_LENGTH } from '@/services/security/secretVault';
import { describeVaultError } from '../openrouter/useOpenRouterVault';
import { canCloudStatusConnect, describeCloudStatus } from './cloudStatusCopy';

export type CloudVaultUi = 'loading' | 'unavailable' | 'none' | 'locked' | 'unlocked';

interface ProviderSetupCardProps {
  provider: CloudProviderId;
  status: CloudConnectionStatus | null;
  vaultUi: CloudVaultUi;
  busyAction: 'connect' | null;
  onConnect: () => void;
  onDisconnect: () => void;
  onRevoke: () => void;
  onChanged: () => void;
}

function errorText(error: unknown): string {
  if (error instanceof SecretVaultError) return describeVaultError(error);
  if (error instanceof Error) return error.message;
  return 'No se pudo completar la operación. Inténtalo de nuevo.';
}

/** Pasos honestos para conseguir las credenciales gratuitas de cada proveedor. */
function SetupInstructions({ provider }: { provider: CloudProviderId }) {
  if (provider === 'googleDrive') {
    return (
      <details className="cloud-steps" data-cloud-steps="googleDrive">
        <summary>¿Cómo consigo mi Client ID de Google? (gratis, sin tarjeta)</summary>
        <div className="cloud-steps__body">
          <ol>
            <li>
              Entra en <code className="code-inline">console.cloud.google.com</code> con tu cuenta de Google y crea un proyecto (o usa uno
              que ya tengas).
            </li>
            <li>
              En <strong>APIs y servicios › Biblioteca</strong>, busca y activa <strong>Google Drive API</strong>.
            </li>
            <li>
              En <strong>Pantalla de consentimiento de OAuth</strong>, elige tipo <strong>Externo</strong> y añade tu propio correo en{' '}
              <strong>Usuarios de prueba</strong>. En modo «Pruebas» solo pueden entrar los correos que añadas ahí; no hace falta publicar
              la app ni añadir tarjeta.
            </li>
            <li>
              En <strong>Credenciales › Crear credenciales › ID de cliente de OAuth</strong>, elige <strong>Aplicación web</strong>.
            </li>
            <li>
              En <strong>Orígenes autorizados de JavaScript</strong> añade <code className="code-inline">https://alefthau.github.io</code>{' '}
              (y <code className="code-inline">http://localhost:4173</code> si pruebas en local). En{' '}
              <strong>URIs de redireccionamiento autorizados</strong> añade{' '}
              <code className="code-inline">https://alefthau.github.io/Oraculo/oauth-callback.html</code> (solo la usa la app de Windows).
            </li>
            <li>
              Copia el <strong>ID de cliente</strong> (termina en <code className="code-inline">.apps.googleusercontent.com</code>) y pégalo
              aquí. El secreto de cliente de Google no hace falta.
            </li>
          </ol>
          <p>
            Pliego pide solo el permiso <code className="code-inline">drive.readonly</code>: leer carpetas y descargar archivos. No crea,
            modifica ni borra nada en tu Drive. Al conectar, Google puede avisar de que «no ha verificado esta aplicación»: es tu propia
            app; entra en <strong>Configuración avanzada</strong> y continúa.
          </p>
          <p>
            El acceso de Google dura una hora. Cuando caduque, la tarjeta lo dirá y tendrás que pulsar «Reconectar». El Client ID se guarda
            cifrado en la bóveda de Pliego, nunca en claro.
          </p>
        </div>
      </details>
    );
  }
  return (
    <details className="cloud-steps" data-cloud-steps="box">
      <summary>¿Cómo consigo mi Client ID y Client Secret de Box? (gratis, sin tarjeta)</summary>
      <div className="cloud-steps__body">
        <ol>
          <li>
            Entra en <code className="code-inline">app.box.com/developers/console</code> con tu cuenta de Box y crea una{' '}
            <strong>Custom App</strong> de tipo <strong>User Authentication (OAuth 2.0)</strong>.
          </li>
          <li>
            En la pestaña <strong>Configuration</strong> copia el <strong>Client ID</strong> y el <strong>Client Secret</strong>.
          </li>
          <li>
            En <strong>OAuth 2.0 Redirect URI</strong> añade exactamente <code className="code-inline">https://alefthau.github.io/Oraculo/</code>{' '}
            (web) y <code className="code-inline">https://alefthau.github.io/Oraculo/oauth-callback.html</code> (app de Windows). Si pruebas en
            local, añade también la dirección local exacta desde la que abras Pliego.
          </li>
          <li>
            En <strong>Application Scopes</strong> marca <strong>Read all files and folders stored in Box</strong> (solo lectura) y guarda
            los cambios.
          </li>
          <li>
            Pega aquí el Client ID y el Client Secret y pulsa «Guardar cifrado». El secreto se cifra en la bóveda y no se vuelve a mostrar.
          </li>
        </ol>
        <p>
          Box usa OAuth 2.0 con PKCE. Al volver de la página de Box, Pliego pide desbloquear la bóveda para terminar la conexión. El acceso
          se renueva solo con el token de refresco; si Box lo revoca, la tarjeta lo indicará y habrá que reconectar.
        </p>
      </div>
    </details>
  );
}

/**
 * Configuración y estado real de una cuenta de nube: credenciales de la app
 * del usuario (cifradas), botones Conectar / Reconectar / Desconectar /
 * Revocar acceso e instrucciones desplegables.
 */
export function ProviderSetupCard({ provider, status, vaultUi, busyAction, onConnect, onDisconnect, onRevoke, onChanged }: ProviderSetupCardProps) {
  const { toast } = useToast();
  const name = provider === 'googleDrive' ? 'Google Drive' : 'Box';
  const Icon = provider === 'googleDrive' ? Cloud : BoxIcon;
  const copy = describeCloudStatus(status, provider);
  const configured = Boolean(status?.configured);
  const connected = Boolean(status?.connected && !status.expired);
  const unavailable = Boolean(status?.unavailable);
  const vaultUnavailable = Boolean(status?.vaultUnavailable) || vaultUi === 'unavailable';
  const vaultLocked = Boolean(status?.vaultLocked) || vaultUi === 'locked';
  const needsPassword = vaultUi === 'none';

  const [editing, setEditing] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState<'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const showForm = !unavailable && !vaultUnavailable && !vaultLocked && (!configured || editing);
  const canSubmit = clientId.trim().length > 0 && (provider === 'googleDrive' || clientSecret.trim().length > 0);

  const resetForm = () => {
    setClientId('');
    setClientSecret('');
    setPassword('');
    setConfirm('');
    setError(null);
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!canSubmit) {
      setError(provider === 'googleDrive' ? 'Escribe tu Client ID de Google.' : 'Escribe el Client ID y el Client Secret de Box.');
      return;
    }
    if (needsPassword) {
      if (password.length < VAULT_MIN_PASSWORD_LENGTH) {
        setError(`La contraseña de la bóveda debe tener al menos ${VAULT_MIN_PASSWORD_LENGTH} caracteres.`);
        return;
      }
      if (password !== confirm) {
        setError('Las dos contraseñas de la bóveda no coinciden.');
        return;
      }
    }
    setBusy('save');
    try {
      const vaultPassword = needsPassword ? password : undefined;
      if (provider === 'googleDrive') {
        await cloudCredentials.saveGoogleClientId(clientId, vaultPassword);
      } else {
        await cloudCredentials.saveBoxAppCredentials({ clientId, clientSecret }, vaultPassword);
      }
      resetForm();
      setEditing(false);
      setSavedNotice(needsPassword ? `Credenciales de ${name} guardadas cifradas y bóveda creada.` : `Credenciales de ${name} guardadas cifradas.`);
      toast(`Credenciales de ${name} guardadas cifradas en este dispositivo.`, { tone: 'success' });
      onChanged();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(null);
    }
  };

  let body: ReactNode;
  if (unavailable) {
    body = (
      <p className="cloud-notice cloud-notice--warning" role="status">
        <TriangleAlert size={17} aria-hidden="true" />
        <span>{copy.detail}</span>
      </p>
    );
  } else if (vaultUnavailable) {
    body = (
      <p className="cloud-notice cloud-notice--danger" role="alert">
        <TriangleAlert size={17} aria-hidden="true" />
        <span>{copy.detail}</span>
      </p>
    );
  } else {
    body = (
      <>
        {configured && !editing && (
          <div className="cloud-credentials">
            <Badge tone="success" icon={<Lock size={12} />}>
              Credenciales guardadas · cifradas
            </Badge>
            <span className="cloud-credentials__text">
              {provider === 'googleDrive'
                ? 'Client ID guardado en la bóveda. No se muestra en pantalla.'
                : 'Client ID y Client Secret guardados en la bóveda. El secreto no se vuelve a mostrar.'}
            </span>
            {!vaultLocked && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  resetForm();
                  setSavedNotice(null);
                  setEditing(true);
                }}
              >
                Cambiar credenciales
              </Button>
            )}
          </div>
        )}

        {savedNotice && !editing && (
          <p className="cloud-notice cloud-notice--success" role="status">
            <CheckCircle2 size={17} aria-hidden="true" />
            <span>{savedNotice}</span>
          </p>
        )}

        {vaultLocked && (
          <p className="cloud-notice cloud-notice--warning" role="status">
            <Lock size={17} aria-hidden="true" />
            <span>La bóveda está bloqueada. Desbloquéala arriba para conectar, reconectar o cambiar las credenciales.</span>
          </p>
        )}

        {showForm && (
          <form className="cloud-form" onSubmit={(event) => void handleSave(event)} noValidate>
            <div className="field">
              <label className="field__label" htmlFor={`cloud-${provider}-client-id`}>
                Client ID {provider === 'box' ? 'de Box' : 'de Google'}
              </label>
              <input
                id={`cloud-${provider}-client-id`}
                className="input"
                type="text"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder={provider === 'googleDrive' ? '1234567890-abc.apps.googleusercontent.com' : 'Client ID de tu Custom App'}
                value={clientId}
                disabled={busy !== null}
                onChange={(event) => {
                  setClientId(event.target.value);
                  setError(null);
                }}
              />
            </div>
            {provider === 'box' && (
              <div className="field">
                <label className="field__label" htmlFor={`cloud-${provider}-client-secret`}>
                  Client Secret de Box
                </label>
                <input
                  id={`cloud-${provider}-client-secret`}
                  className="input"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Client Secret de tu Custom App"
                  value={clientSecret}
                  disabled={busy !== null}
                  onChange={(event) => {
                    setClientSecret(event.target.value);
                    setError(null);
                  }}
                />
                <p className="field__hint">Se guarda cifrado en la bóveda y no se vuelve a mostrar.</p>
              </div>
            )}
            {needsPassword && (
              <div className="cloud-form__vault">
                <p className="cloud-form__vault-title">
                  <KeyRound size={15} aria-hidden="true" /> Crea la contraseña de la bóveda cifrada
                </p>
                <div className="cloud-form__row">
                  <div className="field">
                    <label className="field__label" htmlFor={`cloud-${provider}-vault-password`}>
                      Contraseña de la bóveda
                    </label>
                    <input
                      id={`cloud-${provider}-vault-password`}
                      className="input"
                      type="password"
                      autoComplete="new-password"
                      placeholder={`Mínimo ${VAULT_MIN_PASSWORD_LENGTH} caracteres`}
                      value={password}
                      disabled={busy !== null}
                      onChange={(event) => {
                        setPassword(event.target.value);
                        setError(null);
                      }}
                    />
                  </div>
                  <div className="field">
                    <label className="field__label" htmlFor={`cloud-${provider}-vault-confirm`}>
                      Repite la contraseña
                    </label>
                    <input
                      id={`cloud-${provider}-vault-confirm`}
                      className="input"
                      type="password"
                      autoComplete="new-password"
                      placeholder="La misma contraseña"
                      value={confirm}
                      disabled={busy !== null}
                      onChange={(event) => {
                        setConfirm(event.target.value);
                        setError(null);
                      }}
                    />
                  </div>
                </div>
                <p className="field__hint">
                  Con esta contraseña se cifran (AES-GCM 256, clave derivada con PBKDF2-SHA256 y 310.000 iteraciones) las credenciales y los
                  tokens de Google Drive y Box. No se guarda en ningún sitio: si la olvidas, tendrás que borrar las credenciales y volver a
                  introducirlas.
                </p>
              </div>
            )}
            <div className="cloud-form__actions">
              <Button type="submit" variant="primary" icon={<Lock size={16} />} loading={busy === 'save'} disabled={!canSubmit}>
                Guardar cifrado
              </Button>
              {configured && editing && (
                <Button
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => {
                    resetForm();
                    setEditing(false);
                  }}
                >
                  Cancelar
                </Button>
              )}
            </div>
          </form>
        )}

        {error && (
          <p className="cloud-notice cloud-notice--danger" role="alert">
            <TriangleAlert size={16} aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}

        <div className="cloud-card__actions">
          {canCloudStatusConnect(status) && (
            <Button
              variant={connected ? 'secondary' : 'primary'}
              icon={connected ? <RefreshCw size={16} /> : <Link2 size={16} />}
              loading={busyAction === 'connect'}
              onClick={onConnect}
            >
              {connected ? 'Reconectar' : status?.expired ? 'Reconectar' : 'Conectar'}
            </Button>
          )}
          {connected && (
            <Button variant="ghost" icon={<Unlink size={16} />} onClick={onDisconnect}>
              Desconectar
            </Button>
          )}
          {configured && !vaultLocked && (
            <Button variant="ghost" icon={<ExternalLink size={16} />} onClick={onRevoke}>
              Revocar acceso
            </Button>
          )}
        </div>
      </>
    );
  }

  return (
    <article className="cloud-card" data-cloud-provider={provider} data-cloud-state={status?.unavailable ? 'unavailable' : configured ? (connected ? 'connected' : 'configured') : 'unconfigured'}>
      <header className="cloud-card__head">
        <span className="cloud-card__icon" aria-hidden="true">
          <Icon size={22} strokeWidth={1.7} />
        </span>
        <div className="cloud-card__title">
          <h3>{name}</h3>
          <p>
            {provider === 'googleDrive'
              ? 'Inicio de sesión oficial de Google (Google Identity Services) con permiso de solo lectura.'
              : 'OAuth 2.0 con PKCE y permiso de solo lectura sobre tus carpetas de Box.'}
          </p>
        </div>
        <StatusPill tone={copy.tone}>{copy.label}</StatusPill>
      </header>
      <p className="cloud-card__detail">{copy.detail}</p>
      {body}
      {!unavailable && <SetupInstructions provider={provider} />}
    </article>
  );
}
