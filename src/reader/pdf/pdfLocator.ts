/**
 * Posición de lectura en un PDF: la página actual.
 *
 * El localizador se guarda como `page:12`, en el mismo campo `locator` que el
 * lector EPUB usa para el CFI, así el progreso y los marcadores funcionan igual
 * en ambos formatos.
 */
const PAGE_LOCATOR = /^page:(\d+)$/i;

export function pageLocator(page: number): string {
  return `page:${Math.max(1, Math.floor(page))}`;
}

/** Extrae el número de página de un localizador `page:N` (o null). */
export function parsePageLocator(locator: string | null | undefined): number | null {
  if (typeof locator !== 'string') return null;
  const match = PAGE_LOCATOR.exec(locator.trim());
  if (!match) return null;
  const page = Number(match[1]);
  return Number.isFinite(page) && page >= 1 ? Math.floor(page) : null;
}

/** Porcentaje leído al estar en una página (un decimal, como el lector EPUB). */
export function pagePercentage(page: number, totalPages: number): number {
  if (!Number.isFinite(totalPages) || totalPages < 1) return 0;
  const clamped = Math.min(totalPages, Math.max(1, page));
  return Math.min(100, Math.max(0, Math.round((clamped / totalPages) * 1000) / 10));
}

/** Etiqueta de posición que se muestra en el progreso y en los marcadores. */
export function pageChapterLabel(page: number, totalPages: number): string {
  return `Página ${page} de ${totalPages}`;
}
