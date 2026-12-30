/**
 * Revisión de la biblioteca (Herramientas): analiza los libros reales y los
 * agrupa en duplicados, vacíos, deteriorados y archivos sospechosamente
 * pequeños. También borra en lote usando los servicios de borrado existentes.
 *
 * Todo ocurre en el dispositivo: se leen los binarios de `files` (IndexedDB),
 * se validan con los mismos criterios que el importador y no se toca nada
 * fuera de Pliego.
 */
import JSZip from 'jszip';
import type { Author, Book, BookFormat, CoverFile } from '@/models';
import { DEMO_ID_PREFIX } from '@/library/demo/demoLibrary';
import { isCoverFileRef } from '@/services/metadata/coverRefs';
import { decodeTextBuffer } from '@/services/import/textDecode';
import { parseFb2 } from '@/services/import/fb2';
import { parseDocx } from '@/services/import/docx';
import { parseRtf } from '@/services/import/rtf';
import { parseMarkdown } from '@/services/import/markdown';
import { sha256Hex } from '@/services/import/epubImporter';
import * as libraryService from '@/services/library/libraryService';
import { translationQueue } from '@/services/translations/book/queue';
import { jobsForBook } from '@/services/translations/book/jobView';
import {
  booksRepository,
  coverFilesRepository,
  filesRepository,
  translationsRepository,
} from '@/storage/repositories';
import { validateEpub } from './epubEditor';

export type ReviewGroupKind = 'duplicate' | 'empty' | 'damaged' | 'small';

export interface ReviewItem {
  bookId: string;
  title: string;
  author: string;
  format: BookFormat;
  fileSize: number;
  hasCover: boolean;
  /** Motivo corto y legible del problema. */
  reason: string;
  /** Explicación adicional (mensajes de validación, tamaños, etc.). */
  detail?: string;
  /** Marcado recomendado para eliminar. */
  checked: boolean;
  /** En duplicados: el que conviene conservar. */
  recommendedKeep: boolean;
}

export interface ReviewGroup {
  id: string;
  kind: ReviewGroupKind;
  title: string;
  description: string;
  items: ReviewItem[];
}

export interface ReviewReport {
  groups: ReviewGroup[];
  /** Libros reales analizados (sin contar los de demostración). */
  analyzed: number;
  /** Libros de demostración excluidos del análisis. */
  excludedDemo: number;
  totalItems: number;
  checkedCount: number;
  checkedBytes: number;
  generatedAt: string;
}

export interface ReviewProgress {
  done: number;
  total: number;
  label?: string;
}

export interface AnalyzeLibraryOptions {
  books: Book[];
  authorsById?: Record<string, Author>;
  /** Inyectable en pruebas; por defecto lee el binario de IndexedDB. */
  readFile?: (book: Book) => Promise<Uint8Array | undefined>;
  onProgress?: (progress: ReviewProgress) => void;
}

export const SMALL_FILE_BYTES = 5 * 1024;

// --------------------------------------------------------------- lectura ---

