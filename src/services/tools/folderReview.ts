/**
 * Revisión de una carpeta del dispositivo (solo APK Android y app Windows):
 * detecta archivos de 0 KB, dañados y duplicados sin importar nada a la
 * biblioteca. Los archivos se leen a través del puente nativo (SAF en Android,
 * IPC en Electron) y nunca se modifica nada aquí: el borrado lo hace la
 * pantalla con el puente, en lote y con confirmación.
 */
import JSZip from 'jszip';
import { decodeTextBuffer } from '@/services/import/textDecode';
import { sha256Hex } from '@/services/import/epubImporter';
import { readDeviceFolderFile, type DeviceFolderEntry, type DeviceFolderHandle } from './deviceFolder';
import { validateEpub } from './epubEditor';
import { formatSize } from './libraryReview';

export type FolderReviewGroupKind = 'duplicate' | 'empty' | 'damaged';

export interface FolderReviewItem {
  entry: DeviceFolderEntry;
  /** Motivo corto y legible del problema. */
  reason: string;
  detail?: string;
  fileSize: number;
  /** Marcado recomendado para borrar. */
  checked: boolean;
  /** En duplicados: la copia que conviene conservar. */
  recommendedKeep: boolean;
}

export interface FolderReviewGroup {
  id: string;
  kind: FolderReviewGroupKind;
  title: string;
  description: string;
  items: FolderReviewItem[];
}

export interface FolderReviewReport {
  groups: FolderReviewGroup[];
  /** Archivos analizados (contenido leído y comprobado). */
  analyzed: number;
  /** Archivos omitidos (ocultos, copias .pliego-bak y formatos que no se revisan). */
  skipped: number;
  totalItems: number;
  checkedCount: number;
  checkedBytes: number;
  generatedAt: string;
}

export interface FolderReviewProgress {
  done: number;
  total: number;
  label?: string;
}

export interface AnalyzeFolderOptions {
  readFile?: (entry: DeviceFolderEntry) => Promise<Uint8Array>;
  onProgress?: (progress: FolderReviewProgress) => void;
  signal?: AbortSignal;
}

/** Extensiones de libro que se revisan a fondo. */
export const FOLDER_BOOK_EXTENSIONS = ['epub', 'pdf', 'cbz', 'cbr', 'txt', 'md', 'markdown', 'html', 'htm', 'fb2', 'docx', 'rtf'];
const IMAGE_EXTENSION = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;

export function isSkippedFolderFile(path: string): boolean {
  const segments = path.split('/');
  if (segments.some((segment) => segment.startsWith('.'))) return true;
  if (path.includes('__MACOSX')) return true;
  const lower = path.toLowerCase();
  return lower.endsWith('.pliego-bak') || lower.endsWith('.pliego-tmp');
}

export function extensionOf(name: string): string {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf('.');
  return dot >= 0 ? lower.slice(dot + 1) : '';
}

function isBookFile(name: string): boolean {
  return FOLDER_BOOK_EXTENSIONS.includes(extensionOf(name));
}

type Inspection = { kind: 'ok' } | { kind: 'damaged'; reason: string; detail?: string };

const ok = (): Inspection => ({ kind: 'ok' });
const damaged = (reason: string, detail?: string): Inspection => ({ kind: 'damaged', reason, detail });

function latin1(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 1) out += String.fromCharCode(bytes[index]);
  return out;
}

function hasVisibleText(text: string): boolean {
  return text.replace(/[\s\u0000\u00a0]+/g, '').length > 0;
}

function hasRarSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 7) return false;
  const head = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07];
  for (let index = 0; index < head.length; index += 1) {
    if (bytes[index] !== head[index]) return false;
  }
  return bytes[6] === 0x00 || (bytes[6] === 0x01 && bytes.length >= 8 && bytes[7] === 0x00);
}

