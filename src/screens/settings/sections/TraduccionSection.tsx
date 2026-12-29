import { Languages, Lock, ShieldCheck } from 'lucide-react';
import { Badge, StatusPill } from '@/components/ui/Badge';
import { Select, Switch } from '@/components/ui/Controls';
import { usePreferences } from '@/settings/PreferencesContext';
import {
  TRANSLATION_BLOCK_SIZE_OPTIONS,
  TRANSLATION_LANGUAGES,
  TRANSLATION_RETRY_OPTIONS,
  TRANSLATION_STYLE_OPTIONS,
} from '@/settings/preferences';
import { OPENROUTER_ENDPOINT, TRANSLATION_PENDING_PHASES, TRANSLATION_PHASE } from '@/services/translations/openRouterService';
import { SettingsBlock, usePreferenceActions } from '../usePreferenceActions';
import { OpenRouterKeyPanel } from '../openrouter/OpenRouterKeyPanel';
import { OpenRouterModelPanel } from '../openrouter/OpenRouterModelPanel';
import { OpenRouterTestPanel } from '../openrouter/OpenRouterTestPanel';
import { isVaultUsable, useOpenRouterVault, VAULT_STATUS_LABELS } from '../openrouter/useOpenRouterVault';
import { useOpenRouterTest } from '../openrouter/useOpenRouterTest';
import { GlossaryManager } from '../translation/GlossaryManager';

/**
 * Ajustes › Traducción (Fases 10 y 11): conexión real con OpenRouter (clave
 * cifrada en la bóveda, modelo y prueba de conexión), parámetros de
 * traducción, glosario gestionable y estado de la traducción breve desde el
 * lector. La traducción de libros completos llegará en la Fase 12.
 */
