import type { BookFormat } from '@/models';

/**
 * Reconocimiento del formato de un libro a partir del nombre del archivo o del
 * tipo MIME que declara Google Drive o Box. Solo se reconocen los formatos que
 * Pliego importa y lee de verdad: EPUB, PDF, TXT, Markdown, FB2, CBZ, CBR,
 * DOCX y RTF.
 */
const EXTENSION_FORMATS: Record<string, BookFormat> = {
  epub: 'epub',
  pdf: 'pdf',
  txt: 'txt',
  md: 'markdown',
  markdown: 'markdown',
  fb2: 'fb2',
  cbz: 'cbz',
  cbr: 'cbr',
  docx: 'docx',
  rtf: 'rtf',
};

const MIME_FORMATS: Record<string, BookFormat> = {
  'application/epub+zip': 'epub',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/markdown': 'markdown',
  'text/x-markdown': 'markdown',
  'application/x-fictionbook+xml': 'fb2',
  'application/x-fictionbook': 'fb2',
  'application/vnd.comicbook+zip': 'cbz',
  'application/x-cbz': 'cbz',
  'application/vnd.comicbook-rar': 'cbr',
  'application/x-cbr': 'cbr',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/rtf': 'rtf',
  'text/rtf': 'rtf',
  'application/x-rtf': 'rtf',
};

/** Formatos que el importador local admite. */
export const CLOUD_SUPPORTED_FORMATS: readonly BookFormat[] = [
  'epub',
  'pdf',
  'txt',
  'markdown',
  'fb2',
  'cbz',
  'cbr',
  'docx',
  'rtf',
];

/** MIME de Google que no es un archivo descargable (Docs, Hojas, Presentaciones…). */
export function isGoogleNativeMime(mimeType?: string): boolean {
  return Boolean(mimeType && mimeType.startsWith('application/vnd.google-apps.') && mimeType !== 'application/vnd.google-apps.folder');
}

/** Extensión en minúsculas (sin punto) del nombre, si la tiene. */
export function fileExtension(name: string): string {
  const clean = name.trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot === clean.length - 1) return '';
  return clean.slice(dot + 1);
}

/** Formato reconocido por la extensión del nombre; undefined si no se admite. */
export function formatFromName(name: string): BookFormat | undefined {
  return EXTENSION_FORMATS[fileExtension(name)];
}

/** Formato reconocido por el MIME; undefined si no se admite o no se conoce. */
export function formatFromMime(mimeType?: string): BookFormat | undefined {
  if (!mimeType) return undefined;
  const base = mimeType.split(';')[0].trim().toLowerCase();
  return MIME_FORMATS[base];
}

/**
 * Formato de un archivo de la nube: manda la extensión (es lo que decide el
 * importador local) y, si el nombre no la trae, el MIME.
 */
export function detectBookFormat(input: { name: string; mimeType?: string }): BookFormat | undefined {
  return formatFromName(input.name) ?? formatFromMime(input.mimeType);
}

/** True si el archivo se puede descargar e importar como libro. */
export function isSupportedCloudBook(input: { name: string; mimeType?: string }): boolean {
  if (isGoogleNativeMime(input.mimeType)) return false;
  return Boolean(detectBookFormat(input));
}
