import { describe, expect, it } from 'vitest';
import { pageChapterLabel, pageLocator, pagePercentage, parsePageLocator } from './pdfLocator';

describe('localizador de página del PDF', () => {
  it('construye localizadores válidos con página mínima 1', () => {
    expect(pageLocator(1)).toBe('page:1');
    expect(pageLocator(42)).toBe('page:42');
    expect(pageLocator(3.9)).toBe('page:3');
    expect(pageLocator(0)).toBe('page:1');
    expect(pageLocator(-5)).toBe('page:1');
  });

  it('interpreta localizadores guardados y rechaza los que no son de página', () => {
    expect(parsePageLocator('page:12')).toBe(12);
    expect(parsePageLocator(' PAGE:7 ')).toBe(7);
    expect(parsePageLocator('page:0')).toBeNull();
    expect(parsePageLocator('page:-2')).toBeNull();
    expect(parsePageLocator('page:2.5')).toBeNull();
    expect(parsePageLocator('epubcfi(/6/4!/4/2/2[c01])')).toBeNull();
    expect(parsePageLocator('')).toBeNull();
    expect(parsePageLocator(null)).toBeNull();
    expect(parsePageLocator(undefined)).toBeNull();
  });

  it('calcula el porcentaje con un decimal y lo limita a 0–100', () => {
    expect(pagePercentage(1, 4)).toBe(25);
    expect(pagePercentage(4, 4)).toBe(100);
    expect(pagePercentage(2, 3)).toBe(66.7);
    expect(pagePercentage(9, 4)).toBe(100);
    expect(pagePercentage(0, 4)).toBe(25);
    expect(pagePercentage(3, 0)).toBe(0);
  });

  it('etiqueta la posición con el formato que ve el usuario', () => {
    expect(pageChapterLabel(3, 10)).toBe('Página 3 de 10');
  });
});
