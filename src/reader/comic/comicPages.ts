/**
 * Utilidades puras para cómics (CBZ/CBR): nombres de página en orden natural,
 * lectura de `ComicInfo.xml`, deducción de serie y número desde el nombre del
 * archivo y agrupación de páginas en pliegos (página individual o doble).
 *
 * No toca el DOM salvo para analizar XML con DOMParser (ComicInfo.xml).
 */

export const COMIC_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'] as const;

const IMAGE_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

function extensionOf(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** Tipo MIME de una imagen de cómic según su extensión. */
export function comicImageMime(name: string): string {
  return IMAGE_MIME[extensionOf(name)] ?? 'image/jpeg';
}

/** ¿El nombre de archivo es una imagen de página de cómic? */
export function isComicImage(name: string): boolean {
  return (COMIC_IMAGE_EXTENSIONS as readonly string[]).includes(extensionOf(name));
}

/** Entradas que nunca son páginas: metadatos de macOS, ocultos o ComicInfo.xml. */
export function isJunkComicEntry(name: string): boolean {
  const normalized = name.replace(/\\/g, '/');
  const base = normalized.split('/').pop() ?? '';
  if (normalized.startsWith('__MACOSX/') || normalized.includes('/__MACOSX/')) return true;
  if (base.startsWith('._') || base.startsWith('.')) return true;
  return false;
}

/**
 * Compara dos nombres en orden natural: «p2.jpg» va antes que «p10.jpg».
 * Ignora mayúsculas y compara las secuencias de dígitos como números.
 */
export function naturalCompare(a: string, b: string): number {
  const left = a.toLowerCase().match(/\d+|\D+/g) ?? [];
  const right = b.toLowerCase().match(/\d+|\D+/g) ?? [];
  const length = Math.min(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const x = left[index];
    const y = right[index];
    const xIsNumber = /^\d/.test(x);
    const yIsNumber = /^\d/.test(y);
    if (xIsNumber && yIsNumber) {
      const numericX = Number(x);
      const numericY = Number(y);
      if (numericX !== numericY) return numericX - numericY;
      if (x.length !== y.length) return x.length - y.length;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  if (left.length !== right.length) return left.length - right.length;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Filtra las entradas que son páginas y las ordena en orden natural. */
export function sortComicPages(names: string[]): string[] {
  return names.filter((name) => !isJunkComicEntry(name) && isComicImage(name)).sort(naturalCompare);
}

export interface ComicInfo {
  title?: string;
  series?: string;
  number?: number;
  writer?: string;
  publisher?: string;
  summary?: string;
  year?: number;
  month?: number;
  day?: number;
  language?: string;
  genre?: string[];
  pageCount?: number;
  scanInformation?: string;
}

function childText(root: Element, name: string): string {
  const children = Array.from(root.children ?? []);
  const found = children.find((child) => (child.localName || child.nodeName || '').toLowerCase() === name.toLowerCase());
  return (found?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Lee `ComicInfo.xml` (el estándar de facto de los cómics digitales).
 * Devuelve `undefined` si el XML no es válido: los metadatos son opcionales.
 */
export function parseComicInfoXml(xml: string): ComicInfo | undefined {
  if (!xml || typeof DOMParser === 'undefined') return undefined;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(xml, 'application/xml');
  } catch {
    return undefined;
  }
  if (doc.getElementsByTagName('parsererror').length > 0) return undefined;
  const root = doc.documentElement;
  if (!root || (root.localName || root.nodeName || '').toLowerCase() !== 'comicinfo') return undefined;

  const info: ComicInfo = {};
  const title = childText(root, 'Title');
  if (title) info.title = title;
  const series = childText(root, 'Series');
  if (series) info.series = series;
  const numberText = childText(root, 'Number');
  const number = Number(numberText.replace(',', '.'));
  if (numberText && Number.isFinite(number) && number > 0) info.number = number;
  const writer = childText(root, 'Writer');
  if (writer) info.writer = writer;
  const publisher = childText(root, 'Publisher');
  if (publisher) info.publisher = publisher;
  const summary = childText(root, 'Summary');
  if (summary) info.summary = summary;
  const year = parseInt(childText(root, 'Year'), 10);
  if (Number.isFinite(year) && year > 0) info.year = year;
  const month = parseInt(childText(root, 'Month'), 10);
  if (Number.isFinite(month) && month >= 1 && month <= 12) info.month = month;
  const day = parseInt(childText(root, 'Day'), 10);
  if (Number.isFinite(day) && day >= 1 && day <= 31) info.day = day;
  const language = childText(root, 'LanguageISO');
  if (language) info.language = language;
  const genre = childText(root, 'Genre');
  if (genre) {
    info.genre = genre
      .split(/[,;]/)
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  const pageCount = parseInt(childText(root, 'PageCount'), 10);
  if (Number.isFinite(pageCount) && pageCount > 0) info.pageCount = pageCount;
  const scanInformation = childText(root, 'ScanInformation');
  if (scanInformation) info.scanInformation = scanInformation;
  return info;
}

export interface ComicFileNameInfo {
  series?: string;
  number?: number;
  /** Nombre base limpio (sin extensión ni separadores sobrantes). */
  base: string;
}

/**
 * Deduce serie y número del nombre del archivo, por ejemplo:
 * «Sandman - 03.cbz», «Sandman #12.cbz», «Sandman v02 (2020).cbz»,
 * «Sandman tomo 3.cbz» o «Sandman 012.cbz». Si no hay un número claro, solo
 * devuelve el nombre base como posible título.
 */
export function parseComicFileName(fileName: string): ComicFileNameInfo {
  const base = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) return { base: '' };

  const patterns: RegExp[] = [
    /^(.*?)[\s\-–—]*[#]\s*0*(\d{1,4})(?:\s*\(.*\))?$/,
    /^(.*?)[\s\-–—]*(?:n[ºo°]\.?|no\.?|vol\.?|v|tomo|book|libro|tom)\s*0*(\d{1,4})(?:\s*\(.*\))?$/i,
    /^(.*?)\s+[-–—]\s+0*(\d{1,4})(?:\s*\(.*\))?$/,
    /^(.*?)\s+0*(\d{1,4})(?:\s*\(.*\))?$/,
  ];
  for (const pattern of patterns) {
    const match = base.match(pattern);
    if (!match) continue;
    const series = match[1].replace(/[\s\-–—:,.]+$/, '').trim();
    const number = parseInt(match[2], 10);
    if (!Number.isFinite(number)) continue;
    if (!series) {
      // Solo hay número: no se inventa una serie, pero sí se conserva el número.
      return { base, number };
    }
    return { series, number, base };
  }
  return { base };
}

export interface SpreadOptions {
  doublePage: boolean;
  /** La primera página (portada) se muestra sola aunque el doble página esté activo. */
  coverAlone?: boolean;
}

/**
 * Agrupa las páginas (índices desde 0) en pliegos: de una en una o de dos en
 * dos. Con doble página, la portada va sola y después se emparejan (1,2),
 * (3,4)… como en un cómic en papel. El orden de lectura (LTR/RTL) se aplica
 * al mostrar el pliego, no aquí.
 */
export function buildSpreads(pageCount: number, options: SpreadOptions): number[][] {
  const spreads: number[][] = [];
  if (pageCount <= 0) return spreads;
  if (!options.doublePage) {
    for (let index = 0; index < pageCount; index += 1) spreads.push([index]);
    return spreads;
  }
  const coverAlone = options.coverAlone !== false;
  let index = 0;
  if (coverAlone) {
    spreads.push([0]);
    index = 1;
  }
  while (index < pageCount) {
    if (index + 1 < pageCount) spreads.push([index, index + 1]);
    else spreads.push([index]);
    index += 2;
  }
  return spreads;
}

/** Índice del pliego que contiene una página (0 si no se encuentra). */
export function spreadIndexForPage(spreads: number[][], pageIndex: number): number {
  for (let index = 0; index < spreads.length; index += 1) {
    if (spreads[index].includes(pageIndex)) return index;
  }
  return 0;
}
