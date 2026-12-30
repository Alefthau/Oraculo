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
    description: 'Tu biblioteca digital personal: ordena tus libros, sigue tu lectura y escribe tu diario.',
    version: '0.15.0',
  },
  nav: {
    library: 'Biblioteca',
    diary: 'Diario',
    collections: 'Colecciones',
    sources: 'Fuentes',
    translations: 'Traducciones',
    tools: 'Herramientas',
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
