import type { ID, ISODateString } from './common';

export const RATING_MIN = 1;
export const RATING_MAX = 5;

/** Valoración con estrellas (1–5) de un libro para un perfil concreto. */
export interface BookRating {
  /** Clave primaria compuesta: `${profileId}:${bookId}`. */
  id: ID;
  bookId: ID;
  profileId: ID;
  /** Entero de 1 a 5. */
  rating: number;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

export function ratingKey(profileId: string, bookId: string): string {
  return `${profileId}:${bookId}`;
}

/** Redondea y limita una valoración a 1–5; devuelve null si no es válida. */
export function normalizeRating(value: unknown): number | null {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(numeric)) return null;
  const rounded = Math.round(numeric);
  if (rounded < RATING_MIN || rounded > RATING_MAX) return null;
  return rounded;
}
