import type { CSSProperties } from 'react';
import {
  COMIC_DIRECTIONS,
  COMIC_FITS,
  LIBRARY_FILTERS,
  LIBRARY_SORTS,
  LIBRARY_VIEWS,
  THEMES,
  type ComicDirection,
  type ComicFit,
  type ComicPreferences,
  type LibraryFilter,
  type LibrarySort,
  type LibraryView,
  type Preferences,
  type ReadingFont,
  type ReadingLayout,
  type ReadingMargin,
  type ThemeName,
  type TranslationPreferences,
  type TranslationStyle,
} from '@/models';

export const DEFAULT_READING_PREFERENCES = {
  font: 'serif',
  fontSize: 19,
  lineHeight: 1.65,
  margin: 'medium',
  justify: false,
  paragraphSpacing: 0.6,
  layout: 'paginated',
  pageTurnEffect: true,
  keepScreenAwake: true,
} as const satisfies Preferences['reading'];

export const DEFAULT_TRANSLATION_PREFERENCES: TranslationPreferences = {
  targetLanguage: 'es',
  model: '',
  style: 'natural',
  blockSize: 1500,
  contextBefore: true,
  contextAfter: false,
  glossary: '',
  preserveTags: true,
  retries: 2,
};

export const DEFAULT_COMIC_PREFERENCES: ComicPreferences = {
  fit: 'width',
  doublePage: true,
  direction: 'ltr',
};

export const DEFAULT_PREFERENCES: Preferences = {
  theme: 'light',
  reducedMotion: false,
  libraryView: 'grid',
  librarySort: 'recent',
  showProgress: true,
  reading: { ...DEFAULT_READING_PREFERENCES },
  translation: { ...DEFAULT_TRANSLATION_PREFERENCES },
  comic: { ...DEFAULT_COMIC_PREFERENCES },
};

/** Color de la barra del navegador en cada tema. */
export const THEME_COLORS: Record<ThemeName, string> = {
  light: '#F4EFE6',
  dark: '#111413',
  sepia: '#EFE2CB',
};

/** Clave de localStorage donde se refleja solo el tema para pintar sin parpadeo. */
export const THEME_MIRROR_KEY = 'folio.theme';

/**
 * Familias tipográficas del lector. Todas funcionan sin conexión: Literata,
 * Inter y Atkinson Hyperlegible se descargan con la app; la monoespaciada usa
 * las fuentes del sistema.
 */
export const READING_FONT_STACKS: Record<ReadingFont, string> = {
  serif: "'Literata', Georgia, 'Times New Roman', serif",
  sans: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
  mono: "ui-monospace, 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', 'Courier New', monospace",
  hyperlegible: "'Atkinson Hyperlegible', 'Inter', system-ui, sans-serif",
};

export const READING_FONT_OPTIONS = [
  { value: 'serif', label: 'Serif', description: 'Literata, pensada para leer' },
  { value: 'sans', label: 'Sans', description: 'Inter, limpia y neutra' },
  { value: 'mono', label: 'Mono', description: 'Monoespaciada del sistema, para quien lee mejor con letras de ancho fijo' },
  { value: 'hyperlegible', label: 'Hyperlegible', description: 'Atkinson Hyperlegible, de letras muy distinguibles, pensada para baja visión' },
] as const satisfies ReadonlyArray<{ value: ReadingFont; label: string; description: string }>;

export const READING_MARGIN_OPTIONS: Array<{ value: ReadingMargin; label: string }> = [
  { value: 'narrow', label: 'Estrechos' },
  { value: 'medium', label: 'Medios' },
  { value: 'wide', label: 'Amplios' },
];

/** Tres niveles de interlineado para el panel del lector. */
export const READING_LINE_HEIGHT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1.4, label: 'Compacto' },
  { value: 1.65, label: 'Normal' },
  { value: 1.9, label: 'Amplio' },
];

/** Tres niveles de separación entre párrafos (en em). */
export const READING_PARAGRAPH_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'Mínimo' },
  { value: 0.6, label: 'Normal' },
  { value: 1.2, label: 'Amplio' },
];

export const READING_LAYOUT_OPTIONS: Array<{ value: ReadingLayout; label: string; description: string }> = [
  { value: 'paginated', label: 'Paginado', description: 'Páginas que pasan de una en una, como un libro en papel' },
  { value: 'scrolled', label: 'Vertical', description: 'Desplazamiento continuo hacia abajo' },
];

export const TRANSLATION_LANGUAGES: Array<{ code: string; label: string }> = [
  { code: 'es', label: 'Español' },
  { code: 'en', label: 'Inglés' },
  { code: 'fr', label: 'Francés' },
  { code: 'de', label: 'Alemán' },
  { code: 'it', label: 'Italiano' },
  { code: 'pt', label: 'Portugués' },
  { code: 'ca', label: 'Catalán' },
  { code: 'gl', label: 'Gallego' },
  { code: 'eu', label: 'Euskera' },
];

