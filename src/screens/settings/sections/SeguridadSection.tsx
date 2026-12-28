import { useNavigate } from 'react-router-dom';
import { ArrowRight, Database, EyeOff, KeyRound, Lock, ShieldCheck, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ROUTES } from '@/navigation/routes';
import { SettingsBlock } from '../usePreferenceActions';

const FACTS = [
  {
    icon: Database,
    title: 'Tus datos viven en este dispositivo',
    text: 'La biblioteca, las colecciones, el progreso y los ajustes se guardan en IndexedDB, dentro de este navegador. No hay servidor de Pliego ni cuenta obligatoria.',
  },
  {
    icon: WifiOff,
    title: 'Sin rastreadores ni terceros',
    text: 'La app no carga analítica, publicidad, fuentes externas ni scripts de terceros. Las tipografías y los iconos se sirven junto a la propia app.',
  },
  {
    icon: EyeOff,
    title: 'Nunca te pedirá tu contraseña',
    text: 'Cuando se conecten Google Drive (Fase 7) y Box (Fase 8) se usará el inicio de sesión oficial (OAuth). Pliego no verá ni guardará tu contraseña de esos servicios.',
  },
  {
    icon: KeyRound,
    title: 'Claves de API, solo si las guardas tú',
    text: 'Todavía no hay ninguna clave guardada. En la Fase 10 la clave de OpenRouter se cifrará con Web Crypto en este dispositivo y nunca se incluirá en el código.',
  },
  {
    icon: Lock,
    title: 'Sin conexiones salientes',
    text: 'Pliego se publica por HTTPS y el service worker solo guarda los archivos de la app para que funcione sin conexión. La app no envía datos a ningún servidor.',
  },
] as const;

export function SeguridadSection() {
  const navigate = useNavigate();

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
        title="Control de tus datos"
        description="Puedes retirar la demostración o borrarlo todo desde el almacenamiento local cuando quieras."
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