async function readStoredFile(book: Book): Promise<Uint8Array | undefined> {
  if (!book.fileRef) return undefined;
  const stored = await filesRepository.get(book.fileRef);
  const blob = stored?.blob;
  if (!blob) return undefined;
  if (typeof blob.arrayBuffer === 'function') {
    try {
      return new Uint8Array(await blob.arrayBuffer());
    } catch {
      // Algunos entornos (pruebas) no pueden leer el Blob directamente.
    }
  }
  if (typeof FileReader !== 'undefined') {
    try {
      const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(blob);
      });
      return new Uint8Array(buffer);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

// ----------------------------------------------------------- inspección ---

type Inspection =
  | { kind: 'ok' }
  | { kind: 'empty'; reason: string; detail?: string }
  | { kind: 'damaged'; reason: string; detail?: string };

const ok = (): Inspection => ({ kind: 'ok' });
const empty = (reason: string, detail?: string): Inspection => ({ kind: 'empty', reason, detail });
const damaged = (reason: string, detail?: string): Inspection => ({ kind: 'damaged', reason, detail });

const IMAGE_EXTENSION = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;

function latin1(bytes: Uint8Array): string {
  let out = '';
  for (let index = 0; index < bytes.length; index += 1) out += String.fromCharCode(bytes[index]);
  return out;
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function hasVisibleText(text: string): boolean {
  return text.replace(/[\s\u0000\u00a0]+/g, '').length > 0;
}

function parsedHasText(parsed: { chapters: Array<{ html: string }> }): boolean {
  return parsed.chapters.some((chapter) => hasVisibleText(stripHtml(chapter.html)));
}

function hasRarSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 7) return false;
  const head = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07];
  for (let index = 0; index < head.length; index += 1) {
    if (bytes[index] !== head[index]) return false;
  }
  if (bytes[6] === 0x00) return true;
  return bytes[6] === 0x01 && bytes.length >= 8 && bytes[7] === 0x00;
}

async function inspectEpub(bytes: Uint8Array): Promise<Inspection> {
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    return damaged('EPUB dañado: no es un archivo ZIP', 'Un EPUB es un ZIP; este archivo no empieza con la firma PK.');
  }
  const validation = await validateEpub(bytes);
  if (!validation.ok) {
    return damaged('EPUB dañado: OPF o spine no válidos', validation.errors.join(' · '));
  }
  return ok();
}

function inspectPdf(bytes: Uint8Array): Inspection {
  const head = latin1(bytes.subarray(0, Math.min(bytes.length, 1024)));
  if (!head.includes('%PDF-')) {
    return damaged('PDF sin cabecera %PDF', 'El archivo no empieza con la cabecera %PDF-, así que el lector no podrá abrirlo.');
  }
  const tailStart = Math.max(0, bytes.length - 2048);
  const tail = latin1(bytes.subarray(tailStart));
  if (!tail.includes('%%EOF')) {
    return damaged('PDF truncado', 'No se encontró el marcador final %%EOF: el archivo parece incompleto.');
  }
  return ok();
}

async function inspectCbz(bytes: Uint8Array): Promise<Inspection> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return damaged('CBZ ilegible: no es un ZIP válido', 'El archivo no se puede abrir como archivo ZIP.');
  }
  const images = Object.keys(zip.files).filter(
    (name) => !zip.files[name].dir && !name.startsWith('__MACOSX/') && IMAGE_EXTENSION.test(name),
  );
  if (images.length === 0) {
    return damaged('CBZ sin páginas de imagen', 'El cómic no contiene JPG, PNG, WEBP, GIF, AVIF o BMP.');
  }
  return ok();
}

function inspectCbr(bytes: Uint8Array): Inspection {
  if (!hasRarSignature(bytes)) {
    return damaged('CBR ilegible: no es un RAR válido', 'El archivo no tiene la firma de un RAR.');
  }
  if (bytes.length < 100) {
    return damaged('CBR truncado', 'El archivo RAR es demasiado pequeño para contener páginas.');
  }
  return ok();
}

function inspectPlainText(bytes: Uint8Array, kind: 'text' | 'html'): Inspection {
  const { text } = decodeTextBuffer(bytes);
  if (/\u0000/.test(text)) {
    return damaged('Archivo de texto ilegible', 'Contiene caracteres binarios y no parece texto.');
  }
  const visible = kind === 'html' ? stripHtml(text) : text;
  if (!hasVisibleText(visible)) return empty('Sin contenido legible', 'El archivo no tiene texto.');
  return ok();
}

function inspectFb2(bytes: Uint8Array, fileName: string): Promise<Inspection> | Inspection {
  const { text } = decodeTextBuffer(bytes);
  if (!hasVisibleText(text)) return empty('Sin contenido legible', 'El FB2 está vacío.');
  return parseFb2(text, fileName).then(
    (parsed) => (parsedHasText(parsed) ? ok() : empty('Sin contenido legible', 'El FB2 no tiene texto en el cuerpo.')),
    (error: unknown) =>
      damaged('FB2 rechazado por el importador', error instanceof Error ? error.message : 'El XML del FB2 no es válido.'),
  );
}

