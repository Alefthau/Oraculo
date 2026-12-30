/** Errores tipados de los proveedores de metadatos. */
export type ProviderErrorCode =
  | 'timeout'
  | 'rate_limited'
  | 'http'
  | 'network'
  | 'invalid_response'
  | 'not_found'
  | 'circuit_open';
export interface ProviderErrorOptions {
  status?: number;
  retryAfterMs?: number;
  cause?: unknown;
}
export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly status?: number;
  readonly retryAfterMs?: number;
  constructor(code: ProviderErrorCode, message: string, options: ProviderErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'ProviderError';
    this.code = code;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
  }
}
/** Mensaje en español para la interfaz a partir de cualquier error del proveedor. */
export function describeProviderError(error: unknown): string {
  if (error instanceof ProviderError) {
    switch (error.code) {
      case 'timeout':
        return 'Open Library tardó demasiado en responder. Vuelve a intentarlo.';
      case 'rate_limited':
        return 'Open Library ha limitado las peticiones. Espera un momento y vuelve a intentarlo.';
      case 'circuit_open':
        return 'Open Library no responde tras varios errores seguidos. Se volverá a intentar dentro de unos minutos.';
      case 'not_found':
        return 'Open Library no tiene datos para este libro.';
      case 'invalid_response':
        return 'Open Library devolvió una respuesta que no se pudo leer.';
      case 'network':
        return 'No se pudo conectar con Open Library. Comprueba tu conexión.';
      case 'http':
      default:
        return error.status
          ? `Open Library respondió con un error ${error.status}.`
          : 'Open Library no está disponible en este momento.';
    }
  }
  if (error instanceof Error && error.name === 'AbortError') return 'Búsqueda cancelada.';
  if (error instanceof Error && error.message) return error.message;
  return 'No se pudo consultar Open Library.';
}
