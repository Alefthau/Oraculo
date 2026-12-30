/**
 * Carpeta del dispositivo elegida para revisarla sin importarla a la
 * biblioteca. Funciona en el APK Android (selector SAF + ContentResolver) y en
 * la app de escritorio (diálogo de Electron + fs); en la web no existe y la
 * herramienta no se muestra.
 *
 * Solo se leen, escriben o borran archivos que estén dentro de la carpeta
 * elegida: en Android manda el permiso del selector del sistema y en Windows
 * el proceso principal valida que cada ruta cuelgue de la raíz elegida.
 */
import { androidBridge, desktopBridge, isAndroidApp, isDesktopApp } from '@/utils/env';
import {
  deleteAndroidFolderEntry,
  pickAndroidFolder,
  readAndroidFolderEntry,
  writeAndroidFolderEntry,
  type AndroidPickedFolder,
} from './androidFolderPicker';

export type DeviceFolderPlatform = 'android' | 'desktop';

export interface DeviceFolderEntry {
  index: number;
  /** Ruta relativa dentro de la carpeta elegida (con /). */
  path: string;
  name: string;
  size: number;
}

export interface DeviceFolderHandle {
  platform: DeviceFolderPlatform;
  name: string;
  /** Verdadero si el dispositivo permite escribir y borrar en la carpeta. */
  writable: boolean;
  entries: DeviceFolderEntry[];
  /** Solo en Android: sesión de carpeta del contenedor nativo. */
  android?: AndroidPickedFolder;
}

export interface DeviceFolderWriteResult {
  ok: boolean;
  error?: string;
  backup?: string;
}

/** True solo en el APK Android y en la app de escritorio con el puente de carpetas. */
export function supportsDeviceFolderReview(): boolean {
  if (isDesktopApp() && typeof desktopBridge()?.pickFolder === 'function') return true;
  if (isAndroidApp() && typeof androidBridge()?.pickFolder === 'function') return true;
  return false;
}

/** Abre el selector nativo de carpetas. Devuelve null si se cancela. */
export async function pickDeviceFolder(): Promise<DeviceFolderHandle | null> {
  if (isDesktopApp()) {
    const bridge = desktopBridge();
    if (!bridge || typeof bridge.pickFolder !== 'function') throw new Error('Este equipo no permite elegir carpetas.');
    const listing = await bridge.pickFolder();
    if (!listing) return null;
    return {
      platform: 'desktop',
      name: listing.name || 'Carpeta',
      writable: typeof bridge.writeFolderFile === 'function',
      entries: (listing.files ?? []).map((file, position) => ({
        index: typeof file.index === 'number' ? file.index : position,
        path: file.path,
        name: file.name,
        size: typeof file.size === 'number' ? file.size : 0,
      })),
    };
  }
  if (isAndroidApp()) {
    const folder = await pickAndroidFolder();
    if (!folder) return null;
    const bridge = androidBridge();
    return {
      platform: 'android',
      name: folder.name,
      writable: Boolean(folder.writable) && typeof bridge?.writeFolderFile === 'function',
      entries: folder.entries.map((entry, index) => ({
        index,
        path: entry.path,
        name: entry.name,
        size: typeof entry.size === 'number' ? entry.size : 0,
      })),
      android: folder,
    };
  }
  throw new Error('Revisar una carpeta solo está disponible en la app Android y en la de Windows.');
}

function androidEntryFor(folder: DeviceFolderHandle, entry: DeviceFolderEntry) {
  const picked = folder.android;
  if (!picked) throw new Error('La carpeta elegida ya no está disponible.');
  const target = picked.entries[entry.index];
  if (!target) throw new Error('El archivo ya no está en la carpeta elegida.');
  return target;
}

/** Lee los bytes de un archivo de la carpeta elegida. */
export async function readDeviceFolderFile(folder: DeviceFolderHandle, entry: DeviceFolderEntry): Promise<Uint8Array> {
  if (folder.platform === 'desktop') {
    const bridge = desktopBridge();
    if (!bridge || typeof bridge.readFolderFile !== 'function') throw new Error('Este equipo no permite leer la carpeta elegida.');
    const data = await bridge.readFolderFile(entry.index);
    return data instanceof Uint8Array ? data : new Uint8Array(data as ArrayBuffer);
  }
  return readAndroidFolderEntry(androidEntryFor(folder, entry));
}

/** Escribe bytes en un archivo de la carpeta elegida (con copia .pliego-bak). */
export async function writeDeviceFolderFile(
  folder: DeviceFolderHandle,
  entry: DeviceFolderEntry,
  bytes: Uint8Array,
): Promise<DeviceFolderWriteResult> {
  if (!folder.writable) {
    return {
      ok: false,
      error:
        folder.platform === 'android'
          ? 'Android no ha dado permiso de escritura para esta carpeta. Vuelve a elegirla y acepta el aviso de permitir cambios.'
          : 'Este equipo no permite escribir en la carpeta elegida.',
    };
  }
  if (folder.platform === 'desktop') {
    const bridge = desktopBridge();
    if (!bridge || typeof bridge.writeFolderFile !== 'function') return { ok: false, error: 'Este equipo no permite escribir.' };
    try {
      const result = await bridge.writeFolderFile(entry.index, bytes);
      return { ok: Boolean(result?.ok), error: result?.error, backup: result?.backup };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'No se pudo escribir el archivo.' };
    }
  }
  return writeAndroidFolderEntry(folder.android!, androidEntryFor(folder, entry), bytes);
}

/** Borra un archivo de la carpeta elegida. */
export async function deleteDeviceFolderFile(
  folder: DeviceFolderHandle,
  entry: DeviceFolderEntry,
): Promise<DeviceFolderWriteResult> {
  if (!folder.writable) {
    return {
      ok: false,
      error:
        folder.platform === 'android'
          ? 'Android no ha dado permiso para borrar en esta carpeta. Vuelve a elegirla y acepta el aviso de permitir cambios.'
          : 'Este equipo no permite borrar en la carpeta elegida.',
    };
  }
  if (folder.platform === 'desktop') {
    const bridge = desktopBridge();
    if (!bridge || typeof bridge.deleteFolderFile !== 'function') return { ok: false, error: 'Este equipo no permite borrar.' };
    try {
      const result = await bridge.deleteFolderFile(entry.index);
      return { ok: Boolean(result?.ok), error: result?.error };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : 'No se pudo borrar el archivo.' };
    }
  }
  return deleteAndroidFolderEntry(folder.android!, androidEntryFor(folder, entry));
}
