import { CloudNotAvailableError, type CloudAccount, type CloudProvider, type RemoteFile } from './types';

/**
 * Conector de Google Drive (Fase 7).
 *
 * Aquí se implementará el flujo OAuth oficial (Google Identity Services con
 * permisos mínimos: drive.file o drive.readonly) y la API de Drive v3 para
 * listar carpetas y descargar archivos. De momento no simula ninguna conexión:
 * cualquier llamada informa de que aún no está disponible.
 */
const PHASE = 7;

function unavailable(): never {
  throw new CloudNotAvailableError(
    'googleDrive',
    PHASE,
    'Google Drive se conectará en la Fase 7. Todavía no se ha implementado la autenticación OAuth.',
  );
}

export const googleDriveProvider: CloudProvider = {
  id: 'googleDrive',
  isAvailable: false,
  async connect(): Promise<CloudAccount> {
    return unavailable();
  },
  async disconnect(): Promise<void> {
    return unavailable();
  },
  async listFolder(_folderId: string): Promise<RemoteFile[]> {
    return unavailable();
  },
  async downloadFile(_fileId: string): Promise<Blob> {
    return unavailable();
  },
};
