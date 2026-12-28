import { describe, expect, it } from 'vitest';
import { boxToPdfRect, invertTransform, parsePdfTransform, rectToBox, sanitizePdfRects } from './pdfAnnotations';

/** Matriz de viewport de PDF.js: escala, rotación en grados y traslación. */
function viewportTransform(scale: number, rotation: number, width: number, height: number): number[] {
  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const a = scale * cos;
  const b = scale * sin;
  const c = scale * -sin;
  const d = scale * cos;
  // PDF.js: transform = [a, b, c, d, e, f] con la traslación del viewport.
  const e = rotation === 0 ? 0 : rotation === 90 ? height : rotation === 180 ? width : 0;
  const f = rotation === 0 ? height : rotation === 90 ? 0 : rotation === 180 ? 0 : width;
  return [a, b, c, d, e, f];
}

describe('geometría de anotaciones PDF', () => {
  it('invierte una matriz afín y deshace el resultado', () => {
    const matrix = [2, 0, 0, 2, 10, 20];
    const inverse = invertTransform(matrix)!;
    expect(inverse).not.toBeNull();
    const x = 7;
    const y = 9;
    const px = matrix[0] * x + matrix[2] * y + matrix[4];
    const py = matrix[1] * x + matrix[3] * y + matrix[5];
    expect(inverse[0] * px + inverse[2] * py + inverse[4]).toBeCloseTo(x, 6);
    expect(inverse[1] * px + inverse[3] * py + inverse[5]).toBeCloseTo(y, 6);
    expect(invertTransform([1, 2, 2, 4, 0, 0])).toBeNull();
    expect(invertTransform([1, 2, 3])).toBeNull();
    expect(invertTransform([1, 2, 3, 4, NaN, 0])).toBeNull();
  });

  it('convierte ida y vuelta entre página y coordenadas PDF en las cuatro rotaciones', () => {
    const box = { left: 40, top: 60, width: 120, height: 18 };
    for (const rotation of [0, 90, 180, 270]) {
      for (const scale of [1, 1.5, 0.75]) {
        const transform = viewportTransform(scale, rotation, 600, 800);
        const pdfRect = boxToPdfRect(box, transform);
        expect(pdfRect, `rotación ${rotation} escala ${scale}`).not.toBeNull();
        const back = rectToBox(pdfRect!, transform);
        expect(back, `rotación ${rotation} escala ${scale}`).not.toBeNull();
        expect(back!.left).toBeCloseTo(box.left, 4);
        expect(back!.top).toBeCloseTo(box.top, 4);
        expect(back!.width).toBeCloseTo(box.width, 4);
        expect(back!.height).toBeCloseTo(box.height, 4);
      }
    }
  });

  it('orienta el rectángulo PDF con origen abajo a la izquierda', () => {
    // Página de 600×800 a escala 1 sin rotación: la matriz es [1, 0, 0, -1, 0, 800].
    const transform = [1, 0, 0, -1, 0, 800];
    const rect = boxToPdfRect({ left: 100, top: 50, width: 200, height: 20 }, transform)!;
    expect(rect).toEqual({ x0: 100, y0: 730, x1: 300, y1: 750 });
    expect(rectToBox(rect, transform)).toEqual({ left: 100, top: 50, width: 200, height: 20 });
  });

  it('rechaza cajas o matrices inválidas', () => {
    expect(boxToPdfRect({ left: 0, top: 0, width: 0, height: 10 }, [1, 0, 0, -1, 0, 800])).toBeNull();
    expect(boxToPdfRect({ left: 0, top: 0, width: 10, height: 10 }, [0, 0, 0, 0, 0, 0])).toBeNull();
    expect(rectToBox({ x0: 10, y0: 10, x1: 10, y1: 20 }, [1, 0, 0, -1, 0, 800])).toBeNull();
    expect(rectToBox({ x0: 10, y0: 10, x1: 20, y1: 20 }, [1, 2, 3])).toBeNull();
  });

  it('sanea rectángulos: ordena, redondea y descarta los degenerados o no finitos', () => {
    const clean = sanitizePdfRects([
      { x0: 300, y0: 750, x1: 100, y1: 730 },
      { x0: 10, y0: 10, x1: 10.2, y1: 20 },
      { x0: 10, y0: 10, x1: 20, y1: 20 },
      { x0: NaN, y0: 0, x1: 5, y1: 5 },
      { x0: 1.12345, y0: 2.98765, x1: 4.55555, y1: 8.11111 },
    ]);
    expect(clean).toEqual([
      { x0: 100, y0: 730, x1: 300, y1: 750 },
      { x0: 10, y0: 10, x1: 20, y1: 20 },
      { x0: 1.123, y0: 2.988, x1: 4.556, y1: 8.111 },
    ]);
    expect(sanitizePdfRects(undefined)).toEqual([]);
    expect(sanitizePdfRects([])).toEqual([]);
  });

  it('lee la matriz guardada en data-pdf-transform', () => {
    expect(parsePdfTransform('1.5, 0, 0, -1.5, 0, 1200')).toEqual([1.5, 0, 0, -1.5, 0, 1200]);
    expect(parsePdfTransform(' 1 , 0 , 0 , -1 , 0 , 800 ')).toEqual([1, 0, 0, -1, 0, 800]);
    expect(parsePdfTransform('1,2,3')).toBeNull();
    expect(parsePdfTransform('1,2,3,4,x,6')).toBeNull();
    expect(parsePdfTransform(null)).toBeNull();
    expect(parsePdfTransform('')).toBeNull();
  });
});