async function inspectDocx(bytes: Uint8Array, fileName: string): Promise<Inspection> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return damaged('DOCX dañado: no es un ZIP válido', 'El archivo no se puede abrir como DOCX.');
  }
  const documentXml = zip.file('word/document.xml');
  if (!documentXml) {
    return damaged('DOCX dañado: falta word/document.xml', 'El paquete no tiene el documento principal.');
  }
  try {
    const parsed = await parseDocx(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, fileName);
    return parsedHasText(parsed) ? ok() : empty('Sin contenido legible', 'El documento no tiene texto.');
  } catch (error) {
    return damaged('DOCX rechazado por el importador', error instanceof Error ? error.message : 'No se pudo leer el documento.');
  }
}

function inspectRtf(bytes: Uint8Array, fileName: string): Inspection {
  const { text } = decodeTextBuffer(bytes);
  const trimmed = text.replace(/^\uFEFF/, '').trimStart();
  if (!trimmed.startsWith('{\\rtf')) {
    return damaged('RTF rechazado por el importador', 'El archivo no empieza por {\\rtf.');
  }
  try {
    const parsed = parseRtf(text, fileName);
    return parsedHasText(parsed) ? ok() : empty('Sin contenido legible', 'El documento RTF no tiene texto.');
  } catch (error) {
    return damaged('RTF rechazado por el importador', error instanceof Error ? error.message : 'No se pudo leer el RTF.');
  }
}

function inspectMarkdown(bytes: Uint8Array, fileName: string): Inspection {
  const { text } = decodeTextBuffer(bytes);
  if (!hasVisibleText(text)) return empty('Sin contenido legible', 'El archivo no tiene texto.');
  try {
    const parsed = parseMarkdown(text, fileName);
    return parsedHasText(parsed) ? ok() : empty('Sin contenido legible', 'El Markdown no genera texto legible.');
  } catch (error) {
    return damaged('Markdown rechazado por el importador', error instanceof Error ? error.message : 'No se pudo leer el Markdown.');
  }
}

async function inspectContent(book: Book, bytes: Uint8Array): Promise<Inspection> {
  const fileName = book.fileName || `${book.title}.${book.format}`;
  switch (book.format) {
    case 'epub':
      return inspectEpub(bytes);
    case 'pdf':
      return inspectPdf(bytes);
    case 'cbz':
      return inspectCbz(bytes);
    case 'cbr':
      return inspectCbr(bytes);
    case 'txt':
      return inspectPlainText(bytes, 'text');
    case 'html':
      return inspectPlainText(bytes, 'html');
    case 'markdown':
      return inspectMarkdown(bytes, fileName);
    case 'fb2':
      return inspectFb2(bytes, fileName);
    case 'docx':
      return inspectDocx(bytes, fileName);
    case 'rtf':
      return inspectRtf(bytes, fileName);
    default:
      return ok();
  }
}

// -------------------------------------------------------------- duplicados ---

function metadataScore(book: Book): number {
  const fields: unknown[] = [
    book.title,
    book.subtitle,
    book.description,
    book.publisher,
    book.publishYear,
    book.language,
    book.isbn,
    book.category,
    book.seriesId,
    book.seriesIndex,
    book.coverRef,
    book.metadata?.pageCount,
    book.metadata?.wordCount,
    book.metadata?.edition,
    book.authorIds?.length ? book.authorIds : undefined,
    book.tagIds?.length ? book.tagIds : undefined,
  ];
  return fields.filter((value) => value !== undefined && value !== null && value !== '').length;
}

