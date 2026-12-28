import type { BookFormat } from '@/models';
import type { ReaderAdapter, ReaderFormat } from './types';

/**
 * Registro de adaptadores de lectura. Vacío en la Fase 1: los motores se
 * añadirán en las fases 4 (EPUB) y 5 (PDF, TXT, Markdown, FB2, cómics).
 */
const adapters: ReaderAdapter[] = [];

export interface ReaderRoadmapItem {
  format: ReaderFormat;
  label: string;
  phase: number;
  engine: string;
}

export const READER_ROADMAP: ReaderRoadmapItem[] = [
  { format: 'epub', label: 'EPUB y EPUB 3', phase: 4, engine: 'Motor EPUB con paginación, capítulos y temas' },
  { format: 'pdf', label: 'PDF', phase: 5, engine: 'Visor PDF con zoom y página continua' },
  { format: 'txt', label: 'TXT y Markdown', phase: 5, engine: 'Texto reflowable con capítulos detectados' },
  { format: 'fb2', label: 'FB2', phase: 5, engine: 'Lectura XML con estructura de capítulos' },
  { format: 'cbz', label: 'Cómics CBZ y CBR', phase: 5, engine: 'Página a página con ajuste y doble página' },
];

export function registerReaderAdapter(adapter: ReaderAdapter): void {
  const index = adapters.findIndex((item) => item.id === adapter.id);
  if (index >= 0) adapters.splice(index, 1, adapter);
  else adapters.push(adapter);
}

export function findReaderAdapter(format: BookFormat): ReaderAdapter | undefined {
  return adapters.find((adapter) => adapter.formats.includes(format as ReaderFormat));
}

/** El lector aún no está disponible (Fase 4). */
export function isReaderAvailable(format: BookFormat): boolean {
  return Boolean(findReaderAdapter(format));
}
