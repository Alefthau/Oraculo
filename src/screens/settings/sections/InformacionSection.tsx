import { useState } from 'react';
import { Download, Feather, Info, Library, Plus, Smartphone } from 'lucide-react';
import { StatusPill } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { LogoMark } from '@/components/ui/Logo';
import { useToast } from '@/components/ui/Toast';
import { promptInstall } from '@/pwa/installPrompt';
import { useInstallPrompt } from '@/pwa/useInstallPrompt';
import { copy } from '@/translations';
import { isAndroidApp, isDesktopApp, isStandalone, supportsIndexedDb, supportsServiceWorker } from '@/utils/env';
import { pinAndroidWidget, type AndroidWidgetKind } from '@/services/widgets/androidWidgets';
import { SettingsBlock } from '../usePreferenceActions';

const ANDROID_WIDGETS: Array<{ kind: AndroidWidgetKind; name: string; description: string }> = [
  {
    kind: 'nowReading',
    name: 'Leyendo ahora',
    description: 'Portada, título, autor y barra de progreso del libro en curso. Al tocarlo se abre por donde lo dejaste.',
  },
  {
    kind: 'diary',
    name: 'Último diario',
    description: 'Tu última entrada del diario en texto plano. Al tocarla se abre directamente.',
  },
  {
    kind: 'notes',
    name: 'Últimas notas',
    description: 'Tus últimas notas, resaltados y subrayados, con el libro al que pertenecen.',
  },
  {
    kind: 'topRated',
    name: 'Mejor valorados',
    description: 'Los libros con mejor valoración, con sus estrellas.',
  },
];

const CREDITS = [
  {
    title: 'Tecnología',
    text: 'React 19, TypeScript, Vite 8, IndexedDB y Workbox (PWA); Electron en la app de Windows. Sin dependencias de interfaz ajenas.',
  },
  { title: 'Tipografías', text: 'Literata e Inter, autoalojadas, bajo SIL Open Font License 1.1.' },
  { title: 'Iconos', text: 'Lucide, bajo licencia ISC.' },
  {
    title: 'Cómics CBR y EPUB interno',
    text: 'libarchive.js (MIT) con libarchive (BSD de dos cláusulas) en WebAssembly para leer CBR en el dispositivo, y JSZip (MIT) para abrir CBZ y construir los EPUB convertidos. Ninguno envía datos fuera del dispositivo.',
  },
  {
    title: 'Metadatos y portadas (Open Library)',
    text: 'Los metadatos y las portadas se consultan en Open Library (openlibrary.org) y covers.openlibrary.org, un proyecto gratuito y abierto de Internet Archive que no pide cuenta, clave ni tarjeta. Solo se envían las consultas de búsqueda de los libros que elijas; los resultados y las portadas se guardan en tu dispositivo.',
  },
  {
    title: 'Datos de demostración',
    text: 'Obras de dominio público de Cervantes, Clarín, Galdós, Bécquer, Zorrilla, Calderón de la Barca, Unamuno, Valera, Washington Irving, Lazarillo de Tormes y Emilia Pardo Bazán.',
  },
];

