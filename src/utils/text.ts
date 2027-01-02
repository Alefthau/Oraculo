/** Utilidades de texto: normalización para búsquedas, iniciales y recortes. */

/**
 * Texto que ya está normalizado: solo ASCII imprimible en minúsculas, sin
 * tildes ni otros signos, con un único espacio entre palabras y sin espacios
 * en los extremos. En ese caso el resultado de normalizar es el propio texto.
 */
const ALREADY_NORMALIZED = /^[\x21-\x40\x5b-\x7e]+(?: [\x21-\x40\x5b-\x7e]+)*$/;

/** Minúsculas y sin diacríticos, para comparar búsquedas («García» = «garcia»). */
export function normalizeText(value: string): string {
  if (value === '') return '';
  if (ALREADY_NORMALIZED.test(value)) return value;
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Iniciales de un nombre («Miguel de Cervantes» → «MC»). */
export function initials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && !['de', 'del', 'la', 'las', 'los', 'y'].includes(w.toLowerCase()));
  return words
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
}

/** Recorta un texto a una longitud máxima añadiendo puntos suspensivos. */
export function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Convierte una lista de elementos en una frase legible («A», «A y B», «A, B y C»). */
export function joinNatural(items: string[], conjunction = 'y'): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(', ')} ${conjunction} ${items[items.length - 1]}`;
}
