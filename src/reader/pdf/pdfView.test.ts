import { describe, expect, it } from 'vitest';
import {
  computePdfScale,
  DEFAULT_PDF_VIEW_SETTINGS,
  normalizePdfViewSettings,
  PDF_ZOOM_LIMITS,
  rotatePdfView,
  scaleToZoomPercent,
  scaledPageSize,
  stepZoomPercent,
  type PdfRotation,
} from './pdfView';

describe('ajustes de vista del PDF', () => {
  it('normaliza valores ausentes o inválidos a los ajustes por defecto', () => {
    expect(normalizePdfViewSettings(undefined)).toEqual(DEFAULT_PDF_VIEW_SETTINGS);
    expect(normalizePdfViewSettings('raro')).toEqual(DEFAULT_PDF_VIEW_SETTINGS);
    expect(
      normalizePdfViewSettings({ layout: 'doble', zoomMode: 'fit-width', zoomPercent: Number.NaN, rotation: 45 }),
    ).toEqual(DEFAULT_PDF_VIEW_SETTINGS);
  });

  it('conserva ajustes válidos y redondea el zoom a un entero dentro de los límites', () => {
    expect(normalizePdfViewSettings({ layout: 'single', zoomMode: 'custom', zoomPercent: 163.4, rotation: 270 })).toEqual({
      layout: 'single',
      zoomMode: 'custom',
      zoomPercent: 163,
      rotation: 270,
    });
    expect(normalizePdfViewSettings({ zoomPercent: 999 }).zoomPercent).toBe(PDF_ZOOM_LIMITS.max);
    expect(normalizePdfViewSettings({ zoomPercent: 1 }).zoomPercent).toBe(PDF_ZOOM_LIMITS.min);
  });

  it('gira la vista en múltiplos de 90° en ambos sentidos', () => {
    expect(rotatePdfView(0, 1)).toBe(90);
    expect(rotatePdfView(270, 1)).toBe(0);
    expect(rotatePdfView(0, -1)).toBe(270);
    expect(rotatePdfView(90, -1)).toBe(0);
  });

  it('avanza y retrocede el zoom respetando los límites', () => {
    expect(stepZoomPercent(100, 1)).toBe(110);
    expect(stepZoomPercent(100, -1)).toBe(90);
    expect(stepZoomPercent(PDF_ZOOM_LIMITS.max, 1)).toBe(PDF_ZOOM_LIMITS.max);
    expect(stepZoomPercent(PDF_ZOOM_LIMITS.min, -1)).toBe(PDF_ZOOM_LIMITS.min);
    // Desde un ajuste automático (p. ej. 232 %), acercar y alejar se deshacen.
    expect(stepZoomPercent(232, 1)).toBe(242);
    expect(stepZoomPercent(242, -1)).toBe(232);
  });
});

describe('escala de dibujo del PDF', () => {
  const base = {
    zoomPercent: 100,
    availableWidth: 600,
    availableHeight: 400,
    pageWidth: 300,
    pageHeight: 600,
  };

  it('ajustar al ancho usa todo el ancho disponible', () => {
    expect(computePdfScale({ ...base, zoomMode: 'fit-width', rotation: 0 })).toBeCloseTo(2);
  });

  it('ajustar a la página usa el lado más restrictivo', () => {
    expect(computePdfScale({ ...base, zoomMode: 'fit-page', rotation: 0 })).toBeCloseTo(400 / 600);
  });

  it('tamaño original usa 96 ppp (4/3 px CSS por punto) y el manual su porcentaje', () => {
    expect(computePdfScale({ ...base, zoomMode: 'original', rotation: 0 })).toBeCloseTo(4 / 3);
    expect(computePdfScale({ ...base, zoomMode: 'custom', zoomPercent: 150, rotation: 0 })).toBeCloseTo(2);
  });

  it('tiene en cuenta la rotación al ajustar y el userUnit de la página', () => {
    // Girada 90°, la página mide 600×300: ajustar al ancho (600) da escala 1.
    expect(computePdfScale({ ...base, zoomMode: 'fit-width', rotation: 90 })).toBeCloseTo(1);
    // Con userUnit 2, escala 1 pinta 2 px por unidad: para 600 px hace falta escala 1.
    expect(computePdfScale({ ...base, zoomMode: 'fit-width', rotation: 0, userUnit: 2 })).toBeCloseTo(1);
  });

  it('convierte entre escala y porcentaje visible (100 % = 96 ppp)', () => {
    expect(scaleToZoomPercent(4 / 3)).toBe(100);
    expect(scaleToZoomPercent(2)).toBe(150);
    expect(scaleToZoomPercent(2 / 3, 2)).toBe(100);
  });

  it('calcula el tamaño en píxeles CSS de la página rotada', () => {
    expect(scaledPageSize(300, 600, 0, 2)).toEqual({ width: 600, height: 1200 });
    expect(scaledPageSize(300, 600, 90, 2)).toEqual({ width: 1200, height: 600 });
    expect(scaledPageSize(300, 600, 180, 1, 2)).toEqual({ width: 600, height: 1200 });
    expect(scaledPageSize(300, 600, 270 as PdfRotation, 1)).toEqual({ width: 600, height: 300 });
  });
});
