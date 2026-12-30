import { describe, expect, it } from 'vitest';
import type { Series, WorkSeries } from '@/models';
import { makeBook } from '@/test/metadataFixtures';
import { normalizeAuthorName, normalizeSeriesName } from './normalize';
import {
  cleanSeriesName,
  deriveSeriesLabel,
  detectSeriesFromTitle,
  formatPosition,
  isOmnibusTitle,
  parsePositionOnly,
  parsePositionText,
  parseProviderSeries,
  parseRomanNumeral,
  pickSeriesMatch,
  seriesBadgeText,
  seriesCanonicalKey,
} from './series';
import { bookSeriesBadge, linkForBook, reliableSeriesBadge, seriesGaps } from './seriesSelectors';

const NOW = '2026-01-01T00:00:00.000Z';
function makeSeries(overrides: Partial<Series> = {}): Series {
  const name = overrides.name ?? 'Harry Potter';
  return {
    id: 'series-1',
    name,
    normalizedName: normalizeSeriesName(name),
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}
function makeLink(overrides: Partial<WorkSeries> = {}): WorkSeries {
  return {
    workId: 'work-1',
    seriesId: 'series-1',
    position: 2,
    kind: 'series',
    isPrimary: true,
    confidence: 0.7,
    source: 'pattern',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('números romanos y posiciones', () => {
  it('reconoce romanos de I a XX', () => {
    expect(parseRomanNumeral('I')).toBe(1);
    expect(parseRomanNumeral('IV')).toBe(4);
    expect(parseRomanNumeral('xiv')).toBe(14);
    expect(parseRomanNumeral('XX')).toBe(20);
    expect(parseRomanNumeral('XXI')).toBeNull();
    expect(parseRomanNumeral('')).toBeNull();
  });
  it('formatea posiciones enteras y decimales con coma', () => {
    expect(formatPosition(2)).toBe('2');
    expect(formatPosition(0)).toBe('0');
    expect(formatPosition(0.5)).toBe('0,5');
  });
  it('lee posiciones sueltas: #2, libro 2, 2 de 3, II, 0,5', () => {
    expect(parsePositionOnly('#2')).toEqual({ position: 2 });
    expect(parsePositionOnly('libro 3')).toEqual({ position: 3 });
    expect(parsePositionOnly('2 de 3')).toEqual({ position: 2, total: 3 });
    expect(parsePositionOnly('II')).toEqual({ position: 2 });
    expect(parsePositionOnly('0,5')).toEqual({ position: 0.5 });
    expect(parsePositionOnly('de la nada')).toBeNull();
  });
  it('lee «Serie #2», «Serie, libro 2», «Serie (2 de 3)» y «Serie, 2»', () => {
    expect(parsePositionText('Saga X #2')).toEqual({ name: 'Saga X', position: 2 });
    expect(parsePositionText('Saga X, libro 2')).toEqual({ name: 'Saga X', position: 2 });
    expect(parsePositionText('Saga X (2 de 3)')).toEqual({ name: 'Saga X', position: 2, total: 3 });
    expect(parsePositionText('Saga X, 2')).toEqual({ name: 'Saga X', position: 2 });
    expect(parsePositionText('The Kingkiller Chronicle, 1')).toEqual({ name: 'The Kingkiller Chronicle', position: 1 });
    expect(parsePositionText('El nombre del viento')).toBeNull();
  });
  it('limpia separadores y coletillas del nombre de serie', () => {
    expect(cleanSeriesName('  Saga X, #3  ')).toBe('Saga X');
    expect(cleanSeriesName('— Crónica —')).toBe('Crónica');
  });
});

describe('detección de serie por el título', () => {
  it('detecta «Harry Potter y la piedra filosofal (Harry Potter #1)»', () => {
    const result = detectSeriesFromTitle('Harry Potter y la piedra filosofal (Harry Potter #1)');
    expect(result).toMatchObject({ name: 'Harry Potter', position: 1, isOmnibus: false, source: 'pattern' });
    expect(result?.confidence).toBeGreaterThan(0);
  });
  it('detecta «(libro 2)» con el nombre de fuera del paréntesis', () => {
    expect(detectSeriesFromTitle('Saga X (libro 2)')).toMatchObject({ name: 'Saga X', position: 2 });
  });
  it('detecta «(2 de 3)» y guarda el total', () => {
    expect(detectSeriesFromTitle('Crónica del asesino de reyes (2 de 3)')).toMatchObject({
      name: 'Crónica del asesino de reyes',
      position: 2,
      total: 3,
    });
  });
  it('detecta «Serie #2», «Serie, 2» y «Serie (Crónica #1)»', () => {
    expect(detectSeriesFromTitle('Saga X #2')).toMatchObject({ name: 'Saga X', position: 2 });
    expect(detectSeriesFromTitle('Saga X, 2')).toMatchObject({ name: 'Saga X', position: 2 });
    expect(detectSeriesFromTitle('Saga X (Crónica #1)')).toMatchObject({ name: 'Crónica', position: 1 });
  });
  it('detecta precuelas con posición 0 y 0,5', () => {
    expect(detectSeriesFromTitle('Saga X (libro 0)')).toMatchObject({ name: 'Saga X', position: 0 });
    expect(detectSeriesFromTitle('Saga X (libro 0,5)')).toMatchObject({ name: 'Saga X', position: 0.5 });
    expect(detectSeriesFromTitle('Saga X #0,5')).toMatchObject({ name: 'Saga X', position: 0.5 });
  });
  it('detecta ómnibus con posición nula', () => {
    expect(isOmnibusTitle('Saga X: Ómnibus')).toBe(true);
    expect(isOmnibusTitle('Edición completa')).toBe(true);
    expect(detectSeriesFromTitle('Saga X: Ómnibus')).toMatchObject({ name: 'Saga X', position: null, isOmnibus: true });
    expect(detectSeriesFromTitle('Trilogía integral')).toMatchObject({ position: null, isOmnibus: true });
  });
  it('no inventa series en títulos normales', () => {
    expect(detectSeriesFromTitle('El nombre del viento')).toBeNull();
    expect(detectSeriesFromTitle('Cien años de soledad')).toBeNull();
    expect(detectSeriesFromTitle('Harry Potter y las reliquias de la muerte')).toBeNull();
    expect(detectSeriesFromTitle('')).toBeNull();
  });
  it('la detección por patrón tiene menos confianza que un dato del proveedor', () => {
    expect(detectSeriesFromTitle('Saga X (libro 2)')?.confidence).toBe(0.6);
    expect(detectSeriesFromTitle('Saga X (2 de 3)')?.confidence).toBe(0.7);
    expect(detectSeriesFromTitle('Saga X: Ómnibus')?.confidence).toBe(0.5);
  });
});

describe('serie que llega del proveedor', () => {
  it('lee «The Kingkiller Chronicle, 1» y «Harry Potter #3»', () => {
    expect(parseProviderSeries('The Kingkiller Chronicle, 1')).toEqual({ name: 'The Kingkiller Chronicle', position: 1 });
    expect(parseProviderSeries('Harry Potter #3')).toEqual({ name: 'Harry Potter', position: 3 });
    expect(parseProviderSeries('Saga X, libro 2 de 4')).toEqual({ name: 'Saga X', position: 2 });
    expect(parseProviderSeries('Ómnibus Saga X')).toEqual({ name: 'Saga X', position: null });
    expect(parseProviderSeries('  ')).toBeNull();
  });
});

describe('etiquetas derivadas', () => {
  it('solo dice Trilogía, Bilogía, Tetralogía o Saga si la serie está terminada', () => {
    expect(deriveSeriesLabel({ position: 2, total: 3, isComplete: false })).toBe('2 de 3 publicados');
    expect(deriveSeriesLabel({ position: 2, total: 3, isComplete: true })).toBe('Trilogía');
    expect(deriveSeriesLabel({ position: 1, total: 2, isComplete: true })).toBe('Bilogía');
    expect(deriveSeriesLabel({ position: 1, total: 4, isComplete: true })).toBe('Tetralogía');
    expect(deriveSeriesLabel({ position: 1, total: 7, isComplete: true })).toBe('Saga');
    expect(deriveSeriesLabel({ position: 1, total: 3 })).toBe('1 de 3 publicados');
  });
  it('distingue libro único, precuela, libro N, ómnibus y serie sin datos', () => {
    expect(deriveSeriesLabel({ position: 1, total: 1 })).toBe('Libro único');
    expect(deriveSeriesLabel({ position: 0 })).toBe('Precuela');
    expect(deriveSeriesLabel({ position: 0.5 })).toBe('Precuela');
    expect(deriveSeriesLabel({ position: 2 })).toBe('Libro 2');
    expect(deriveSeriesLabel({ position: 2.5 })).toBe('Libro 2,5');
    expect(deriveSeriesLabel({ position: null, isOmnibus: true })).toBe('Ómnibus');
    expect(deriveSeriesLabel({ position: null })).toBe('Serie');
  });
  it('compone el texto de la insignia con el nombre de la serie', () => {
    expect(seriesBadgeText({ name: 'Harry Potter' }, { position: 2, totalBooks: 3, isComplete: false, kind: 'series' })).toBe(
      'Harry Potter · 2 de 3 publicados',
    );
    expect(seriesBadgeText({ name: 'Harry Potter' }, { position: 1, totalBooks: 1, kind: 'series' })).toBe('Libro único');
    expect(seriesBadgeText({ name: 'Saga X' }, { position: null, kind: 'omnibus' })).toBe('Ómnibus');
  });
});

describe('canonización de series', () => {
  it('construye la clave con nombre normalizado y autoría normalizada', () => {
    expect(seriesCanonicalKey('La Saga de Harry Potter', 'Rowling, J.K.')).toBe(
      `${normalizeSeriesName('Saga de Harry Potter')}::${normalizeAuthorName('J.K. Rowling')}`,
    );
  });
  it('fusiona alias con el mismo autor principal', () => {
    const existing = [
      makeSeries({ id: 's1', name: 'Harry Potter', authorName: 'J.K. Rowling', aliases: ['Saga Harry Potter'] }),
      makeSeries({ id: 's2', name: 'Harry Potter', authorName: 'Otro Autor' }),
    ];
    expect(pickSeriesMatch(existing, 'Saga Harry Potter', 'Rowling, J.K.')?.id).toBe('s1');
    expect(pickSeriesMatch(existing, 'Harry Potter', 'Otro Autor')?.id).toBe('s2');
  });
  it('no fusiona series distintas ni de autores distintos sin alias', () => {
    const existing = [makeSeries({ id: 's1', name: 'Harry Potter', authorName: 'J.K. Rowling' })];
    expect(pickSeriesMatch(existing, 'Crónica del asesino de reyes', 'Patrick Rothfuss')).toBeUndefined();
    expect(pickSeriesMatch(existing, 'Harry Potter', 'Patrick Rothfuss')?.id).toBe('s1');
    expect(pickSeriesMatch([], 'Harry Potter')).toBeUndefined();
  });
});

describe('selectores de serie para la interfaz', () => {
  it('muestra insignia solo si el total es fiable o la serie está terminada', () => {
    const series = makeSeries({ totalBooks: 3 });
    expect(reliableSeriesBadge(series, makeLink({ position: 2 }))).toBe('Libro 2 de 3');
    expect(reliableSeriesBadge(makeSeries({ totalBooks: 3, isComplete: true }), makeLink({ position: 2 }))).toBe('Trilogía');
    expect(reliableSeriesBadge(series, makeLink({ position: 2, kind: 'omnibus' }))).toBe('Ómnibus');
    expect(reliableSeriesBadge(series, makeLink({ position: 2, totalBooks: 1 }))).toBe('Libro único');
    expect(reliableSeriesBadge(makeSeries(), makeLink({ position: 2 }))).toBeUndefined();
    expect(reliableSeriesBadge(series, undefined)).toBeUndefined();
  });
  it('asocia el libro con su vínculo por bookId o por workId', () => {
    const book = makeBook({ id: 'b1', workId: 'work-1' });
    const link = makeLink({ workId: 'work-1', bookId: undefined });
    expect(linkForBook(book, [link])).toBe(link);
    const byBook = makeLink({ workId: 'other', bookId: 'b1' });
    expect(linkForBook(book, [byBook])).toBe(byBook);
    const series = makeSeries({ totalBooks: 3 });
    expect(bookSeriesBadge(book, [series], [link])).toBe('Libro 2 de 3');
    expect(bookSeriesBadge(makeBook({ id: 'b2' }), [series], [link])).toBeUndefined();
  });
  it('calcula los huecos de la serie ignorando ómnibus y posiciones sin total', () => {
    expect(seriesGaps([makeLink({ position: 1 }), makeLink({ position: 3 })], 3)).toEqual([2]);
    expect(seriesGaps([makeLink({ position: 1 }), makeLink({ position: 2 })], 3)).toEqual([3]);
    expect(seriesGaps([makeLink({ position: 1 }), makeLink({ position: 0.5 }), makeLink({ position: null, kind: 'omnibus' })], 2)).toEqual([2]);
    expect(seriesGaps([makeLink({ position: 1 })], undefined)).toEqual([]);
  });
});
