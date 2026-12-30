import type { ID, ISODateString } from './common';

/** Cómo se guardó una cita: seleccionando texto en el lector o escribiéndola a mano. */
export const QUOTE_SOURCES = ['selection', 'manual'] as const;
export type QuoteSource = (typeof QUOTE_SOURCES)[number];

export const QUOTE_TEXT_MAX = 2000;

/** Frase guardada por el usuario, asociada a un libro y a su perfil. */
export interface Quote {
  id: ID;
  bookId: ID;
  profileId: ID;
  text: string;
  source: QuoteSource;
  /** Posición en el libro (CFI en EPUB, página en PDF), si se guardó desde el lector. */
  locator?: string;
  chapter?: string;
  percentage?: number;
  page?: number;
  createdAt: ISODateString;
  updatedAt?: ISODateString;
}

/** Frase extraída del texto de un libro, con el capítulo de donde sale. */
export interface QuotePhrase {
  text: string;
  chapter?: string;
}

/**
 * Frases candidatas extraídas del texto de un libro de la biblioteca para la
 * portada. Se guardan en caché por libro (clave = id del libro) para no volver
 * a abrir el archivo cada vez.
 */
export interface QuoteCandidate {
  id: ID;
  bookId: ID;
  phrases: QuotePhrase[];
  createdAt: ISODateString;
}

export const QUOTE_MIN_LENGTH = 45;
export const QUOTE_MAX_LENGTH = 240;
