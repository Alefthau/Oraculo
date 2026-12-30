import { CloudError, httpCloudError, toCloudError } from './errors';
import { detectBookFormat, isGoogleNativeMime } from './formatDetection';
import type { CloudDownload, CloudDownloadOptions, CloudPage, RemoteFile, RemoteFolder } from './types';

/** Identificador de la carpeta raíz de Google Drive («Mi unidad»). */
export const DRIVE_ROOT_ID = 'root';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const FILE_FIELDS = 'id,name,mimeType,size,modifiedTime,trashed';
const PAGE_SIZE = 100;

export interface DriveClientOptions {
  /** Devuelve un token de acceso válido (renovándolo si hace falta). */
  getToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
}

interface DriveFileResource {
  id?: string;
  name?: string;
  mimeType?: string;
  size?: string;
  modifiedTime?: string;
  trashed?: boolean;
}

interface DriveListResponse {
  files?: DriveFileResource[];
  nextPageToken?: string;
}

interface DriveAboutResponse {
  user?: { displayName?: string; emailAddress?: string };
}

interface DriveFolderResource {
  id?: string;
  name?: string;
  mimeType?: string;
}

interface DriveErrorBody {
  error?: { message?: string; errors?: Array<{ reason?: string }> };
}

function parseJson<T>(text: string, what: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new CloudError('invalid-response', `Google Drive devolvió una respuesta que no se pudo leer (${what}).`, {
      provider: 'googleDrive',
      cause: error,
    });
  }
}

function mapDriveFile(file: DriveFileResource): RemoteFile | null {
  if (!file.id || !file.name) return null;
  const isFolder = file.mimeType === 'application/vnd.google-apps.folder';
  const nativeDocument = isGoogleNativeMime(file.mimeType);
  const size = file.size !== undefined ? Number(file.size) : undefined;
  const remote: RemoteFile = {
    id: file.id,
    name: file.name,
    isFolder,
    mimeType: file.mimeType,
    size: size !== undefined && Number.isFinite(size) ? size : undefined,
    modifiedAt: file.modifiedTime,
    nativeDocument,
  };
  if (!isFolder && !nativeDocument) {
    remote.format = detectBookFormat({ name: file.name, mimeType: file.mimeType });
  }
  return remote;
}

/** Cliente de solo lectura de Google Drive API v3. */
export class DriveClient {
  private readonly getToken: () => Promise<string>;
  private readonly fetchImpl: typeof fetch;

  constructor(options: DriveClientOptions) {
    this.getToken = options.getToken;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  }

  private async request(url: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.getToken();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    let response: Response;
    try {
      response = await this.fetchImpl(url, { ...init, headers });
    } catch (error) {
      throw new CloudError('network', 'No se pudo conectar con Google Drive. Comprueba tu conexión a internet e inténtalo de nuevo.', {
        provider: 'googleDrive',
        cause: error,
      });
    }
    if (!response.ok) {
      let reason: string | undefined;
      try {
        const text = await response.text();
        const body = JSON.parse(text) as DriveErrorBody;
        reason = body.error?.errors?.[0]?.reason ?? body.error?.message;
      } catch {
        // El cuerpo de error no siempre es JSON; el estado HTTP basta.
      }
      throw httpCloudError('googleDrive', response.status, reason);
    }
    return response;
  }

  /** Cuenta conectada: correo y nombre visible. */
  async about(): Promise<{ displayName?: string; emailAddress?: string }> {
    const url = `${DRIVE_API}/about?fields=${encodeURIComponent('user(displayName,emailAddress)')}`;
    const response = await this.request(url);
    const text = await response.text();
    const body = parseJson<DriveAboutResponse>(text, 'cuenta');
    return body.user ?? {};
  }

  /** Nombre real de una carpeta de Drive (o «Mi unidad» si es la raíz). */
  async getFolder(folderId: string): Promise<RemoteFolder> {
    const id = folderId.trim() || DRIVE_ROOT_ID;
    if (id === DRIVE_ROOT_ID) return { id: DRIVE_ROOT_ID, name: 'Mi unidad' };
    const url = `${DRIVE_API}/files/${encodeURIComponent(id)}?fields=${encodeURIComponent('id,name,mimeType')}&supportsAllDrives=true`;
    const response = await this.request(url);
    const text = await response.text();
    const body = parseJson<DriveFolderResource>(text, 'carpeta');
    if (body.mimeType && body.mimeType !== 'application/vnd.google-apps.folder') {
      throw new CloudError('invalid-folder', `«${body.name ?? id}» no es una carpeta de Google Drive.`, { provider: 'googleDrive' });
    }
    return { id: body.id ?? id, name: body.name ?? 'Carpeta de Google Drive' };
  }

  /** Una página de la carpeta: subcarpetas primero y luego archivos, orden natural. */
  async listFolder(folderId: string, options: { pageToken?: string } = {}): Promise<CloudPage> {
    const id = folderId.trim() || DRIVE_ROOT_ID;
    const params = new URLSearchParams({
      q: `'${id.replace(/'/g, "\\'")}' in parents and trashed = false`,
      fields: `nextPageToken,files(${FILE_FIELDS})`,
      pageSize: String(PAGE_SIZE),
      orderBy: 'folder,name_natural',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (options.pageToken) params.set('pageToken', options.pageToken);
    const response = await this.request(`${DRIVE_API}/files?${params.toString()}`);
    const text = await response.text();
    const body = parseJson<DriveListResponse>(text, 'lista de archivos');
    const items: RemoteFile[] = [];
    for (const file of body.files ?? []) {
      const mapped = mapDriveFile(file);
      if (mapped) items.push(mapped);
    }
    return { items, nextPageToken: body.nextPageToken };
  }

  /** Todas las subcarpetas, paginando hasta el final. */
  async listFolders(folderId: string): Promise<RemoteFolder[]> {
    const folders: RemoteFolder[] = [];
    let pageToken: string | undefined;
    let guard = 0;
    do {
      const page = await this.listFolder(folderId, { pageToken });
      for (const item of page.items) {
        if (item.isFolder) folders.push({ id: item.id, name: item.name });
      }
      pageToken = page.nextPageToken;
      guard += 1;
    } while (pageToken && guard < 50);
    return folders;
  }

  /** Descarga el contenido binario de un archivo, informando del progreso. */
  async downloadFile(fileId: string, options: CloudDownloadOptions = {}): Promise<CloudDownload> {
    const url = `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;
    const response = await this.request(url, { signal: options.signal });
    const headerLength = Number(response.headers.get('content-length') ?? '');
    const total = Number.isFinite(headerLength) && headerLength > 0 ? headerLength : null;
    const mimeType = options.mimeType || response.headers.get('content-type') || 'application/octet-stream';
    let blob: Blob;
    if (response.body && typeof response.body.getReader === 'function' && options.onProgress) {
      const reader = response.body.getReader();
      const chunks: BlobPart[] = [];
      let loaded = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value.slice().buffer as ArrayBuffer);
            loaded += value.byteLength;
            options.onProgress(loaded, total);
          }
        }
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
          throw new CloudError('cancelled', 'Se canceló la descarga.', { provider: 'googleDrive', cause: error });
        }
        throw toCloudError(error, 'googleDrive');
      }
      options.onProgress(loaded, total ?? loaded);
      blob = new Blob(chunks, { type: mimeType });
    } else {
      const buffer = await response.arrayBuffer();
      options.onProgress?.(buffer.byteLength, total ?? buffer.byteLength);
      blob = new Blob([buffer], { type: mimeType });
    }
    return { blob, name: options.fileName ?? fileId, mimeType };
  }
}