export const TRANSLATION_STYLE_OPTIONS: Array<{ value: TranslationStyle; label: string; description: string }> = [
  { value: 'faithful', label: 'Fiel al original', description: 'Respeta el ritmo y las palabras del autor, aunque suene algo extranjero.' },
  { value: 'natural', label: 'Natural y fluida', description: 'Suena como si se hubiera escrito en tu idioma, sin traicionar el sentido.' },
  { value: 'literary', label: 'Literaria', description: 'Cuida el estilo, las imágenes y el tono propio de una obra literaria.' },
  { value: 'simple', label: 'Sencilla y clara', description: 'Frases directas y vocabulario asequible, útil para textos difíciles.' },
];

export const TRANSLATION_BLOCK_SIZE_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 800, label: 'Pequeño · ~800 caracteres' },
  { value: 1500, label: 'Medio · ~1.500 caracteres' },
  { value: 2500, label: 'Grande · ~2.500 caracteres' },
  { value: 4000, label: 'Muy grande · ~4.000 caracteres' },
];

export const TRANSLATION_RETRY_OPTIONS: number[] = [0, 1, 2, 3, 4, 5];

export const TRANSLATION_LIMITS = {
  blockSize: { min: 400, max: 6000 },
  retries: { min: 0, max: 5 },
  glossaryLength: 4000,
  modelLength: 200,
} as const;

export const READING_LIMITS = {
  fontSize: { min: 15, max: 28, step: 1 },
  lineHeight: { min: 1.3, max: 2.1, step: 0.05 },
  paragraphSpacing: { min: 0, max: 2, step: 0.1 },
} as const;