/** Comprueba que una imagen tenga la firma de su formato (JPG, PNG, GIF, WebP). */
export function imageSignatureLooksValid(name: string, bytes: Uint8Array): boolean {
  const ext = extensionOf(name);
  if (bytes.length < 4) return false;
  const starts = (...values: number[]) => values.every((value, index) => bytes[index] === value);
  if (ext === 'jpg' || ext === 'jpeg') return starts(0xff, 0xd8, 0xff);
  if (ext === 'png') return starts(0x89, 0x50, 0x4e, 0x47);
  if (ext === 'gif') return starts(0x47, 0x49, 0x46, 0x38);
  if (ext === 'webp') {
    return (
      bytes.length >= 12 &&
      starts(0x52, 0x49, 0x46, 0x46) &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return true;
}

function resolveZipHref(baseDir: string, href: string): string {
  const clean = href.split('#')[0].split('?')[0];
  const parts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  for (const segment of clean.split('/')) {
    if (segment === '..') parts.pop();
    else if (segment && segment !== '.') parts.push(segment);
  }
  return parts.join('/');
}

function dirnameOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(0, slash) : '';
}

/**
 * Comprobación profunda de un EPUB: además de la validación del importador
 * (mimetype, container, OPF, manifiesto, spine y capítulos con texto), mira si
 * algún capítulo tiene XHTML mal formado, si hay enlaces o imágenes del
 * manifiesto que apuntan a recursos ausentes y si las imágenes están dañadas.
 */
async function inspectEpubDeep(bytes: Uint8Array): Promise<Inspection> {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    return damaged('EPUB dañado: no es un archivo ZIP', 'Un EPUB es un ZIP; este archivo no empieza con la firma PK.');
  }
  const validation = await validateEpub(bytes);
  if (!validation.ok) return damaged('EPUB dañado: OPF o spine no válidos', validation.errors.join(' · '));
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return damaged('EPUB ilegible: no es un ZIP válido', 'El archivo no se puede abrir como archivo ZIP.');
  }
  const names = new Set(Object.keys(zip.files).filter((name) => !zip.files[name].dir));
  const opfPath = Object.keys(zip.files).find((name) => !zip.files[name].dir && name.toLowerCase().endsWith('.opf'));
  if (!opfPath) return damaged('EPUB dañado: falta el OPF', 'No se encontró el archivo de metadatos del EPUB.');
  let opf = '';
  try {
    opf = await zip.files[opfPath].async('string');
  } catch {
    return damaged('EPUB dañado: el OPF no se puede leer', 'El archivo de metadatos está corrupto.');
  }
  const opfDir = dirnameOf(opfPath);
  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>();
  const itemPattern = /<item\b([^>]*)\/?>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemPattern.exec(opf))) {
    const attrs = match[1];
    const id = /\bid\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '';
    const href = /\bhref\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '';
    const mediaType = /\bmedia-type\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '';
    const properties = /\bproperties\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '';
    if (id && href) manifest.set(id, { href: decodeURIComponent(href), mediaType, properties });
  }
  const spineIds: string[] = [];
  const itemRefPattern = /<itemref\b([^>]*)\/?>/gi;
  while ((match = itemRefPattern.exec(opf))) {
    const idref = /\bidref\s*=\s*"([^"]*)"/i.exec(match[1])?.[1];
    if (idref) spineIds.push(idref);
  }
  const issues: string[] = [];
  let brokenChapters = 0;
  let brokenLinks = 0;
  let brokenImages = 0;
  let missingResources = 0;
  const parserAvailable = typeof DOMParser !== 'undefined';
  for (const id of spineIds) {
    const item = manifest.get(id);
    if (!item) continue;
    const path = resolveZipHref(opfDir, item.href);
    const entry = zip.files[path];
    if (!entry) {
      missingResources += 1;
      continue;
    }
    let text = '';
    try {
      text = await entry.async('string');
    } catch {
      brokenChapters += 1;
      continue;
    }
    if (parserAvailable) {
      try {
        const doc = new DOMParser().parseFromString(text, 'application/xhtml+xml');
        if (doc.getElementsByTagName('parsererror').length > 0) brokenChapters += 1;
      } catch {
        brokenChapters += 1;
      }
    }
    const dir = dirnameOf(path);
    const linkPattern = /\b(?:src|href)\s*=\s*"([^"]+)"/gi;
    while ((match = linkPattern.exec(text))) {
      const href = match[1].trim();
      if (!href || /^(https?:|mailto:|tel:|data:|javascript:)/i.test(href) || href.startsWith('#')) continue;
      const target = resolveZipHref(dir, href);
      if (target && !names.has(target)) brokenLinks += 1;
    }
  }
  for (const item of manifest.values()) {
    if (!/^image\//i.test(item.mediaType)) continue;
    const path = resolveZipHref(opfDir, item.href);
    const entry = zip.files[path];
    if (!entry) {
      missingResources += 1;
      continue;
    }
    try {
      const imageBytes = await entry.async('uint8array');
      if (!imageSignatureLooksValid(path, imageBytes)) brokenImages += 1;
    } catch {
      brokenImages += 1;
    }
  }
  if (brokenChapters > 0) issues.push(`${brokenChapters} ${brokenChapters === 1 ? 'capítulo con XHTML roto' : 'capítulos con XHTML roto'}`);
  if (brokenLinks > 0) issues.push(`${brokenLinks} ${brokenLinks === 1 ? 'enlace roto' : 'enlaces rotos'} a recursos ausentes`);
  if (missingResources > 0) issues.push(`${missingResources} ${missingResources === 1 ? 'recurso del manifiesto ausente' : 'recursos del manifiesto ausentes'}`);
  if (brokenImages > 0) issues.push(`${brokenImages} ${brokenImages === 1 ? 'imagen dañada' : 'imágenes dañadas'}`);
  if (issues.length > 0) {
    return damaged('EPUB con contenido roto', issues.join(' · '));
  }
  return ok();
}

