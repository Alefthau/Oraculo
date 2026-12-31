/** Comprobaciones del entorno (navegador, PWA, almacenamiento). */

/** Puente nativo que expone el contenedor Android de Pliego (ver android/). */
export interface PliegoAndroidBridge {
  /** Guarda una exportación (base64) en Descargas/Pliego y devuelve la ruta o un mensaje. */
  saveFile?: (name: string, mime: string, base64: string) => string;
  /** Abre un enlace http(s), mailto o tel fuera de la app. */
  openExternal?: (url: string) => boolean;
  /** Comunica el tema activo ('light' | 'sepia' | 'dark') para las barras del sistema. */
  setTheme?: (theme: string) => void;
  /** Versión de la app Android instalada. */
  version?: () => string;
  /**
   * Abre el selector de carpetas del sistema (ACTION_OPEN_DOCUMENT_TREE). El
   * resultado llega de forma asíncrona a window.__pliegoFolderResult con el
   * nombre, el token y los recuentos; el progreso del recorrido llega a
   * window.__pliegoFolderProgress. La lista de archivos se pide por páginas con
   * listFolderPage para no enviar un JSON enorme por el puente.
   */
  pickFolder?: () => boolean;
  /**
   * Devuelve una página de archivos de la carpeta elegida con pickFolder:
   * JSON {ok, total, offset, entries:[{path, name, url, size?, mime?}], error?}.
   */
  listFolderPage?: (token: string, offset: number, count: number) => string;
  /**
   * Escribe bytes (en base64) en un archivo de la carpeta elegida con
   * pickFolder. Devuelve un JSON {ok, error?, backup?}. Requiere que Android
   * haya dado permiso de escritura a la carpeta.
   */
  writeFolderFile?: (token: string, index: number, base64: string) => string;
  /** Borra un archivo de la carpeta elegida. Devuelve un JSON {ok, error?}. */
  deleteFolderFile?: (token: string, index: number) => string;
  /**
   * Lee un texto en voz alta con el TextToSpeech del dispositivo. Devuelve
   * true si la petición se aceptó. El progreso llega a
   * window.__pliegoTtsEvent con { type: 'start' | 'done' | 'error' }.
   */
  ttsSpeak?: (text: string, lang: string, rate: number) => boolean;
  /** Detiene la lectura en curso del TextToSpeech. */
  ttsStop?: () => void;
  /** Mantiene la pantalla encendida mientras la app está en primer plano. */
  setKeepScreenOn?: (on: boolean) => void;
  /**
   * Copia el JSON de los widgets (libros en curso, diario, notas y
   * valoraciones) al almacenamiento privado de Android y repinta los widgets
   * colocados en la pantalla de inicio. Devuelve true si se guardó.
   */
  updateWidgets?: (json: string) => boolean;
  /**
   * Pide al sistema añadir un widget a la pantalla de inicio.
   * kind: 'nowReading' | 'diary' | 'notes' | 'topRated'.
   */
  pinWidget?: (kind: string) => boolean;
}

/** Archivo que el menú de escritorio entrega a la app para importarlo. */
export interface DesktopImportFile {
  name: string;
  type: string;
  lastModified: number;
  data: Uint8Array;
}
/** Archivo de una carpeta del dispositivo elegida en la app de escritorio. */
export interface DesktopFolderFile {
  index: number;
  /** Ruta relativa dentro de la carpeta elegida (con /). */
  path: string;
  name: string;
  size: number;
}
/** Resultado de elegir una carpeta en la app de escritorio. */
export interface DesktopFolderListing {
  name: string;
  path: string;
  files: DesktopFolderFile[];
}
/** Resultado de escribir o borrar un archivo de la carpeta elegida. */
export interface FolderOperationResult {
  ok: boolean;
  error?: string;
  backup?: string;
}

/** Puente que expone el contenedor Electron de Pliego (ver windows/). */
export interface PliegoDesktopBridge {
  /** Plataforma del sistema ('win32', 'darwin', 'linux'). */
  platform?: string;
  /** Guarda una exportación con el diálogo nativo y devuelve la ruta o ''. */
  saveFile?: (name: string, mime: string, base64: string) => Promise<string>;
  /** Abre un enlace http(s), mailto o tel en el navegador del sistema. */
  openExternal?: (url: string) => Promise<boolean>;
  /** Comunica el tema activo ('light' | 'sepia' | 'dark') a la ventana. */
  setTheme?: (theme: string) => void;
  /** Versión de la app de escritorio. */
  version?: () => Promise<string>;
  /** Recibe los archivos elegidos desde Archivo › Importar libros… */
  onImportFiles?: (callback: (files: DesktopImportFile[]) => void) => () => void;
  /** Evita que la pantalla se apague (prevent-display-sleep) mientras se lee. */
  setKeepScreenOn?: (on: boolean) => void;
  /** Abre el diálogo para elegir una carpeta del dispositivo y la lista. Null si se cancela. */
  pickFolder?: () => Promise<DesktopFolderListing | null>;
  /** Lee los bytes de un archivo de la carpeta elegida (por su índice). */
  readFolderFile?: (index: number) => Promise<Uint8Array>;
  /** Escribe (de forma atómica, con copia .pliego-bak) un archivo de la carpeta elegida. */
  writeFolderFile?: (index: number, data: Uint8Array) => Promise<FolderOperationResult>;
  /** Borra un archivo de la carpeta elegida (a la papelera si se puede). */
  deleteFolderFile?: (index: number) => Promise<FolderOperationResult>;
}

declare global {
  interface Window {
    PliegoAndroid?: PliegoAndroidBridge;
    PliegoDesktop?: PliegoDesktopBridge;
  }
}

export function isBrowser(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

/** True dentro de la app Android (WebView con el puente nativo PliegoAndroid). */
export function isAndroidApp(): boolean {
  return isBrowser() && typeof window.PliegoAndroid === 'object' && window.PliegoAndroid !== null;
}

/** Puente nativo de Android, o null si Pliego corre en un navegador normal. */
export function androidBridge(): PliegoAndroidBridge | null {
  return isAndroidApp() ? (window.PliegoAndroid ?? null) : null;
}

/** True dentro de la app de escritorio (Electron con el puente PliegoDesktop). */
export function isDesktopApp(): boolean {
  return isBrowser() && typeof window.PliegoDesktop === 'object' && window.PliegoDesktop !== null;
}

/** Puente de escritorio, o null si Pliego corre en un navegador normal. */
export function desktopBridge(): PliegoDesktopBridge | null {
  return isDesktopApp() ? (window.PliegoDesktop ?? null) : null;
}

/** True si la app se abrió como aplicación instalada (standalone o app Android). */
export function isStandalone(): boolean {
  if (!isBrowser()) return false;
  if (isAndroidApp() || isDesktopApp()) return true;
  const media = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const iosStandalone = (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return media || iosStandalone;
}

export function supportsIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

export function supportsServiceWorker(): boolean {
  // Android y escritorio sirven la web desde sus propios recursos: no registran service worker.
  return isBrowser() && !isAndroidApp() && !isDesktopApp() && 'serviceWorker' in navigator;
}

/** Convierte una promesa en un timeout controlado (para pruebas de conexión). */
export function withTimeout<T>(promise: Promise<T>, ms: number, message = 'Tiempo de espera agotado'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
