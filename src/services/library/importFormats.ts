import type { BookFormat } from '@/models';

/**
 * Formatos de importación previstos en la hoja de ruta. «Añadir libros» lee esta
 * lista: EPUB (Fase 4) y PDF (Fase 5) ya se importan y se leen; el resto de
 * formatos llegará en fases posteriores.
 */
export interface ImportFormatInfo {
  format: BookFormat;
  label: string;
  extensions: string[];
  /** Fase de la hoja de ruta en la que se activa. */
  phase: number;
  note?: string;
}

export const IMPORT_FORMATS: ImportFormatInfo[] = [
  { format: 'epub', label: 'EPUB', extensions: ['.epub'], phase: 4, note: 'Disponible: se importa y se lee en la app' },
  { format: 'pdf', label: 'PDF', extensions: ['.pdf'], phase: 5, note: 'Disponible: se importa y se lee en la app' },
  { format: 'txt', label: 'TXT', extensions: ['.txt'], phase: 5, note: 'Próximamente' },
  { format: 'markdown', label: 'Markdown', extensions: ['.md', '.markdown'], phase: 5, note: 'Próximamente' },
  { format: 'fb2', label: 'FB2', extensions: ['.fb2'], phase: 5, note: 'Próximamente' },
  { format: 'cbz', label: 'Cómic CBZ', extensions: ['.cbz'], phase: 5 },
  { format: 'cbr', label: 'Cómic CBR', extensions: ['.cbr'], phase: 5 },
  { format: 'docx', label: 'DOCX', extensions: ['.docx'], phase: 5, note: 'Conversión a EPUB' },
  { format: 'rtf', label: 'RTF', extensions: ['.rtf'], phase: 5, note: 'Conversión a EPUB' },
  { format: 'mobi', label: 'MOBI', extensions: ['.mobi'], phase: 5, note: 'Conversión cuando sea compatible' },
  { format: 'azw3', label: 'AZW3', extensions: ['.azw3'], phase: 5, note: 'Conversión cuando sea compatible' },
];

export const IMPORT_FORMATS_BY_PHASE: Array<{ phase: number; formats: ImportFormatInfo[] }> = IMPORT_FORMATS.reduce<
  Array<{ phase: number; formats: ImportFormatInfo[] }>
>((groups, item) => {
  const group = groups.find((entry) => entry.phase === item.phase);
  if (group) group.formats.push(item);
  else groups.push({ phase: item.phase, formats: [item] });
  return groups;
}, []);