async function inspectFile(name: string, bytes: Uint8Array): Promise<Inspection> {
  const ext = extensionOf(name);
  try {
    switch (ext) {
      case 'epub':
        return await inspectEpubDeep(bytes);
      case 'pdf': {
        const head = latin1(bytes.subarray(0, Math.min(bytes.length, 1024)));
        if (!head.includes('%PDF-')) return damaged('PDF sin cabecera %PDF', 'El archivo no empieza con la cabecera %PDF-.');
        const tail = latin1(bytes.subarray(Math.max(0, bytes.length - 2048)));
        if (!tail.includes('%%EOF')) return damaged('PDF truncado', 'No se encontró el marcador final %%EOF.');
        return ok();
      }
      case 'cbz': {
        let zip: JSZip;
        try {
          zip = await JSZip.loadAsync(bytes);
        } catch {
          return damaged('CBZ ilegible: no es un ZIP válido', 'El archivo no se puede abrir como archivo ZIP.');
        }
        const images = Object.keys(zip.files).filter((n) => !zip.files[n].dir && !n.startsWith('__MACOSX/') && IMAGE_EXTENSION.test(n));
        if (images.length === 0) return damaged('CBZ sin páginas de imagen', 'El cómic no contiene imágenes.');
        return ok();
      }
      case 'cbr': {
        if (!hasRarSignature(bytes)) return damaged('CBR ilegible: no es un RAR válido', 'El archivo no tiene la firma de un RAR.');
        if (bytes.length < 100) return damaged('CBR truncado', 'El archivo RAR es demasiado pequeño para contener páginas.');
        return ok();
      }
      case 'txt':
      case 'md':
      case 'markdown':
      case 'html':
      case 'htm': {
        const { text } = decodeTextBuffer(bytes);
        if (/\u0000/.test(text)) return damaged('Archivo de texto ilegible', 'Contiene caracteres binarios y no parece texto.');
        const visible = ext === 'html' || ext === 'htm' ? text.replace(/<[^>]*>/g, ' ') : text;
        if (!hasVisibleText(visible)) return damaged('Sin contenido legible', 'El archivo no tiene texto.');
        return ok();
      }
      case 'fb2': {
        const { text } = decodeTextBuffer(bytes);
        if (!hasVisibleText(text)) return damaged('Sin contenido legible', 'El FB2 está vacío.');
        if (!/<FictionBook\b/i.test(text)) return damaged('FB2 dañado: falta FictionBook', 'El XML no parece un libro FB2.');
        return ok();
      }
      case 'docx': {
        let zip: JSZip;
        try {
          zip = await JSZip.loadAsync(bytes);
        } catch {
          return damaged('DOCX dañado: no es un ZIP válido', 'El archivo no se puede abrir como DOCX.');
        }
        if (!zip.file('word/document.xml')) return damaged('DOCX dañado: falta word/document.xml', 'El paquete no tiene el documento principal.');
        return ok();
      }
      case 'rtf': {
        const { text } = decodeTextBuffer(bytes);
        if (!text.replace(/^\uFEFF/, '').trimStart().startsWith('{\\rtf')) return damaged('RTF dañado', 'El archivo no empieza por {\\rtf.');
        return ok();
      }
      default:
        return ok();
    }
  } catch (error) {
    return damaged('No se pudo revisar el archivo', error instanceof Error ? error.message : 'Error desconocido.');
  }
}

interface InspectedFile {
  entry: DeviceFolderEntry;
  bytes?: Uint8Array;
  inspection: Inspection;
  hash?: string;
}

async function sha256Of(bytes: Uint8Array): Promise<string | undefined> {
  try {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return await sha256Hex(buffer);
  } catch {
    return undefined;
  }
}

/**
 * Analiza la carpeta elegida: archivos de 0 KB, dañados (EPUB, PDF, CBZ, CBR,
 * FB2, DOCX, RTF, texto…) y duplicados exactos (mismo SHA-256).
 */
