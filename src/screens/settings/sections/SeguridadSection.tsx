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
    title: 'Tu clave de OpenRouter, cifrada',
    text: 'Si guardas una clave de OpenRouter se cifra con AES-GCM de 256 bits en este dispositivo; la clave de cifrado se deriva con PBKDF2 (310.000 iteraciones y sal aleatoria) de tu contraseña de desbloqueo. Al volver a abrir Pliego queda bloqueada hasta que la escribas. Si eliges «no recordar», solo vive en memoria. Nunca se guarda en claro ni en localStorage.',
  },
  {
    icon: Lock,
    title: 'Solo habla con openrouter.ai, y solo cuando se lo pides',
    text: 'La única conexión saliente es a https://openrouter.ai cuando cargas el catálogo de modelos o pruebas la conexión. La clave viaja únicamente como Authorization: Bearer y nunca se escribe en la consola ni en el código. La traducción de libros todavía no está activa (Fases 11 y 12).',
  },
  {
    icon: EyeOff,
    title: 'Nunca te pedirá tu contraseña',
    text: 'Cuando se conecten Google Drive (Fase 7) y Box (Fase 8) se usará el inicio de sesión oficial (OAuth). La contraseña de desbloqueo de la bóveda no se guarda ni se envía a ningún sitio: solo abre tu clave cifrada en este dispositivo.',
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
            <dt>Único destino externo</dt>
            <dd>
              <code className="code-inline">{OPENROUTER_ENDPOINT}</code>
            </dd>
          </div>
        </dl>
        <p className="settings-hint">
          Para guardar, reemplazar, bloquear o eliminar la clave, ve a Ajustes › Traducción. Al eliminar el último secreto también se borra la
          contraseña de la bóveda. Si olvidas la contraseña, la clave cifrada no se puede recuperar: habrá que eliminarla y volver a
          introducirla.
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
