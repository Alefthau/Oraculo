/**
 * Texto y geometría de una página de PDF.
 *
 * Todo aquí es puro (sin DOM ni PDF.js): recibe los elementos de texto que
 * devuelve `page.getTextContent()` y calcula el texto de la página, las
 * coincidencias de búsqueda, los fragmentos para mostrar y los rectángulos
 * (en coordenadas del PDF) que ocupan, para pintar los resaltados encima de la
 * página sin modificar el documento original.
 */

/** Dimensiones de la página tal como las expone PDF.js (`viewport.rawDims`). */
export interface PdfRawDims {
  pageWidth: number;
  pageHeight: number;
  pageX: number;
  pageY: number;
}

/** Lo mínimo que usamos de un `TextItem` de PDF.js. */
export interface PdfTextItemLike {
  str: string;
  transform: number[];
  width: number;
  height?: number;
  hasEOL?: boolean;
  fontName?: string;
}

/** Rectángulo en coordenadas del PDF (origen abajo a la izquierda), normalizado. */
export interface PdfRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface PdfSearchMatch {
  /** Página, empezando en 1. */
  page: number;
  /** Índice de la coincidencia dentro de la página (empezando en 0). */
  index: number;
  /** Posición en el texto normalizado de la página. */
  start: number;
  end: number;
  before: string;
  match: string;
  after: string;
  /** Rectángulos que ocupa la coincidencia, en coordenadas del PDF. */
  rects: PdfRect[];
}

/** Posición de un elemento de texto dentro del texto plano de la página. */
export interface PageTextLayout {
  /** Índice del elemento original en `items`. */
  index: number;
  /** Posición (en caracteres) del texto del elemento dentro de `raw`. */
  start: number;
  end: number;
  /** Matriz del elemento en el espacio de la página sin rotar y a escala 1 (y hacia abajo). */
  tx: number[];
  /** Altura de la fuente en unidades del PDF. */
  fontHeight: number;
  /** Ancho del texto en unidades del PDF. */
  width: number;
}

export interface BuiltPageText {
  /** Texto de la página con saltos de línea y espacios donde tocan. */
  raw: string;
  layouts: PageTextLayout[];
}

export interface NormalizedText {
  /** Texto en minúsculas, sin tildes y con espacios simples. */
  text: string;
  /** `map[i]` es la posición en el texto original del carácter `i` normalizado. */
  map: number[];
}

export interface PdfTextFragment {
  before: string;
  match: string;
  after: string;
}

