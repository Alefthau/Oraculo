/** Rutas de la aplicación (HashRouter: todas viven tras «#»). */
export const ROUTES = {
  library: '/',
  search: '/search',
  book: (id: string) => `/book/${encodeURIComponent(id)}`,
  series: (id: string) => `/series/${encodeURIComponent(id)}`,
  collections: '/collections',
  diary: '/diario',
  diaryNew: '/diario/nueva',
  diaryEntry: (id: string) => `/diario/${encodeURIComponent(id)}`,
  collection: (id: string) => `/collections/${encodeURIComponent(id)}`,
  sources: '/sources',
  sharedLibrary: '/compartir',
  openCatalog: '/abrir-catalogo',
  sourceBrowser: (id: string) => `/sources/${encodeURIComponent(id)}`,
  cloudBrowser: (id: string) => `/sources/${encodeURIComponent(id)}/carpeta`,
  translations: '/translations',
  tools: '/herramientas',
  toolsEditor: '/herramientas/editor',
  toolsEditorBook: (id: string) => `/herramientas/editor/${encodeURIComponent(id)}`,
  toolsReview: '/herramientas/revision',
  toolsFolder: '/herramientas/carpeta',
  settings: '/settings',
  settingsSection: (section: string) => `/settings/${section}`,
  reader: (id: string) => `/read/${encodeURIComponent(id)}`,
} as const;

/** Patrones para <Route path>; los enlaces se construyen siempre con ROUTES. */
export const ROUTE_PATTERNS = {
  book: '/book/:bookId',
  collection: '/collections/:collectionId',
  diaryEntry: '/diario/:entryId',
  series: '/series/:seriesId',
  settingsSection: '/settings/:section',
  sourceBrowser: '/sources/:sourceId',
  cloudBrowser: '/sources/:sourceId/carpeta',
  toolsEditorBook: '/herramientas/editor/:bookId',
  reader: '/read/:bookId',
} as const;

export function searchPath(query: string): string {
  const clean = query.trim();
  return clean ? `/search?q=${encodeURIComponent(clean)}` : '/search';
}
