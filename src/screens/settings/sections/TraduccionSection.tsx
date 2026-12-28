import { useState } from 'react';
import { Check, KeyRound, Languages, Lock, PlugZap, ShieldCheck } from 'lucide-react';
import { Badge, StatusPill } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Controls';
import { PendingFeatureDialog } from '@/components/feedback/PendingFeatureDialog';
import { usePreferences } from '@/settings/PreferencesContext';
import { TRANSLATION_LANGUAGES } from '@/settings/preferences';
import { OPENROUTER_ENDPOINT, TRANSLATION_PHASE } from '@/services/translations/openRouterService';
import { FEATURES } from '@/translations';
import { SettingsBlock, usePreferenceActions } from '../usePreferenceActions';

/** Traducción: el apartado de OpenRouter queda preparado para la Fase 10. */
export function TraduccionSection() {
  const { preferences } = usePreferences();
  const { setPreference } = usePreferenceActions();
  const [pendingOpen, setPendingOpen] = useState(false);
  const openRouter = FEATURES.openrouter;

  return (
    <>
      <SettingsBlock
        title="OpenRouter"
        description="La traducción usará tu propia clave de OpenRouter (BYOK). El servicio se conectará en la Fase 10; hasta entonces este panel muestra el estado real: sin clave y sin conexión."
      >
        <div className="openrouter">
          <div className="openrouter__head">
            <span className="openrouter__icon" aria-hidden="true">
              <Languages size={22} strokeWidth={1.7} />
            </span>
            <div className="openrouter__title-group">
              <h4 className="openrouter__title">Conexión con OpenRouter</h4>
              <p className="openrouter__subtitle">Traducción de libros con modelos de lenguaje</p>
            </div>
            <Badge tone="brass">Fase {TRANSLATION_PHASE} · Preparada</Badge>
          </div>

          <dl className="detail-list detail-list--compact openrouter__status">
            <div className="detail-list__row">
              <dt>Clave API</dt>
              <dd>
                <StatusPill tone="neutral">No configurada</StatusPill>
              </dd>
            </div>
            <div className="detail-list__row">
              <dt>Modelo</dt>
              <dd>Sin seleccionar</dd>
            </div>
            <div className="detail-list__row">
              <dt>Estado de la conexión</dt>
              <dd>Sin conexión · nunca se ha contactado con OpenRouter</dd>
            </div>
            <div className="detail-list__row">
              <dt>Punto de acceso previsto</dt>
              <dd>
                <code className="code-inline">{OPENROUTER_ENDPOINT}</code>
              </dd>
            </div>
          </dl>

          <ul className="pending__list openrouter__list">
            {openRouter.bullets.map((item) => (
              <li key={item}>
                <span className="pending__check" aria-hidden="true">
                  <Check size={14} />
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>

          <div className="openrouter__actions">
            <Button variant="primary" icon={<KeyRound size={16} />} phase={TRANSLATION_PHASE} onClick={() => setPendingOpen(true)}>
              Configurar OpenRouter
            </Button>
            <Button
              variant="secondary"
              icon={<PlugZap size={16} />}
              disabled
              title="Disponible cuando guardes una clave en la Fase 10"
            >
              Probar conexión
            </Button>
          </div>
          <p className="settings-hint">
            «Probar conexión» se habilita cuando exista una clave guardada. Pliego no simula respuestas ni traducciones.
          </p>
        </div>

        <div className="privacy-note">
          <span className="privacy-note__icon" aria-hidden="true">
            <ShieldCheck size={18} />
          </span>
          <div>
            <p className="privacy-note__title">Cómo se protegerá tu clave</p>
            <p className="privacy-note__text">
              Se guardará cifrada con Web Crypto en este dispositivo y nunca se incluirá en el código ni se enviará a ningún servidor
              de Pliego. Antes de traducir, la app te avisará de que el texto del libro se envía a OpenRouter.
            </p>
          </div>
        </div>
      </SettingsBlock>

      <SettingsBlock
        title="Idioma de destino"
        description="El idioma al que se traducirán tus libros por defecto en las Fases 10 a 12. El ajuste ya se guarda."
      >
        <div className="settings-field settings-field--inline">
          <label className="field__label" htmlFor="translation-language">
            Traducir a
          </label>
          <Select
            id="translation-language"
            ariaLabel="Idioma de destino de las traducciones"
            value={preferences.translationTargetLanguage}
            options={TRANSLATION_LANGUAGES.map((language) => ({ value: language.code, label: language.label }))}
            onChange={(value) => void setPreference({ translationTargetLanguage: value })}
          />
        </div>
        <p className="settings-hint">
          <Lock size={14} aria-hidden="true" /> No se ha enviado ningún texto a servicios externos.
        </p>
      </SettingsBlock>

      <PendingFeatureDialog feature={pendingOpen ? 'openrouter' : null} onClose={() => setPendingOpen(false)} />
    </>
  );
}
