import { describe, expect, it } from 'vitest';
import { initials, joinNatural, normalizeText, truncate } from './text';

/** Normalización de referencia, sin atajos: el resultado de siempre. */
function slowNormalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('normalizeText', () => {
  it('pasa a minúsculas y quita tildes y diéresis', () => {
    expect(normalizeText('García')).toBe('garcia');
    expect(normalizeText('Pingüino ÑOÑO')).toBe('pinguino nono');
    expect(normalizeText('ÁNGEL CAÍDO')).toBe('angel caido');
  });

  it('junta espacios repetidos y recorta los de los extremos', () => {
    expect(normalizeText('  El   faro \t de  la  isla \n')).toBe('el faro de la isla');
    expect(normalizeText('')).toBe('');
    expect(normalizeText('   ')).toBe('');
  });

  it('deja igual el texto que ya está normalizado y da lo mismo con o sin atajo', () => {
    const samples = [
      '',
      '   ',
      'faro',
      'el faro de la isla',
      'El faro',
      'García Márquez',
      'crónica del siglo xix',
      '978-84-1234',
      'a  b',
      ' a',
      'a ',
      'a\tb',
      'Ñandú',
      'café con leche',
      'ABC abc',
      'c++ y c#',
      '100%',
      '¿qué?',
      '«Pliego»',
      'emoji 😀 y más',
      'línea\nnueva',
      'ÄÖÜ äöü',
      'straße',
      'İstanbul',
    ];
    for (const sample of samples) {
      expect(normalizeText(sample), JSON.stringify(sample)).toBe(slowNormalize(sample));
    }
    // Sin nada que cambiar, devuelve el mismo texto.
    expect(normalizeText('el faro de la isla')).toBe('el faro de la isla');
    expect(normalizeText('978-84-1234')).toBe('978-84-1234');
  });

  it('deja igual el resultado con textos generados al azar', () => {
    const alphabet = ['a', 'B', 'á', 'Ñ', ' ', '\t', '-', '1', 'z', 'ü', 'É', '\n', '.', 'ç', '😀'];
    let state = 42;
    const next = () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648;
    };
    for (let round = 0; round < 400; round += 1) {
      const length = Math.floor(next() * 18);
      let value = '';
      for (let index = 0; index < length; index += 1) value += alphabet[Math.floor(next() * alphabet.length)];
      expect(normalizeText(value), JSON.stringify(value)).toBe(slowNormalize(value));
    }
  });
});

describe('utilidades de texto', () => {
  it('saca las iniciales saltándose las partículas', () => {
    expect(initials('Miguel de Cervantes')).toBe('MC');
    expect(initials('Emilia Pardo Bazán')).toBe('EP');
  });

  it('recorta con puntos suspensivos', () => {
    expect(truncate('El faro de la isla', 8)).toBe('El faro…');
    expect(truncate('Corto', 10)).toBe('Corto');
  });

  it('une listas de forma natural', () => {
    expect(joinNatural([])).toBe('');
    expect(joinNatural(['A'])).toBe('A');
    expect(joinNatural(['A', 'B'])).toBe('A y B');
    expect(joinNatural(['A', 'B', 'C'])).toBe('A, B y C');
  });
});
