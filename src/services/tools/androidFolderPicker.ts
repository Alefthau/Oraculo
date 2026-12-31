/**
 * Selector de carpetas en el APK de Android.
 *
 * MainActivity expone `PliegoAndroid.pickFolder()`: abre el selector del
 * sistema (ACTION_OPEN_DOCUMENT_TREE), recorre el árbol elegido en segundo
 * plano y entrega a esta capa un JSON pequeño con el nombre, el token y los
 * recuentos. El progreso del recorrido llega a `window.__pliegoFolderProgress`
 * y la lista de archivos se pide por páginas con `listFolderPage(token,
 * offset, count)`, de modo que una carpeta con miles de archivos no hace
 * fallar el puente. Aquí los archivos se convierten en `File` con su ruta
 * relativa para reutilizar exactamente el mismo importador que en web y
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
  /** Archivos vistos por el recorrido nativo (incluidos los no admitidos). */
  totalFiles?: number;
  /** Libros con formato admitido encontrados en la carpeta y subcarpetas. */
  bookCount?: number;
  /** Carpetas recorridas, incluidas las subcarpetas. */
  folderCount?: number;
}

export interface AndroidFolderFile {
  file: File;
  path: string;
}

/** Avance del recorrido de la carpeta en el lado Android. */
export interface AndroidFolderScanProgress {
  folders: number;
  files: number;
  books: number;
  path?: string;
  /** Verdadero en el último aviso, cuando el recorrido ha terminado. */
  done?: boolean;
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
  /** Detalle de las entradas omitidas (para el resumen de la importación). */
  skippedEntries: Array<{ path: string; name: string }>;
  /** Total de archivos vistos en la carpeta y subcarpetas. */
  totalEntries: number;
  /** Libros con formato admitido encontrados. */
  bookCount: number;
  /** Carpetas recorridas, si el dispositivo las ha contado. */
  folderCount?: number;
}

export interface AndroidPickOptions {
  onScanProgress?: (progress: AndroidFolderScanProgress) => void;
}

interface FolderResultPayload {
  name?: string;
  token?: string;
  writable?: boolean;
  files?: Array<{ path?: string; name?: string; url?: string; size?: number; mime?: string }>;
  total?: number;
  books?: number;
  folders?: number;
  error?: string;
}

interface FolderPagePayload {
  ok?: boolean;
  total?: number;
  offset?: number;
  entries?: Array<{ path?: string; name?: string; url?: string; size?: number; mime?: string }>;
  error?: string;
}

declare global {
  interface Window {
    /** MainActivity entrega aquí el resultado de pickFolder (JSON o null). */
    __pliegoFolderResult?: (json: string | null) => void;
    /** MainActivity avisa aquí del avance del recorrido de la carpeta. */
    __pliegoFolderProgress?: (json: string) => void;
  }
}

type FolderWindow = Window;

/** Tamaño de página al pedir la lista de archivos al puente. */
export const FOLDER_PAGE_SIZE = 80;

export function supportsAndroidFolderPicker(): boolean {
  return isAndroidApp() && typeof androidBridge()?.pickFolder === 'function';
}

function normalizeEntries(raw: FolderResultPayload['files']): AndroidFolderEntry[] {
  return (raw ?? [])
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
}

function parseScanProgress(json: string): AndroidFolderScanProgress | null {
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') return null;
    return {
      folders: typeof raw.folders === 'number' ? raw.folders : 0,
      files: typeof raw.files === 'number' ? raw.files : 0,
      books: typeof raw.books === 'number' ? raw.books : 0,
      path: typeof raw.path === 'string' && raw.path ? raw.path : undefined,
      done: raw.done === true,
    };
  } catch {
    return null;
  }
}

/**
 * Pide al puente todas las páginas de la carpeta elegida. Se usa un bucle
 * síncrono porque cada página es una llamada local al WebView.
 */
function readAllPages(token: string): { entries: AndroidFolderEntry[]; total: number } {
  const bridge = androidBridge();
  const listPage = bridge?.listFolderPage;
  if (!bridge || typeof listPage !== 'function') {
    throw new Error('El selector de carpetas no ha devuelto la lista de archivos.');
  }
  const entries: AndroidFolderEntry[] = [];
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  let guard = 0;
  while (offset < total && guard < 10000) {
    guard += 1;
    let raw: string;
    try {
      raw = listPage.call(bridge, token, offset, FOLDER_PAGE_SIZE);
    } catch {
      throw new Error('No se pudo pedir la lista de archivos de la carpeta.');
    }
    let page: FolderPagePayload;
    try {
      page = JSON.parse(raw) as FolderPagePayload;
    } catch {
      throw new Error('La lista de archivos de la carpeta no es válida.');
    }
    if (!page || page.ok === false) {
      throw new Error(page?.error || 'No se pudo leer la lista de archivos de la carpeta.');
    }
    const chunk = normalizeEntries(page.entries);
    entries.push(...chunk);
    if (typeof page.total === 'number') total = page.total;
    if (chunk.length === 0) break;
    offset += chunk.length;
  }
  return { entries, total: Number.isFinite(total) ? total : entries.length };
}

