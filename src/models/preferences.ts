/** Preferencias del usuario, persistidas en IndexedDB. */

export const THEMES = ['light', 'dark', 'sepia'] as const;
export type ThemeName = (typeof THEMES)[number];

export const THEME_LABELS: Record<ThemeName, string> = {
  light: 'Claro',
  dark: 'Oscuro',
  sepia: 'Sepia',
};

export const LIBRARY_VIEWS = ['grid', 'list'] as const;
export type LibraryView = (typeof LIBRARY_VIEWS)[number];

export const LIBRARY_SORTS = ['recent', 'title', 'author', 'progress', 'rating'] as const;
export type LibrarySort = (typeof LIBRARY_SORTS)[number];

export const LIBRARY_SORT_LABELS: Record<LibrarySort, string> = {
  recent: 'Añadidos recientemente',
  title: 'Título (A–Z)',
  author: 'Autor (A–Z)',
  progress: 'Progreso de lectura',
  rating: 'Valoración (mayor primero)',
};

/** Filtros de la biblioteca por valoración con estrellas. */
export const LIBRARY_RATING_FILTERS = ['all', '5', '4plus', '3plus', 'unrated'] as const;
export type LibraryRatingFilter = (typeof LIBRARY_RATING_FILTERS)[number];

export const LIBRARY_RATING_FILTER_LABELS: Record<LibraryRatingFilter, string> = {
  all: 'Cualquier valoración',
  '5': '5 estrellas',
  '4plus': '4 estrellas o más',
  '3plus': '3 estrellas o más',
  unrated: 'Sin valorar',
};

export const LIBRARY_FILTERS = ['all', 'reading', 'unread', 'finished', 'favorites'] as const;
export type LibraryFilter = (typeof LIBRARY_FILTERS)[number];

export const LIBRARY_FILTER_LABELS: Record<LibraryFilter, string> = {
  all: 'Todos',
  reading: 'Leyendo',
  unread: 'Sin leer',
  finished: 'Terminados',
  favorites: 'Favoritos',
};

export type ReadingFont = 'serif' | 'sans' | 'mono' | 'hyperlegible';
export type ReadingMargin = 'narrow' | 'medium' | 'wide';
/** Paginación horizontal o desplazamiento vertical continuo. */
export type ReadingLayout = 'paginated' | 'scrolled';

/** Ajustes que aplica el lector al texto del EPUB. */
export interface ReadingPreferences {
  font: ReadingFont;
  /** Tamaño en píxeles (16–28). */
  fontSize: number;
  /** Interlineado (1,4–2,0). */
  lineHeight: number;
  margin: ReadingMargin;
  justify: boolean;
  /** Espaciado entre párrafos, en em (0–2). */
  paragraphSpacing: number;
  /** Disposición del texto: paginación horizontal o desplazamiento vertical. */
  layout: ReadingLayout;
  /** Efecto de pasar página al avanzar o retroceder (solo EPUB paginado). */
  pageTurnEffect: boolean;
  /** Mantener la pantalla encendida mientras se lee. */
  keepScreenAwake: boolean;
}

export const TRANSLATION_STYLES = ['faithful', 'natural', 'literary', 'simple'] as const;
export type TranslationStyle = (typeof TRANSLATION_STYLES)[number];

/**
 * Parámetros de traducción con OpenRouter (Fase 10). Se guardan desde ya y los
 * usarán las Fases 11 y 12; todavía no se ha traducido ningún texto.
 */
export interface TranslationPreferences {
  /** Código ISO de dos letras del idioma al que se traduce. */
  targetLanguage: string;
  /** ID del modelo elegido (vacío si aún no hay ninguno). */
  model: string;
  style: TranslationStyle;
  /** Tamaño aproximado de cada bloque enviado, en caracteres. */
  blockSize: number;
  /** Incluir el bloque anterior como contexto. */
  contextBefore: boolean;
  /** Incluir el bloque siguiente como contexto. */
  contextAfter: boolean;
  /** Glosario en texto: una línea por término, «original = traducción». */
  glossary: string;
  /** Conservar cursivas, negritas, enlaces y notas del EPUB. */
  preserveTags: boolean;
  /** Reintentos ante errores transitorios (0–5). */
  retries: number;
}

export interface Preferences {
  theme: ThemeName;
  reducedMotion: boolean;
  libraryView: LibraryView;
  librarySort: LibrarySort;
  showProgress: boolean;
  reading: ReadingPreferences;
  /** Idioma de destino, modelo y parámetros de la traducción con OpenRouter. */
  translation: TranslationPreferences;
  /** Ajustes del visor de cómics (CBZ/CBR). */
  comic: ComicPreferences;
}

/** Encaje de la página del cómic en la pantalla. */
export const COMIC_FITS = ['width', 'page', 'original'] as const;
export type ComicFit = (typeof COMIC_FITS)[number];

export const COMIC_FIT_LABELS: Record<ComicFit, string> = {
  width: 'Ajustar al ancho',
  page: 'Página completa',
  original: 'Tamaño original',
};

/** Sentido de lectura del cómic: occidental (izquierda→derecha) o japonés (derecha→izquierda). */
export const COMIC_DIRECTIONS = ['ltr', 'rtl'] as const;
export type ComicDirection = (typeof COMIC_DIRECTIONS)[number];

export const COMIC_DIRECTION_LABELS: Record<ComicDirection, string> = {
  ltr: 'Izquierda → derecha',
  rtl: 'Derecha → izquierda',
};

export interface ComicPreferences {
  fit: ComicFit;
  /** Mostrar dos páginas a la vez cuando la pantalla es lo bastante ancha. */
  doublePage: boolean;
  direction: ComicDirection;
}