function authorKey(book: Book, authorsById?: Record<string, Author>): string {
  const names = (book.authorIds ?? [])
    .map((id) => authorsById?.[id]?.name ?? '')
    .filter(Boolean)
    .map((name) => normalizeKey(name));
  if (names.length === 0) return '';
  return [...new Set(names)].sort().join(' + ');
}

function normalizeKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function sizesAreSimilar(a: number, b: number): boolean {
  const larger = Math.max(a, b);
  const smaller = Math.min(a, b);
  return larger - smaller <= Math.max(1024, larger * 0.1);
}

interface InspectedBook {
  book: Book;
  bytes?: Uint8Array;
  inspection: Inspection;
  hash?: string;
}

function keepRank(a: InspectedBook, b: InspectedBook): number {
  const sizeDiff = (b.book.fileSize ?? 0) - (a.book.fileSize ?? 0);
  if (sizeDiff !== 0) return sizeDiff;
  const coverDiff = Number(Boolean(b.book.coverRef)) - Number(Boolean(a.book.coverRef));
  if (coverDiff !== 0) return coverDiff;
  const metaDiff = metadataScore(b.book) - metadataScore(a.book);
  if (metaDiff !== 0) return metaDiff;
  return (a.book.addedAt ?? '').localeCompare(b.book.addedAt ?? '');
}

function duplicateGroups(
  inspected: InspectedBook[],
  authorsById: Record<string, Author> | undefined,
): Array<{ reason: 'hash' | 'meta'; items: InspectedBook[]; detail: string }> {
  // Las versiones editadas (y sus originales) no se tratan como duplicados
  // problemáticos: son versiones distintas del mismo libro.
  const editedRoots = new Set<string>();
  for (const item of inspected) {
    if (item.book.editedFromId) editedRoots.add(item.book.editedFromId);
  }
  const candidates = inspected.filter(
    (item) => item.inspection.kind === 'ok' && !item.book.editedFromId && !editedRoots.has(item.book.id),
  );

  const assigned = new Set<string>();
  const groups: Array<{ reason: 'hash' | 'meta'; items: InspectedBook[]; detail: string }> = [];

  // (1) Mismo binario: SHA-256 del archivo.
  const byHash = new Map<string, InspectedBook[]>();
  for (const item of candidates) {
    const hash = item.book.checksum || item.hash;
    if (!hash) continue;
    const list = byHash.get(hash) ?? [];
    list.push(item);
    byHash.set(hash, list);
  }
  for (const [hash, list] of byHash) {
    if (list.length < 2) continue;
    list.sort(keepRank);
    for (const item of list) assigned.add(item.book.id);
    groups.push({
      reason: 'hash',
      items: list,
      detail: `Mismo archivo (SHA-256 ${hash.slice(0, 12)}…)`,
    });
  }

  // (2) Misma edición: título + autoría + formato normalizados y tamaño parecido.
  const byMeta = new Map<string, InspectedBook[]>();
  for (const item of candidates) {
    if (assigned.has(item.book.id)) continue;
    const title = normalizeKey(item.book.title ?? '');
    if (!title) continue;
    const key = `${title}|${authorKey(item.book, authorsById)}|${item.book.format}`;
    const list = byMeta.get(key) ?? [];
    list.push(item);
    byMeta.set(key, list);
  }
  for (const list of byMeta.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => (b.book.fileSize ?? 0) - (a.book.fileSize ?? 0));
    let cluster: InspectedBook[] = [];
    const flush = () => {
      if (cluster.length >= 2) {
        cluster.sort(keepRank);
        for (const item of cluster) assigned.add(item.book.id);
        groups.push({
          reason: 'meta',
          items: cluster,
          detail: 'Mismo título, autoría, formato y tamaño parecido',
        });
      }
      cluster = [];
    };
    for (const item of sorted) {
      if (cluster.length === 0) {
        cluster.push(item);
        continue;
      }
      const previous = cluster[cluster.length - 1];
      if (sizesAreSimilar(previous.book.fileSize ?? 0, item.book.fileSize ?? 0)) {
        cluster.push(item);
      } else {
        flush();
        cluster.push(item);
      }
    }
    flush();
  }

  return groups;
}