function buildPicked(payload: FolderResultPayload, rawFiles: AndroidFolderEntry[] | null): AndroidPickedFolder {
  const token = typeof payload.token === 'string' ? payload.token : undefined;
  let entries: AndroidFolderEntry[];
  let totalFiles = typeof payload.total === 'number' ? payload.total : undefined;
  if (rawFiles) {
    entries = rawFiles;
  } else if (totalFiles === 0) {
    // Carpeta vacía: MainActivity no entrega páginas que pedir.
    entries = [];
  } else {
    if (!token) throw new Error('El selector de carpetas no ha devuelto la lista de archivos.');
    const pages = readAllPages(token);
    entries = pages.entries;
    if (totalFiles === undefined) totalFiles = pages.total;
  }
  const picked: AndroidPickedFolder = {
    name: payload.name || 'Carpeta',
    entries,
    token,
    writable: payload.writable === true,
  };
  if (typeof totalFiles === 'number') picked.totalFiles = totalFiles;
  if (typeof payload.books === 'number') picked.bookCount = payload.books;
  if (typeof payload.folders === 'number') picked.folderCount = payload.folders;
  return picked;
}

/** Abre el selector de carpetas de Android. Resuelve `null` si se cancela. */
export function pickAndroidFolder(options: AndroidPickOptions = {}): Promise<AndroidPickedFolder | null> {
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
        delete w.__pliegoFolderProgress;
      } catch {
        w.__pliegoFolderResult = undefined;
        w.__pliegoFolderProgress = undefined;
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
    if (options.onScanProgress) {
      const onScan = options.onScanProgress;
      w.__pliegoFolderProgress = (json: string) => {
        const progress = parseScanProgress(json);
        if (progress) onScan(progress);
      };
    }
    w.__pliegoFolderResult = (json: string | null) => {
      if (settled) return;
      if (!json) {
        finish(null);
        return;
      }
      let payload: FolderResultPayload;
      try {
        payload = JSON.parse(json) as FolderResultPayload;
      } catch {
        fail(new Error('La respuesta del selector de carpetas de Android no es válida.'));
        return;
      }
      if (!payload || typeof payload !== 'object') {
        fail(new Error('La respuesta del selector de carpetas de Android no es válida.'));
        return;
      }
      if (payload.error) {
        fail(new Error(payload.error));
        return;
      }
      try {
        // Los APK anteriores mandaban la lista completa en `files`; los nuevos
        // mandan un JSON pequeño y las páginas se piden con listFolderPage.
        const legacyFiles = Array.isArray(payload.files) ? normalizeEntries(payload.files) : null;
        finish(buildPicked(payload, legacyFiles));
      } catch (error) {
        fail(error instanceof Error ? error : new Error('No se pudo leer la lista de archivos de la carpeta.'));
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
  const candidateSet = new Set(candidates);
  const skippedEntries = folder.entries
    .filter((entry) => !candidateSet.has(entry))
    .map((entry) => ({ path: entry.path, name: entry.name }));
  const skipped = skippedEntries.length;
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
  const result: AndroidFolderFilesResult = {
    name: folder.name,
    files,
    skipped,
    skippedEntries,
    totalEntries: typeof folder.totalFiles === 'number' ? folder.totalFiles : folder.entries.length,
    bookCount: candidates.length,
  };
  if (typeof folder.folderCount === 'number') result.folderCount = folder.folderCount;
  return result;
}

/** Selector + descarga en una sola llamada. Devuelve `null` si se cancela. */
export async function pickAndroidFolderFiles(
  options: {
    onScanProgress?: (progress: AndroidFolderScanProgress) => void;
    onProgress?: (progress: AndroidFolderFetchProgress) => void;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<AndroidFolderFilesResult | null> {
  const folder = await pickAndroidFolder({ onScanProgress: options.onScanProgress });
  if (!folder) return null;
  return fetchAndroidFolderFiles(folder, { onProgress: options.onProgress, fetchImpl: options.fetchImpl });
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
