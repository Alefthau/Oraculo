import type { BookFormat } from '@/models';

/**
 * Formatos de importación. «Añadir libros» lee esta lista: todos los que
 * aparecen se importan y se leen de verdad; `available` se mantiene para
 * distinguir futuros formatos pendientes. Los textos de `note` se muestran tal
 * cual en el diálogo.
 */
export interface ImportFormatInfo {
  format: BookFormat;
  label: string;
  extensions: string[];
  /** true si la app ya importa y lee este formato. */
  available: boolean;
  note?: string;
}

export const IMPORT_FORMATS: ImportFormatInfo[] = [
  { format: 'epub', label: 'EPUB', extensions: ['.epub'], available: true, note: 'Disponible: se importa y se lee en la app' },
  { format: 'pdf', label: 'PDF', extensions: ['.pdf'], available: true, note: 'Disponible: se importa y se lee en la app' },
  {
    format: 'txt',
    label: 'TXT',
    extensions: ['.txt'],
    available: true,
    note: 'Disponible: texto con detección de codificación; se convierte a EPUB al importar',
  },
  {
    format: 'markdown',
    label: 'Markdown',
    extensions: ['.md', '.markdown'],
    available: true,
    note: 'Disponible: se convierte a EPUB al importar (sin ejecutar HTML)',
  },
  {
    format: 'fb2',
    label: 'FB2',
    extensions: ['.fb2'],
    available: true,
    note: 'Disponible: se convierte a EPUB al importar, con portada e imágenes',
  },
  {
    format: 'cbz',
    label: 'Cómic CBZ',
    extensions: ['.cbz'],
    available: true,
    note: 'Disponible: lector de cómics con página a página, doble página y miniaturas',
  },
  {
    format: 'cbr',
    label: 'Cómic CBR',
    extensions: ['.cbr'],
    available: true,
    note: 'Disponible: lector de cómics con motor RAR incluido (libarchive.js, MIT)',
  },
  {
    format: 'docx',
    label: 'DOCX',
    extensions: ['.docx'],
    available: true,
    note: 'Disponible: se convierte a EPUB al importar; el DOCX original se conserva',
  },
  {
    format: 'rtf',
    label: 'RTF',
    extensions: ['.rtf'],
    available: true,
    note: 'Disponible: conversión básica a EPUB (sin tablas ni imágenes)',
  },
];

/** Formatos disponibles ahora mismo, agrupados para el diálogo «Añadir libros». */
export const IMPORT_FORMATS_READY: ImportFormatInfo[] = IMPORT_FORMATS.filter((item) => item.available);