// --------------------------------------------------------------- análisis ---

export function isReviewableBook(book: Book): boolean {
  return !book.isDemo && !book.id.startsWith(DEMO_ID_PREFIX);
}

export async function analyzeLibrary(options: AnalyzeLibraryOptions): Promise<ReviewReport> {
  const { books, authorsById, onProgress } = options;
  const readFile = options.readFile ?? readStoredFile;
  const realBooks = books.filter(isReviewableBook);
  const excludedDemo = books.length - realBooks.length;
  const inspected: InspectedBook[] = [];
  let done = 0;

  for (const book of realBooks) {
    onProgress?.({ done, total: realBooks.length, label: book.title });
    let inspection: Inspection;
    let bytes: Uint8Array | undefined;
    if (!book.fileRef) {
      inspection = damaged('Falta el archivo binario', 'El libro no tiene ningún archivo asociado en el dispositivo.');
    } else {
      bytes = await readFile(book);
      if (!bytes) {
        inspection = damaged(
          'Falta el archivo binario',
          `No se encontró «${book.fileName ?? book.title}» en el almacenamiento local.`,
        );
      } else if (bytes.byteLength === 0) {
        inspection = empty('Archivo vacío (0 bytes)', 'El archivo no contiene ningún dato.');
      } else {
        try {
          inspection = await inspectContent(book, bytes);
        } catch (error) {
          inspection = damaged('No se pudo revisar el archivo', error instanceof Error ? error.message : 'Error desconocido.');
        }
      }
    }
    let hash: string | undefined;
    if (bytes && bytes.byteLength > 0 && !book.checksum) {
      try {
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        hash = await sha256Hex(buffer);
      } catch {
        hash = undefined;
      }
    }
    inspected.push({ book, bytes, inspection, hash });
    done += 1;
    onProgress?.({ done, total: realBooks.length, label: book.title });
  }

  const groups: ReviewGroup[] = [];

  // Duplicados (solo entre libros que no están vacíos ni deteriorados).
  const healthy = inspected.filter((item) => item.inspection.kind === 'ok');
  const duplicates = duplicateGroups(healthy, authorsById);
  const inDuplicates = new Set<string>();
  duplicates.forEach((group, index) => {
    const keep = group.items[0];
    for (const item of group.items) inDuplicates.add(item.book.id);
    groups.push({
      id: `duplicate-${index + 1}`,
      kind: 'duplicate',
      title: `«${keep.book.title}» · ${group.items.length} copias`,
      description:
        group.reason === 'hash'
          ? 'Archivos idénticos byte a byte. Se recomienda conservar una copia y borrar las demás.'
          : 'Misma edición (título, autoría, formato y tamaño parecido). Se recomienda conservar una copia y borrar las demás.',
      items: group.items.map((item) => ({
        bookId: item.book.id,
        title: item.book.title,
        author: authorNames(item.book, authorsById),
        format: item.book.format,
        fileSize: item.book.fileSize ?? 0,
        hasCover: Boolean(item.book.coverRef),
        reason: item.book.id === keep.book.id ? 'Recomendado para conservar' : group.detail,
        detail:
          item.book.id === keep.book.id
            ? `Copia recomendada para conservar (${formatSize(item.book.fileSize ?? 0)}${item.book.coverRef ? ', con portada' : ''}).`
            : `Duplicado de «${keep.book.title}» (${formatSize(keep.book.fileSize ?? 0)}).`,
        checked: item.book.id !== keep.book.id,
        recommendedKeep: item.book.id === keep.book.id,
      })),
    });
  });

  // Deteriorados.
  const damagedItems: ReviewItem[] = [];
  for (const item of inspected) {
    if (item.inspection.kind !== 'damaged') continue;
    damagedItems.push({
      bookId: item.book.id,
      title: item.book.title,
      author: authorNames(item.book, authorsById),
      format: item.book.format,
      fileSize: item.book.fileSize ?? 0,
      hasCover: Boolean(item.book.coverRef),
      reason: item.inspection.reason,
      detail: item.inspection.detail,
      checked: true,
      recommendedKeep: false,
    });
  }
  if (damagedItems.length > 0) {
    groups.push({
      id: 'damaged',
      kind: 'damaged',
      title: 'Archivos deteriorados',
      description: 'No se pueden abrir o están incompletos. Se marcan para borrar; puedes desmarcar los que quieras conservar.',
      items: damagedItems,
    });
  }

  // Vacíos.
  const emptyItems: ReviewItem[] = [];
  for (const item of inspected) {
    if (item.inspection.kind !== 'empty') continue;
    emptyItems.push({
      bookId: item.book.id,
      title: item.book.title,
      author: authorNames(item.book, authorsById),
      format: item.book.format,
      fileSize: item.book.fileSize ?? 0,
      hasCover: Boolean(item.book.coverRef),
      reason: item.inspection.reason,
      detail: item.inspection.detail,
      checked: true,
      recommendedKeep: false,
    });
  }
  if (emptyItems.length > 0) {
    groups.push({
      id: 'empty',
      kind: 'empty',
      title: 'Archivos vacíos',
      description: 'Archivos de 0 bytes o sin contenido legible. Se marcan para borrar; puedes desmarcar los que quieras conservar.',
      items: emptyItems,
    });
  }

  // Tamaño sospechoso (< 5 KB): solo aviso, sin marcar.
  const smallItems: ReviewItem[] = [];
  for (const item of inspected) {
    if (item.inspection.kind !== 'ok') continue;
    if (inDuplicates.has(item.book.id)) continue;
    const size = item.book.fileSize ?? item.bytes?.byteLength ?? 0;
    if (size <= 0 || size >= SMALL_FILE_BYTES) continue;
    smallItems.push({
      bookId: item.book.id,
      title: item.book.title,
      author: authorNames(item.book, authorsById),
      format: item.book.format,
      fileSize: size,
      hasCover: Boolean(item.book.coverRef),
      reason: `Archivo muy pequeño (${formatSize(size)})`,
      detail: 'Menos de 5 KB para un libro. Puede ser normal en textos muy cortos; revísalo antes de borrarlo.',
      checked: false,
      recommendedKeep: false,
    });
  }
  if (smallItems.length > 0) {
    groups.push({
      id: 'small',
      kind: 'small',
      title: 'Archivos muy pequeños (aviso)',
      description: 'Pesan menos de 5 KB. No tienen por qué estar mal: solo es un aviso para que los revises.',
      items: smallItems,
    });
  }

  const allItems = groups.flatMap((group) => group.items);
  const checkedItems = allItems.filter((item) => item.checked);

  return {
    groups,
    analyzed: realBooks.length,
    excludedDemo,
    totalItems: allItems.length,
    checkedCount: checkedItems.length,
    checkedBytes: checkedItems.reduce((sum, item) => sum + item.fileSize, 0),
    generatedAt: new Date().toISOString(),
  };
}