export async function analyzeDeviceFolder(
  folder: DeviceFolderHandle,
  options: AnalyzeFolderOptions = {},
): Promise<FolderReviewReport> {
  const readFile = options.readFile ?? ((entry: DeviceFolderEntry) => readDeviceFolderFile(folder, entry));
  const candidates = folder.entries.filter((entry) => !isSkippedFolderFile(entry.path));
  const skipped = folder.entries.length - candidates.length;
  const inspected: InspectedFile[] = [];
  let done = 0;
  for (const entry of candidates) {
    if (options.signal?.aborted) break;
    options.onProgress?.({ done, total: candidates.length, label: entry.path });
    let inspection: Inspection = ok();
    let bytes: Uint8Array | undefined;
    let analyzed = false;
    if (entry.size === 0) {
      inspection = ok();
    } else if (isBookFile(entry.name)) {
      analyzed = true;
      try {
        bytes = await readFile(entry);
      } catch {
        inspection = damaged('No se pudo leer el archivo', 'El dispositivo no ha permitido leer su contenido.');
        bytes = undefined;
      }
      if (bytes && bytes.byteLength === 0) {
        inspection = ok();
        analyzed = false;
      } else if (bytes) {
        inspection = await inspectFile(entry.name, bytes);
      }
    }
    const hash = bytes && bytes.byteLength > 0 ? await sha256Of(bytes) : undefined;
    inspected.push({ entry, bytes, inspection, hash });
    if (analyzed) done += 1;
    options.onProgress?.({ done: Math.max(done, inspected.length), total: candidates.length, label: entry.path });
  }

  const groups: FolderReviewGroup[] = [];
  const analyzedCount = inspected.filter((item) => item.bytes && item.bytes.byteLength > 0).length;

  // Duplicados exactos (mismo SHA-256), entre archivos que no están dañados.
  const byHash = new Map<string, InspectedFile[]>();
  for (const item of inspected) {
    if (!item.hash || item.inspection.kind !== 'ok') continue;
    const list = byHash.get(item.hash) ?? [];
    list.push(item);
    byHash.set(item.hash, list);
  }
  let duplicateIndex = 0;
  for (const list of byHash.values()) {
    if (list.length < 2) continue;
    duplicateIndex += 1;
    const sorted = [...list].sort((a, b) => a.entry.path.length - b.entry.path.length || a.entry.path.localeCompare(b.entry.path));
    const keep = sorted[0];
    const size = keep.entry.size || keep.bytes?.byteLength || 0;
    groups.push({
      id: `duplicate-${duplicateIndex}`,
      kind: 'duplicate',
      title: `«${keep.entry.name}» · ${sorted.length} copias`,
      description: 'Archivos idénticos byte a byte. Se recomienda conservar una copia y borrar las demás.',
      items: sorted.map((item) => ({
        entry: item.entry,
        reason: item.entry.index === keep.entry.index ? 'Recomendado para conservar' : 'Duplicado exacto',
        detail:
          item.entry.index === keep.entry.index
            ? `Copia recomendada para conservar (${formatSize(size)}).`
            : `Mismo contenido que «${keep.entry.path}» (${formatSize(size)}).`,
        fileSize: item.entry.size || item.bytes?.byteLength || 0,
        checked: item.entry.index !== keep.entry.index,
        recommendedKeep: item.entry.index === keep.entry.index,
      })),
    });
  }

  const damagedItems: FolderReviewItem[] = [];
  const emptyItems: FolderReviewItem[] = [];
  for (const item of inspected) {
    const size = item.entry.size || item.bytes?.byteLength || 0;
    if (size === 0) {
      emptyItems.push({
        entry: item.entry,
        reason: 'Archivo vacío (0 KB)',
        detail: 'El archivo no contiene ningún dato.',
        fileSize: 0,
        checked: true,
        recommendedKeep: false,
      });
    } else if (item.inspection.kind === 'damaged') {
      damagedItems.push({
        entry: item.entry,
        reason: item.inspection.reason,
        detail: item.inspection.detail,
        fileSize: size,
        checked: true,
        recommendedKeep: false,
      });
    }
  }
  if (damagedItems.length > 0) {
    groups.push({
      id: 'damaged',
      kind: 'damaged',
      title: 'Archivos dañados',
      description: 'No se pueden abrir o están incompletos. Se marcan para borrar; puedes desmarcar los que quieras conservar.',
      items: damagedItems,
    });
  }
  if (emptyItems.length > 0) {
    groups.push({
      id: 'empty',
      kind: 'empty',
      title: 'Archivos de 0 KB',
      description: 'Archivos vacíos. Se marcan para borrar; puedes desmarcar los que quieras conservar.',
      items: emptyItems,
    });
  }

  const allItems = groups.flatMap((group) => group.items);
  const checkedItems = allItems.filter((item) => item.checked);
  return {
    groups,
    analyzed: analyzedCount,
    skipped,
    totalItems: allItems.length,
    checkedCount: checkedItems.length,
    checkedBytes: checkedItems.reduce((sum, item) => sum + item.fileSize, 0),
    generatedAt: new Date().toISOString(),
  };
}
