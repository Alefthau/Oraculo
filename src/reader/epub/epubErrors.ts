/**
 * Errores del lector EPUB: códigos estables y textos claros para mostrar al
 * usuario, con una pista de qué puede hacer.
 */
export type ReaderErrorCode =
  | 'book-not-found'
  | 'file-missing'
  | 'corrupt'
  | 'no-content'
  | 'load-failed'
  | 'unsupported'
  | 'persistence'
  | 'unknown';

export class ReaderError extends Error {
  readonly code: ReaderErrorCode;

  constructor(code: ReaderErrorCode, message?: string, options?: { cause?: unknown }) {
    super(message ?? defaultMessage(code), { cause: options?.cause });
    this.name = 'ReaderError';
    this.code = code;
  }
}

export interface ReaderErrorInfo {
  title: string;
  message: string;
  hint?: string;
  /** ¿Tiene sentido ofrecer «Reintentar»? */
  canRetry: boolean;
}

function defaultMessage(code: ReaderErrorCode): string {
  return describeReaderError(new ReaderError(code, '')).message;
}

const INFO: Record<ReaderErrorCode, ReaderErrorInfo> = {
  'book-not-found': {
    title: 'Este libro ya no está en tu biblioteca',
    message: 'Puede que lo hayas quitado o que el enlace no sea correcto.',
    canRetry: false,
  },
  'file-missing': {
    title: 'No encontramos el archivo EPUB',
    message: 'La ficha del libro está en tu biblioteca, pero su archivo ya no está guardado en este dispositivo.',
    hint: 'Vuelve a importar el EPUB con «Añadir libros». Si es el mismo archivo, se añadirá como un libro nuevo.',
    canRetry: false,
  },
  corrupt: {
    title: 'El EPUB está dañado',
    message: 'No se ha podido abrir el archivo. Puede estar incompleto o no ser un EPUB válido.',
    hint: 'Prueba a descargarlo de nuevo o a abrirlo con otro programa para comprobarlo.',
    canRetry: false,
  },
  'no-content': {
    title: 'Este EPUB no tiene texto legible',
    message: 'El archivo se ha abierto, pero no contiene capítulos que se puedan mostrar.',
    hint: 'Es posible que sea un EPUB de solo imágenes o que esté incompleto.',
    canRetry: false,
  },
  'load-failed': {
    title: 'No se pudo preparar el lector',
    message: 'Ocurrió un problema al cargar el libro en este dispositivo.',
    hint: 'Puedes reintentarlo. Si vuelve a fallar, recarga la página.',
    canRetry: true,
  },
  unsupported: {
    title: 'Formato no admitido por el lector',
    message: 'Este formato no se abre con el lector de texto. Los PDF y los cómics tienen su propio lector; los formatos reflowables (TXT, Markdown, FB2, DOCX, RTF) se leen con su copia convertida a EPUB.',
    canRetry: false,
  },
  persistence: {
    title: 'No se pudo guardar la posición',
    message: 'Tu última posición no se ha podido guardar en este dispositivo.',
    hint: 'Sigue leyendo: se volverá a intentar en el siguiente cambio de página.',
    canRetry: true,
  },
  unknown: {
    title: 'Algo ha ido mal al abrir el libro',
    message: 'Ocurrió un error inesperado en el lector.',
    hint: 'Vuelve a la biblioteca e inténtalo de nuevo.',
    canRetry: true,
  },
};

export function describeReaderError(error: unknown): ReaderErrorInfo {
  const code: ReaderErrorCode = error instanceof ReaderError ? error.code : 'unknown';
  const info = INFO[code] ?? INFO.unknown;
  // Un mensaje propio del ReaderError solo sustituye al genérico si aporta algo.
  if (error instanceof ReaderError && error.message && error.message !== INFO[code].message && code !== 'unknown') {
    return { ...info, message: error.message };
  }
  return info;
}

/** Convierte cualquier fallo en un ReaderError con código. */
export function toReaderError(error: unknown, fallback: ReaderErrorCode = 'load-failed'): ReaderError {
  if (error instanceof ReaderError) return error;
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (/no section found/i.test(message)) {
    return new ReaderError('load-failed', 'No se encontró la sección del libro que se quería mostrar.', { cause: error });
  }
  if (/corrupt|invalid|damaged|unexpected end|missing|end of central directory|zip/i.test(message)) {
    return new ReaderError('corrupt', undefined, { cause: error });
  }
  return new ReaderError(fallback, undefined, { cause: error });
}
