import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, isLibraryFilter, normalizePreferences, READING_LIMITS, readingStyle } from './preferences';

describe('normalizePreferences', () => {
  it('devuelve los valores por defecto con una entrada vacía o inválida', () => {
    expect(normalizePreferences(undefined)).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences('texto')).toEqual(DEFAULT_PREFERENCES);
    expect(normalizePreferences({})).toEqual(DEFAULT_PREFERENCES);
  });

  it('conserva los valores válidos', () => {
    const prefs = normalizePreferences({
      theme: 'sepia',
      reducedMotion: true,
      libraryView: 'list',
      librarySort: 'author',
      showProgress: false,
      translationTargetLanguage: 'en',
      reading: { font: 'sans', fontSize: 20, lineHeight: 1.8, margin: 'wide', justify: true },
    });
    expect(prefs.theme).toBe('sepia');
    expect(prefs.reducedMotion).toBe(true);
    expect(prefs.libraryView).toBe('list');
    expect(prefs.librarySort).toBe('author');
    expect(prefs.showProgress).toBe(false);
    expect(prefs.translationTargetLanguage).toBe('en');
    expect(prefs.reading).toEqual({ font: 'sans', fontSize: 20, lineHeight: 1.8, margin: 'wide', justify: true });
  });

  it('descarta valores desconocidos sin romper el resto', () => {
    const prefs = normalizePreferences({
      theme: 'neón',
      libraryView: 'carrusel',
      librarySort: 'aleatorio',
      translationTargetLanguage: 'inglés',
      reducedMotion: 'sí',
      reading: { font: 'comic', margin: 'enorme', fontSize: 'grande' },
    });
    expect(prefs.theme).toBe(DEFAULT_PREFERENCES.theme);
    expect(prefs.libraryView).toBe(DEFAULT_PREFERENCES.libraryView);
    expect(prefs.librarySort).toBe(DEFAULT_PREFERENCES.librarySort);
    expect(prefs.translationTargetLanguage).toBe(DEFAULT_PREFERENCES.translationTargetLanguage);
    expect(prefs.reducedMotion).toBe(DEFAULT_PREFERENCES.reducedMotion);
    expect(prefs.reading.font).toBe(DEFAULT_PREFERENCES.reading.font);
    expect(prefs.reading.margin).toBe(DEFAULT_PREFERENCES.reading.margin);
    expect(prefs.reading.fontSize).toBe(DEFAULT_PREFERENCES.reading.fontSize);
  });

  it('limita el tamaño y el interlineado al rango permitido', () => {
    const tiny = normalizePreferences({ reading: { fontSize: 2, lineHeight: 0.5 } });
    expect(tiny.reading.fontSize).toBe(READING_LIMITS.fontSize.min);
    expect(tiny.reading.lineHeight).toBe(READING_LIMITS.lineHeight.min);

    const huge = normalizePreferences({ reading: { fontSize: 99, lineHeight: 9 } });
    expect(huge.reading.fontSize).toBe(READING_LIMITS.fontSize.max);
    expect(huge.reading.lineHeight).toBe(READING_LIMITS.lineHeight.max);
  });

  it('redondea el interlineado a dos decimales', () => {
    expect(normalizePreferences({ reading: { lineHeight: 1.617 } }).reading.lineHeight).toBe(1.62);
  });

  it('no comparte objetos con los valores por defecto', () => {
    const a = normalizePreferences({});
    a.reading.fontSize = 25;
    expect(DEFAULT_PREFERENCES.reading.fontSize).not.toBe(25);
    expect(normalizePreferences({}).reading.fontSize).toBe(DEFAULT_PREFERENCES.reading.fontSize);
  });
});

describe('utilidades de preferencias', () => {
  it('isLibraryFilter reconoce solo filtros conocidos', () => {
    expect(isLibraryFilter('reading')).toBe(true);
    expect(isLibraryFilter('all')).toBe(true);
    expect(isLibraryFilter('inventado')).toBe(false);
    expect(isLibraryFilter(undefined)).toBe(false);
  });

  it('readingStyle aplica tipografía, tamaño, interlineado y márgenes', () => {
    const serif = readingStyle({ font: 'serif', fontSize: 18, lineHeight: 1.6, margin: 'medium', justify: true });
    expect(serif.fontFamily).toContain('Literata');
    expect(serif.fontSize).toBe('18px');
    expect(serif.lineHeight).toBe(1.6);
    expect(serif.paddingInline).toBe('1.5rem');
    expect(serif.textAlign).toBe('justify');

    const sans = readingStyle({ font: 'sans', fontSize: 16, lineHeight: 1.5, margin: 'narrow', justify: false });
    expect(sans.fontFamily).toContain('Inter');
    expect(sans.paddingInline).toBe('0.75rem');
    expect(sans.textAlign).toBe('left');

    expect(readingStyle({ font: 'serif', fontSize: 16, lineHeight: 1.5, margin: 'wide', justify: false }).paddingInline).toBe(
      '2.5rem',
    );
  });
});
