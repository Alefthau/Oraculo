import { useNavigate } from 'react-router-dom';
import { ArrowRight, Database, EyeOff, KeyRound, Lock, ShieldCheck, WifiOff } from 'lucide-react';
import { StatusPill } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ROUTES } from '@/navigation/routes';
import { OPENROUTER_ENDPOINT } from '@/services/translations/openRouterService';
import { SettingsBlock } from '../usePreferenceActions';
import { useOpenRouterVault, VAULT_STATUS_LABELS } from '../openrouter/useOpenRouterVault';

const FACTS = [
  {
    icon: Database,
    title: 'Tus datos viven en este dispositivo',
    text: 'La biblioteca, las colecciones, el progreso y los ajustes se guardan en IndexedDB, dentro de este navegador. No hay servidor de Pliego ni cuenta obligatoria.',
  },
  {
    icon: WifiOff,
    title: 'Sin rastreadores ni terceros',
    text: 'La app no carga analítica, publicidad, fuentes externas ni scripts de terceros. Las tipografías y los iconos se sirven junto a la propia app, y una política CSP (Content Security Policy) limita qué puede cargar y a dónde puede conectarse.',
  },
  {
    icon: KeyRound,
    title: 'Tus claves, cifradas en la bóveda',
    text: 'La clave de OpenRouter y las credenciales y tokens de Google Drive y Box se cifran con AES-GCM de 256 bits en este dispositivo; la clave de cifrado se deriva con PBKDF2 (310.000 iteraciones y sal aleatoria) de tu contraseña de desbloqueo. Al volver a abrir Pliego la bóveda queda bloqueada hasta que la escribas. Si eliges «no recordar» para OpenRouter, su clave solo vive en memoria. Nunca se guarda nada en claro ni en localStorage.',
  },
  {
    icon: Lock,
    title: 'Solo habla con quien tú conectas',
    text: 'Pliego solo sale a internet cuando lo pides: a https://openrouter.ai si usas la traducción, a los catálogos OPDS o Calibre que añadas y a las APIs oficiales de Google Drive (googleapis.com, accounts.google.com) o Box (api.box.com, account.box.com) si conectas tu cuenta. Los tokens viajan solo como Authorization: Bearer y nunca se escriben en la consola ni en el código.',
  },
  {
    icon: EyeOff,
    title: 'Nunca te pedirá tu contraseña',
    text: 'Google Drive y Box usan el inicio de sesión oficial (OAuth) de cada proveedor: tu contraseña de Google o Box se escribe en su propia página, nunca en Pliego. La contraseña de desbloqueo de la bóveda no se guarda ni se envía a ningún sitio: solo abre tus secretos cifrados en este dispositivo.',
  },
] as const;

export function SeguridadSection() {
  const navigate = useNavigate();
  const vault = useOpenRouterVault();
  const vaultCopy = VAULT_STATUS_LABELS[vault.status];

  return (
    <>
      <SettingsBlock
        title="Privacidad por diseño"
        description="Esto es lo que Pliego hace hoy con tus datos, sin letra pequeña."
      >
        <ul className="fact-list">
          {FACTS.map((fact) => {
            const Icon = fact.icon;
            return (
              <li key={fact.title} className="fact">
                <span className="fact__icon" aria-hidden="true">
                  <Icon size={19} strokeWidth={1.7} />
                </span>
                <div>
                  <p className="fact__title">{fact.title}</p>
                  <p className="fact__text">{fact.text}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </SettingsBlock>

      <SettingsBlock
        title="Almacén cifrado"
        description="Estado real de la clave de OpenRouter en este dispositivo. La bóveda usa Web Crypto (AES-GCM 256 y PBKDF2-SHA256) y guarda solo el texto cifrado en la tabla secrets de IndexedDB."
      >
        <dl className="detail-list detail-list--compact">
          <div className="detail-list__row">
            <dt>Clave de OpenRouter</dt>
            <dd>
              <StatusPill tone={vaultCopy.tone}>{vaultCopy.label}</StatusPill>
            </dd>
          </div>
          <div className="detail-list__row">
            <dt>Cifrado en reposo</dt>
            <dd>AES-GCM 256 · clave derivada con PBKDF2-SHA256 (310.000 iteraciones)</dd>
          </div>
          <div className="detail-list__row">
            <dt>Contraseña de desbloqueo</dt>
            <dd>No se guarda: solo deriva la clave de cifrado en este dispositivo</dd>
          </div>
          <div className="detail-list__row">
            <dt>Destinos externos</dt>
            <dd>
              <code className="code-inline">{OPENROUTER_ENDPOINT}</code> · <code className="code-inline">googleapis.com</code> ·{' '}
              <code className="code-inline">accounts.google.com</code> · <code className="code-inline">api.box.com</code> ·{' '}
              <code className="code-inline">account.box.com</code>
            </dd>
          </div>
        </dl>
        <p className="settings-hint">
          Para guardar, reemplazar, bloquear o eliminar la clave de OpenRouter, ve a Ajustes › Traducción. Las credenciales y tokens de
          Google Drive y Box se gestionan en Ajustes › Nube. Al eliminar el último secreto también se borra la contraseña de la bóveda. Si
          olvidas la contraseña, los secretos cifrados no se pueden recuperar: habrá que eliminarlos y volver a introducirlos.
        </p>
        <div className="settings-actions">
          <Button
            variant="secondary"
            icon={<KeyRound size={16} />}
            iconRight={<ArrowRight size={16} />}
            onClick={() => navigate(ROUTES.settingsSection('traduccion'))}
          >
            Ir a Traducción
          </Button>
          <Button
            variant="secondary"
            iconRight={<ArrowRight size={16} />}
            onClick={() => navigate(ROUTES.settingsSection('nube'))}
          >
            Ir a Nube
          </Button>
        </div>
      </SettingsBlock>

      <SettingsBlock
        title="Control de tus datos"
        description="Puedes retirar la demostración, borrar la biblioteca o eliminar la clave cuando quieras."
      >
        <div className="settings-actions">
          <Button
            variant="secondary"
            icon={<ShieldCheck size={16} />}
            iconRight={<ArrowRight size={16} />}
            onClick={() => navigate(ROUTES.settingsSection('almacenamiento'))}
          >
            Ir a Almacenamiento
          </Button>
        </div>
      </SettingsBlock>
    </>
  );
}
