/**
 * Textos de la interfaz en español.
 *
 * Toda la copia compartida vive aquí para poder añadir otros idiomas más
 * adelante sin buscar cadenas por los componentes. `Dictionary` es el tipo que
 * deberá cumplir cualquier traducción nueva.
 */
export const es = {
  meta: {
    name: 'Pliego',
    tagline: 'Biblioteca personal',
    description:
      'Tu biblioteca digital personal: ordena tus libros, sigue tu lectura y, muy pronto, traduce y escucha.',
    version: '0.6.0',
    phase: 12,
    phaseTitle: 'Traducción completa de libros: cola persistente y EPUB traducido',
    totalPhases: 15,
  },
  nav: {
    library: 'Biblioteca',
    collections: 'Colecciones',
    sources: 'Fuentes',
    translations: 'Traducciones',
    settings: 'Ajustes',
  },
  common: {
    demo: 'Demostración',
    demoData: 'Datos de demostración',
    close: 'Cerrar',
    cancel: 'Cancelar',
    back: 'Volver',
    retry: 'Reintentar',
    search: 'Buscar',
    phase: 'Fase',
  },
  library: {
    title: 'Biblioteca',
    searchPlaceholder: 'Buscar en tu biblioteca',
    addBooks: 'Añadir libros',
    continueReading: 'Continuar leyendo',
    recentlyAdded: 'Añadidos recientemente',
    favorites: 'Favoritos',
    allBooks: 'Toda la biblioteca',
    emptyTitle: 'Tu biblioteca te espera',
    emptyText:
      'Aquí vivirán tus libros: portadas, progreso de lectura y colecciones. Puedes empezar cargando una selección de demostración o preparar tus fuentes.',
  },
} as const;

export type Dictionary = typeof es;
