/**
 * Errores tipados de los conectores de nube (Google Drive y Box).
 *
 * Todos los mensajes están en español y explican qué pasó y qué puede hacer el
 * usuario. Ningún error incluye tokens, secretos ni cuerpos completos de
 * respuesta: solo el estado HTTP y un código corto cuando la API lo da.
 */
export type CloudProviderId = 'googleDrive' | 'box';

export type CloudErrorCode =
  | 'not-configured'
  | 'unsupported-environment'
  | 'auth-required'
  | 'expired'
  | 'forbidden'
  | 'not-found'
  | 'quota'
  | 'rate-limit'
  | 'network'
  | 'http'
  | 'invalid-response'
  | 'state-mismatch'
  | 'cancelled'
  | 'popup-blocked'
  | 'vault-locked'
  | 'vault-unavailable'
  | 'unsupported-format'
  | 'invalid-folder';

export const CLOUD_PROVIDER_NAMES: Record<CloudProviderId, string> = {
  googleDrive: 'Google Drive',
  box: 'Box',
};

export class CloudError extends Error {
  readonly code: CloudErrorCode;
  readonly provider?: CloudProviderId;
  /** Estado HTTP de la API, si lo hubo. */
  readonly status?: number;

  constructor(
    code: CloudErrorCode,
    message: string,
    options: { provider?: CloudProviderId; status?: number; cause?: unknown } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = 'CloudError';
    this.code = code;
    this.provider = options.provider;
    this.status = options.status;
  }
}

export function isCloudError(error: unknown): error is CloudError {
  return error instanceof CloudError;
}

/** Título corto para la interfaz según el tipo de error. */
export function cloudErrorTitle(error: CloudError): string {
  switch (error.code) {
    case 'not-configured':
      return 'Cuenta sin configurar';
    case 'unsupported-environment':
      return 'No disponible en este entorno';
    case 'auth-required':
    case 'expired':
      return 'Sesión caducada';
    case 'forbidden':
      return 'Permiso denegado';
    case 'not-found':
      return 'No se encontró';
    case 'quota':
      return 'Cuota agotada';
    case 'rate-limit':
      return 'Demasiadas peticiones';
    case 'network':
      return 'Sin conexión';
    case 'state-mismatch':
      return 'Respuesta de autorización no válida';
    case 'cancelled':
      return 'Conexión cancelada';
    case 'popup-blocked':
      return 'Ventana de inicio de sesión bloqueada';
    case 'vault-locked':
      return 'Bóveda bloqueada';
    case 'vault-unavailable':
      return 'Bóveda no disponible';
    case 'unsupported-format':
      return 'Formato no admitido';
    case 'invalid-folder':
      return 'Carpeta no válida';
    default:
      return 'Error de conexión';
  }
}

/** Convierte cualquier fallo en un CloudError con mensaje claro en español. */
export function toCloudError(error: unknown, provider?: CloudProviderId): CloudError {
  if (isCloudError(error)) return error;
  const name = provider ? CLOUD_PROVIDER_NAMES[provider] : 'la nube';
  if (error instanceof TypeError) {
    return new CloudError(
      'network',
      `No se pudo conectar con ${name}. Comprueba tu conexión a internet e inténtalo de nuevo.`,
      { provider, cause: error },
    );
  }
  if (error instanceof Error && error.message) {
    return new CloudError('http', error.message, { provider, cause: error });
  }
  return new CloudError('http', `No se pudo completar la operación con ${name}. Inténtalo de nuevo.`, {
    provider,
    cause: error,
  });
}

/** Mensaje del error HTTP de una API, con el código de la API si lo incluye. */
export function httpCloudError(
  provider: CloudProviderId,
  status: number,
  apiReason?: string,
): CloudError {
  const name = CLOUD_PROVIDER_NAMES[provider];
  const reason = (apiReason ?? '').toLowerCase();
  if (status === 401) {
    return new CloudError(
      'expired',
      provider === 'googleDrive'
        ? 'El acceso a Google Drive ha caducado o se ha revocado. Pulsa «Reconectar» para renovarlo.'
        : 'El acceso a Box ha caducado o se ha revocado. Pulsa «Reconectar» para renovarlo.',
      { provider, status },
    );
  }
  if (status === 403) {
    if (reason.includes('storagequota') || reason.includes('quota') || reason.includes('insufficientstorage')) {
      return new CloudError('quota', `La cuenta de ${name} ha agotado su cuota de almacenamiento.`, {
        provider,
        status,
      });
    }
    if (reason.includes('ratelimit') || reason.includes('userratelimit')) {
      return new CloudError('rate-limit', `${name} ha limitado las peticiones temporalmente. Espera un momento y reinténtalo.`, {
        provider,
        status,
      });
    }
    return new CloudError(
      'forbidden',
      `La cuenta de ${name} no da permiso para ver este contenido. Revisa los permisos de la carpeta o vuelve a conectar la cuenta.`,
      { provider, status },
    );
  }
  if (status === 404) {
    return new CloudError(
      'not-found',
      provider === 'googleDrive'
        ? 'No se encontró la carpeta o el archivo en Google Drive. Puede que lo hayan borrado o que la cuenta no tenga acceso.'
        : 'No se encontró la carpeta o el archivo en Box. Puede que lo hayan borrado o que la cuenta no tenga acceso.',
      { provider, status },
    );
  }
  if (status === 429) {
    return new CloudError('rate-limit', `${name} ha limitado las peticiones temporalmente. Espera un momento y reinténtalo.`, {
      provider,
      status,
    });
  }
  if (status >= 500) {
    return new CloudError('http', `${name} no responde bien en este momento (HTTP ${status}). Inténtalo de nuevo más tarde.`, {
      provider,
      status,
    });
  }
  return new CloudError('http', `${name} respondió con un error (HTTP ${status}).`, { provider, status });
}
