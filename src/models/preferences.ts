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

export const LIBRARY_SORTS = ['recent', 'title', 'author', 'progress'] as const;
export type LibrarySort = (typeof LIBRARY_SORTS)[number];

export const LIBRARY_SORT_LABELS: Record<LibrarySort, string> = {
  recent: 'Añadidos recientemente',
  title: 'Título (A–Z)',
  author: 'Autor (A–Z)',
  progress: 'Progreso de lectura',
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
}

export interface Preferences {
  theme: ThemeName;
  reducedMotion: boolean;
  libraryView: LibraryView;
  librarySort: LibrarySort;
  showProgress: boolean;
  reading: ReadingPreferences;
  /** Idioma al que se traducirán los libros por defecto (Fases 10–12). */
  translationTargetLanguage: string;
}