/** Multiplica dos matrices afines de 6 elementos (igual que `Util.transform`). */
export function multiplyTransforms(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

/** Aplica una matriz afín a un punto. */
export function applyTransform(point: [number, number], matrix: number[]): [number, number] {
  return [matrix[0] * point[0] + matrix[2] * point[1] + matrix[4], matrix[1] * point[0] + matrix[3] * point[1] + matrix[5]];
}

/**
 * Matriz que pasa del espacio del PDF (y hacia arriba) al de la página sin
 * rotar y a escala 1 con el origen arriba a la izquierda (y hacia abajo), que
 * es el que usa PDF.js para colocar la capa de texto.
 */
export function pageTextTransform(dims: PdfRawDims): number[] {
  return [1, 0, 0, -1, -dims.pageX, dims.pageY + dims.pageHeight];
}

const ASCENT_RATIO = 0.86;
const DESCENT_RATIO = 0.22;
/** Separación mínima (en alturas de fuente) para considerar que hay un espacio. */
const SPACE_GAP_RATIO = 0.16;

function isHorizontal(tx: number[]): boolean {
  return Math.abs(tx[1]) < 0.01 && Math.abs(tx[3]) > 0.01;
}

/**
 * Construye el texto plano de una página y la posición de cada elemento.
 * Añade un espacio entre elementos contiguos cuando el hueco entre ambos es
 * visible (muchos PDF escriben cada palabra como un elemento sin espacio).
 */
export function buildPageText(items: PdfTextItemLike[], dims: PdfRawDims): BuiltPageText {
  const transform = pageTextTransform(dims);
  const rawParts: string[] = [];
  const layouts: PageTextLayout[] = [];
  let length = 0;
  let pendingNewline = false;
  let previous: PageTextLayout | null = null;

  const append = (text: string) => {
    rawParts.push(text);
    length += text.length;
  };

  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const str = typeof item.str === 'string' ? item.str : '';
    if (str.length === 0) {
      if (item.hasEOL) pendingNewline = true;
      continue;
    }
    const tx = multiplyTransforms(transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]) || 1;
    const width = Number.isFinite(item.width) && item.width > 0 ? item.width : 0;

    if (pendingNewline) {
      if (rawParts.length > 0) append('\n');
      pendingNewline = false;
      previous = null;
    }

    if (previous && rawParts.length > 0) {
      const lastChar = rawParts[rawParts.length - 1].slice(-1);
      const alreadySpace = /\s/.test(lastChar) || /^\s/.test(str);
      if (!alreadySpace && isHorizontal(tx) && isHorizontal(previous.tx)) {
        const direction = Math.hypot(previous.tx[0], previous.tx[1]) || 1;
        const ux = previous.tx[0] / direction;
        const uy = previous.tx[1] / direction;
        const previousEndX = previous.tx[4] + ux * previous.width;
        const previousEndY = previous.tx[5] + uy * previous.width;
        const gapX = tx[4] - previousEndX;
        const gapY = Math.abs(tx[5] - previousEndY);
        const threshold = SPACE_GAP_RATIO * Math.min(fontHeight, previous.fontHeight);
        if (gapX > threshold && gapY < Math.max(fontHeight, previous.fontHeight) * 2) {
          append(' ');
        }
      }
    }

    const start = length;
    append(str);
    const layout: PageTextLayout = { index, start, end: length, tx, fontHeight, width };
    layouts.push(layout);
    previous = layout;

    if (item.hasEOL) {
      append('\n');
      previous = null;
    }
  }

  return { raw: rawParts.join(''), layouts };
}

/** Normaliza un texto para buscar: minúsculas, sin tildes, espacios simples. */
export function normalizeForSearch(raw: string): NormalizedText {
  let text = '';
  const map: number[] = [];
  let lastWasSpace = true;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (/\s/.test(ch) || ch === '\u00a0') {
      if (!lastWasSpace) {
        text += ' ';
        map.push(i);
        lastWasSpace = true;
      }
      continue;
    }
    if (ch === '\u00ad' || ch === '\u200b' || ch === '\u200c' || ch === '\u200d' || ch === '\ufeff') continue;
    let folded: string;
    try {
      folded = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    } catch {
      folded = ch.toLowerCase();
    }
    for (const out of folded) {
      if (/\s/.test(out)) {
        if (!lastWasSpace) {
          text += ' ';
          map.push(i);
          lastWasSpace = true;
        }
      } else {
        text += out;
        map.push(i);
        lastWasSpace = false;
      }
    }
  }
  if (text.endsWith(' ')) {
    text = text.slice(0, -1);
    map.pop();
  }
  return { text, map };
}

/** Busca todas las apariciones de `query` en un texto normalizado. */
export function findMatches(normalizedText: string, query: string): Array<{ start: number; end: number }> {
  const needle = normalizeForSearch(query).text;
  if (!needle || !normalizedText) return [];
  const found: Array<{ start: number; end: number }> = [];
  let from = 0;
  while (from <= normalizedText.length - needle.length) {
    const at = normalizedText.indexOf(needle, from);
    if (at < 0) break;
    found.push({ start: at, end: at + needle.length });
    from = at + needle.length;
  }
  return found;
}

