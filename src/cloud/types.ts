import type { BookFormat } from '@/models';

/**
 * Contratos para los proveedores de nube (Google Drive, Box).
 *
 * La interfaz de la aplicación solo conoce este contrato; los proveedores
 * reales (OAuth + API) se añadirán más adelante sin tocar las pantallas.
 */
export type CloudProviderId = 'googleDrive' | 'box';

export interface CloudAccount {
  provider: CloudProviderId;
  /** Correo o usuario de la cuenta conectada, solo para mostrar. */
  accountLabel: string;
}

export interface RemoteFile {
  id: string;
  name: string;
  isFolder: boolean;
  mimeType?: string;
  size?: number;
  modifiedAt?: string;
  /** Formato reconocido a partir del nombre o del MIME, si se conoce. */
  format?: BookFormat;
}

export interface CloudProvider {
  readonly id: CloudProviderId;
  /** False hasta que el conector esté implementado y disponible. */
  readonly isAvailable: boolean;
  connect(): Promise<CloudAccount>;
  disconnect(): Promise<void>;
  listFolder(folderId: string): Promise<RemoteFile[]>;
  downloadFile(fileId: string): Promise<Blob>;
}

export class CloudNotAvailableError extends Error {
  readonly provider: CloudProviderId;
  constructor(provider: CloudProviderId, message: string) {
    super(message);
    this.name = 'CloudNotAvailableError';
    this.provider = provider;
  }
}
