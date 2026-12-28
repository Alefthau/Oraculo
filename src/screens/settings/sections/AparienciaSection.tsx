import { Check } from 'lucide-react';
import { Switch } from '@/components/ui/Controls';
import { usePreferences } from '@/settings/PreferencesContext';
import { THEMES, THEME_LABELS, type ThemeName } from '@/models';
import { cn } from '@/utils/cn';
import { SettingsBlock, usePreferenceActions } from '../usePreferenceActions';

const THEME_HINTS: Record<ThemeName, string> = {
  light: 'Papel cálido y tinta oscura, pensado para leer de día.',
  dark: 'Fondo profundo con poco brillo, cómodo con poca luz.',
  sepia: 'Tono envejecido que reduce el contraste de la pantalla.',
};

/** Miniatura de interfaz que usa los tokens reales de cada tema. */
function ThemeThumb({ theme }: { theme: ThemeName }) {
  return (
    <span className="theme-card__preview" data-theme={theme} aria-hidden="true">
      <span className="theme-card__top">
        <span className="theme-card__mark" />
        <span className="theme-card__search" />
        <span className="theme-card__pill" />
      </span>
      <span className="theme-card__body">
        <span className="theme-card__side">
          <span />
          <span />
          <span />
        </span>
        <span className="theme-card__main">
          <span className="theme-card__title" />
          <span className="theme-card__covers">
            <span />
            <span />
            <span />
          </span>
        </span>
      </span>
    </span>
  );
}

export function AparienciaSection() {
  const { preferences } = usePreferences();
  const { setPreference } = usePreferenceActions();

  return (
    <>
      <SettingsBlock title="Tema" description="Se aplica a toda la interfaz. El lector usará el mismo tema en la Fase 4.">
        <div className="theme-cards" role="group" aria-label="Elegir tema">
          {THEMES.map((theme) => {
            const active = preferences.theme === theme;
            return (
              <button
                key={theme}
                type="button"
                className={cn('theme-card', active && 'is-active')}
                aria-pressed={active}
                onClick={() => void setPreference({ theme })}
              >
                <ThemeThumb theme={theme} />
                <span className="theme-card__label">
                  <span className="theme-card__name">
                    {THEME_LABELS[theme]}
                    {active && (
                      <span className="theme-card__check" aria-hidden="true">
                        <Check size={13} strokeWidth={2.8} />
                      </span>
                    )}
                  </span>
                  <span className="theme-card__hint">{THEME_HINTS[theme]}</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="settings-hint">El tema también se puede cambiar desde el selector de la cabecera, en cualquier pantalla.</p>
      </SettingsBlock>

      <SettingsBlock title="Movimiento" description="Controla las animaciones de la interfaz.">
        <Switch
          label="Reducir animaciones"
          description="Desactiva transiciones y animaciones decorativas. Útil si te marean o prefieres una interfaz más quieta."
          checked={preferences.reducedMotion}
          onChange={(next) => void setPreference({ reducedMotion: next })}
        />
        <p className="settings-hint">
          Folio respeta además la preferencia «reducir movimiento» de tu sistema operativo.
        </p>
      </SettingsBlock>
    </>
  );
}
