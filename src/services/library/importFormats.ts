import type { BookFormat } from '@/models';

/**
 * Formatos de importación de la hoja de ruta. «Añadir libros» lee esta lista:
 * `available` distingue los formatos que ya se importan y se leen de verdad de
 * los que siguen pendientes (hoy solo MOBI y AZW3, sin conversor abierto
 * fiable). Los textos de `note` se muestran tal cual en el diálogo.
 */
export interface ImportFormatInfo {
  format: BookFormat;
  label: string;
  extensions: string[];
  /** Fase de la hoja de ruta en la que se activa. */
  phase: number;
  /** true si la app ya importa y lee este formato. */
  available: boolean;
  note?: string;
}

export const IMPORT_FORMATS: ImportFormatInfo[] = [
  { format: 'epub', label: 'EPUB', extensions: ['.epub'], phase: 4, available: true, note: 'Disponible: se importa y se lee en la app' },
  { format: 'pdf', label: 'PDF', extensions: ['.pdf'], phase: 5, available: true, note: 'Disponible: se importa y se lee en la app' },
  {
    format: 'txt',
    label: 'TXT',
    extensions: ['.txt'],
    phase: 5,
    available: true,
    note: 'Disponible: texto con detección de codificación; se convierte a EPUB al importar',
  },
  {
    format: 'markdown',
    label: 'Markdown',
    extensions: ['.md', '.markdown'],
    phase: 5,
    available: true,
    note: 'Disponible: se convierte a EPUB al importar (sin ejecutar HTML)',
  },
  {
    format: 'fb2',
    label: 'FB2',
    extensions: ['.fb2'],
    phase: 5,
    available: true,
    note: 'Disponible: se convierte a EPUB al importar, con portada e imágenes',
  },
  {
    format: 'cbz',
    label: 'Cómic CBZ',
    extensions: ['.cbz'],
    phase: 5,
    available: true,
    note: 'Disponible: lector de cómics con página a página, doble página y miniaturas',
  },
  {
    format: 'cbr',
    label: 'Cómic CBR',
    extensions: ['.cbr'],
    phase: 5,
    available: true,
    note: 'Disponible: lector de cómics con motor RAR incluido (libarchive.js, MIT)',
  },
  {
    format: 'docx',
    label: 'DOCX',
    extensions: ['.docx'],
    phase: 5,
    available: true,
    note: 'Disponible: se convierte a EPUB al importar; el DOCX original se conserva',
  },
  {
    format: 'rtf',
    label: 'RTF',
    extensions: ['.rtf'],
    phase: 5,
    available: true,
    note: 'Disponible: conversión básica a EPUB (sin tablas ni imágenes)',
  },
  {
    format: 'mobi',
    label: 'MOBI',
    extensions: ['.mobi'],
    phase: 5,
    available: false,
    note: 'Próximamente: sin conversor abierto fiable; conviértelo a EPUB para leerlo',
  },
  {
    format: 'azw3',
    label: 'AZW3',
    extensions: ['.azw3'],
    phase: 5,
    available: false,
    note: 'Próximamente: sin conversor abierto fiable; conviértelo a EPUB para leerlo',
  },
];

export const IMPORT_FORMATS_BY_PHASE: Array<{ phase: number; formats: ImportFormatInfo[] }> = IMPORT_FORMATS.reduce<
  Array<{ phase: number; formats: ImportFormatInfo[] }>
>((groups, item) => {
  const group = groups.find((entry) => entry.phase === item.phase);
  if (group) group.formats.push(item);
  else groups.push({ phase: item.phase, formats: [item] });
  return groups;
}, []);
