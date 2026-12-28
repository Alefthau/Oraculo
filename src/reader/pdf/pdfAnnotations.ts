/**
 * Geometría de las anotaciones PDF.
 *
 * PDF.js dibuja cada página con una matriz `viewport.transform` que pasa de
 * coordenadas del PDF (origen abajo a la izquierda, y hacia arriba) a píxeles
 * CSS de la página (origen arriba a la izquierda). Para guardar una anotación
 * a partir de la selección del texto hay que hacer el camino inverso; para
 * repintarla, aplicar de nuevo la matriz actual (así sigue el zoom y la
 * rotación sin tocar el archivo).
 */
import type { AnnotationColorKey, TextAnnotationType } from '@/models';
import { applyTransform, type PdfRect } from './pdfText';

export interface PdfBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface PdfAnnotationMark {
  id: string;
  type: TextAnnotationType;
  color: AnnotationColorKey;
  /** Zonas de la página que ocupa (coordenadas PDF); vacío en notas de página. */
  rects: PdfRect[];
  quote?: string;
  note?: string;
}

export interface PdfAnnotationClick {
  id: string;
  rect: { left: number; top: number; right: number; bottom: number };
}

/** Invierte una matriz afín de 6 elementos `[a, b, c, d, e, f]`. */
export function invertTransform(matrix: number[]): number[] | null {
  if (!Array.isArray(matrix) || matrix.length < 6) return null;
  const [a, b, c, d, e, f] = matrix;
  if (![a, b, c, d, e, f].every(Number.isFinite)) return null;
  const determinant = a * d - b * c;
  if (Math.abs(determinant) < 1e-9) return null;
  const ia = d / determinant;
  const ib = -b / determinant;
  const ic = -c / determinant;
  const id = a / determinant;
  return [ia, ib, ic, id, -(ia * e + ic * f), -(ib * e + id * f)];
}

/** Convierte un rectángulo de pantalla (relativo a la página) a coordenadas PDF. */
export function boxToPdfRect(box: PdfBox, transform: number[]): PdfRect | null {
  if (![box.left, box.top, box.width, box.height].every(Number.isFinite)) return null;
  if (box.width <= 0 || box.height <= 0) return null;
  const inverse = invertTransform(transform);
  if (!inverse) return null;
  const corners: Array<[number, number]> = [
    [box.left, box.top],
    [box.left + box.width, box.top],
    [box.left, box.top + box.height],
    [box.left + box.width, box.top + box.height],
  ];
  const points = corners.map((corner) => applyTransform(corner, inverse));
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  if (![x0, y0, x1, y1].every(Number.isFinite) || x1 - x0 <= 0 || y1 - y0 <= 0) return null;
  return { x0, y0, x1, y1 };
}

/** Convierte un rectángulo PDF a píxeles CSS de la página con la matriz actual. */
export function rectToBox(rect: PdfRect, transform: number[]): PdfBox | null {
  if (!Array.isArray(transform) || transform.length < 6) return null;
  const [ax, ay] = applyTransform([rect.x0, rect.y0], transform);
  const [bx, by] = applyTransform([rect.x1, rect.y1], transform);
  const left = Math.min(ax, bx);
  const top = Math.min(ay, by);
  const width = Math.abs(bx - ax);
  const height = Math.abs(by - ay);
  if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  return { left, top, width, height };
}

/** Deja los rectángulos en orden, con coordenadas finitas y redondeadas. */
export function sanitizePdfRects(rects: PdfRect[] | undefined | null): PdfRect[] {
  if (!Array.isArray(rects)) return [];
  const clean: PdfRect[] = [];
  for (const rect of rects) {
    if (!rect || typeof rect !== 'object') continue;
    const values = [rect.x0, rect.y0, rect.x1, rect.y1];
    if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) continue;
    const x0 = Math.round(Math.min(rect.x0, rect.x1) * 1000) / 1000;
    const x1 = Math.round(Math.max(rect.x0, rect.x1) * 1000) / 1000;
    const y0 = Math.round(Math.min(rect.y0, rect.y1) * 1000) / 1000;
    const y1 = Math.round(Math.max(rect.y0, rect.y1) * 1000) / 1000;
    if (x1 - x0 < 0.5 || y1 - y0 < 0.5) continue;
    clean.push({ x0, y0, x1, y1 });
  }
  return clean;
}

/** Lee la matriz guardada en `data-pdf-transform`. */
export function parsePdfTransform(raw: string | null | undefined): number[] | null {
  if (!raw) return null;
  const values = raw.split(',').map((part) => Number(part.trim()));
  if (values.length !== 6 || !values.every(Number.isFinite)) return null;
  return values;
}