function isTheme(value: unknown): value is ThemeName {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

function isLibraryView(value: unknown): value is LibraryView {
  return typeof value === 'string' && (LIBRARY_VIEWS as readonly string[]).includes(value);
}

function isLibrarySort(value: unknown): value is LibrarySort {
  return typeof value === 'string' && (LIBRARY_SORTS as readonly string[]).includes(value);
}

function isReadingFont(value: unknown): value is ReadingFont {
  return typeof value === 'string' && READING_FONT_OPTIONS.some((option) => option.value === value);
}

function isReadingLayout(value: unknown): value is ReadingLayout {
  return value === 'paginated' || value === 'scrolled';
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function isTranslationStyle(value: unknown): value is TranslationStyle {
  return typeof value === 'string' && TRANSLATION_STYLE_OPTIONS.some((option) => option.value === value);
}

function isComicFit(value: unknown): value is ComicFit {
  return typeof value === 'string' && (COMIC_FITS as readonly string[]).includes(value);
}

function isComicDirection(value: unknown): value is ComicDirection {
  return typeof value === 'string' && (COMIC_DIRECTIONS as readonly string[]).includes(value);
}

function normalizeComic(input: unknown): ComicPreferences {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<ComicPreferences>;
  return {
    fit: isComicFit(raw.fit) ? raw.fit : DEFAULT_COMIC_PREFERENCES.fit,
    doublePage: typeof raw.doublePage === 'boolean' ? raw.doublePage : DEFAULT_COMIC_PREFERENCES.doublePage,
    direction: isComicDirection(raw.direction) ? raw.direction : DEFAULT_COMIC_PREFERENCES.direction,
  };
}

function normalizeTranslation(input: unknown, legacyTargetLanguage: unknown): TranslationPreferences {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<TranslationPreferences>;
  const targetSource = raw.targetLanguage ?? legacyTargetLanguage;
  const targetLanguage =
    typeof targetSource === 'string' && /^[a-z]{2}$/i.test(targetSource.trim())
      ? targetSource.trim().toLowerCase()
      : DEFAULT_TRANSLATION_PREFERENCES.targetLanguage;
  return {
    targetLanguage,
    model:
      typeof raw.model === 'string'
        ? raw.model.trim().slice(0, TRANSLATION_LIMITS.modelLength)
        : DEFAULT_TRANSLATION_PREFERENCES.model,
    style: isTranslationStyle(raw.style) ? raw.style : DEFAULT_TRANSLATION_PREFERENCES.style,
    blockSize: Math.round(
      clampNumber(
        raw.blockSize,
        TRANSLATION_LIMITS.blockSize.min,
        TRANSLATION_LIMITS.blockSize.max,
        DEFAULT_TRANSLATION_PREFERENCES.blockSize,
      ),
    ),
    contextBefore:
      typeof raw.contextBefore === 'boolean' ? raw.contextBefore : DEFAULT_TRANSLATION_PREFERENCES.contextBefore,
    contextAfter:
      typeof raw.contextAfter === 'boolean' ? raw.contextAfter : DEFAULT_TRANSLATION_PREFERENCES.contextAfter,
    glossary:
      typeof raw.glossary === 'string'
        ? raw.glossary.slice(0, TRANSLATION_LIMITS.glossaryLength)
        : DEFAULT_TRANSLATION_PREFERENCES.glossary,
    preserveTags:
      typeof raw.preserveTags === 'boolean' ? raw.preserveTags : DEFAULT_TRANSLATION_PREFERENCES.preserveTags,
    retries: Math.round(
      clampNumber(
        raw.retries,
        TRANSLATION_LIMITS.retries.min,
        TRANSLATION_LIMITS.retries.max,
        DEFAULT_TRANSLATION_PREFERENCES.retries,
      ),
    ),
  };
}

/**
 * Convierte cualquier valor leído del almacenamiento en unas preferencias
 * válidas: completa lo que falte con los valores por defecto y descarta lo
 * que no reconoce (por ejemplo, tras una actualización de la app).
 */
export function normalizePreferences(input: unknown): Preferences {
  const raw = (input ?? {}) as Partial<Preferences> & {
    reading?: Partial<Preferences['reading']>;
    /** Formato anterior a la Fase 10: idioma de destino en la raíz. */
    translationTargetLanguage?: unknown;
  };
  const reading: Partial<Preferences['reading']> =
    raw.reading && typeof raw.reading === 'object' ? raw.reading : {};
  const margin: ReadingMargin = ['narrow', 'medium', 'wide'].includes(reading.margin as string)
    ? (reading.margin as ReadingMargin)
    : DEFAULT_PREFERENCES.reading.margin;

  return {
    theme: isTheme(raw.theme) ? raw.theme : DEFAULT_PREFERENCES.theme,
    reducedMotion: typeof raw.reducedMotion === 'boolean' ? raw.reducedMotion : DEFAULT_PREFERENCES.reducedMotion,
    libraryView: isLibraryView(raw.libraryView) ? raw.libraryView : DEFAULT_PREFERENCES.libraryView,
    librarySort: isLibrarySort(raw.librarySort) ? raw.librarySort : DEFAULT_PREFERENCES.librarySort,
    showProgress: typeof raw.showProgress === 'boolean' ? raw.showProgress : DEFAULT_PREFERENCES.showProgress,
    reading: {
      font: isReadingFont(reading.font) ? reading.font : DEFAULT_PREFERENCES.reading.font,
      fontSize: clampNumber(reading.fontSize, READING_LIMITS.fontSize.min, READING_LIMITS.fontSize.max, DEFAULT_PREFERENCES.reading.fontSize),
      lineHeight: Math.round(
        clampNumber(
          reading.lineHeight,
          READING_LIMITS.lineHeight.min,
          READING_LIMITS.lineHeight.max,
          DEFAULT_PREFERENCES.reading.lineHeight,
        ) * 100,
      ) / 100,
      margin,
      justify: typeof reading.justify === 'boolean' ? reading.justify : DEFAULT_PREFERENCES.reading.justify,
      paragraphSpacing:
        Math.round(
          clampNumber(
            reading.paragraphSpacing,
            READING_LIMITS.paragraphSpacing.min,
            READING_LIMITS.paragraphSpacing.max,
            DEFAULT_PREFERENCES.reading.paragraphSpacing,
          ) * 10,
        ) / 10,
      layout: isReadingLayout(reading.layout) ? reading.layout : DEFAULT_PREFERENCES.reading.layout,
      pageTurnEffect:
        typeof reading.pageTurnEffect === 'boolean'
          ? reading.pageTurnEffect
          : DEFAULT_PREFERENCES.reading.pageTurnEffect,
      keepScreenAwake:
        typeof reading.keepScreenAwake === 'boolean'
          ? reading.keepScreenAwake
          : DEFAULT_PREFERENCES.reading.keepScreenAwake,
    },
    translation: normalizeTranslation(raw.translation, raw.translationTargetLanguage),
    comic: normalizeComic(raw.comic),
  };
}

/** Valida un filtro de biblioteca recibido por URL o estado. */
export function isLibraryFilter(value: unknown): value is LibraryFilter {
  return typeof value === 'string' && (LIBRARY_FILTERS as readonly string[]).includes(value);
}

/** Aplica el tema y la preferencia de movimiento al documento. */
export function applyPreferencesToDocument(preferences: Preferences): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = preferences.theme;
  root.dataset.reduceMotion = String(preferences.reducedMotion);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLORS[preferences.theme]);
  try {
    window.localStorage.setItem(THEME_MIRROR_KEY, preferences.theme);
  } catch {
    // localStorage puede no estar disponible (modo privado estricto); no es crítico.
  }
}

/** Estilos en línea del texto de lectura según las preferencias. */
export function readingStyle(
  preferences: Pick<Preferences['reading'], 'font' | 'fontSize' | 'lineHeight' | 'margin' | 'justify'>,
): CSSProperties {
  const marginRem = preferences.margin === 'narrow' ? 0.75 : preferences.margin === 'wide' ? 2.5 : 1.5;
  return {
    fontFamily: READING_FONT_STACKS[preferences.font],
    fontSize: `${preferences.fontSize}px`,
    lineHeight: preferences.lineHeight,
    paddingInline: `${marginRem}rem`,
    textAlign: preferences.justify ? 'justify' : 'left',
  };
}
