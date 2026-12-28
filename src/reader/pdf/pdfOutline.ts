/**
 * Índice interno (marcadores del PDF): PDF.js devuelve un árbol con destinos
 * que pueden ser una cadena con nombre o un array con la referencia de página.
 * Aquí se aplana a una lista con sangría (`depth`) y el número de página real.
 */
export interface PdfOutlineEntry {
  id: string;
  title: string;
  /** Página (empezando en 1) o null si el destino no se puede resolver. */
  page: number | null;
  depth: number;
  bold?: boolean;
  italic?: boolean;
  /** Enlace externo, si la entrada es una URL. */
  url?: string;
}

export interface PdfOutlineItemLike {
  title?: string;
  bold?: boolean;
  italic?: boolean;
  dest?: string | Array<unknown> | null;
  url?: string | null;
  items?: PdfOutlineItemLike[] | null;
}

export type DestResolver = (dest: string | Array<unknown>) => Promise<number | null> | number | null;

function cleanTitle(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

function safeExternalUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const url = value.trim();
  return /^(https?:|mailto:)/i.test(url) ? url : undefined;
}

/**
 * Aplana el árbol del índice resolviendo cada destino a un número de página
 * (empezando en 1). Un destino que falla no descarta la entrada: queda sin
 * página pero visible en la lista.
 */
export async function flattenOutline(items: PdfOutlineItemLike[] | null | undefined, resolveDest: DestResolver): Promise<PdfOutlineEntry[]> {
  const entries: PdfOutlineEntry[] = [];

  const walk = async (list: PdfOutlineItemLike[] | null | undefined, depth: number): Promise<void> => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const title = cleanTitle(item.title);
      const children = Array.isArray(item.items) ? item.items : null;
      if (!title) {
        if (children) await walk(children, depth);
        continue;
      }
      let page: number | null = null;
      if (item.dest != null) {
        try {
          const resolved = await resolveDest(item.dest);
          if (typeof resolved === 'number' && Number.isFinite(resolved)) page = resolved;
        } catch {
          page = null;
        }
      }
      const url = safeExternalUrl(item.url);
      entries.push({
        id: `outline-${entries.length}`,
        title,
        page,
        depth,
        bold: item.bold ? true : undefined,
        italic: item.italic ? true : undefined,
        url,
      });
      if (children) await walk(children, depth + 1);
    }
  };

  await walk(items, 0);
  return entries;
}

/** Índice de la entrada que corresponde a una página (la última que empieza antes o en ella). */
export function findActiveOutlineIndex(entries: PdfOutlineEntry[], page: number): number {
  let active = -1;
  let bestPage = -1;
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry.page != null && entry.page <= page && entry.page >= bestPage) {
      bestPage = entry.page;
      active = index;
    }
  }
  return active;
}

/** Índice de la primera entrada que apunta exactamente a una página (o -1). */
export function findOutlineIndexForPage(entries: PdfOutlineEntry[], page: number): number {
  return entries.findIndex((entry) => entry.page === page);
}
