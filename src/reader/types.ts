import type { Book, BookFormat } from '@/models';

/**
 * Contratos del lector.
 *
 * Cada formato tendrá su propio adaptador (motor EPUB, visor PDF, cómics…)
 * implementando `ReaderAdapter`. El lector de la Fase 4 solo tendrá que
 * registrar un adaptador nuevo; las pantallas y el progreso no cambian.
 */
export type ReaderFormat = Extract<BookFormat, 'epub' | 'pdf' | 'txt' | 'markdown' | 'fb2' | 'cbz' | 'cbr'>;

/** Posición dentro de un libro, independiente del formato. */
export interface ReaderLocation {
  /** CFI en EPUB, número de página en PDF, desplazamiento en texto… */
  locator: string;
  /** Porcentaje leído (0–100). */
  percentage: number;
  chapter?: string;
}

export interface ReaderSession {
  getLocation(): ReaderLocation;
  goTo(locator: string): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  destroy(): void;
}

export interface ReaderAdapter {
  readonly id: string;
  readonly formats: ReaderFormat[];
  /** Abre un libro dentro del contenedor indicado. */
  open(book: Book, container: HTMLElement): Promise<ReaderSession>;
}
