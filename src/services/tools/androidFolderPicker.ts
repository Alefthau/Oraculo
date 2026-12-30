/**
 * Selector de carpetas en el APK de Android.
 *
 * MainActivity expone `PliegoAndroid.pickFolder()`: abre el selector del
 * sistema (ACTION_OPEN_DOCUMENT_TREE), recorre el árbol elegido y entrega a
 * esta capa un JSON con la lista de archivos y una URL interna por archivo
 * (`/__pliego_folder/<token>/<índice>`). Aquí se convierten en `File` con su
 * ruta relativa para reutilizar exactamente el mismo importador que en web y
 * Electron.
 */
import { androidBridge, isAndroidApp } from '@/utils/env';
import { isImportableFile } from '@/services/import/localImporter';

export interface AndroidFolderEntry {
  path: string;
  name: string;
  url: string;
  size?: number;
  mime?: string;
}

export interface AndroidPickedFolder {
  name: string;
  entries: AndroidFolderEntry[];
  /** Token de la sesión de carpeta en MainActivity (necesario para escribir o borrar). */
  token?: string;
  /** Verdadero si Android concedió permiso de escritura para la carpeta elegida. */
  writable?: boolean;
}

export interface AndroidFolderFile {
  file: File;
  path: string;
}

export interface AndroidFolderFetchProgress {
  done: number;
  total: number;
  path: string;
}

export interface AndroidFolderFilesResult {
  name: string;
  files: File[];
  /** Entradas que no se descargaron por no ser formatos admitidos u ocultas. */
  skipped: number;
}

interface FolderResultPayload {
  name?: string;
  token?: string;
  writable?: boolean;
  files?: Array<{ path?: string; name?: string; url?: string; size?: number; mime?: string }>;
  error?: string;
}

declare global {
  interface Window {
    /** MainActivity entrega aquí el resultado de pickFolder (JSON o null). */
    __pliegoFolderResult?: (json: string | null) => void;
  }
}

type FolderWindow = Window;

export function supportsAndroidFolderPicker(): boolean {
  return isAndroidApp() && typeof androidBridge()?.pickFolder === 'function';
}

