/**
 * Errores del lector de cómics: traduce los fallos de apertura (ZIP/RAR dañado,
 * protegido con contraseña, sin páginas…) a textos claros para el usuario.
 */
import type { ReaderErrorInfo } from '@/reader/epub/epubErrors';
import { ReaderError } from '@/reader/epub/epubErrors';
import { ComicArchiveError } from './comicArchive';

const FILE_MISSING: ReaderErrorInfo = {
  title: 'No encontramos el archivo del cómic',
  message: 'La ficha está en tu biblioteca, pero el archivo CBZ/CBR ya no está guardado en este dispositivo.',
  hint: 'Vuelve a importar el cómic con «Añadir libros».',
  canRetry: false,
};

const CORRUPT: ReaderErrorInfo = {
  title: 'El cómic está dañado',
  message: 'No se ha podido abrir el archivo. Puede estar incompleto o no ser un CBZ/CBR válido.',
  hint: 'Prueba a descargarlo de nuevo o a abrirlo con otro programa para comprobarlo.',
  canRetry: false,
};

const EMPTY: ReaderErrorInfo = {
  title: 'Este cómic no tiene páginas',
  message: 'El archivo se ha abierto, pero no contiene imágenes de página (JPG, PNG, WEBP, GIF o AVIF).',
  hint: 'Comprueba que el archivo incluye las páginas dentro y vuelve a importarlo.',
  canRetry: false,
};

const PASSWORD: ReaderErrorInfo = {
  title: 'Este cómic está protegido',
  message: 'El archivo CBR está protegido con contraseña y Pliego no puede leerlo sin ella.',
  hint: 'Quita la contraseña con un programa de archivos y vuelve a importarlo.',
  canRetry: false,
};

const ENGINE: ReaderErrorInfo = {
  title: 'No se pudo preparar el lector de cómics',
  message: 'No se pudo cargar el motor que abre los archivos CBR en este dispositivo.',
  hint: 'Puedes reintentarlo. Si vuelve a fallar, recarga la página.',
  canRetry: true,
};

const BOOK_MISSING: ReaderErrorInfo = {
  title: 'Este cómic ya no está en tu biblioteca',
  message: 'Puede que lo hayas quitado o que el enlace no sea correcto.',
  canRetry: false,
};

/** Describe un fallo del lector de cómics con título, mensaje y pista. */
export function describeComicError(error: unknown): ReaderErrorInfo {
  if (error instanceof ComicArchiveError) {
    switch (error.code) {
      case 'password':
        return PASSWORD;
      case 'empty':
        return EMPTY;
      case 'engine':
        return ENGINE;
      default:
        return CORRUPT;
    }
  }
  if (error instanceof ReaderError) {
    if (error.code === 'book-not-found') return BOOK_MISSING;
    if (error.code === 'file-missing') return FILE_MISSING;
    if (error.code === 'unsupported') {
      return {
        title: 'Este libro no es un cómic',
        message: 'El lector de cómics solo abre archivos CBZ y CBR.',
        canRetry: false,
      };
    }
    if (error.code === 'corrupt' || error.code === 'no-content') return CORRUPT;
  }
  return ENGINE;
}
