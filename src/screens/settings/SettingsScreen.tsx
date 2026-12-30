import { useEffect } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router-dom';
import { PageHeader } from '@/components/layout/PageHeader';
import { ROUTES } from '@/navigation/routes';
import { cn } from '@/utils/cn';
import { AlmacenamientoSection } from './sections/AlmacenamientoSection';
import { AparienciaSection } from './sections/AparienciaSection';
import { BibliotecaSection } from './sections/BibliotecaSection';
import { FuentesSection } from './sections/FuentesSection';
import { InformacionSection } from './sections/InformacionSection';
import { LecturaSection } from './sections/LecturaSection';
import { NubeSection } from './sections/NubeSection';
import { SeguridadSection } from './sections/SeguridadSection';
import { SincronizacionSection } from './sections/SincronizacionSection';
import { TraduccionSection } from './sections/TraduccionSection';
import { UsuariosSection } from './sections/UsuariosSection';
import {
  DEFAULT_SETTINGS_SECTION,
  SETTINGS_SECTIONS,
  getSettingsSection,
  isSettingsSection,
  type SettingsSectionId,
} from './settingsSections';

function SectionBody({ section }: { section: SettingsSectionId }) {
  switch (section) {
    case 'apariencia':
      return <AparienciaSection />;
    case 'lectura':
      return <LecturaSection />;
    case 'biblioteca':
      return <BibliotecaSection />;
    case 'usuarios':
      return <UsuariosSection />;
    case 'fuentes':
      return <FuentesSection />;
    case 'nube':
      return <NubeSection />;
    case 'sincronizacion':
      return <SincronizacionSection />;
    case 'traduccion':
      return <TraduccionSection />;
    case 'seguridad':
      return <SeguridadSection />;
    case 'almacenamiento':
      return <AlmacenamientoSection />;
    case 'informacion':
      return <InformacionSection />;
    default:
      return null;
  }
}

export function SettingsScreen() {
  const { section: sectionParam } = useParams();
  const navigate = useNavigate();
  const valid = isSettingsSection(sectionParam);

  useEffect(() => {
    if (!valid) navigate(ROUTES.settingsSection(DEFAULT_SETTINGS_SECTION), { replace: true });
  }, [valid, navigate]);

  if (!valid) return null;

  const sectionId = sectionParam as SettingsSectionId;
  const info = getSettingsSection(sectionId);
  const Icon = info.icon;

  return (
    <div className="settings-page">
      <PageHeader
        eyebrow="Preferencias"
        title="Ajustes"
        subtitle="Tema, lectura, fuentes, privacidad y almacenamiento. Todo se guarda en este dispositivo."
      />

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Secciones de ajustes">
          <ul>
            {SETTINGS_SECTIONS.map((section) => {
              const ItemIcon = section.icon;
              return (
                <li key={section.id}>
                  <NavLink
                    to={ROUTES.settingsSection(section.id)}
                    className={({ isActive }) => cn('settings-nav__link', isActive && 'is-active')}
                  >
                    <ItemIcon size={18} strokeWidth={1.8} aria-hidden="true" />
                    <span className="settings-nav__text">
                      <span className="settings-nav__label">{section.label}</span>
                      <span className="settings-nav__summary">{section.summary}</span>
                    </span>
                  </NavLink>
                </li>
              );
            })}
          </ul>
        </nav>

        <section className="settings-panel" aria-labelledby="settings-panel-title">
          <header className="settings-panel__head">
            <span className="settings-panel__icon" aria-hidden="true">
              <Icon size={22} strokeWidth={1.7} />
            </span>
            <div>
              <h2 className="settings-panel__title" id="settings-panel-title">
                {info.label}
              </h2>
              <p className="settings-panel__lead">{info.summary}</p>
            </div>
          </header>
          <div className="settings-panel__body" key={sectionId}>
            <SectionBody section={sectionId} />
          </div>
        </section>
      </div>
    </div>
  );
}
