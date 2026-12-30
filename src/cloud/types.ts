import type { BookFormat } from '@/models';
import type { CloudProviderId } from './errors';

export type { CloudErrorCode, CloudProviderId } from './errors';

/**
 * Contratos para los proveedores de nube (Google Drive, Box).
 *
 * La interfaz de la aplicación solo conoce este contrato; los proveedores
 * reales (OAuth + API) viven en `googleDriveProvider.ts` y `boxProvider.ts` y
 * nunca simulan una conexión: si algo falla, lanzan un `CloudError`.
 */
export type CloudRuntime = 'web' | 'desktop' | 'android';

export interface CloudAccount {
  provider: CloudProviderId;
  /** Correo o nombre de la cuenta conectada, solo para mostrar. */
  accountLabel: string;
  email?: string;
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
  /** Documento nativo de Google (Docs, Sheets…) que no se descarga como libro. */
  nativeDocument?: boolean;
}

export interface RemoteFolder {
  id: string;
  name: string;
}

export interface CloudPage {
  items: RemoteFile[];
  /** Token de la página siguiente (Drive) o del desplazamiento siguiente (Box). */
  nextPageToken?: string;
}

export interface CloudDownload {
  blob: Blob;
  name: string;
  mimeType: string;
}

export interface CloudDownloadOptions {
  /** Nombre del archivo (para conservar la extensión que se ve en la nube). */
  fileName?: string;
  mimeType?: string;
  onProgress?: (loaded: number, total: number | null) => void;
  signal?: AbortSignal;
}

export interface CloudProvider {
  readonly id: CloudProviderId;
  readonly name: string;
  /** Página oficial de permisos de la cuenta para revocar el acceso a mano. */
  readonly permissionsUrl: string;
  /** True si el flujo OAuth puede funcionar en este entorno (web, Windows o APK). */
  isAvailable(runtime?: CloudRuntime): boolean;
  /** Motivo honesto cuando no está disponible en este entorno; null si lo está. */
  unavailableReason(runtime?: CloudRuntime): string | null;
  /** Inicia el flujo OAuth real y guarda los tokens cifrados. */
  connect(): Promise<CloudAccount>;
  /** Renueva el acceso (token nuevo de Google o refresh token de Box). */
  refresh(): Promise<CloudAccount>;
  /** Cuenta conectada según el token guardado, sin llamar a la red; null si no hay. */
  getAccount(): Promise<CloudAccount | null>;
  /** Borra los tokens (y revoca en la API si se pide). */
  disconnect(options?: { revoke?: boolean }): Promise<void>;
  listFolder(folderId: string, options?: { pageToken?: string }): Promise<CloudPage>;
  /** Lista todas las subcarpetas de una carpeta, paginando hasta el final. */
  listFolders(folderId: string): Promise<RemoteFolder[]>;
  /** Nombre real de una carpeta (valida que la cuenta tenga acceso). */
  getFolder(folderId: string): Promise<RemoteFolder>;
  downloadFile(fileId: string, options?: CloudDownloadOptions): Promise<CloudDownload>;
  /** Enlace web de la carpeta (para mostrar o como origen). */
  folderUrl(folderId: string): string;
  /** Enlace web del archivo. */
  fileUrl(fileId: string): string;
  /** Extrae el ID de una carpeta desde una URL o un ID pegado; null si no parece válido. */
  parseFolderInput(input: string): string | null;
}

export class CloudNotAvailableError extends Error {
  readonly provider: CloudProviderId;
  constructor(provider: CloudProviderId, message: string) {
    super(message);
    this.name = 'CloudNotAvailableError';
    this.provider = provider;
  }
}

/** Estado real de la cuenta de un proveedor, para tarjetas y ajustes. */
export interface CloudConnectionStatus {
  provider: CloudProviderId;
  /** Credenciales de la aplicación del usuario guardadas (Client ID / Secret). */
  configured: boolean;
  /** Hay token guardado. */
  connected: boolean;
  accountLabel?: string;
  expiresAt?: number;
  /** El token guardado ya caducó (Google) o no se pudo renovar. */
  expired: boolean;
  /** Hay secretos cifrados pero la bóveda está bloqueada en esta sesión. */
  vaultLocked: boolean;
  /** La bóveda no está disponible en este navegador. */
  vaultUnavailable: boolean;
  /** El flujo OAuth no está disponible en este entorno (APK). */
  unavailable: boolean;
  unavailableReason?: string;
}
