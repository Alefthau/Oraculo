/**
 * Ajustes de visualización del lector PDF y cálculos de escala.
 *
 * Se guardan en la tabla `settings` (clave `pdfView`) para recordar entre
 * sesiones cómo prefiere leer cada persona: página individual o desplazamiento
 * continuo, ajuste a ancho o página, zoom y rotación.
 */
export type PdfLayout = 'single' | 'continuous';
export type PdfZoomMode = 'fit-width' | 'fit-page' | 'original' | 'custom';
export type PdfRotation = 0 | 90 | 180 | 270;

export interface PdfViewSettings {
  layout: PdfLayout;
  zoomMode: PdfZoomMode;
  /** Porcentaje de zoom cuando el modo es `custom` (100 = tamaño original). */
  zoomPercent: number;
  rotation: PdfRotation;
}

export const PDF_LAYOUTS: PdfLayout[] = ['single', 'continuous'];
export const PDF_ZOOM_MODES: PdfZoomMode[] = ['fit-width', 'fit-page', 'original', 'custom'];
export const PDF_ROTATIONS: PdfRotation[] = [0, 90, 180, 270];
export const PDF_ZOOM_LIMITS = { min: 25, max: 400, step: 10 } as const;
/**
 * Píxeles CSS por unidad del PDF al 100 %: 96 ppp de pantalla entre 72 ppp del
 * formato PDF, el mismo convenio que usa el visor de PDF.js. Así una página A4
 * (595 × 842 pt) mide 794 px CSS de ancho a tamaño original.
 */
export const PDF_CSS_UNITS = 96 / 72;

export const PDF_LAYOUT_OPTIONS: Array<{ value: PdfLayout; label: string }> = [
  { value: 'single', label: 'Página' },
  { value: 'continuous', label: 'Continuo' },
];

export const PDF_ZOOM_OPTIONS: Array<{ value: PdfZoomMode; label: string }> = [
  { value: 'fit-width', label: 'Ancho' },
  { value: 'fit-page', label: 'Página' },
  { value: 'original', label: '100 %' },
  { value: 'custom', label: 'Manual' },
];

export const DEFAULT_PDF_VIEW_SETTINGS: PdfViewSettings = {
  layout: 'continuous',
  zoomMode: 'fit-width',
  zoomPercent: 100,
  rotation: 0,
};

function clampZoomPercent(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_PDF_VIEW_SETTINGS.zoomPercent;
  return Math.min(PDF_ZOOM_LIMITS.max, Math.max(PDF_ZOOM_LIMITS.min, Math.round(value)));
}

function isRotation(value: unknown): value is PdfRotation {
  return value === 0 || value === 90 || value === 180 || value === 270;
}

/** Normaliza lo que haya guardado en `settings` (o cualquier entrada externa). */
export function normalizePdfViewSettings(value: unknown): PdfViewSettings {
  const source = (value && typeof value === 'object' ? value : {}) as Partial<PdfViewSettings>;
  return {
    layout: PDF_LAYOUTS.includes(source.layout as PdfLayout) ? (source.layout as PdfLayout) : DEFAULT_PDF_VIEW_SETTINGS.layout,
    zoomMode: PDF_ZOOM_MODES.includes(source.zoomMode as PdfZoomMode)
      ? (source.zoomMode as PdfZoomMode)
      : DEFAULT_PDF_VIEW_SETTINGS.zoomMode,
    zoomPercent:
      typeof source.zoomPercent === 'number' && Number.isFinite(source.zoomPercent)
        ? clampZoomPercent(source.zoomPercent)
        : DEFAULT_PDF_VIEW_SETTINGS.zoomPercent,
    rotation: isRotation(source.rotation) ? source.rotation : DEFAULT_PDF_VIEW_SETTINGS.rotation,
  };
}

/** Gira la vista 90° en el sentido indicado. */
export function rotatePdfView(rotation: PdfRotation, direction: 1 | -1): PdfRotation {
  const next = (((rotation + direction * 90) % 360) + 360) % 360;
  return isRotation(next) ? next : 0;
}

/**
 * Siguiente porcentaje de zoom al pulsar acercar o alejar. Parte del porcentaje
 * efectivo que se ve en pantalla (aunque venga de «ajustar al ancho») y suma o
 * resta 10 sin redondear a decenas, para que acercar y alejar deshagan el paso.
 */
export function stepZoomPercent(current: number, direction: 1 | -1): number {
  const base = Number.isFinite(current) ? Math.round(current) : DEFAULT_PDF_VIEW_SETTINGS.zoomPercent;
  const next = base + direction * PDF_ZOOM_LIMITS.step;
  return Math.min(PDF_ZOOM_LIMITS.max, Math.max(PDF_ZOOM_LIMITS.min, next));
}

export interface PdfScaleParams {
  zoomMode: PdfZoomMode;
  zoomPercent: number;
  /** Espacio disponible para la página, en píxeles CSS. */
  availableWidth: number;
  availableHeight: number;
  /** Tamaño de la página en unidades del PDF, sin rotar. */
  pageWidth: number;
  pageHeight: number;
  rotation: PdfRotation;
  /** `userUnit` de la página (1 en casi todos los PDF). */
  userUnit?: number;
}

/**
 * Escala que hay que pasar a `page.getViewport({ scale })` para que la página
 * ocupe el espacio deseado. Al 100 % cada unidad del PDF se dibuja como
 * `PDF_CSS_UNITS` (4/3) píxeles CSS, y `userUnit` multiplica ese tamaño.
 */
export function computePdfScale(params: PdfScaleParams): number {
  const { zoomMode, zoomPercent, availableWidth, availableHeight, pageWidth, pageHeight, rotation } = params;
  const userUnit = params.userUnit && params.userUnit > 0 ? params.userUnit : 1;
  const swapped = rotation === 90 || rotation === 270;
  const width = Math.max(1, swapped ? pageHeight : pageWidth);
  const height = Math.max(1, swapped ? pageWidth : pageHeight);
  let cssScale: number;
  if (zoomMode === 'fit-width') {
    cssScale = availableWidth / width;
  } else if (zoomMode === 'fit-page') {
    cssScale = Math.min(availableWidth / width, availableHeight / height);
  } else if (zoomMode === 'original') {
    cssScale = PDF_CSS_UNITS;
  } else {
    cssScale = (zoomPercent / 100) * PDF_CSS_UNITS;
  }
  const scale = cssScale / userUnit;
  return Math.min(8, Math.max(0.05, scale));
}

/** Porcentaje que representa una escala (100 % = tamaño original a 96 ppp). */
export function scaleToZoomPercent(scale: number, userUnit = 1): number {
  return Math.round(((scale * (userUnit > 0 ? userUnit : 1)) / PDF_CSS_UNITS) * 100);
}

/** Dimensiones en píxeles CSS de una página ya rotada y escalada. */
export function scaledPageSize(
  pageWidth: number,
  pageHeight: number,
  rotation: number,
  scale: number,
  userUnit = 1,
): { width: number; height: number } {
  const unit = scale * (userUnit > 0 ? userUnit : 1);
  const swapped = ((rotation % 360) + 360) % 360 === 90 || ((rotation % 360) + 360) % 360 === 270;
  return swapped
    ? { width: pageHeight * unit, height: pageWidth * unit }
    : { width: pageWidth * unit, height: pageHeight * unit };
}
