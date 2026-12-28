import type { ID, ISODateString } from './common';

/**
 * Progreso de lectura de un libro (uno por libro en este dispositivo).
 * `locator` guardará la posición exacta del lector (CFI en EPUB, página en PDF…).
 */
export interface ReadingProgress {
  bookId: ID;
  /** Porcentaje leído, de 0 a 100. */
  percentage: number;
  locator?: string;
  chapter?: string;
  lastOpenedAt: ISODateString;
  /** Fecha y hora del último guardado de posición (puede faltar en datos antiguos). */
  updatedAt?: ISODateString;
  deviceId?: ID;
}

export function clampPercentage(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}