function authorNames(book: Book, authorsById?: Record<string, Author>): string {
  const names = (book.authorIds ?? []).map((id) => authorsById?.[id]?.name).filter((name): name is string => Boolean(name));
  if (names.length === 0) return 'Sin autoría';
  return names.join(', ');
}

export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatMegabytes(bytes: number): string {
  const safe = Math.max(0, bytes);
  if (safe === 0) return '0 MB';
  const megabytes = safe / (1024 * 1024);
  if (megabytes < 0.01) return '< 0.01 MB';
  return `${megabytes.toFixed(2)} MB`;
}

// ---------------------------------------------------------------- borrado ---

export interface DeleteBooksOptions {
  onProgress?: (progress: ReviewProgress) => void;
  /** Descartar trabajos de traducción activos antes de borrar (por defecto sí). */
  discardJobs?: boolean;
}

export interface DeleteBooksResult {
  deletedIds: string[];
  failed: Array<{ bookId: string; message: string }>;
  freedBytes: number;
  removedCovers: number;
}

async function storedSizeOf(fileRef?: string): Promise<number> {
  if (!fileRef) return 0;
  try {
    const file = await filesRepository.get(fileRef);
    return file?.size ?? 0;
  } catch {
    return 0;
  }
}

function coverHashesOf(book: Book): string[] {
  const hashes: string[] = [];
  if (book.coverHash) hashes.push(book.coverHash);
  const ref = book.coverRef;
  if (ref && isCoverFileRef(ref)) hashes.push(ref.slice('coverfile:'.length));
  return hashes;
}

