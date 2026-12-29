/** Rutas de la aplicación (HashRouter: todas viven tras «#»). */
export const ROUTES = {
  library: '/',
  search: '/search',
  book: (id: string) => `/book/${encodeURIComponent(id)}`,
  collections: '/collections',
  collection: (id: string) => `/collections/${encodeURIComponent(id)}`,
  sources: '/sources',
  translations: '/translations',
  settings: '/settings',
  settingsSection: (section: string) => `/settings/${section}`,
  reader: (id: string) => `/read/${encodeURIComponent(id)}`,
} as const;

/** Patrones para <Route path>; los enlaces se construyen siempre con ROUTES. */
export const ROUTE_PATTERNS = {
  book: '/book/:bookId',
  collection: '/collections/:collectionId',
  settingsSection: '/settings/:section',
  reader: '/read/:bookId',
} as const;

export function searchPath(query: string): string {
  const clean = query.trim();
  return clean ? `/search?q=${encodeURIComponent(clean)}` : '/search';
}
