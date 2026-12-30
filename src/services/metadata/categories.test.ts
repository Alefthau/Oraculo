import { describe, expect, it } from 'vitest';
import { BOOK_CATEGORIES, matchBookCategory } from '@/models';
import { inferCategoryFromSubjects, scoreCategoriesFromSubjects } from './categories';

describe('categorías de libros', () => {
  it('la lista tiene exactamente 40 categorías en español y sin repetir', () => {
    expect(BOOK_CATEGORIES).toHaveLength(40);
    expect(new Set(BOOK_CATEGORIES).size).toBe(40);
    expect(BOOK_CATEGORIES[0]).toBe('Novela');
    expect(BOOK_CATEGORIES).toContain('Ciencia ficción');
    expect(BOOK_CATEGORIES).toContain('Guías de viaje');
    expect(BOOK_CATEGORIES[BOOK_CATEGORIES.length - 1]).toBe('Otros');
  });

  it('reconoce una categoría de la lista sin distinguir mayúsculas', () => {
    expect(matchBookCategory('ciencia ficción')).toBe('Ciencia ficción');
    expect(matchBookCategory('  NOVELA ')).toBe('Novela');
    expect(matchBookCategory('inventada')).toBeUndefined();
    expect(matchBookCategory(undefined)).toBeUndefined();
  });
});

describe('inferir categoría desde las materias de Open Library', () => {
  it('mapea materias en inglés y en español', () => {
    expect(inferCategoryFromSubjects(['Science Fiction'])).toBe('Ciencia ficción');
    expect(inferCategoryFromSubjects(['Ciencia ficción'])).toBe('Ciencia ficción');
    expect(inferCategoryFromSubjects(['Fantasía'])).toBe('Fantasía');
    expect(inferCategoryFromSubjects(['Fantasy fiction'])).toBe('Fantasía');
    expect(inferCategoryFromSubjects(['Historia'])).toBe('Historia');
    expect(inferCategoryFromSubjects(['Biography & Autobiography'])).toBe('Biografía');
    expect(inferCategoryFromSubjects(['Novelas'])).toBe('Novela');
    expect(inferCategoryFromSubjects(['Ciencia ficción', 'Fantasía'])).toBe('Ciencia ficción');
  });

  it('el alias más largo gana: «science fiction» no cuenta también como «science» ni «fiction»', () => {
    const scores = scoreCategoriesFromSubjects(['Science fiction']);
    expect(scores.map((item) => item.category)).toEqual(['Ciencia ficción']);
    expect(inferCategoryFromSubjects(['Science fiction', 'Science'])).toBe('Ciencia ficción');
    expect(inferCategoryFromSubjects(['Science'])).toBe('Ciencia');
  });

  it('suma por frecuencia: gana la categoría que más materias respalda', () => {
    expect(inferCategoryFromSubjects(['History', 'Military History', 'Fiction', 'Historical Fiction'])).toBe('Historia');
    expect(inferCategoryFromSubjects(['Poetry', 'Poemas', 'Spanish poetry'])).toBe('Poesía');
    const scores = scoreCategoriesFromSubjects(['History', 'Military History', 'Historical Fiction', 'Fiction']);
    expect(scores[0].category).toBe('Historia');
    expect(scores[0].score).toBeGreaterThan(scores[1].score);
  });

  it('no inventa categoría cuando no hay señal', () => {
    expect(inferCategoryFromSubjects(['English literature'])).toBeUndefined();
    expect(inferCategoryFromSubjects(['Open Library Staff Picks'])).toBeUndefined();
    expect(inferCategoryFromSubjects([])).toBeUndefined();
    expect(inferCategoryFromSubjects(undefined)).toBeUndefined();
    expect(inferCategoryFromSubjects('Science Fiction')).toBeUndefined();
  });

  it('las materias reales de Sharpe’s Tiger dan una categoría coherente', () => {
    const category = inferCategoryFromSubjects([
      'Richard Sharpe (Fictitious character)',
      'India Mysore War, 1799',
      'Military History',
      'Fiction',
      'Sieges',
      'Historical Fiction',
      'History',
      'Soldiers',
      'Fiction and related items / Adventure / War and combat fiction / Napoleonic War fiction',
      'FICTION',
      'Historical',
    ]);
    expect(['Historia', 'Aventuras', 'Novela']).toContain(category);
  });
});
