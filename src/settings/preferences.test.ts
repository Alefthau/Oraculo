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
      translation: {
        targetLanguage: 'en',
        model: 'openrouter/free',
        style: 'literary',
        blockSize: 2500,
        contextBefore: false,
        contextAfter: true,
        glossary: 'faros = farolas del puerto',
        preserveTags: false,
        retries: 3,
      },
      reading: {
        font: 'sans',
        fontSize: 20,
        lineHeight: 1.8,
        margin: 'wide',
        justify: true,
        paragraphSpacing: 1.2,
        layout: 'scrolled',
        pageTurnEffect: false,
        keepScreenAwake: false,
      },
    });
    expect(prefs.theme).toBe('sepia');
    expect(prefs.reducedMotion).toBe(true);
    expect(prefs.libraryView).toBe('list');
    expect(prefs.librarySort).toBe('author');
    expect(prefs.showProgress).toBe(false);
    expect(prefs.translation).toEqual({
      targetLanguage: 'en',
      model: 'openrouter/free',
      style: 'literary',
      blockSize: 2500,
      contextBefore: false,
      contextAfter: true,
      glossary: 'faros = farolas del puerto',
      preserveTags: false,
      retries: 3,
    });
    expect(prefs.reading).toEqual({
      font: 'sans',
      fontSize: 20,
      lineHeight: 1.8,
      margin: 'wide',
      justify: true,
      paragraphSpacing: 1.2,
      layout: 'scrolled',
      pageTurnEffect: false,
      keepScreenAwake: false,
    });
  });

  it('descarta valores desconocidos sin romper el resto', () => {
    const prefs = normalizePreferences({
      theme: 'neón',
      libraryView: 'carrusel',
      librarySort: 'aleatorio',
      translation: {
        targetLanguage: 'inglés',
        style: 'barroco',
        blockSize: 1,
        retries: 99,
        model: 42,
        glossary: ['no', 'es', 'texto'],
      },
      reducedMotion: 'sí',
      reading: { font: 'comic', margin: 'enorme', fontSize: 'grande' },
    });
    expect(prefs.theme).toBe(DEFAULT_PREFERENCES.theme);
    expect(prefs.libraryView).toBe(DEFAULT_PREFERENCES.libraryView);
    expect(prefs.librarySort).toBe(DEFAULT_PREFERENCES.librarySort);
    expect(prefs.translation.targetLanguage).toBe(DEFAULT_PREFERENCES.translation.targetLanguage);
    expect(prefs.translation.style).toBe(DEFAULT_PREFERENCES.translation.style);
    expect(prefs.translation.model).toBe(DEFAULT_PREFERENCES.translation.model);
    expect(prefs.translation.glossary).toBe(DEFAULT_PREFERENCES.translation.glossary);
    expect(prefs.translation.blockSize).toBe(400);
    expect(prefs.translation.retries).toBe(5);
    expect(prefs.reducedMotion).toBe(DEFAULT_PREFERENCES.reducedMotion);
    expect(prefs.reading.font).toBe(DEFAULT_PREFERENCES.reading.font);
    expect(prefs.reading.margin).toBe(DEFAULT_PREFERENCES.reading.margin);
    expect(prefs.reading.fontSize).toBe(DEFAULT_PREFERENCES.reading.fontSize);
  });

  it('migra el idioma de destino del formato anterior (raíz) al bloque de traducción', () => {
    const prefs = normalizePreferences({ translationTargetLanguage: 'fr' });
    expect(prefs.translation.targetLanguage).toBe('fr');
    expect(prefs.translation.style).toBe(DEFAULT_PREFERENCES.translation.style);
    expect(prefs.translation.model).toBe('');
  });

  it('limita el tamaño y el interlineado al rango permitido', () => {
    const tiny = normalizePreferences({ reading: { fontSize: 2, lineHeight: 0.5 } });
    expect(tiny.reading.fontSize).toBe(READING_LIMITS.fontSize.min);
    expect(tiny.reading.lineHeight).toBe(READING_LIMITS.lineHeight.min);

    const huge = normalizePreferences({ reading: { fontSize: 99, lineHeight: 9 } });
    expect(huge.reading.fontSize).toBe(READING_LIMITS.fontSize.max);
    expect(huge.reading.lineHeight).toBe(READING_LIMITS.lineHeight.max);
  });

  it('acepta las tipografías adicionales y descarta las desconocidas', () => {
    expect(normalizePreferences({ reading: { font: 'mono' } }).reading.font).toBe('mono');
    expect(normalizePreferences({ reading: { font: 'hyperlegible' } }).reading.font).toBe('hyperlegible');
    expect(normalizePreferences({ reading: { font: 'papyrus' } }).reading.font).toBe(DEFAULT_PREFERENCES.reading.font);
  });

  it('normaliza la disposición y el espaciado entre párrafos', () => {
    expect(normalizePreferences({}).reading.layout).toBe('paginated');
    expect(normalizePreferences({}).reading.paragraphSpacing).toBe(DEFAULT_PREFERENCES.reading.paragraphSpacing);
    expect(normalizePreferences({ reading: { layout: 'scrolled', paragraphSpacing: 1.2 } }).reading).toMatchObject({
      layout: 'scrolled',
      paragraphSpacing: 1.2,
    });
    expect(normalizePreferences({ reading: { layout: 'diagonal', paragraphSpacing: 99 } }).reading).toMatchObject({
      layout: 'paginated',
      paragraphSpacing: READING_LIMITS.paragraphSpacing.max,
    });
    expect(normalizePreferences({ reading: { paragraphSpacing: -3 } }).reading.paragraphSpacing).toBe(
      READING_LIMITS.paragraphSpacing.min,
    );
  });

  it('activa por defecto el efecto de pasar página y la pantalla encendida', () => {
    const defaults = normalizePreferences({});
    expect(defaults.reading.pageTurnEffect).toBe(true);
    expect(defaults.reading.keepScreenAwake).toBe(true);
    expect(
      normalizePreferences({ reading: { pageTurnEffect: false, keepScreenAwake: false } }).reading,
    ).toMatchObject({ pageTurnEffect: false, keepScreenAwake: false });
    expect(
      normalizePreferences({ reading: { pageTurnEffect: 'no', keepScreenAwake: 0 } }).reading,
    ).toMatchObject({ pageTurnEffect: true, keepScreenAwake: true });
  });

  it('redondea el interlineado a dos decimales', () => {
    expect(normalizePreferences({ reading: { lineHeight: 1.617 } }).reading.lineHeight).toBe(1.62);
  });

  it('no comparte objetos con los valores por defecto', () => {
    const a = normalizePreferences({});
    a.reading.fontSize = 25;
    a.translation.model = 'otro/modelo';
    expect(DEFAULT_PREFERENCES.reading.fontSize).not.toBe(25);
    expect(DEFAULT_PREFERENCES.translation.model).not.toBe('otro/modelo');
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

  it('normaliza las preferencias de cómic y descarta valores desconocidos', () => {
    expect(DEFAULT_PREFERENCES.comic).toEqual({ fit: 'width', doublePage: true, direction: 'ltr' });
    expect(normalizePreferences({ comic: { fit: 'page', doublePage: false, direction: 'rtl' } }).comic).toEqual({
      fit: 'page',
      doublePage: false,
      direction: 'rtl',
    });
    expect(normalizePreferences({ comic: { fit: 'gigante', doublePage: 'sí', direction: 'diagonal' } }).comic).toEqual({
      fit: 'width',
      doublePage: true,
      direction: 'ltr',
    });
    expect(normalizePreferences({ comic: null }).comic).toEqual(DEFAULT_PREFERENCES.comic);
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
