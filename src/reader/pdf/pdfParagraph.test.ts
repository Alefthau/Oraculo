import { describe, expect, it } from 'vitest';
import { pdfParagraphRange, type PdfLineBox } from './pdfSelection';

/**
 * Página como la del «Manual de taller» de las pruebas: un titular de 20 pt,
 * cuatro párrafos de texto de 12 pt con interlineado de 18 pt y un hueco de
 * 12 pt extra entre párrafos (30 pt de una línea a la siguiente de otro).
 */
function manualPage(): PdfLineBox[] {
  const lines: Array<[number, number, string]> = [
    [0, 24, 'Capítulo 1. La brújula'],
    [32, 46, 'La brújula de latón descansaba sobre la mesa del taller, junto a los mapas enrollados.'],
    [62, 76, 'Cada mañana, antes de abrir la puerta, el viejo marinero giraba la brújula y anotaba el'],
    [80, 94, 'rumbo del viento.'],
    [110, 124, 'Desde la ventana se veía el faro encendido, tercamente encendido, como si nadie le hubiera'],
    [128, 142, 'dicho que ya no hacía falta.'],
    [158, 172, 'Una brújula bien calibrada no promete el camino: solo dice dónde está el norte cuando'],
    [176, 190, 'todo lo demás se mueve.'],
  ];
  return lines.map(([top, bottom, text]) => ({ top, bottom, left: 48, right: 540, text }));
}

function textsOf(lines: PdfLineBox[], range: { from: number; to: number }): string[] {
  return lines.slice(range.from, range.to + 1).map((line) => line.text);
}

describe('pdfParagraphRange', () => {
  it('agrupa las líneas envueltas de un mismo párrafo', () => {
    const lines = manualPage();
    const range = pdfParagraphRange(lines, 2, 2);
    expect(range).toEqual({ from: 2, to: 3 });
    expect(textsOf(lines, range).join(' ')).toBe(
      'Cada mañana, antes de abrir la puerta, el viejo marinero giraba la brújula y anotaba el rumbo del viento.',
    );
  });

  it('no mezcla el titular con el párrafo que empieza debajo', () => {
    const lines = manualPage();
    expect(pdfParagraphRange(lines, 0, 0)).toEqual({ from: 0, to: 0 });
  });

  it('no arrastra el párrafo anterior ni el siguiente', () => {
    const lines = manualPage();
    const range = pdfParagraphRange(lines, 2, 3);
    expect(range.from).toBe(2);
    expect(range.to).toBe(3);
    const text = textsOf(lines, range).join(' ');
    expect(text).not.toContain('La brújula de latón');
    expect(text).not.toContain('Desde la ventana');
  });

  it('un párrafo de una sola línea se queda en esa línea', () => {
    const lines = manualPage();
    expect(pdfParagraphRange(lines, 1, 1)).toEqual({ from: 1, to: 1 });
  });

  it('si la selección abarca dos líneas del mismo párrafo, las conserva juntas', () => {
    const lines = manualPage();
    expect(pdfParagraphRange(lines, 2, 3)).toEqual({ from: 2, to: 3 });
  });

  it('corta cuando el salto vertical no es el interlineado aunque el alto coincida', () => {
    const lines: PdfLineBox[] = [
      { top: 0, bottom: 14, left: 0, right: 100, text: 'Uno' },
      { top: 18, bottom: 32, left: 0, right: 100, text: 'Dos' },
      { top: 60, bottom: 74, left: 0, right: 100, text: 'Tres' },
    ];
    expect(pdfParagraphRange(lines, 0, 0)).toEqual({ from: 0, to: 1 });
    expect(pdfParagraphRange(lines, 2, 2)).toEqual({ from: 2, to: 2 });
  });

  it('corta cuando el alto de la línea cambia mucho aunque el salto sea normal', () => {
    const lines: PdfLineBox[] = [
      { top: 0, bottom: 30, left: 0, right: 100, text: 'Titular' },
      { top: 18, bottom: 32, left: 0, right: 100, text: 'Texto pequeño' },
      { top: 36, bottom: 50, left: 0, right: 100, text: 'Sigue el texto' },
    ];
    expect(pdfParagraphRange(lines, 2, 2)).toEqual({ from: 1, to: 2 });
  });

  it('con una sola línea en la página devuelve esa línea', () => {
    const lines: PdfLineBox[] = [{ top: 10, bottom: 24, left: 0, right: 100, text: 'Solo' }];
    expect(pdfParagraphRange(lines, 0, 0)).toEqual({ from: 0, to: 0 });
  });

  it('tolera índices fuera de rango sin romper el tramo', () => {
    const lines = manualPage();
    expect(pdfParagraphRange(lines, 99, 99)).toEqual({ from: 6, to: 7 });
    expect(pdfParagraphRange(lines, -3, 1)).toEqual({ from: 0, to: 1 });
  });
});
