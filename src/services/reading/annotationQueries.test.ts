import { describe, expect, it } from 'vitest';
import type { Annotation } from '@/models';
import {
  annotationColorLabel,
  annotationSnippet,
  bookTextAnnotations,
  filterAnnotations,
  groupAnnotationsByPosition,
  isTextAnnotation,
  normalizeAnnotationColor,
  sortAnnotations,
} from './annotationQueries';

function make(partial: Partial<Annotation> & Pick<Annotation, 'id' | 'type'>): Annotation {
  return {
    bookId: 'book-1',
    locator: 'epubcfi(/6/2!/4/2)',
    createdAt: '2026-06-01T10:00:00.000Z',
    updatedAt: '2026-06-01T10:00:00.000Z',
    ...partial,
  };
}

const highlight = make({
  id: 'a1',
  type: 'highlight',
  quote: 'La costa amaneció cubierta por una niebla espesa',
  color: 'yellow',
  chapter: 'I. La luz del norte',
  percentage: 12,
});
const underline = make({
  id: 'a2',
  type: 'underline',
  quote: 'El mapa de corrientes',
  color: 'blue',
  chapter: 'II. El mapa de corrientes',
  percentage: 34,
});
const note = make({
  id: 'a3',
  type: 'note',
  quote: 'Noche de tormenta',
  note: 'Volver a leer esta escena con calma',
  color: 'pink',
  chapter: 'III. Noche de tormenta',
  percentage: 58,
});
const pageNote = make({
  id: 'a4',
  type: 'note',
  locator: 'page:7',
  page: 7,
  note: 'Revisar la figura 3',
  color: 'green',
  chapter: 'Página 7 de 20',
  percentage: 35,
});
const bookmark = make({ id: 'b1', type: 'bookmark', locator: 'epubcfi(/6/8!/4/2)', chapter: 'IV. El regreso', percentage: 80 });
const otherBook = make({ id: 'a9', type: 'highlight', bookId: 'book-2', quote: 'Otra cosa', color: 'green' });

describe('consultas de anotaciones', () => {
  it('distingue anotaciones de texto de los marcadores', () => {
    expect(isTextAnnotation(highlight)).toBe(true);
    expect(isTextAnnotation(underline)).toBe(true);
    expect(isTextAnnotation(note)).toBe(true);
    expect(isTextAnnotation(bookmark)).toBe(false);
  });

  it('normaliza el color y devuelve su etiqueta', () => {
    expect(normalizeAnnotationColor('green')).toBe('green');
    expect(normalizeAnnotationColor('morado')).toBe('yellow');
    expect(normalizeAnnotationColor(undefined)).toBe('yellow');
    expect(annotationColorLabel('blue')).toBe('Azul');
    expect(annotationColorLabel('nope')).toBe('Amarillo');
  });

  it('separa las anotaciones de texto del libro indicado', () => {
    const result = bookTextAnnotations([highlight, bookmark, pageNote, otherBook], 'book-1');
    expect(result.map((item) => item.id)).toEqual(['a1', 'a4']);
  });

  it('filtra por tipo', () => {
    expect(filterAnnotations([highlight, underline, note, pageNote, bookmark], { type: 'highlight' }).map((a) => a.id)).toEqual(['a1']);
    expect(filterAnnotations([highlight, underline, note, pageNote, bookmark], { type: 'note' }).map((a) => a.id)).toEqual(['a3', 'a4']);
    expect(filterAnnotations([highlight, underline, note, pageNote, bookmark], { type: 'underline' }).map((a) => a.id)).toEqual(['a2']);
  });

  it('filtra por color sin contar marcadores', () => {
    const result = filterAnnotations([highlight, underline, note, pageNote, bookmark], { color: 'yellow' });
    expect(result.map((a) => a.id)).toEqual(['a1']);
  });

  it('busca sin distinguir mayúsculas ni tildes en cita, nota y capítulo', () => {
    const withAccents = make({ id: 'a10', type: 'note', note: 'Una señal en el margen', chapter: 'IV. El regreso' });
    const pool = [highlight, underline, note, withAccents];
    expect(filterAnnotations(pool, { query: 'NIEBLA' }).map((a) => a.id)).toEqual(['a1']);
    expect(filterAnnotations(pool, { query: 'ESCENA' }).map((a) => a.id)).toEqual(['a3']);
    expect(filterAnnotations(pool, { query: 'senal' }).map((a) => a.id)).toEqual(['a10']);
    expect(filterAnnotations(pool, { query: 'tormenta' }).map((a) => a.id)).toEqual(['a3']);
    expect(filterAnnotations(pool, { query: 'II. el mapa' }).map((a) => a.id)).toEqual(['a2']);
    expect(filterAnnotations(pool, { query: 'inexistente' })).toHaveLength(0);
  });

  it('combina tipo, color y búsqueda', () => {
    expect(filterAnnotations([highlight, underline, note, pageNote], { type: 'note', color: 'green', query: 'figura' }).map((a) => a.id)).toEqual(['a4']);
    expect(filterAnnotations([highlight, underline, note, pageNote], { type: 'highlight', color: 'green' })).toHaveLength(0);
  });

  it('ordena por página, luego porcentaje y luego fecha', () => {
    const later = make({ id: 'a5', type: 'note', chapter: 'I. La luz del norte', percentage: 5, createdAt: '2026-06-02T10:00:00.000Z' });
    const sorted = sortAnnotations([underline, pageNote, later, highlight, note]);
    // Los PDF se ordenan por página (van primero) y los EPUB por porcentaje.
    expect(sorted.map((a) => a.id)).toEqual(['a4', 'a5', 'a1', 'a2', 'a3']);
    expect(sortAnnotations([underline, highlight]).map((a) => a.id)).toEqual(['a1', 'a2']);
  });

  it('agrupa por página en PDF y por capítulo en EPUB, con «Sin ubicar» al final', () => {
    const loose = make({ id: 'a6', type: 'highlight', quote: 'Suelta', percentage: 50 });
    const groups = groupAnnotationsByPosition([note, pageNote, loose, highlight, underline]);
    expect(groups.map((g) => g.label)).toEqual([
      'Página 7',
      'I. La luz del norte',
      'II. El mapa de corrientes',
      'III. Noche de tormenta',
      'Sin ubicar',
    ]);
    expect(groups[0].key).toBe('page:7');
    expect(groups[0].items.map((a) => a.id)).toEqual(['a4']);
    expect(groups[1].items.map((a) => a.id)).toEqual(['a1']);
    expect(groups[4].key).toBe('unknown');
  });

  it('acorta la cita para etiquetas accesibles', () => {
    const long = make({ id: 'a7', type: 'highlight', quote: 'Una frase larguísima '.repeat(8), color: 'green' });
    const snippet = annotationSnippet(long, 24);
    expect(snippet.length).toBeLessThanOrEqual(24);
    expect(snippet.endsWith('…')).toBe(true);
    expect(annotationSnippet(make({ id: 'a8', type: 'note', note: 'Solo nota', color: 'blue' }))).toBe('Solo nota');
    expect(annotationSnippet(make({ id: 'a9', type: 'note', color: 'pink' }))).toBe('Rosa');
  });
});
