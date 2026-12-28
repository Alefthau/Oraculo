import { useState } from 'react';
import { CheckCircle2, Eye, EyeOff, KeyRound, Lock, LockOpen, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';
import { Badge, StatusPill } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Switch } from '@/components/ui/Controls';
import { useToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { VAULT_MIN_PASSWORD_LENGTH } from '@/services/security/secretVault';
import { describeVaultError, useOpenRouterVault, type OpenRouterVaultStatus } from './useOpenRouterVault';

const STATUS_COPY: Record<OpenRouterVaultStatus, { pill: string; tone: 'success' | 'neutral' | 'warning' | 'danger'; text: string }> = {
  loading: { pill: 'Comprobando…', tone: 'neutral', text: 'Leyendo el estado de la bóveda cifrada en este dispositivo.' },
  unavailable: {
    pill: 'Web Crypto no disponible',
    tone: 'danger',
    text: 'Este navegador no ofrece Web Crypto e IndexedDB en un contexto seguro (HTTPS o localhost). Sin ellos Pliego no puede cifrar la clave, así que no se puede guardar aquí.',
  },
  none: {
    pill: 'No configurada',
    tone: 'neutral',
    text: 'Todavía no hay ninguna clave guardada. Añade tu clave de OpenRouter para poder elegir modelo y probar la conexión.',
  },
  locked: {
    pill: 'Clave guardada · bloqueada',
    tone: 'warning',
    text: 'Hay una clave cifrada en este dispositivo. Escribe tu contraseña de desbloqueo para usarla durante esta sesión.',
  },
  unlocked: {
    pill: 'Clave guardada',
    tone: 'success',
    text: 'La clave está cifrada con AES-GCM en este dispositivo y desbloqueada en esta sesión. No se vuelve a mostrar completa.',
  },
  memory: {
    pill: 'Clave en memoria',
    tone: 'success',
    text: 'La clave está disponible solo en memoria hasta que cierres o recargues Pliego. No queda ninguna copia guardada en el dispositivo.',
  },
};

interface OpenRouterKeyPanelProps {
  vault: ReturnType<typeof useOpenRouterVault>;
}

/**
 * Gestión de la clave de OpenRouter. Una vez guardada nunca se vuelve a mostrar:
 * solo el estado («Clave guardada») y las acciones Reemplazar, Bloquear y Eliminar.
 */
export function OpenRouterKeyPanel({ vault }: OpenRouterKeyPanelProps) {
  const { status } = vault;
  const { toast } = useToast();

  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [remember, setRemember] = useState(true);
  const [password, setPassword] = useState('');
  const [unlockPassword, setUnlockPassword] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [busy, setBusy] = useState<'save' | 'unlock' | 'remove' | 'lock' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const copy = STATUS_COPY[status];
  const hasVault = status === 'unlocked';
  const needsPassword = remember && !hasVault;
  const canSubmit = apiKey.trim().length > 0 && (!needsPassword || password.length >= VAULT_MIN_PASSWORD_LENGTH);

  const resetForm = () => {
    setApiKey('');
    setPassword('');
    setShowKey(false);
    setRemember(true);
    setError(null);
  };

  const handleSave = async () => {
    const value = apiKey.trim();
    if (!value) {
      setError('Escribe tu clave API de OpenRouter.');
      return;
    }
    if (needsPassword && password.length < VAULT_MIN_PASSWORD_LENGTH) {
      setError(`La contraseña de desbloqueo debe tener al menos ${VAULT_MIN_PASSWORD_LENGTH} caracteres.`);
      return;
    }
    setBusy('save');
    setError(null);
    try {
      const next = await vault.save(
        value,
        remember ? { remember: true, password: hasVault ? undefined : password } : { remember: false },
      );
      resetForm();
      setReplacing(false);
      setJustSaved(true);
      toast(
        next === 'memory'
          ? 'Clave guardada solo en memoria hasta cerrar Pliego.'
          : 'Clave guardada y cifrada en este dispositivo.',
        { tone: 'success' },
      );
    } catch (cause) {
      setError(describeVaultError(cause));
    } finally {
      setBusy(null);
    }
  };

  const handleUnlock = async () => {
    if (!unlockPassword) {
      setError('Escribe tu contraseña de desbloqueo.');
      return;
    }
    setBusy('unlock');
    setError(null);
    try {
      await vault.unlock(unlockPassword);
      setUnlockPassword('');
      toast('Clave desbloqueada para esta sesión.', { tone: 'success' });
    } catch (cause) {
      setError(describeVaultError(cause));
    } finally {
      setBusy(null);
    }
  };

  const handleLock = async () => {
    setBusy('lock');
    setError(null);
    try {
      await vault.lock();
      setReplacing(false);
      setJustSaved(false);
      toast('Clave bloqueada. Se pedirá la contraseña para volver a usarla.');
    } catch (cause) {
      setError(describeVaultError(cause));
    } finally {
      setBusy(null);
    }
  };

  const handleRemove = async () => {
    setBusy('remove');
    setError(null);
    try {
      await vault.remove();
      setConfirmDelete(false);
      setReplacing(false);
      setJustSaved(false);
      resetForm();
      toast('Clave de OpenRouter eliminada de este dispositivo.');
    } catch (cause) {
      setError(describeVaultError(cause));
    } finally {
      setBusy(null);
    }
  };

  const startReplace = () => {
    resetForm();
    setJustSaved(false);
    setReplacing(true);
  };

  const showForm = status === 'none' || ((status === 'unlocked' || status === 'memory') && replacing);

  return (
    <div className="openrouter-key" data-vault-status={status}>
      <div className="openrouter-key__status">
        <StatusPill tone={copy.tone}>{copy.pill}</StatusPill>
        <p className="openrouter-key__text">{copy.text}</p>
      </div>

      {status === 'unlocked' && (
        <div className="openrouter-key__facts">
          <Badge tone="success" icon={<Lock size={12} />}>
            AES-GCM 256 · PBKDF2
          </Badge>
          <span className="openrouter-key__fact">Guardada cifrada en IndexedDB · desbloqueada en esta sesión</span>
        </div>
      )}

      {status === 'locked' && (
        <div className="openrouter-key__unlock">
          <div className="field">
            <label className="field__label" htmlFor="openrouter-unlock-password">
              Contraseña de desbloqueo
            </label>
            <div className="openrouter-key__row">
              <input
                id="openrouter-unlock-password"
                className="input"
                type="password"
                autoComplete="current-password"
                value={unlockPassword}
                placeholder="Tu contraseña de la bóveda"
                onChange={(event) => setUnlockPassword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void handleUnlock();
                }}
              />
              <Button variant="primary" icon={<LockOpen size={16} />} loading={busy === 'unlock'} onClick={() => void handleUnlock()}>
                Desbloquear
              </Button>
            </div>
          </div>
          <p className="settings-hint">
            La contraseña no se guarda en ningún sitio: solo sirve para derivar la clave que descifra tu clave API. Si la olvidas, elimina la
            clave y vuelve a introducirla.
          </p>
        </div>
      )}

      {justSaved && !showForm && (
        <div className="openrouter-notice openrouter-notice--success" role="status">
          <CheckCircle2 size={17} aria-hidden="true" />
          <p>
            <strong>Clave guardada.</strong> Ya puedes cargar el catálogo de modelos, elegir uno y probar la conexión. La clave no se vuelve a
            mostrar.
          </p>
        </div>
      )}

      {showForm && (
        <form
          className="openrouter-key__form"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          <div className="field">
            <label className="field__label" htmlFor="openrouter-api-key">
              Clave API de OpenRouter
            </label>
            <div className="openrouter-key__row">
              <div className="openrouter-key__input">
                <input
                  id="openrouter-api-key"
                  className="input"
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={apiKey}
                  placeholder="sk-or-v1-…"
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    setError(null);
                  }}
                />
                <button
                  type="button"
                  className="openrouter-key__reveal"
                  aria-label={showKey ? 'Ocultar clave' : 'Mostrar clave'}
                  aria-pressed={showKey}
                  title={showKey ? 'Ocultar clave' : 'Mostrar clave'}
                  onClick={() => setShowKey((current) => !current)}
                >
                  {showKey ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>
              <Button
                type="submit"
                variant="primary"
                icon={<KeyRound size={16} />}
                loading={busy === 'save'}
                disabled={!canSubmit}
              >
                {replacing ? 'Guardar nueva clave' : 'Guardar clave'}
              </Button>
            </div>
            <p className="settings-hint">
              Se crea en openrouter.ai › Keys. Pliego solo la enviará a <code className="code-inline">openrouter.ai</code> como token
              <code className="code-inline">Authorization: Bearer</code>.
            </p>
          </div>

          <div className="openrouter-key__options">
            <Switch
              checked={remember}
              onChange={(next) => {
                setRemember(next);
                setError(null);
              }}
              label="Recordar en este dispositivo (cifrada)"
              description="Se guarda cifrada con AES-GCM y pide una contraseña al volver a abrir Pliego. Si lo desactivas, la clave solo vive en memoria hasta cerrar la app."
            />
            {needsPassword && (
              <div className="field">
                <label className="field__label" htmlFor="openrouter-vault-password">
                  Contraseña de desbloqueo
                </label>
                <input
                  id="openrouter-vault-password"
                  className="input"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  placeholder={`Mínimo ${VAULT_MIN_PASSWORD_LENGTH} caracteres`}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    setError(null);
                  }}
                />
                <p className="settings-hint">
                  Con ella se deriva (PBKDF2, 310.000 iteraciones y sal aleatoria) la clave que cifra la tuya. No se guarda en ningún sitio: si
                  la olvidas, tendrás que eliminar la clave y volver a introducirla.
                </p>
              </div>
            )}
          </div>

          {replacing && (
            <div className="settings-actions">
              <Button
                variant="ghost"
                onClick={() => {
                  setReplacing(false);
                  resetForm();
                }}
              >
                Cancelar
              </Button>
            </div>
          )}
        </form>
      )}

      {(status === 'unlocked' || status === 'memory') && !replacing && (
        <div className="openrouter-key__actions">
          <Button variant="secondary" icon={<RefreshCw size={16} />} onClick={startReplace}>
            Reemplazar
          </Button>
          {status === 'unlocked' && (
            <Button variant="secondary" icon={<Lock size={16} />} loading={busy === 'lock'} onClick={() => void handleLock()}>
              Bloquear
            </Button>
          )}
          <Button variant="ghost" icon={<Trash2 size={16} />} onClick={() => setConfirmDelete(true)}>
            Eliminar clave
          </Button>
        </div>
      )}

      {status === 'locked' && (
        <div className="openrouter-key__actions">
          <Button variant="ghost" icon={<Trash2 size={16} />} onClick={() => setConfirmDelete(true)}>
            Eliminar clave
          </Button>
        </div>
      )}

      {error && (
        <p className="openrouter-alert openrouter-alert--error" role="alert">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      <ConfirmDialog
        open={confirmDelete}
        title="¿Eliminar la clave de OpenRouter?"
        description={
          <>
            <p>
              Se borrará la clave {status === 'memory' ? 'de la memoria' : 'cifrada'} de este dispositivo
              {status === 'unlocked' || status === 'locked' ? ' junto con la contraseña de la bóveda' : ''}. Tendrás que volver a introducirla
              para usar OpenRouter.
            </p>
            <p>Los ajustes de traducción y el modelo elegido no se tocan.</p>
          </>
        }
        confirmLabel="Eliminar clave"
        busy={busy === 'remove'}
        onConfirm={() => void handleRemove()}
        onClose={() => setConfirmDelete(false)}
      />
    </div>
  );
}
