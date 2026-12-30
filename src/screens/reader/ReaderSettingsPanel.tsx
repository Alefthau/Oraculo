import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { SegmentedControl, Switch } from '@/components/ui/Controls';
import {
  THEMES,
  THEME_LABELS,
  type ReadingPreferences,
  type ThemeName,
} from '@/models';
import {
  DEFAULT_READING_PREFERENCES,
  READING_FONT_OPTIONS,
  READING_LIMITS,
  READING_LAYOUT_OPTIONS,
  READING_LINE_HEIGHT_OPTIONS,
  READING_MARGIN_OPTIONS,
  READING_PARAGRAPH_OPTIONS,
} from '@/settings/preferences';

export interface ReaderSettingsPanelProps {
  reading: ReadingPreferences;
  theme: ThemeName;
  onReading: (patch: Partial<ReadingPreferences>) => void;
  onTheme: (theme: ThemeName) => void;
  onReset: () => void;
  /** Solo EPUB: estado de la vista bilingüe. */
  bilingualEnabled?: boolean;
  onBilingual?: (enabled: boolean) => void;
}

const SIZE_DELAY_MS = 140;

/** Ajustes de lectura: tema, tipografía, tamaño, interlineado, márgenes, espaciado y disposición. */
export function ReaderSettingsPanel({
  reading,
  theme,
  onReading,
  onTheme,
  onReset,
  bilingualEnabled,
  onBilingual,
}: ReaderSettingsPanelProps) {
  const [size, setSize] = useState(reading.fontSize);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef(false);
  const sizeRef = useRef(reading.fontSize);
  const onReadingRef = useRef(onReading);
  onReadingRef.current = onReading;

  useEffect(() => {
    setSize(reading.fontSize);
    sizeRef.current = reading.fontSize;
  }, [reading.fontSize]);

  // Al cerrar el panel con un cambio pendiente, se aplica en vez de perderse.
  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (pendingRef.current) {
        pendingRef.current = false;
        onReadingRef.current({ fontSize: sizeRef.current });
      }
    },
    [],
  );

  const commitSize = (raw: number) => {
    const { min, max, step } = READING_LIMITS.fontSize;
    const next = Math.min(max, Math.max(min, Math.round(raw / step) * step));
    setSize(next);
    sizeRef.current = next;
    pendingRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      pendingRef.current = false;
      onReadingRef.current({ fontSize: next });
    }, SIZE_DELAY_MS);
  };

  const activeFont = READING_FONT_OPTIONS.find((option) => option.value === reading.font);
  const { min: minSize, max: maxSize, step: sizeStep } = READING_LIMITS.fontSize;
  const isDefault =
    reading.font === DEFAULT_READING_PREFERENCES.font &&
    reading.fontSize === DEFAULT_READING_PREFERENCES.fontSize &&
    reading.lineHeight === DEFAULT_READING_PREFERENCES.lineHeight &&
    reading.margin === DEFAULT_READING_PREFERENCES.margin &&
    reading.justify === DEFAULT_READING_PREFERENCES.justify &&
    reading.paragraphSpacing === DEFAULT_READING_PREFERENCES.paragraphSpacing &&
    reading.layout === DEFAULT_READING_PREFERENCES.layout &&
    reading.pageTurnEffect === DEFAULT_READING_PREFERENCES.pageTurnEffect &&
    reading.keepScreenAwake === DEFAULT_READING_PREFERENCES.keepScreenAwake;

  return (
    <div className="reader-settings">
      <section className="reader-field">
        <h3 className="reader-field__label">Tema</h3>
        <SegmentedControl
          ariaLabel="Tema de lectura"
          value={theme}
          options={THEMES.map((value) => ({ value, label: THEME_LABELS[value] }))}
          onChange={onTheme}
        />
        <p className="reader-field__hint">El tema se aplica al área de lectura y al resto de la app.</p>
      </section>

      <section className="reader-field">
        <h3 className="reader-field__label">Tipografía</h3>
        <SegmentedControl
          ariaLabel="Tipografía"
          value={reading.font}
          options={READING_FONT_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
          onChange={(value) => onReading({ font: value })}
        />
        {activeFont && <p className="reader-field__hint">{activeFont.description}.</p>}
      </section>

      <section className="reader-field">
        <div className="reader-field__row">
          <h3 className="reader-field__label">Tamaño de letra</h3>
          <span className="reader-field__value">{size} px</span>
        </div>
        <div className="reader-size">
          <IconButton
            label="Reducir tamaño de letra"
            variant="soft"
            disabled={size <= minSize}
            onClick={() => commitSize(size - sizeStep)}
          >
            <span className="reader-size__glyph reader-size__glyph--small" aria-hidden="true">
              A−
            </span>
          </IconButton>
          <input
            type="range"
            className="reader-range"
            min={minSize}
            max={maxSize}
            step={sizeStep}
            value={size}
            aria-label="Tamaño de letra"
            aria-valuetext={`${size} píxeles`}
            onChange={(event) => commitSize(Number(event.currentTarget.value))}
          />
          <IconButton
            label="Aumentar tamaño de letra"
            variant="soft"
            disabled={size >= maxSize}
            onClick={() => commitSize(size + sizeStep)}
          >
            <span className="reader-size__glyph reader-size__glyph--large" aria-hidden="true">
              A+
            </span>
          </IconButton>
        </div>
      </section>

      <section className="reader-field">
        <h3 className="reader-field__label">Interlineado</h3>
        <SegmentedControl
          ariaLabel="Interlineado"
          value={String(reading.lineHeight)}
          options={READING_LINE_HEIGHT_OPTIONS.map((option) => ({ value: String(option.value), label: option.label }))}
          onChange={(value) => onReading({ lineHeight: Number(value) })}
        />
      </section>

      <section className="reader-field">
        <h3 className="reader-field__label">Márgenes</h3>
        <SegmentedControl
          ariaLabel="Márgenes"
          value={reading.margin}
          options={READING_MARGIN_OPTIONS}
          onChange={(value) => onReading({ margin: value })}
        />
      </section>

      <section className="reader-field">
        <h3 className="reader-field__label">Espaciado entre párrafos</h3>
        <SegmentedControl
          ariaLabel="Espaciado entre párrafos"
          value={String(reading.paragraphSpacing)}
          options={READING_PARAGRAPH_OPTIONS.map((option) => ({ value: String(option.value), label: option.label }))}
          onChange={(value) => onReading({ paragraphSpacing: Number(value) })}
        />
      </section>

      <section className="reader-field">
        <Switch
          checked={reading.justify}
          onChange={(next) => onReading({ justify: next })}
          label="Texto justificado"
          description="Alinea ambos lados del párrafo. Desactivado, el texto queda alineado a la izquierda."
        />
      </section>

      <section className="reader-field">
        <h3 className="reader-field__label">Disposición</h3>
        <SegmentedControl
          ariaLabel="Disposición del texto"
          value={reading.layout}
          options={READING_LAYOUT_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
          onChange={(value) => onReading({ layout: value })}
        />
        <p className="reader-field__hint">
          {READING_LAYOUT_OPTIONS.find((option) => option.value === reading.layout)?.description}.
        </p>
      </section>

      <section className="reader-field">
        <Switch
          checked={reading.pageTurnEffect}
          onChange={(next) => onReading({ pageTurnEffect: next })}
          label="Efecto de pasar página"
          description={
            reading.layout === 'paginated'
              ? 'Al cambiar de página, una hoja gira como en un libro de papel. Solo en el lector EPUB.'
              : 'Al cambiar de página, una hoja gira como en un libro de papel. Solo se aplica en la disposición paginada.'
          }
        />
      </section>

      <section className="reader-field">
        <Switch
          checked={reading.keepScreenAwake}
          onChange={(next) => onReading({ keepScreenAwake: next })}
          label="Mantener la pantalla encendida"
          description="Evita que la pantalla se apague mientras lees. Al salir del lector vuelve a comportarse como siempre."
        />
      </section>

      {onBilingual && (
        <section className="reader-field">
          <h3 className="reader-field__label">Traducción bilingüe</h3>
          <Switch
            checked={Boolean(bilingualEnabled)}
            onChange={onBilingual}
            label="Traducción bilingüe"
            description="Muestra bajo cada párrafo original su traducción guardada, sin modificar el libro."
          />
        </section>
      )}

      <div className="reader-settings__foot">
        <Button
          variant="ghost"
          size="sm"
          icon={<RotateCcw size={15} />}
          disabled={isDefault}
          onClick={onReset}
        >
          Restablecer ajustes de lectura
        </Button>
      </div>
    </div>
  );
}
