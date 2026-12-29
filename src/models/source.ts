import type { ID, ISODateString } from './common';

/** Tipos de fuente que Pliego puede gestionar. */
export const SOURCE_PROVIDERS = ['local', 'googleDrive', 'box', 'opds', 'calibre'] as const;
export type SourceProvider = (typeof SOURCE_PROVIDERS)[number];

export const SOURCE_PROVIDER_LABELS: Record<SourceProvider, string> = {
  local: 'Biblioteca local',
  googleDrive: 'Google Drive',
  box: 'Box',
  opds: 'Catálogo OPDS',
  calibre: 'Calibre / servidor compatible',
};

export const SOURCE_STATUSES = ['connected', 'disconnected', 'syncing', 'error', 'unchecked'] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

export const SOURCE_STATUS_LABELS: Record<SourceStatus, string> = {
  connected: 'Conectada',
  disconnected: 'No conectada',
  syncing: 'Sincronizando',
  error: 'Con error',
  unchecked: 'Sin comprobar',
};

/**
 * Fuente de libros: la biblioteca local del dispositivo o un conector externo
 * (Google Drive, Box, OPDS, Calibre). Los secretos (tokens OAuth) nunca se
 * guardan en este registro: solo una referencia (`authRef`) al almacén seguro.
 */
export interface LibrarySource {
  id: ID;
  provider: SourceProvider;
  displayName: string;
  status: SourceStatus;
  /** Carpeta raíz o URL del catálogo, según el proveedor. */
  rootUrl?: string;
  folderId?: string;
  /** Cuenta asociada (correo o usuario), solo para mostrar en la interfaz. */
  accountLabel?: string;
  authRef?: string;
  syncEnabled: boolean;
  lastSyncAt?: ISODateString;
  /** Última comprobación real de la conexión (catálogos OPDS y Calibre). */
  lastCheckedAt?: ISODateString;
  /** Título que anuncia el propio catálogo OPDS. */
  catalogTitle?: string;
  /** Versión del protocolo detectada al comprobar el catálogo. */
  catalogVersion?: '1.2' | '2.0';
  /** True si la fuente tiene contraseña guardada (cifrada o solo en memoria). */
  hasPassword?: boolean;
  /** Dónde vive la contraseña: cifrada en la bóveda o solo en memoria hasta cerrar la app. */
  passwordStorage?: 'vault' | 'memory';
  errorMessage?: string;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}
