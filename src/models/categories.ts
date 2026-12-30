/**
 * Categorías de clasificación de libros (lista fija en español).
 * El orden es el que se muestra en el desplegable de la ficha del libro.
 */
export const BOOK_CATEGORIES = [
  'Novela',
  'Cuento',
  'Poesía',
  'Teatro',
  'Ensayo',
  'Historia',
  'Biografía',
  'Memorias',
  'Ciencia ficción',
  'Fantasía',
  'Misterio',
  'Novela negra',
  'Thriller',
  'Aventuras',
  'Romántica',
  'Terror',
  'Clásicos',
  'Filosofía',
  'Ciencia',
  'Divulgación científica',
  'Viajes',
  'Autoayuda',
  'Religión',
  'Arte',
  'Música',
  'Cómic',
  'Juvenil',
  'Infantil',
  'Referencia',
  'Diccionario',
  'Pedagogía',
  'Economía',
  'Política',
  'Derecho',
  'Medicina',
  'Tecnología',
  'Cocina',
  'Deporte',
  'Guías de viaje',
  'Otros',
] as const;

export type BookCategory = (typeof BOOK_CATEGORIES)[number];

/** Devuelve la categoría de la lista si coincide (sin distinguir mayúsculas/acentos). */
export function matchBookCategory(value: unknown): BookCategory | undefined {
  if (typeof value !== 'string') return undefined;
  const needle = value.trim().toLowerCase();
  if (!needle) return undefined;
  return BOOK_CATEGORIES.find((category) => category.toLowerCase() === needle);
}
