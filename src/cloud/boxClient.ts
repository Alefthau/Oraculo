import { CloudError, httpCloudError, toCloudError } from './errors';
import { detectBookFormat } from './formatDetection';
import type { CloudDownload, CloudDownloadOptions, CloudPage, RemoteFile, RemoteFolder } from './types';

/** Carpeta raíz de Box («All Files»). */
export const BOX_ROOT_ID = '0';
const BOX_API = 'https://api.box.com/2.0';
const BOX_FOLDER_FIELDS = 'id,type,name,size,modified_at';
const BOX_PAGE_LIMIT = 100;

export interface BoxClientOptions {
  /** Devuelve un token de acceso válido (renovándolo si hace falta). */
  getToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
}

interface BoxItemResource {
  id?: string;
  type?: string;
  name?: string;
  size?: number;
  modified_at?: string;
}

interface BoxFolderItemsResponse {
  entries?: BoxItemResource[];
  limit?: number;
  offset?: number;
  total_count?: number;
}

interface BoxUserResponse {
  name?: string;
  login?: string;
}

interface BoxFolderResource {
  id?: string;
  type?: string;
  name?: string;
}

function parseJson<T>(text: string, what: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new CloudError('invalid-response', `Box devolvió una respuesta que no se pudo leer (${what}).`, {
      provider: 'box',
      cause: error,
    });
  }
}

function mapBoxItem(item: BoxItemResource): RemoteFile | null {
  if (!item.id || !item.name) return null;
  if (item.type !== 'file' && item.type !== 'folder') return null;
  const isFolder = item.type === 'folder';
  const remote: RemoteFile = {
    id: item.id,
    name: item.name,
    isFolder,
    size: typeof item.size === 'number' ? item.size : undefined,
    modifiedAt: item.modified_at,
  };
  if (!isFolder) remote.format = detectBookFormat({ name: item.name });
  return remote;
}

/** Cliente de solo lectura de la API de Box (carpetas, archivos y descargas). */
export class BoxClient {
  private readonly getToken: () => Promise<string>;
  private readonly fetchImpl: typeof fetch;

  constructor(options: BoxClientOptions) {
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
      throw new CloudError('network', 'No se pudo conectar con Box. Comprueba tu conexión a internet e inténtalo de nuevo.', {
        provider: 'box',
        cause: error,
      });
    }
    // Una redirección (3xx) no es un error: downloadFile la sigue a mano cuando hace falta.
    if (!response.ok && !(response.status >= 300 && response.status < 400)) {
      let reason: string | undefined;
      try {
        const text = await response.text();
        const body = JSON.parse(text) as { code?: string; message?: string; error?: string };
        reason = `${body.code ?? ''} ${body.error ?? ''}`.trim() || body.message;
      } catch {
        // Sin cuerpo JSON legible; el estado HTTP basta.
      }
      throw httpCloudError('box', response.status, reason);
    }
    return response;
  }

  /** Cuenta conectada: login (correo) y nombre. */
  async me(): Promise<{ name?: string; login?: string }> {
    const response = await this.request(`${BOX_API}/users/me?fields=${encodeURIComponent('name,login')}`);
    const text = await response.text();
    const body = parseJson<BoxUserResponse>(text, 'cuenta');
    return body;
  }

  /** Nombre real de una carpeta de Box (o «Todos los archivos» si es la raíz). */
  async getFolder(folderId: string): Promise<RemoteFolder> {
    const id = folderId.trim() || BOX_ROOT_ID;
    if (id === BOX_ROOT_ID) return { id: BOX_ROOT_ID, name: 'Todos los archivos' };
    const url = `${BOX_API}/folders/${encodeURIComponent(id)}?fields=${encodeURIComponent('id,type,name')}`;
    const response = await this.request(url);
    const text = await response.text();
    const body = parseJson<BoxFolderResource>(text, 'carpeta');
    if (body.type && body.type !== 'folder') {
      throw new CloudError('invalid-folder', `«${body.name ?? id}» no es una carpeta de Box.`, { provider: 'box' });
    }
    return { id: body.id ?? id, name: body.name ?? 'Carpeta de Box' };
  }

  /** Una página de la carpeta (Box usa `offset` como token de página). */
  async listFolder(folderId: string, options: { pageToken?: string } = {}): Promise<CloudPage> {
    const id = encodeURIComponent(folderId.trim() || BOX_ROOT_ID);
    const offset = Number(options.pageToken ?? '0');
    const start = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0;
    const params = new URLSearchParams({
      fields: BOX_FOLDER_FIELDS,
      limit: String(BOX_PAGE_LIMIT),
      offset: String(start),
      usemarker: 'false',
    });
    const response = await this.request(`${BOX_API}/folders/${id}/items?${params.toString()}`);
    const text = await response.text();
    const body = parseJson<BoxFolderItemsResponse>(text, 'lista de archivos');
    const entries = body.entries ?? [];
    const items: RemoteFile[] = [];
    for (const entry of entries) {
      const mapped = mapBoxItem(entry);
      if (mapped) items.push(mapped);
    }
    const total = typeof body.total_count === 'number' ? body.total_count : undefined;
    const nextOffset = start + entries.length;
    const nextPageToken = entries.length > 0 && (total === undefined ? entries.length >= BOX_PAGE_LIMIT : nextOffset < total)
      ? String(nextOffset)
      : undefined;
    return { items, nextPageToken };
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

  /** Descarga el contenido de un archivo (siguiendo la redirección de Box sin enviar el token a otro dominio). */
  async downloadFile(fileId: string, options: CloudDownloadOptions = {}): Promise<CloudDownload> {
    const url = `${BOX_API}/files/${encodeURIComponent(fileId)}/content`;
    let response = await this.request(url, { redirect: 'follow', signal: options.signal });
    // En algunos entornos la redirección llega sin seguir; se sigue a mano y sin Authorization.
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new CloudError('invalid-response', 'Box no indicó dónde está el archivo al descargarlo.', { provider: 'box', status: response.status });
      }
      try {
        response = await this.fetchImpl(location, { signal: options.signal });
      } catch (error) {
        throw toCloudError(error, 'box');
      }
      if (!response.ok) throw httpCloudError('box', response.status);
    }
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
          throw new CloudError('cancelled', 'Se canceló la descarga.', { provider: 'box', cause: error });
        }
        throw toCloudError(error, 'box');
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
