import type { Book, Tag } from '@/models';

/**
 * Normaliza el nombre de una etiqueta para comparar y evitar duplicados:
 * minúsculas, sin acentos ni signos, con espacios simples. «Ciencia Ficción»
 * y «ciencia ficcion» dan la misma clave.
 */
export function tagKey(name: string): string {
  return String(name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñç]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Nombre visible de una etiqueta: recorta, une espacios y pone la primera letra
 * en mayúscula; el resto se deja como lo escribió la persona (tildes incluidas).
 */
export function cleanTagName(name: string): string {
  const clean = String(name ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
  if (!clean) return clean;
  return clean.charAt(0).toLocaleUpperCase('es') + clean.slice(1);
}

/** Busca una etiqueta existente por su clave normalizada. */
export function findTagByName(tags: Tag[], name: string): Tag | undefined {
  const key = tagKey(name);
  if (!key) return undefined;
  return tags.find((tag) => tagKey(tag.name) === key);
}

/** Etiquetas ordenadas alfabéticamente (para sugerencias y filtros). */
export function sortTags(tags: Tag[]): Tag[] {
  return [...tags].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
}

/** Número de libros que usan cada etiqueta. */
export function tagUsageCounts(books: Book[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const book of books) {
    for (const tagId of book.tagIds ?? []) counts[tagId] = (counts[tagId] ?? 0) + 1;
  }
  return counts;
}

/** Filtra libros que tienen una etiqueta concreta. */
export function filterBooksByTag(books: Book[], tagId: string | null | undefined): Book[] {
  if (!tagId) return books;
  return books.filter((book) => (book.tagIds ?? []).includes(tagId));
}