function cleanFragment(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Recorta el texto alrededor de una coincidencia para mostrarlo en la lista. */
export function buildExcerpt(
  raw: string,
  map: number[],
  start: number,
  end: number,
  context = 70,
): PdfTextFragment {
  if (map.length === 0 || start >= map.length || end <= start) return { before: '', match: '', after: '' };
  const rawStart = map[start];
  const rawEnd = map[Math.min(end, map.length) - 1] + 1;
  const from = Math.max(0, rawStart - context);
  const to = Math.min(raw.length, rawEnd + context);
  const beforeRaw = cleanFragment(raw.slice(from, rawStart));
  const match = cleanFragment(raw.slice(rawStart, rawEnd));
  const afterRaw = cleanFragment(raw.slice(rawEnd, to));
  return {
    before: (from > 0 ? '…' : '') + (from > 0 && beforeRaw ? ' ' : '') + beforeRaw,
    match,
    after: afterRaw + (to < raw.length ? (afterRaw ? ' ' : '') + '…' : ''),
  };
}

/**
 * Calcula los rectángulos (en coordenadas del PDF) que ocupa un rango de
 * caracteres normalizados, repartiéndolo entre los elementos de texto que lo
 * contienen.
 */
export function computeMatchRects(
  layouts: PageTextLayout[],
  map: number[],
  start: number,
  end: number,
  dims: PdfRawDims,
): PdfRect[] {
  const rects: PdfRect[] = [];
  if (map.length === 0 || start >= map.length || end <= start) return rects;
  const rawStart = map[start];
  const rawEnd = map[Math.min(end, map.length) - 1] + 1;
  const pageTop = dims.pageY + dims.pageHeight;

  for (const layout of layouts) {
    if (layout.end <= rawStart || layout.start >= rawEnd) continue;
    const length = layout.end - layout.start;
    if (length <= 0) continue;
    const overlapStart = Math.max(rawStart, layout.start);
    const overlapEnd = Math.min(rawEnd, layout.end);
    if (overlapEnd <= overlapStart) continue;

    const from = (overlapStart - layout.start) / length;
    const to = (overlapEnd - layout.start) / length;

    const tx = layout.tx;
    const baselineLength = Math.hypot(tx[0], tx[1]) || 1;
    const ux = tx[0] / baselineLength;
    const uy = tx[1] / baselineLength;
    const perpendicularLength = Math.hypot(tx[2], tx[3]) || 1;
    const vx = tx[2] / perpendicularLength;
    const vy = tx[3] / perpendicularLength;
    const fontHeight = layout.fontHeight;
    const width = layout.width;

    const ax = tx[4] + ux * width * from;
    const ay = tx[5] + uy * width * from;
    const bx = tx[4] + ux * width * to;
    const by = tx[5] + uy * width * to;

    const ascent = fontHeight * ASCENT_RATIO;
    const descent = fontHeight * DESCENT_RATIO;
    const corners: Array<[number, number]> = [
      [ax - vx * descent, ay - vy * descent],
      [bx - vx * descent, by - vy * descent],
      [bx + vx * ascent, by + vy * ascent],
      [ax + vx * ascent, ay + vy * ascent],
    ];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of corners) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    // Del espacio de la página (y hacia abajo) al espacio del PDF (y hacia arriba).
    const x0 = Math.max(dims.pageX, minX + dims.pageX);
    const x1 = Math.min(dims.pageX + dims.pageWidth, maxX + dims.pageX);
    const y0 = Math.max(dims.pageY, pageTop - maxY);
    const y1 = Math.min(pageTop, pageTop - minY);
    if (x1 > x0 && y1 > y0) rects.push({ x0, y0, x1, y1 });
  }
  return rects;
}

/** Busca `query` en una página ya procesada y devuelve sus coincidencias. */
export function searchPageText(
  built: BuiltPageText,
  dims: PdfRawDims,
  query: string,
  page: number,
  firstIndex = 0,
  limit = Number.POSITIVE_INFINITY,
): PdfSearchMatch[] {
  const normalized = normalizeForSearch(built.raw);
  const found = findMatches(normalized.text, query);
  const matches: PdfSearchMatch[] = [];
  for (const item of found) {
    if (matches.length >= limit) break;
    const fragment = buildExcerpt(built.raw, normalized.map, item.start, item.end);
    matches.push({
      page,
      index: firstIndex + matches.length,
      start: item.start,
      end: item.end,
      ...fragment,
      rects: computeMatchRects(built.layouts, normalized.map, item.start, item.end, dims),
    });
  }
  return matches;
}

/** ¿Tiene la página texto suficiente para considerarla legible? */
export function countMeaningfulChars(items: PdfTextItemLike[]): number {
  let count = 0;
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const clean = item.str.replace(/\s+/g, '');
    count += clean.length;
  }
  return count;
}
