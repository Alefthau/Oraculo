import type { ID, ISODateString } from './common';

export const ANNOTATION_TYPES = ['highlight', 'underline', 'note', 'bookmark'] as const;
export type AnnotationType = (typeof ANNOTATION_TYPES)[number];

export const ANNOTATION_TYPE_LABELS: Record<AnnotationType, string> = {
  highlight: 'Resaltado',
  underline: 'Subrayado',
  note: 'Nota',
  bookmark: 'Marcador',
};

/** Tipos que se pintan sobre el texto (todo lo que no es un marcador de posición). */
export const TEXT_ANNOTATION_TYPES = ['highlight', 'underline', 'note'] as const;
export type TextAnnotationType = (typeof TEXT_ANNOTATION_TYPES)[number];

/** Colores disponibles para resaltados, subrayados y notas. */
export const ANNOTATION_COLOR_KEYS = ['yellow', 'green', 'blue', 'pink'] as const;
export type AnnotationColorKey = (typeof ANNOTATION_COLOR_KEYS)[number];

export const ANNOTATION_COLORS: Record<AnnotationColorKey, { label: string; hex: string }> = {
  yellow: { label: 'Amarillo', hex: '#f2c94c' },
  green: { label: 'Verde', hex: '#8fce8f' },
  blue: { label: 'Azul', hex: '#8fc4ee' },
  pink: { label: 'Rosa', hex: '#f4a6c2' },
};

export const DEFAULT_ANNOTATION_COLOR: AnnotationColorKey = 'yellow';

export function isAnnotationColor(value: unknown): value is AnnotationColorKey {
  return typeof value === 'string' && (ANNOTATION_COLOR_KEYS as readonly string[]).includes(value);
}

/** Rectángulo de una anotación PDF en coordenadas del documento (origen abajo a la izquierda). */
export interface PdfAnnotationRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Resaltado, subrayado, nota o marcador dentro de un libro. */
export interface Annotation {
  id: ID;
  bookId: ID;
  /** Perfil al que pertenece la anotación. */
  profileId?: ID;
  type: AnnotationType;
  /** Posición en el libro (CFI, página, offset…). */
  locator: string;
  quote?: string;
  note?: string;
  /** Clave de color (`yellow`, `green`, `blue`, `pink`). */
  color?: string;
  /** Capítulo en el que está la anotación (para mostrarlo en la lista). */
  chapter?: string;
  /** Porcentaje leído en el momento de crearla (0–100). */
  percentage?: number;
  /** Página del PDF donde está la anotación (1-based). */
  page?: number;
  /** Zonas exactas del PDF que ocupa la anotación (para repintarla). */
  rects?: PdfAnnotationRect[];
  createdAt: ISODateString;
  updatedAt: ISODateString;
}
