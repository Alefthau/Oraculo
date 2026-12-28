import { Minus, Plus, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SegmentedControl, Switch } from '@/components/ui/Controls';
import { usePreferences } from '@/settings/PreferencesContext';
import {
  DEFAULT_READING_PREFERENCES,
  READING_FONT_OPTIONS,
  READING_LIMITS,
  READING_LAYOUT_OPTIONS,
  READING_LINE_HEIGHT_OPTIONS,
  READING_MARGIN_OPTIONS,
  READING_PARAGRAPH_OPTIONS,
  readingStyle,
} from '@/settings/preferences';
import type { ReadingFont, ReadingLayout, ReadingMargin } from '@/models';
import { SettingsBlock, usePreferenceActions } from '../usePreferenceActions';

export function LecturaSection() {
  const { preferences } = usePreferences();
  const { setReading } = usePreferenceActions();
  const reading = preferences.reading;
  const activeFont = READING_FONT_OPTIONS.find((option) => option.value === reading.font) ?? READING_FONT_OPTIONS[0];

  const stepFont = (delta: number) => {
    const next = Math.min(READING_LIMITS.fontSize.max, Math.max(READING_LIMITS.fontSize.min, reading.fontSize + delta));
    if (next !== reading.fontSize) void setReading({ fontSize: next });
  };

  return (
    <>
      <SettingsBlock title="Tipografía" description="Elige la letra con la que se mostrará el texto de tus libros.">
        <SegmentedControl<ReadingFont>
          ariaLabel="Tipografía de lectura"
          value={reading.font}
          onChange={(value) => void setReading({ font: value })}
          options={READING_FONT_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
        />
        <p className="settings-hint">{activeFont.description}. Todas las fuentes se descargan con la app y funcionan sin conexión.</p>
      </SettingsBlock>

      <SettingsBlock title="Tamaño e interlineado" description="Ajustes finos para que leer sea cómodo en cualquier pantalla.">
        <div className="range-field">
          <div className="range-field__head">
            <label htmlFor="reading-font-size" className="field__label">
              Tamaño de texto
            </label>
            <output htmlFor="reading-font-size" className="range-field__value">
              {reading.fontSize} px
            </output>
          </div>
          <div className="range-field__row">
            <button
              type="button"
              className="range-step"
              aria-label="Reducir tamaño de texto"
              disabled={reading.fontSize <= READING_LIMITS.fontSize.min}
              onClick={() => stepFont(-1)}
            >
              <Minus size={16} aria-hidden="true" />
            </button>
            <input
              id="reading-font-size"
              type="range"
              className="range"
              min={READING_LIMITS.fontSize.min}
              max={READING_LIMITS.fontSize.max}
              step={READING_LIMITS.fontSize.step}
              value={reading.fontSize}
              onChange={(event) => void setReading({ fontSize: Number(event.target.value) })}
            />
            <button
              type="button"
              className="range-step"
              aria-label="Aumentar tamaño de texto"
              disabled={reading.fontSize >= READING_LIMITS.fontSize.max}
              onClick={() => stepFont(1)}
            >
              <Plus size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="range-field">
          <div className="range-field__head">
            <label htmlFor="reading-line-height" className="field__label">
              Interlineado
            </label>
            <output htmlFor="reading-line-height" className="range-field__value">
              {reading.lineHeight.toFixed(2).replace('.', ',')}
            </output>
          </div>
          <div className="range-field__row">
            <span className="range-field__edge" aria-hidden="true">
              Aa
            </span>
            <input
              id="reading-line-height"
              type="range"
              className="range"
              min={READING_LIMITS.lineHeight.min}
              max={READING_LIMITS.lineHeight.max}
              step={READING_LIMITS.lineHeight.step}
              value={reading.lineHeight}
              onChange={(event) => void setReading({ lineHeight: Number(event.target.value) })}
            />
            <span className="range-field__edge range-field__edge--lg" aria-hidden="true">
              Aa
            </span>
          </div>
        </div>
      </SettingsBlock>

      <SettingsBlock title="Márgenes y alineación">
        <div className="settings-field">
          <span className="field__label" id="reading-margins-label">
            Márgenes
          </span>
          <SegmentedControl<ReadingMargin>
            ariaLabel="Márgenes de lectura"
            value={reading.margin}
            onChange={(value) => void setReading({ margin: value })}
            options={READING_MARGIN_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
          />
        </div>
        <div className="settings-field">
          <span className="field__label">Espaciado entre párrafos</span>
          <SegmentedControl<string>
            ariaLabel="Espaciado entre párrafos"
            value={String(reading.paragraphSpacing)}
            onChange={(value) => void setReading({ paragraphSpacing: Number(value) })}
            options={READING_PARAGRAPH_OPTIONS.map((option) => ({ value: String(option.value), label: option.label }))}
          />
        </div>
        <div className="settings-field">
          <span className="field__label">Interlineado</span>
          <SegmentedControl<string>
            ariaLabel="Niveles de interlineado"
            value={String(reading.lineHeight)}
            onChange={(value) => void setReading({ lineHeight: Number(value) })}
            options={READING_LINE_HEIGHT_OPTIONS.map((option) => ({ value: String(option.value), label: option.label }))}
          />
        </div>
        <Switch
          label="Texto justificado"
          description="Alinea ambos lados del párrafo. Si prefieres un texto más suelto, déjalo desactivado."
          checked={reading.justify}
          onChange={(next) => void setReading({ justify: next })}
        />
      </SettingsBlock>

      <SettingsBlock title="Disposición" description="Cómo se presenta el texto en el lector.">
        <div className="settings-field">
          <span className="field__label">Disposición del texto</span>
          <SegmentedControl<ReadingLayout>
            ariaLabel="Disposición del texto"
            value={reading.layout}
            onChange={(value) => void setReading({ layout: value })}
            options={READING_LAYOUT_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
          />
          <p className="settings-hint">
            {READING_LAYOUT_OPTIONS.find((option) => option.value === reading.layout)?.description}.
          </p>
        </div>
      </SettingsBlock>

      <SettingsBlock
        title="Vista previa"
        description="Fragmento del Quijote con tus ajustes. El lector aplica esta misma tipografía a tus EPUB."
      >
        <div className="reading-preview" aria-label="Vista previa de lectura">
          <div className="reading-preview__paper" style={readingStyle(reading)}>
            <p className="reading-preview__chapter">Capítulo primero</p>
            <p>
              En un lugar de la Mancha, de cuyo nombre no quiero acordarme, no ha mucho tiempo que vivía un hidalgo de los de lanza
              en astillero, adarga antigua, rocín flaco y galgo corredor.
            </p>
            <p>
              —Non fuyades, cobardes y viles criaturas, que un solo caballero es el que os acomete.
            </p>
          </div>
        </div>
        <div className="settings-actions">
          <Button
            variant="ghost"
            size="sm"
            icon={<RotateCcw size={15} />}
            onClick={() => void setReading({ ...DEFAULT_READING_PREFERENCES })}
          >
            Restablecer lectura
          </Button>
        </div>
      </SettingsBlock>
    </>
  );
}