/** Abre el selector de carpetas de Android. Resuelve `null` si se cancela. */
export function pickAndroidFolder(): Promise<AndroidPickedFolder | null> {
  const bridge = androidBridge();
  const pickFolder = bridge?.pickFolder;
  if (!isAndroidApp() || !bridge || typeof pickFolder !== 'function') {
    return Promise.reject(new Error('El selector de carpetas de Android no está disponible en este dispositivo.'));
  }
  return new Promise<AndroidPickedFolder | null>((resolve, reject) => {
    const w = window as FolderWindow;
    let settled = false;
    const cleanup = () => {
      try {
        delete w.__pliegoFolderResult;
      } catch {
        w.__pliegoFolderResult = undefined;
      }
    };
    const finish = (value: AndroidPickedFolder | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    w.__pliegoFolderResult = (json: string | null) => {
      if (!json) {
        finish(null);
        return;
      }
      try {
        const payload = JSON.parse(json) as FolderResultPayload;
        if (payload.error) {
          fail(new Error(payload.error));
          return;
        }
        const entries: AndroidFolderEntry[] = (payload.files ?? [])
          .filter((item): item is { path: string; name: string; url: string; size?: number; mime?: string } =>
            Boolean(item && item.path && item.name && item.url),
          )
          .map((item) => ({
            path: item.path,
            name: item.name,
            url: item.url,
            size: typeof item.size === 'number' ? item.size : undefined,
            mime: item.mime,
          }));
        finish({
          name: payload.name || 'Carpeta',
          entries,
          token: typeof payload.token === 'string' ? payload.token : undefined,
          writable: payload.writable === true,
        });
      } catch {
        fail(new Error('La respuesta del selector de carpetas de Android no es válida.'));
      }
    };
    let launched = false;
    try {
      launched = pickFolder.call(bridge);
    } catch {
      fail(new Error('No se pudo abrir el selector de carpetas de Android.'));
      return;
    }
    if (!launched) {
      fail(new Error('El selector de carpetas de Android no está disponible en este dispositivo.'));
    }
  });
}

function isHiddenEntry(path: string): boolean {
  return path.split('/').some((segment) => segment.startsWith('.')) || path.includes('__MACOSX');
}

function withRelativePath(file: File, path: string): File {
  try {
    Object.defineProperty(file, 'webkitRelativePath', { value: path, configurable: true });
  } catch {
    // Si el entorno no permite definir la propiedad, el importador usa el nombre.
  }
  return file;
}

/**
 * Descarga (desde el ContentResolver del APK) los archivos admitidos de la
 * carpeta elegida y los convierte en `File` con `webkitRelativePath`.
 */
export async function fetchAndroidFolderFiles(
  folder: AndroidPickedFolder,
  options: {
    onProgress?: (progress: AndroidFolderFetchProgress) => void;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<AndroidFolderFilesResult> {
  const doFetch = options.fetchImpl ?? fetch;
  const candidates = folder.entries.filter((entry) => {
    if (isHiddenEntry(entry.path)) return false;
    return isImportableFile({ name: entry.name, type: entry.mime });
  });
  const skipped = folder.entries.length - candidates.length;
  const files: File[] = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const entry = candidates[index];
    options.onProgress?.({ done: index, total: candidates.length, path: entry.path });
    let response: Response;
    try {
      response = await doFetch(entry.url);
    } catch {
      throw new Error(`No se pudo leer «${entry.path}» de la carpeta elegida.`);
    }
    if (!response.ok) {
      throw new Error(`No se pudo leer «${entry.path}» de la carpeta elegida.`);
    }
    const blob = await response.blob();
    const file = new File([blob], entry.name, { type: entry.mime || blob.type || '' });
    files.push(withRelativePath(file, `${folder.name}/${entry.path}`));
    options.onProgress?.({ done: index + 1, total: candidates.length, path: entry.path });
  }
  return { name: folder.name, files, skipped };
}

/** Selector + descarga en una sola llamada. Devuelve `null` si se cancela. */
export async function pickAndroidFolderFiles(options: {
  onProgress?: (progress: AndroidFolderFetchProgress) => void;
  fetchImpl?: typeof fetch;
} = {}): Promise<AndroidFolderFilesResult | null> {
  const folder = await pickAndroidFolder();
  if (!folder) return null;
  return fetchAndroidFolderFiles(folder, options);
}

/** Convierte bytes en base64 sin reventar la pila con archivos grandes. */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

function parseOperationResult(raw: unknown): { ok: boolean; error?: string; backup?: string } {
  if (raw && typeof raw === 'object') return raw as { ok: boolean; error?: string; backup?: string };
  if (typeof raw !== 'string') return { ok: false, error: 'La respuesta del dispositivo no es válida.' };
  try {
    const parsed = JSON.parse(raw) as { ok?: boolean; error?: string; backup?: string };
    return { ok: parsed.ok === true, error: parsed.error, backup: parsed.backup };
  } catch {
    return { ok: false, error: 'La respuesta del dispositivo no es válida.' };
  }
}

/**
 * Lee los bytes de cualquier archivo de la carpeta elegida (no solo los
 * formatos importables), a través de la URL local que sirve MainActivity.
 */
export async function readAndroidFolderEntry(
  entry: AndroidFolderEntry,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<Uint8Array> {
  const doFetch = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await doFetch(entry.url);
  } catch {
    throw new Error(`No se pudo leer «${entry.path}» de la carpeta elegida.`);
  }
  if (!response.ok) throw new Error(`No se pudo leer «${entry.path}» de la carpeta elegida.`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Escribe bytes en un archivo de la carpeta elegida (SAF). */
export async function writeAndroidFolderEntry(
  folder: AndroidPickedFolder,
  entry: AndroidFolderEntry,
  bytes: Uint8Array,
): Promise<{ ok: boolean; error?: string; backup?: string }> {
  const bridge = androidBridge();
  const index = folder.entries.indexOf(entry);
  if (!folder.token || index < 0 || !bridge || typeof bridge.writeFolderFile !== 'function') {
    return { ok: false, error: 'Este dispositivo no permite escribir en la carpeta elegida.' };
  }
  try {
    return parseOperationResult(bridge.writeFolderFile(folder.token, index, bytesToBase64(bytes)));
  } catch {
    return { ok: false, error: 'No se pudo escribir en el archivo.' };
  }
}

/** Borra un archivo de la carpeta elegida (SAF). */
export async function deleteAndroidFolderEntry(
  folder: AndroidPickedFolder,
  entry: AndroidFolderEntry,
): Promise<{ ok: boolean; error?: string }> {
  const bridge = androidBridge();
  const index = folder.entries.indexOf(entry);
  if (!folder.token || index < 0 || !bridge || typeof bridge.deleteFolderFile !== 'function') {
    return { ok: false, error: 'Este dispositivo no permite borrar en la carpeta elegida.' };
  }
  try {
    return parseOperationResult(bridge.deleteFolderFile(folder.token, index));
  } catch {
    return { ok: false, error: 'No se pudo borrar el archivo.' };
  }
}