export function TraduccionSection() {
  const { preferences } = usePreferences();
  const { setTranslation } = usePreferenceActions();
  const vault = useOpenRouterVault();
  const usable = isVaultUsable(vault.status);
  const translation = preferences.translation;
  const model = translation.model;
  const test = useOpenRouterTest(model, usable);
  const vaultCopy = VAULT_STATUS_LABELS[vault.status];

  const styleOption = TRANSLATION_STYLE_OPTIONS.find((option) => option.value === translation.style);

  const connectionSummary =
    test.state.kind === 'success'
      ? test.state.result.kind === 'chat'
        ? `Correcta · ${test.state.result.model} respondió «${test.state.result.reply}»`
        : `Correcta · ${test.state.result.modelCount} modelos disponibles`
      : test.state.kind === 'error'
        ? `Fallo · ${test.state.error.title}`
        : 'Sin probar en esta sesión';

  return (
    <>
      <SettingsBlock
        title="OpenRouter"
        description="La traducción usará tu propia clave de OpenRouter (BYOK). La clave se cifra en este dispositivo y solo se envía a openrouter.ai cuando cargas el catálogo o pruebas la conexión."
      >
        <div className="openrouter">
          <div className="openrouter__head">
            <span className="openrouter__icon" aria-hidden="true">
              <Languages size={22} strokeWidth={1.7} />
            </span>
            <div className="openrouter__title-group">
              <h4 className="openrouter__title">Conexión con OpenRouter</h4>
              <p className="openrouter__subtitle">Clave cifrada, modelo y prueba real de conexión</p>
            </div>
            <Badge tone="brass">Fase {TRANSLATION_PHASE} · OpenRouter</Badge>
          </div>

          <dl className="detail-list detail-list--compact openrouter__status">
            <div className="detail-list__row">
              <dt>Clave API</dt>
              <dd>
                <StatusPill tone={vaultCopy.tone}>{vaultCopy.label}</StatusPill>
              </dd>
            </div>
            <div className="detail-list__row">
              <dt>Modelo</dt>
              <dd>{model ? <code className="code-inline">{model}</code> : 'Sin seleccionar'}</dd>
            </div>
            <div className="detail-list__row">
              <dt>Estado de la conexión</dt>
              <dd>{connectionSummary}</dd>
            </div>
            <div className="detail-list__row">
              <dt>Punto de acceso</dt>
              <dd>
                <code className="code-inline">{OPENROUTER_ENDPOINT}</code>
              </dd>
            </div>
          </dl>

          <OpenRouterKeyPanel vault={vault} />

          <div className="privacy-note">
            <span className="privacy-note__icon" aria-hidden="true">
              <ShieldCheck size={18} />
            </span>
            <div>
              <p className="privacy-note__title">Qué sale de tu dispositivo</p>
              <p className="privacy-note__text">
                Al traducir o al usar la prueba de conexión, Pliego envía a OpenRouter y al proveedor del modelo elegido el texto o los
                fragmentos que pidas, junto con tu clave como token <code className="code-inline">Authorization: Bearer</code> hacia
                openrouter.ai. La prueba de conexión solo envía una frase fija, nunca texto de tus libros. Pliego no enviará un libro entero
                sin pedirte confirmación antes, y no hay ningún servidor de Pliego de por medio. OpenRouter y el proveedor del modelo aplican
                su propia política de privacidad a lo que reciben.
              </p>
            </div>
          </div>
        </div>
      </SettingsBlock>

      <SettingsBlock
        title="Modelo"
        description="El modelo que se usará para traducir. Puedes escribir su ID o elegirlo del catálogo real de OpenRouter; no queda fijado para siempre."
      >
        <OpenRouterModelPanel
          model={model}
          canUseKey={usable}
          onSelect={(modelId) => void setTranslation({ model: modelId })}
        />
      </SettingsBlock>

      <SettingsBlock
        title="Probar conexión"
        description="Comprueba de verdad que tu clave y tu modelo funcionan. Pliego no simula respuestas: lo que ves es lo que devuelve OpenRouter."
      >
        <OpenRouterTestPanel model={model} usable={usable} state={test.state} busy={test.busy} onRun={() => void test.run()} />
      </SettingsBlock>

      <SettingsBlock
        title="Parámetros de traducción"
        description="Cómo se traduce desde el lector: idioma de destino, estilo, contexto, etiquetas y reintentos. Se guardan en tus preferencias, en este dispositivo."
      >
        <div className="translation-params">
          <div className="translation-params__grid">
            <div className="field">
              <label className="field__label" htmlFor="translation-language">
                Idioma de destino
              </label>
              <Select
                id="translation-language"
                ariaLabel="Idioma de destino de las traducciones"
                value={translation.targetLanguage}
                options={TRANSLATION_LANGUAGES.map((language) => ({ value: language.code, label: language.label }))}
                onChange={(value) => void setTranslation({ targetLanguage: value })}
              />
            </div>

            <div className="field">
              <label className="field__label" htmlFor="translation-style">
                Estilo
              </label>
              <Select
                id="translation-style"
                ariaLabel="Estilo de la traducción"
                value={translation.style}
                options={TRANSLATION_STYLE_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                onChange={(value) => void setTranslation({ style: value as typeof translation.style })}
              />
              {styleOption && <p className="settings-hint">{styleOption.description}</p>}
            </div>

            <div className="field">
              <label className="field__label" htmlFor="translation-block-size">
                Tamaño de bloque
              </label>
              <Select
                id="translation-block-size"
                ariaLabel="Tamaño de bloque para la traducción"
                value={String(translation.blockSize)}
                options={
                  TRANSLATION_BLOCK_SIZE_OPTIONS.some((option) => option.value === translation.blockSize)
                    ? TRANSLATION_BLOCK_SIZE_OPTIONS.map((option) => ({ value: String(option.value), label: option.label }))
                    : [
                        ...TRANSLATION_BLOCK_SIZE_OPTIONS.map((option) => ({ value: String(option.value), label: option.label })),
                        { value: String(translation.blockSize), label: `Personalizado · ~${translation.blockSize} caracteres` },
                      ]
                }
                onChange={(value) => void setTranslation({ blockSize: Number(value) })}
              />
              <p className="settings-hint">
                Cuánto texto se envía en cada petición. Bloques pequeños gastan menos por petición y pierden menos contexto; los grandes
                mantienen mejor el hilo pero consumen más tokens.
              </p>
            </div>

            <div className="field">
              <label className="field__label" htmlFor="translation-retries">
                Reintentos
              </label>
              <Select
                id="translation-retries"
                ariaLabel="Número de reintentos ante errores"
                value={String(translation.retries)}
                options={TRANSLATION_RETRY_OPTIONS.map((value) => ({
                  value: String(value),
                  label: value === 0 ? 'Sin reintentos' : value === 1 ? '1 reintento' : `${value} reintentos`,
                }))}
                onChange={(value) => void setTranslation({ retries: Number(value) })}
              />
              <p className="settings-hint">Cuántas veces se repetirá un bloque si OpenRouter falla o responde vacío.</p>
            </div>
          </div>

          <div className="translation-params__switches">
            <Switch
              checked={translation.contextBefore}
              onChange={(next) => void setTranslation({ contextBefore: next })}
              label="Enviar también el bloque anterior como contexto"
              description="Ayuda a mantener el hilo entre bloques contiguos."
            />
            <Switch
              checked={translation.contextAfter}
              onChange={(next) => void setTranslation({ contextAfter: next })}
              label="Enviar también el bloque siguiente como contexto"
              description="Útil para frases que continúan en el bloque siguiente; consume más tokens."
            />
            <Switch
              checked={translation.preserveTags}
              onChange={(next) => void setTranslation({ preserveTags: next })}
              label="Conservar las etiquetas y marcas del original"
              description="Pide al modelo que deje intactos los saltos, cursivas y demás marcas del libro."
            />
          </div>

          <p className="settings-hint">
            <Lock size={14} aria-hidden="true" />
            <span>
              La traducción breve ya funciona desde el lector: selecciona texto en un EPUB o PDF y pulsa «Traducir». Antes de enviar
              nada por primera vez en la sesión, Pliego te avisará. La traducción de libros completos con cola y exportación EPUB llegará
              en la Fase {TRANSLATION_PENDING_PHASES.join(' y ')}, siempre con tu confirmación antes de enviar un libro entero.
            </span>
          </p>
        </div>
      </SettingsBlock>

      <SettingsBlock
        title="Glosario"
        description="Términos que el modelo debe respetar al traducir (original → traducción preferida), con notas opcionales. Se envían en cada petición cuando aparecen en el texto y, si el modelo no los respeta, el lector te lo indica."
      >
        <GlossaryManager />
      </SettingsBlock>
    </>
  );
}
