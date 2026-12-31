/**
 * Añadir una carpeta (Herramientas y «Añadir libros»): recorre la carpeta
 * elegida con todas sus subcarpetas, filtra los formatos admitidos y los
 * importa con el flujo real de importación (validación, portada, metadatos,
 * duplicados). No simula nada: los archivos vienen del selector del sistema.
 */
import { importLocalFile, isImportableFile } from '@/services/import/localImporter';
import type { ImportResult } from '@/services/import/localImporter';
import { authorsRepository, booksRepository } from '@/storage/repositories';
import type { Author, Book } from '@/models';

/** Extensiones que Pliego importa (MOBI y AZW3 quedan fuera a propósito). */
export const FOLDER_SUPPORTED_EXTENSIONS = [
  '.epub',
  '.pdf',
  '.txt',
  '.md',
  '.markdown',
  '.fb2',
  '.cbz',
  '.cbr',
  '.docx',
  '.rtf',
] as const;

const JUNK_NAMES = new Set(['thumbs.db', 'desktop.ini', '.ds_store']);

export interface FolderFileEntry {
  file: File;
  /** Ruta relativa dentro de la carpeta (con subcarpetas). */
  path: string;
}

export interface FolderUnsupportedEntry {
  path: string;
  name: string;
  extension: string;
}

export interface FolderWalkResult {
  /** Archivos considerados (sin contar ocultos ni basura del sistema). */
  total: number;
  /** Archivos ocultos o basura ignorados en silencio. */
  ignored: number;
  /** Carpetas recorridas (la raíz y sus subcarpetas). */
  folders: number;
  supported: FolderFileEntry[];
  unsupported: FolderUnsupportedEntry[];
  folderName?: string;
}

export function folderRelativePath(file: File): string {
  const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  return (relative && relative.trim()) || file.name;
}

export function fileExtensionOf(name: string): string {
  const clean = name.trim().toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot === clean.length - 1) return '';
  return clean.slice(dot);
}

export function folderNameFromPath(path: string): string | undefined {
  const first = path.split('/').filter(Boolean)[0];
  return first || undefined;
}

function isIgnoredPath(path: string): boolean {
  const segments = path.split('/').filter(Boolean);
  if (segments.length === 0) return true;
  const name = segments[segments.length - 1].toLowerCase();
  if (JUNK_NAMES.has(name)) return true;
  // Carpetas u ocultos del sistema (incluida la carpeta contenedora si empieza por punto).
  return segments.some((segment) => segment.startsWith('.')) || segments.includes('__MACOSX');
}

/**
 * Recorre la lista de archivos de una carpeta (con `webkitRelativePath`) y
 * separa los que se pueden importar de los que no. No lee el contenido.
 */
export function walkFolderFiles(files: File[]): FolderWalkResult {
  const supported: FolderFileEntry[] = [];
  const unsupported: FolderUnsupportedEntry[] = [];
  const folders = new Set<string>();
  let ignored = 0;
  let folderName: string | undefined;
  for (const file of files) {
    const path = folderRelativePath(file);
    if (!folderName) folderName = folderNameFromPath(path);
    if (isIgnoredPath(path)) {
      ignored += 1;
      continue;
    }
    const segments = path.split('/').filter(Boolean);
    for (let depth = 1; depth < segments.length; depth += 1) {
      folders.add(segments.slice(0, depth).join('/'));
    }
    if (isImportableFile(file)) {
      supported.push({ file, path });
    } else {
      unsupported.push({ path, name: file.name, extension: fileExtensionOf(file.name) || '(sin extensión)' });
    }
  }
  const byPath = (a: { path: string }, b: { path: string }) => a.path.localeCompare(b.path, 'es', { numeric: true, sensitivity: 'base' });
  supported.sort(byPath);
  unsupported.sort(byPath);
  return {
    total: supported.length + unsupported.length,
    ignored,
    folders: folders.size,
    supported,
    unsupported,
    folderName,
  };
}

export interface FolderImportProgress {
  phase: 'walking' | 'importing';
  index: number;
  total: number;
  /** Archivos revisados en la carpeta y subcarpetas (incluidos los no admitidos). */
  reviewed?: number;
  /** Carpetas recorridas (incluidas subcarpetas), si se conocen. */
  folders?: number;
  /** Libros con formato admitido encontrados. */
  books?: number;
  fileName?: string;
  path?: string;
  imported: number;
  duplicates: number;
  unsupported: number;
  errors: number;
}

export interface FolderImportDetail {
  path: string;
  message: string;
}

export interface FolderImportSummary {
  folderName?: string;
  /** Archivos encontrados (sin ocultos ni basura). */
  total: number;
  /** Carpetas recorridas (la raíz y sus subcarpetas). */
  folders?: number;
  supported: number;
  imported: number;
  duplicates: number;
  unsupported: number;
  errors: number;
  ignored: number;
  importedPaths: string[];
  duplicateDetails: FolderImportDetail[];
  unsupportedDetails: FolderImportDetail[];
  errorDetails: FolderImportDetail[];
}

