/**
 * Errores del lector PDF: códigos estables y textos claros para el usuario.
 * Los mensajes no mencionan detalles técnicos del motor.
 */
export type PdfErrorCode =
  | 'book-not-found'
  | 'file-missing'
  | 'corrupt'
  | 'password'
  | 'unsupported'
  | 'no-pages'
  | 'load-failed'
  | 'unknown';

export class PdfReaderError extends Error {
  readonly code: PdfErrorCode;
  /** En errores de contraseña: ¿la contraseña escrita era incorrecta? */
  readonly incorrectPassword: boolean;

  constructor(
    code: PdfErrorCode,
    message?: string,
    options?: { cause?: unknown; incorrectPassword?: boolean },
  ) {
    super(message ?? INFO[code].message, { cause: options?.cause });
    this.name = 'PdfReaderError';
    this.code = code;
    this.incorrectPassword = options?.incorrectPassword ?? false;
  }
}

export interface PdfErrorInfo {
  title: string;
  message: string;
  hint?: string;
  /** ¿Tiene sentido ofrecer «Reintentar»? */
  canRetry: boolean;
  /** ¿Hay que pedir la contraseña del documento? */
  needsPassword: boolean;
}

const INFO: Record<PdfErrorCode, PdfErrorInfo> = {
  'book-not-found': {
    title: 'Este libro ya no está en tu biblioteca',
    message: 'Puede que lo hayas quitado o que el enlace no sea correcto.',
    canRetry: false,
    needsPassword: false,
  },
  'file-missing': {
    title: 'No encontramos el archivo PDF',
    message: 'La ficha del libro está en tu biblioteca, pero su archivo ya no está guardado en este dispositivo.',
    hint: 'Vuelve a importar el PDF con «Añadir libros». Si es el mismo archivo, se añadirá como un libro nuevo.',
    canRetry: false,
    needsPassword: false,
  },
  corrupt: {
    title: 'El PDF está dañado',
    message: 'No se ha podido abrir el archivo. Puede estar incompleto o no ser un PDF válido.',
    hint: 'Prueba a descargarlo de nuevo o a abrirlo con otro programa para comprobarlo.',
    canRetry: false,
    needsPassword: false,
  },
  password: {
    title: 'Este PDF está protegido con contraseña',
    message: 'Para abrirlo, escribe la contraseña del documento.',
    hint: 'La contraseña solo se usa en este dispositivo para abrir el archivo y no se guarda.',
    canRetry: false,
    needsPassword: true,
  },
  unsupported: {
    title: 'Formato no admitido por el lector PDF',
    message: 'El lector PDF solo abre archivos PDF. Para otros formatos, abre el libro desde la biblioteca con su lector correspondiente.',
    canRetry: false,
    needsPassword: false,
  },
  'no-pages': {
    title: 'Este PDF no tiene páginas',
    message: 'El archivo se ha abierto, pero no contiene ninguna página que se pueda mostrar.',
    canRetry: false,
    needsPassword: false,
  },
  'load-failed': {
    title: 'No se pudo preparar el lector PDF',
    message: 'Ocurrió un problema al cargar el documento en este dispositivo.',
    hint: 'Puedes reintentarlo. Si vuelve a fallar, recarga la página.',
    canRetry: true,
    needsPassword: false,
  },
  unknown: {
    title: 'Algo ha ido mal al abrir el PDF',
    message: 'Ocurrió un error inesperado en el lector.',
    hint: 'Vuelve a la biblioteca e inténtalo de nuevo.',
    canRetry: true,
    needsPassword: false,
  },
};

function isPasswordException(error: unknown): error is { name: string; code?: number; message?: string } {
  return Boolean(error && typeof error === 'object' && (error as { name?: string }).name === 'PasswordException');
}

function isInvalidPdf(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: string }).name;
  return name === 'InvalidPDFException' || name === 'FormatError' || name === 'MissingPDFException';
}

/** Describe un error para la pantalla del lector. */
export function describePdfError(error: unknown): PdfErrorInfo {
  const code: PdfErrorCode = error instanceof PdfReaderError ? error.code : 'unknown';
  const info = INFO[code] ?? INFO.unknown;
  if (error instanceof PdfReaderError) {
    if (code === 'password' && error.incorrectPassword) {
      return { ...info, message: 'La contraseña no es correcta. Inténtalo de nuevo.' };
    }
    if (error.message && error.message !== info.message && code !== 'unknown') {
      return { ...info, message: error.message };
    }
  }
  return info;
}

/** Convierte cualquier fallo de PDF.js en un PdfReaderError con código. */
export function toPdfReaderError(error: unknown): PdfReaderError {
  if (error instanceof PdfReaderError) return error;
  if (isPasswordException(error)) {
    return new PdfReaderError('password', undefined, {
      cause: error,
      incorrectPassword: error.code === 2,
    });
  }
  if (isInvalidPdf(error)) {
    return new PdfReaderError('corrupt', undefined, { cause: error });
  }
  const name = error && typeof error === 'object' ? (error as { name?: string }).name : undefined;
  if (name === 'AbortException') {
    return new PdfReaderError('load-failed', undefined, { cause: error });
  }
  return new PdfReaderError('load-failed', undefined, { cause: error });
}
