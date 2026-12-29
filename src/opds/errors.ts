/** Errores tipados del cliente OPDS: cada uno tiene un mensaje claro para el usuario. */
export type OpdsErrorCode =
  | 'invalid-url'
  | 'invalid-query'
  | 'network'
  | 'timeout'
  | 'auth-required'
  | 'forbidden'
  | 'not-found'
  | 'http'
  | 'not-opds'
  | 'parse'
  | 'search-unavailable'
  | 'unsupported-format';

export class OpdsError extends Error {
  readonly code: OpdsErrorCode;
  readonly status?: number;

  constructor(code: OpdsErrorCode, message: string, options?: { status?: number; cause?: unknown }) {
    super(message, { cause: options?.cause });
    this.name = 'OpdsError';
    this.code = code;
    this.status = options?.status;
  }
}

export function isOpdsError(error: unknown): error is OpdsError {
  return error instanceof OpdsError;
}

/** Título breve para el estado de error de la pantalla del catálogo. */
export function opdsErrorTitle(error: OpdsError): string {
  switch (error.code) {
    case 'auth-required':
      return 'Este catálogo pide usuario y contraseña';
    case 'forbidden':
      return 'El catálogo rechazó el acceso';
    case 'not-found':
      return 'No se encontró el catálogo';
    case 'network':
      return 'No se pudo conectar con el catálogo';
    case 'timeout':
      return 'El catálogo tardó demasiado en responder';
    case 'not-opds':
      return 'La dirección no es un catálogo OPDS';
    case 'parse':
      return 'El catálogo no se pudo leer';
    case 'invalid-url':
      return 'La dirección del catálogo no es válida';
    case 'invalid-query':
      return 'Escribe qué quieres buscar';
    case 'search-unavailable':
      return 'Este catálogo no permite buscar';
    case 'unsupported-format':
      return 'Formato no admitido';
    default:
      return 'No se pudo abrir el catálogo';
  }
}
