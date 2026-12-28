import { CloudNotAvailableError, type CloudAccount, type CloudProvider, type RemoteFile } from './types';

/**
 * Conector de Box (Fase 8).
 *
 * Aquí se implementará OAuth 2.0 con Box (PKCE) y la API de carpetas y
 * archivos de Box. De momento no simula ninguna conexión.
 */
const PHASE = 8;

function unavailable(): never {
  throw new CloudNotAvailableError(
    'box',
    PHASE,
    'Box se conectará en la Fase 8. Todavía no se ha implementado la autenticación OAuth.',
  );
}

export const boxProvider: CloudProvider = {
  id: 'box',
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