export interface ImportFolderOptions {
  onProgress?: (progress: FolderImportProgress) => void;
  /** Inyectable en pruebas. */
  importFile?: typeof importLocalFile;
  existingBooks?: Book[];
  existingAuthors?: Author[];
  /** Datos del selector nativo (Android): recuentos totales y archivos omitidos. */
  context?: {
    folderName?: string;
    totalEntries?: number;
    folderCount?: number;
    skipped?: Array<{ path: string; name: string }>;
  };
}

/** Importa todos los archivos admitidos de una carpeta, uno detrás de otro. */
export async function importFolderFiles(files: File[], options: ImportFolderOptions = {}): Promise<FolderImportSummary> {
  const importFile = options.importFile ?? importLocalFile;
  const { onProgress } = options;
  const counts = { imported: 0, duplicates: 0, unsupported: 0, errors: 0 };
  const walk = walkFolderFiles(files);
  const context = options.context;
  const summary: FolderImportSummary = {
    folderName: context?.folderName ?? walk.folderName,
    total: typeof context?.totalEntries === 'number' ? context.totalEntries : walk.total,
    folders: typeof context?.folderCount === 'number' ? context.folderCount : walk.folders,
    supported: walk.supported.length,
    imported: 0,
    duplicates: 0,
    unsupported: 0,
    errors: 0,
    ignored: walk.ignored,
    importedPaths: [],
    duplicateDetails: [],
    unsupportedDetails: [],
    errorDetails: [],
  };
  const reviewed = summary.total;
  for (const skipped of context?.skipped ?? []) {
    counts.unsupported += 1;
    summary.unsupportedDetails.push({
      path: summary.folderName && !skipped.path.startsWith(`${summary.folderName}/`) ? `${summary.folderName}/${skipped.path}` : skipped.path,
      message: `Formato no admitido (${fileExtensionOf(skipped.name) || '(sin extensión)'}).`,
    });
  }
  summary.unsupported = counts.unsupported;
  onProgress?.({
    phase: 'walking',
    index: walk.total,
    total: walk.total,
    reviewed,
    folders: summary.folders,
    books: walk.supported.length,
    ...counts,
  });
  for (const item of walk.unsupported) {
    counts.unsupported += 1;
    summary.unsupportedDetails.push({
      path: item.path,
      message: `Formato no admitido (${item.extension}).`,
    });
  }
  summary.unsupported = counts.unsupported;

  const existingBooks = options.existingBooks ?? (await booksRepository.getAll());
  const existingAuthors = options.existingAuthors ?? (await authorsRepository.getAll());

  for (let index = 0; index < walk.supported.length; index += 1) {
    const { file, path } = walk.supported[index];
    onProgress?.({
      phase: 'importing',
      index,
      total: walk.supported.length,
      reviewed,
      folders: summary.folders,
      books: walk.supported.length,
      fileName: file.name,
      path,
      ...counts,
    });
    let result: ImportResult;
    try {
      result = await importFile(file, { existingBooks, existingAuthors });
    } catch (error) {
      result = {
        fileName: file.name,
        status: 'error',
        code: 'corrupt',
        message: error instanceof Error ? error.message : 'No se pudo importar el archivo.',
      };
    }
    if (result.status === 'imported') {
      counts.imported += 1;
      summary.importedPaths.push(path);
    } else if (result.status === 'duplicate') {
      counts.duplicates += 1;
      summary.duplicateDetails.push({ path, message: result.message });
    } else if (result.code === 'unsupported') {
      counts.unsupported += 1;
      summary.unsupportedDetails.push({ path, message: result.message });
    } else {
      counts.errors += 1;
      summary.errorDetails.push({ path, message: result.message });
    }
    onProgress?.({
      phase: 'importing',
      index: index + 1,
      total: walk.supported.length,
      reviewed,
      folders: summary.folders,
      books: walk.supported.length,
      fileName: file.name,
      path,
      ...counts,
    });
  }

  summary.imported = counts.imported;
  summary.duplicates = counts.duplicates;
  summary.unsupported = counts.unsupported;
  summary.errors = counts.errors;
  return summary;
}

/** Texto breve del resumen para avisos y pruebas. */
export function summarizeFolderImport(summary: FolderImportSummary): string {
  const parts = [summary.imported === 1 ? '1 añadido' : `${summary.imported} añadidos`];
  if (summary.duplicates > 0) parts.push(summary.duplicates === 1 ? '1 duplicado' : `${summary.duplicates} duplicados`);
  if (summary.unsupported > 0) parts.push(summary.unsupported === 1 ? '1 no admitido' : `${summary.unsupported} no admitidos`);
  if (summary.errors > 0) parts.push(`${summary.errors} con error`);
  return parts.join(' · ');
}