/**
 * Borra los libros indicados con el servicio de borrado existente (que ya
 * quita archivo, progreso, anotaciones, traducciones, metadatos, series…) y
 * elimina las portadas de `coverFiles` que quedan huérfanas.
 */
export async function deleteBooks(bookIds: string[], options: DeleteBooksOptions = {}): Promise<DeleteBooksResult> {
  const { onProgress, discardJobs = true } = options;
  const uniqueIds = [...new Set(bookIds)];
  const allBooks = await booksRepository.getAll();
  const byId = new Map(allBooks.map((book) => [book.id, book]));
  const targetIds = uniqueIds.filter((id) => byId.has(id));
  const remaining = allBooks.filter((book) => !targetIds.includes(book.id));
  const jobs = discardJobs ? await translationsRepository.getAll() : [];
  const result: DeleteBooksResult = { deletedIds: [], failed: [], freedBytes: 0, removedCovers: 0 };

  const coverCandidates = new Set<string>();
  for (const id of targetIds) {
    for (const hash of coverHashesOf(byId.get(id)!)) coverCandidates.add(hash);
  }

  let done = 0;
  for (const id of targetIds) {
    const book = byId.get(id)!;
    onProgress?.({ done, total: targetIds.length, label: book.title });
    try {
      let size = await storedSizeOf(book.fileRef);
      if (size === 0) size = book.fileSize ?? 0;
      if (book.metadata?.convertedFileRef && book.metadata.convertedFileRef !== book.fileRef) {
        size += await storedSizeOf(book.metadata.convertedFileRef);
      }
      if (discardJobs) {
        for (const job of jobsForBook(jobs, id)) {
          if (job.status !== 'completed') {
            try {
              await translationQueue.discardJob(job.id);
            } catch {
              // Si la cola no está inicializada, el borrado de datos sigue.
            }
          }
        }
      }
      await libraryService.removeBook(id);
      result.deletedIds.push(id);
      result.freedBytes += size;
    } catch (error) {
      result.failed.push({ bookId: id, message: error instanceof Error ? error.message : 'No se pudo borrar el libro.' });
    }
    done += 1;
    onProgress?.({ done, total: targetIds.length, label: book.title });
  }

  // Portadas huérfanas: solo se borran las que usaban los libros eliminados y
  // ya no usa ningún libro que queda en la biblioteca.
  if (coverCandidates.size > 0) {
    const stillUsed = new Set<string>();
    for (const book of remaining) {
      for (const hash of coverHashesOf(book)) stillUsed.add(hash);
    }
    for (const hash of coverCandidates) {
      if (stillUsed.has(hash)) continue;
      try {
        const cover: CoverFile | undefined = await coverFilesRepository.get(hash);
        if (!cover) continue;
        await coverFilesRepository.remove(hash);
        result.removedCovers += 1;
        result.freedBytes += cover.size ?? 0;
      } catch {
        // La portada no se pudo borrar; no invalida el borrado de los libros.
      }
    }
  }

  if (discardJobs) {
    try {
      await translationQueue.syncJobs();
    } catch {
      // La cola se sincroniza sola al arrancar.
    }
  }

  return result;
}
