import type { ID, ISODateString } from './common';

export const ANNOTATION_TYPES = ['highlight', 'note', 'bookmark'] as const;
export type AnnotationType = (typeof ANNOTATION_TYPES)[number];

export const ANNOTATION_TYPE_LABELS: Record<AnnotationType, string> = {
  highlight: 'Resaltado',
  note: 'Nota',
  bookmark: 'Marcador',
};

/** Resaltado, nota o marcador dentro de un libro (se implementará en la Fase 6). */
export interface Annotation {
  id: ID;
  bookId: ID;
  type: AnnotationType;
  /** Posición en el libro (CFI, página, offset…). */
  locator: string;
  quote?: string;
  note?: string;
  color?: string;
  /** Capítulo en el que está la anotación (para mostrarlo en la lista). */
  chapter?: string;
  /** Porcentaje leído en el momento de crearla (0–100). */
  percentage?: number;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}