export function InformacionSection() {
  const { toast } = useToast();
  const installPrompt = useInstallPrompt();
  const [installing, setInstalling] = useState(false);

  const standalone = isStandalone();
  const androidApp = isAndroidApp();
  const desktopApp = isDesktopApp();
  const swSupported = supportsServiceWorker();
  const swActive = swSupported && typeof navigator !== 'undefined' ? Boolean(navigator.serviceWorker?.controller) : false;
  const idbSupported = supportsIndexedDb();
  const version = copy.meta.version;
  const buildLabel = typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : 'desarrollo';

  const handleInstall = async () => {
    setInstalling(true);
    try {
      const outcome = await promptInstall();
      if (outcome === 'accepted') toast('Instalando Pliego en tu dispositivo…', { tone: 'success' });
      else if (outcome === 'dismissed') toast('Instalación cancelada.');
      else toast('El navegador no ha ofrecido la instalación. Usa su menú para añadir Pliego a la pantalla de inicio.', { tone: 'info' });
    } finally {
      setInstalling(false);
    }
  };

  const handlePinWidget = (kind: AndroidWidgetKind, name: string) => {
    const opened = pinAndroidWidget(kind);
    if (opened) toast(`Abriendo el selector para añadir «${name}» a la pantalla de inicio…`, { tone: 'success' });
    else
      toast('Este Android no ofrece el botón directo. Mantén pulsado un hueco libre del escritorio › Widgets › Pliego.', {
        tone: 'info',
      });
  };

  return (
    <>
      <div className="about-card">
        <span className="about-card__mark" aria-hidden="true">
          <LogoMark size={54} />
        </span>
        <div className="about-card__text">
          <h3 className="about-card__name">{copy.meta.name}</h3>
          <p className="about-card__tagline">{copy.meta.tagline} · {copy.meta.description}</p>
          <p className="about-card__meta">
            Versión {version} · {buildLabel}
          </p>
        </div>
      </div>

      <SettingsBlock title="Aplicación" description="Datos de esta instalación de Pliego.">
        <dl className="detail-list detail-list--compact">
          <div className="detail-list__row">
            <dt>Versión</dt>
            <dd>{version}</dd>
          </div>
          <div className="detail-list__row">
            <dt>Compilación</dt>
            <dd>{buildLabel}</dd>
          </div>
          <div className="detail-list__row">
            <dt>Idioma</dt>
            <dd>Español (es-ES)</dd>
          </div>
          <div className="detail-list__row">
            <dt>Publicación</dt>
            <dd>
              {androidApp
                ? 'App Android · GitHub Releases'
                : desktopApp
                  ? 'App de Windows · GitHub Releases'
                  : 'GitHub Pages · subruta /Oraculo/'}
            </dd>
          </div>
          <div className="detail-list__row">
            <dt>Almacenamiento local</dt>
            <dd>
              <StatusPill tone={idbSupported ? 'success' : 'danger'}>
                {idbSupported ? 'IndexedDB disponible' : 'IndexedDB no disponible'}
              </StatusPill>
            </dd>
          </div>
          <div className="detail-list__row">
            <dt>Biblioteca compartida</dt>
            <dd>
              <StatusPill tone="success">Catálogo OPDS 1.2, index.html y LEEME.txt en un ZIP</StatusPill>
            </dd>
          </div>
          <div className="detail-list__row">
            <dt>Modo sin conexión</dt>
            <dd>
              <StatusPill
                tone={androidApp || desktopApp ? 'success' : swActive ? 'success' : swSupported ? 'neutral' : 'danger'}
              >
                {androidApp || desktopApp
                  ? 'Integrado en la app: funciona sin conexión'
                  : swActive
                    ? 'Activo en este dispositivo'
                    : swSupported
                      ? 'Se activa tras la primera visita'
                      : 'No disponible en este navegador'}
              </StatusPill>
            </dd>
          </div>
        </dl>
      </SettingsBlock>

      <SettingsBlock
        title="Instalación"
        description={
          desktopApp
            ? 'Pliego se instala en Windows con su instalador o se abre directamente en la versión portable.'
            : 'Pliego es una PWA: se puede instalar como aplicación y abrirse a pantalla completa, sin barra del navegador.'
        }
      >
        {standalone ? (
          <div className="install-state">
            <StatusPill tone="success">Instalada</StatusPill>
            <span className="install-state__text">
              {androidApp
                ? 'Estás usando la app Android de Pliego.'
                : desktopApp
                  ? 'Estás usando la app de Windows de Pliego.'
                  : 'Estás usando Pliego como aplicación instalada.'}
            </span>
          </div>
        ) : installPrompt ? (
          <div className="install-state">
            <Button variant="primary" icon={<Download size={17} />} loading={installing} onClick={() => void handleInstall()}>
              Instalar Pliego
            </Button>
            <span className="install-state__text">El navegador ha confirmado que la app se puede instalar en este dispositivo.</span>
          </div>
        ) : (
          <div className="install-guide">
            <span className="install-guide__icon" aria-hidden="true">
              <Smartphone size={20} strokeWidth={1.7} />
            </span>
            <div>
              <p className="install-guide__title">Instálala desde el menú del navegador</p>
              <p className="install-guide__text">
                En Chrome o Edge de escritorio busca «Instalar aplicación» en el menú ⋮. En Android, «Añadir a pantalla de inicio». En
                iPhone o iPad, Compartir › «Añadir a pantalla de inicio».
              </p>
            </div>
          </div>
        )}
      </SettingsBlock>

      {androidApp && (
        <SettingsBlock
          title="Widgets de la pantalla de inicio"
          description="Pliego copia tus libros en curso, el diario, las notas y las valoraciones para que los widgets los muestren sin abrir la app."
        >
          <div className="android-widgets" data-testid="android-widgets">
            <ul className="android-widgets__list">
              {ANDROID_WIDGETS.map((widget) => (
                <li key={widget.kind} className="android-widgets__item">
                  <div className="android-widgets__text">
                    <p className="android-widgets__name">{widget.name}</p>
                    <p className="android-widgets__desc">{widget.description}</p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Plus size={15} />}
                    data-widget-kind={widget.kind}
                    onClick={() => handlePinWidget(widget.kind, widget.name)}
                  >
                    Añadir al escritorio
                  </Button>
                </li>
              ))}
            </ul>
            <div className="android-widgets__steps">
              <p className="android-widgets__steps-title">Cómo añadirlos a mano</p>
              <p className="android-widgets__steps-text">
                Mantén pulsado un hueco libre de la pantalla de inicio, entra en <strong>Widgets</strong>, busca{' '}
                <strong>Pliego</strong> y arrastra el que quieras. También puedes usar los botones de arriba: el sistema
                abrirá su selector para colocarlo.
              </p>
            </div>
            <p className="android-widgets__note">
              Los widgets se actualizan solos al cambiar tu biblioteca, el progreso de lectura, el diario, las notas o las
              valoraciones. Leen una copia local de esos datos: no necesitan conexión ni abrir Pliego.
            </p>
          </div>
        </SettingsBlock>
      )}

      <SettingsBlock title="Créditos y licencias">
        <ul className="fact-list">
          {CREDITS.map((credit) => (
            <li key={credit.title} className="fact">
              <span className="fact__icon" aria-hidden="true">
                {credit.title === 'Tipografías' ? <Feather size={18} /> : credit.title === 'Datos de demostración' ? <Library size={18} /> : <Info size={18} />}
              </span>
              <div>
                <p className="fact__title">{credit.title}</p>
                <p className="fact__text">{credit.text}</p>
              </div>
            </li>
          ))}
        </ul>
        <p className="settings-hint">
          Pliego es un proyecto personal. «Estante» y «Readest» se citan solo como inspiración funcional y visual; la identidad, el
          código y las portadas generadas son propios.
        </p>
      </SettingsBlock>
    </>
  );
}
