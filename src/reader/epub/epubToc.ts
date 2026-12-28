/**
 * Índice (tabla de contenidos) del EPUB.
 *
 * EPUB.js devuelve el índice como un árbol de `NavItem` con enlaces relativos
 * al documento de navegación, mientras que el spine usa rutas relativas al
 * OPF. Aquí se aplana el árbol y se resuelve a qué sección del spine apunta
 * cada entrada, con heurísticas tolerantes para EPUB de cualquier origen.
 */

export interface RawNavItem {
  id?: string | number;
  href?: string;
  label?: string;
  subitems?: RawNavItem[];
}

export interface TocEntry {
  id: string;
  /** Enlace original del índice (puede incluir #ancla). */
  href: string;
  label: string;
  /** 0 para entradas de primer nivel. */
  depth: number;
  /** Índice en el spine; -1 si no se pudo resolver. */
  sectionIndex: number;
  fragment?: string;
  /** true si la entrada se ha generado a partir del spine (el EPUB no traía índice). */
  synthetic?: boolean;
}

/** Normaliza una ruta de archivo dentro del EPUB: sin ./, sin / inicial, con / simple. */
export function normalizePath(value: string): string {
  let path = value.split('#')[0].split('?')[0].trim();
  try {
    path = decodeURIComponent(path);
  } catch {
    // Si no es una URL válida se deja tal cual.
  }
  path = path.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/{2,}/g, '/');
  return path.replace(/^\.\//, '');
}

export function splitFragment(href: string): { path: string; fragment?: string } {
  const index = href.indexOf('#');
  if (index < 0) return { path: normalizePath(href) };
  const fragment = href.slice(index + 1).trim();
  return { path: normalizePath(href.slice(0, index)), fragment: fragment || undefined };
}

export function dirname(path: string): string {
  const clean = normalizePath(path);
  const index = clean.lastIndexOf('/');
  return index < 0 ? '' : clean.slice(0, index + 1);
}

/** Une un directorio y una ruta relativa resolviendo los «..». */
export function joinPath(dir: string, href: string): string {
  const base = dir.endsWith('/') || dir === '' ? dir : `${dir}/`;
  const parts = `${base}${href}`.split('/');
  const result: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') result.pop();
    else result.push(part);
  }
  return result.join('/');
}

function cleanLabel(label: string | undefined, fallback: string): string {
  const text = (label ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return fallback;
  return text.length > 180 ? `${text.slice(0, 179).trimEnd()}…` : text;
}

/**
 * Encuentra el índice del spine al que apunta un href del TOC.
 * Prueba con la ruta tal cual, relativa al documento de navegación y, por
 * último, comparando solo el final de la ruta (libros con carpetas distintas).
 */
export function resolveSectionIndex(href: string, options: { navPath?: string; spineHrefs: string[] }): number {
  const { path } = splitFragment(href);
  if (!path) return -1;
  const normalizedSpine = options.spineHrefs.map((item) => normalizePath(item));
  const candidates = [path];
  if (options.navPath) {
    const fromNav = joinPath(dirname(options.navPath), path);
    if (fromNav !== path) candidates.push(fromNav);
  }
  for (const candidate of candidates) {
    const exact = normalizedSpine.indexOf(candidate);
    if (exact >= 0) return exact;
  }
  for (const candidate of candidates) {
    const bySuffix = normalizedSpine.findIndex(
      (item) => item === candidate || item.endsWith(`/${candidate}`) || candidate.endsWith(`/${item}`),
    );
    if (bySuffix >= 0) return bySuffix;
  }
  return -1;
}

/** Convierte el árbol de navegación de EPUB.js en una lista plana ordenada. */
export function flattenToc(
  items: RawNavItem[] | undefined,
  options: { navPath?: string; spineHrefs: string[] },
): TocEntry[] {
  const entries: TocEntry[] = [];
  let counter = 0;

  const visit = (nodes: RawNavItem[] | undefined, depth: number): void => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const href = typeof node.href === 'string' ? node.href : '';
      const label = cleanLabel(node.label, `Sección ${entries.length + 1}`);
      if (href) {
        const { fragment } = splitFragment(href);
        entries.push({
          id: node.id != null ? String(node.id) : `toc-${counter}`,
          href,
          label,
          depth,
          sectionIndex: resolveSectionIndex(href, options),
          fragment,
        });
        counter += 1;
      }
      if (Array.isArray(node.subitems) && node.subitems.length > 0) visit(node.subitems, depth + 1);
    }
  };

  visit(items, 0);
  return entries;
}

/**
 * Índice sintético para EPUB sin tabla de contenidos: una entrada por sección
 * lineal del spine. Nunca se inventan títulos: se numeran las secciones.
 */
export function synthesizeToc(spineHrefs: string[]): TocEntry[] {
  const entries: TocEntry[] = [];
  spineHrefs.forEach((href, index) => {
    entries.push({
      id: `spine-${index}`,
      href,
      label: index === 0 ? 'Inicio' : `Sección ${index + 1}`,
      depth: 0,
      sectionIndex: index,
      synthetic: true,
    });
  });
  return entries;
}

/**
 * Entrada del índice que corresponde a una sección del spine: la última que
 * empieza en esa sección o antes. Si una misma sección tiene varias entradas
 * (un capítulo y sus subapartados con #ancla), manda la entrada sin ancla,
 * que es el comienzo real del capítulo.
 */
export function findEntryIndexForSection(entries: TocEntry[], sectionIndex: number): number {
  let best = -1;
  let bestSection = -1;
  entries.forEach((entry, index) => {
    if (entry.sectionIndex < 0 || entry.sectionIndex > sectionIndex) return;
    if (entry.sectionIndex > bestSection) {
      best = index;
      bestSection = entry.sectionIndex;
      return;
    }
    if (entry.sectionIndex === bestSection) {
      const current = entries[best];
      if (current && current.fragment && !entry.fragment) best = index;
    }
  });
  return best;
}

export function findEntryForSection(entries: TocEntry[], sectionIndex: number): TocEntry | undefined {
  const index = findEntryIndexForSection(entries, sectionIndex);
  return index >= 0 ? entries[index] : undefined;
}

/** Siguiente entrada con sección distinta (para «capítulo siguiente»). */
export function findNextEntry(entries: TocEntry[], currentSection: number): TocEntry | undefined {
  return entries.find((entry) => entry.sectionIndex > currentSection);
}

/** Entrada anterior con sección distinta (para «capítulo anterior»). */
export function findPreviousEntry(entries: TocEntry[], currentSection: number): TocEntry | undefined {
  // La sección anterior más cercana; dentro de ella, su entrada sin ancla
  // (el comienzo del capítulo) si existe.
  let targetSection = -1;
  let best: TocEntry | undefined;
  for (const entry of entries) {
    if (entry.sectionIndex < 0 || entry.sectionIndex >= currentSection) continue;
    if (entry.sectionIndex > targetSection) {
      targetSection = entry.sectionIndex;
      best = entry;
    } else if (entry.sectionIndex === targetSection && best?.fragment && !entry.fragment) {
      best = entry;
    }
  }
  return best;
}

/** Etiqueta legible del capítulo para una sección (o null si no hay índice). */
export function chapterLabelForSection(entries: TocEntry[], sectionIndex: number): string | null {
  const entry = findEntryForSection(entries, sectionIndex);
  if (!entry) return null;
  return entry.label;
}
