import { describe, expect, it } from 'vitest';
import {
  buildExcerpt,
  buildPageText,
  computeMatchRects,
  countMeaningfulChars,
  findMatches,
  normalizeForSearch,
  searchPageText,
  type PdfRawDims,
  type PdfTextItemLike,
} from './pdfText';

const DIMS: PdfRawDims = { pageWidth: 612, pageHeight: 792, pageX: 0, pageY: 0 };

/** Crea un elemento de texto PDF.js con origen (x, y) en coordenadas del PDF. */
function item(str: string, x: number, y: number, width: number, fontSize = 12): PdfTextItemLike {
  return { str, transform: [fontSize, 0, 0, fontSize, x, y], width, height: fontSize };
}

describe('texto de una página PDF', () => {
  it('une palabras sueltas con un espacio cuando el hueco es visible', () => {
    const built = buildPageText([item('Hola', 72, 700, 24), item('mundo', 100, 700, 30)], DIMS);
    expect(built.raw).toBe('Hola mundo');
    expect(built.layouts).toHaveLength(2);
    expect(built.layouts[0].start).toBe(0);
    expect(built.layouts[0].end).toBe(4);
    expect(built.layouts[1].start).toBe(5);
  });

  it('respeta los saltos de línea marcados por PDF.js', () => {
    const first = { ...item('Primera línea', 72, 700, 70), hasEOL: true };
    const second = item('Segunda línea', 72, 680, 72);
    const built = buildPageText([first, second], DIMS);
    expect(built.raw).toBe('Primera línea\nSegunda línea');
  });

  it('ignora elementos vacíos y conserva los saltos de línea', () => {
    const built = buildPageText([{ str: '', transform: [12, 0, 0, 12, 0, 0], width: 0, hasEOL: true }], DIMS);
    expect(built.raw).toBe('');
    expect(built.layouts).toHaveLength(0);
  });

  it('cuenta solo caracteres con contenido real', () => {
    expect(countMeaningfulChars([item('  Hola  ', 0, 0, 10), item('mundo', 0, 0, 10)])).toBe(9);
    expect(countMeaningfulChars([item('   ', 0, 0, 10)])).toBe(0);
  });
});

describe('normalización y búsqueda sin distinguir mayúsculas ni tildes', () => {
  it('normaliza espacios, mayúsculas y acentos manteniendo el mapa al texto original', () => {
    const raw = '  Canción\t\ndel  Río ';
    const normalized = normalizeForSearch(raw);
    expect(normalized.text).toBe('cancion del rio');
    expect(normalized.map).toHaveLength(normalized.text.length);
    // Cada carácter normalizado apunta a una posición válida del texto original.
    for (const position of normalized.map) {
      expect(position).toBeGreaterThanOrEqual(0);
      expect(position).toBeLessThan(raw.length);
    }
    expect(raw[normalized.map[0]]).toBe('C');
  });

  it('encuentra todas las apariciones sin solaparse', () => {
    expect(findMatches('hola mundo hola', 'hola')).toEqual([
      { start: 0, end: 4 },
      { start: 11, end: 15 },
    ]);
    expect(findMatches('hola', '   ')).toEqual([]);
    expect(findMatches('', 'hola')).toEqual([]);
  });

  it('encuentra una frase de varias palabras con distinta puntuación de espacios', () => {
    const built = buildPageText([item('El viento', 72, 700, 50), item('del norte', 130, 700, 50)], DIMS);
    const matches = searchPageText(built, DIMS, 'VIENTO del', 2);
    expect(matches).toHaveLength(1);
    expect(matches[0].page).toBe(2);
    expect(matches[0].match).toBe('viento del');
    expect(matches[0].before).toContain('El');
    expect(matches[0].after).toContain('norte');
  });

  it('calcula rectángulos en coordenadas del PDF dentro de la página', () => {
    const built = buildPageText([item('Hola mundo', 72, 700, 60)], DIMS);
    const matches = searchPageText(built, DIMS, 'mundo', 1);
    expect(matches).toHaveLength(1);
    expect(matches[0].rects.length).toBeGreaterThan(0);
    for (const rect of matches[0].rects) {
      expect(rect.x0).toBeGreaterThanOrEqual(0);
      expect(rect.x1).toBeLessThanOrEqual(DIMS.pageWidth);
      expect(rect.y0).toBeGreaterThanOrEqual(0);
      expect(rect.y1).toBeLessThanOrEqual(DIMS.pageHeight);
      expect(rect.x1).toBeGreaterThan(rect.x0);
      expect(rect.y1).toBeGreaterThan(rect.y0);
    }
  });

  it('reparte una coincidencia que cruza dos elementos en varios rectángulos', () => {
    const built = buildPageText([item('Hola', 72, 700, 24), item('mundo', 100, 700, 30)], DIMS);
    const normalized = normalizeForSearch(built.raw);
    const found = findMatches(normalized.text, 'hola mundo')[0];
    const rects = computeMatchRects(built.layouts, normalized.map, found.start, found.end, DIMS);
    expect(rects.length).toBe(2);
  });

  it('respeta el límite de coincidencias por página y el índice inicial', () => {
    const built = buildPageText([item('eco eco eco eco', 72, 700, 80)], DIMS);
    const limited = searchPageText(built, DIMS, 'eco', 3, 10, 2);
    expect(limited).toHaveLength(2);
    expect(limited.map((m) => m.index)).toEqual([10, 11]);
    expect(limited[0].page).toBe(3);
  });

  it('no devuelve resultados falsos en una página sin texto', () => {
    const built = buildPageText([], DIMS);
    expect(searchPageText(built, DIMS, 'cualquier cosa', 1)).toEqual([]);
  });
});

describe('extracto para la lista de resultados', () => {
  it('recorta el contexto y añade puntos suspensivos en los extremos', () => {
    const raw = `${'a '.repeat(80)}aguja${' b'.repeat(80)}`;
    const normalized = normalizeForSearch(raw);
    const found = findMatches(normalized.text, 'aguja')[0];
    const fragment = buildExcerpt(raw, normalized.map, found.start, found.end);
    expect(fragment.match).toBe('aguja');
    expect(fragment.before.startsWith('…')).toBe(true);
    expect(fragment.after.endsWith('…')).toBe(true);
    expect(fragment.before.length).toBeLessThan(90);
  });

  it('tolera posiciones fuera de rango', () => {
    expect(buildExcerpt('hola', [], 0, 4)).toEqual({ before: '', match: '', after: '' });
  });
});
