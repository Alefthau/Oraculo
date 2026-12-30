/**
 * Editor de EPUB de Pliego (Herramientas).
 *
 * Abre el EPUB real de un libro con JSZip, expone sus capítulos (según el
 * spine y el índice) como HTML editable y, al guardar, reconstruye el archivo
 * sustituyendo solo los XHTML modificados, añadiendo las imágenes nuevas al
 * manifiesto OPF y validando el resultado antes de devolverlo. El archivo
 * original nunca se toca: la versión editada se guarda como un libro nuevo
 * con `editedFromId` apuntando al original.
 */
import JSZip from 'jszip';
import type { Book, BookFile } from '@/models';
import { LOCAL_SOURCE_ID } from '@/services/library/libraryService';
import { sha256Hex } from '@/services/import/epubImporter';
import { booksRepository, filesRepository } from '@/storage/repositories';
import { newId } from '@/utils/id';

const EPUB_MIME = 'application/epub+zip';
const XHTML_MIME = 'application/xhtml+xml';

/** Error del editor de EPUB con un mensaje listo para mostrar. */
export class EpubEditError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EpubEditError';
  }
}

// --------------------------------------------------------------- rutas ZIP ---

export function normalizeZipPath(path: string): string {
  const out: string[] = [];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out.join('/');
}

export function dirnameOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index >= 0 ? path.slice(0, index) : '';
}

export function basenameOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index >= 0 ? path.slice(index + 1) : path;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Resuelve un href relativo a `baseDir` dentro del ZIP (sin huella ni consulta). */
export function resolveZipHref(baseDir: string, href: string): string {
  const clean = safeDecode(href.split('#')[0].split('?')[0].trim());
  if (!clean) return '';
  if (clean.startsWith('/')) return normalizeZipPath(clean);
  return normalizeZipPath(baseDir ? `${baseDir}/${clean}` : clean);
}

/** Ruta relativa de `targetPath` desde `fromDir` (para hrefs y src). */
export function relativeZipPath(fromDir: string, targetPath: string): string {
  const from = fromDir ? fromDir.split('/') : [];
  const to = targetPath.split('/');
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common += 1;
  const up = from.length - common;
  const parts = [...Array.from({ length: up }, () => '..'), ...to.slice(common)];
  return parts.join('/');
}

// ------------------------------------------------------------ XML y XHTML ---

function parseXml(text: string, label: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0 || !doc.documentElement) {
    throw new EpubEditError(`${label} no es XML válido.`);
  }
  return doc;
}

function parseXhtmlOrNull(text: string): Document | null {
  try {
    const doc = new DOMParser().parseFromString(text, 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length > 0) return null;
    if (!doc.documentElement || doc.documentElement.localName !== 'html') return null;
    return doc;
  } catch {
    return null;
  }
}

function escapeXml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseHtmlDocument(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

/** Extrae el HTML interior del <body> de un XHTML o HTML. */
export function extractBodyHtml(xhtml: string): string {
  const match = xhtml.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i);
  if (match) return match[1].trim();
  try {
    const doc = parseHtmlDocument(xhtml);
    return doc.body ? doc.body.innerHTML.trim() : '';
  } catch {
    return '';
  }
}

const FORBIDDEN_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'link',
  'meta',
  'base',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'noscript',
  'template',
  'canvas',
  'video',
  'audio',
  'source',
  'track',
  'svg',
  'math',
  'frame',
  'frameset',
]);

const XML_NAME = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;

/**
 * Limpia el HTML editable: elimina etiquetas peligrosas (scripts, estilos,
 * formularios…), atributos de evento, URL `javascript:` y atributos que no
 * pueden serializarse como XML. Conserva clases, estilos, enlaces e imágenes.
 */
export function sanitizeBodyHtml(html: string): string {
  const doc = parseHtmlDocument(`<!DOCTYPE html><html><head></head><body>${html}</body></html>`);
  const body = doc.body;
  if (!body) return '';
  const elements = Array.from(body.querySelectorAll('*'));
  for (const element of elements) {
    if (!element.isConnected) continue;
    const tag = element.tagName.toLowerCase();
    if (FORBIDDEN_TAGS.has(tag)) {
      element.remove();
      continue;
    }
    for (const attr of Array.from(element.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || !XML_NAME.test(attr.name)) {
        element.removeAttribute(attr.name);
        continue;
      }
      if (name === 'contenteditable' || name === 'spellcheck' || name === 'draggable' || name === 'data-pliego-src') {
        element.removeAttribute(attr.name);
        continue;
      }
      if (name.startsWith('data-')) {
        element.removeAttribute(attr.name);
        continue;
      }
      const value = attr.value.trim();
      if ((name === 'href' || name === 'src' || name === 'xlink:href') && /^\s*(javascript|vbscript|data:text\/html)/i.test(value)) {
        element.removeAttribute(attr.name);
      }
    }
    if (tag === 'img' && !element.getAttribute('src')) element.remove();
  }
  return body.innerHTML;
}

/**
 * Antes de editar: cambia el `src` de las imágenes del capítulo por un object
 * URL local (para verlas dentro del editor) guardando el `src` real en
 * `data-pliego-src`. Las imágenes nuevas ya traen su ruta final en ese atributo.
 */
export function prepareChapterHtmlForEditing(
  bodyHtml: string,
  chapterPath: string,
  imageUrls: Record<string, string>,
): string {
  const doc = parseHtmlDocument(`<!DOCTYPE html><html><body>${bodyHtml}</body></html>`);
  const chapterDir = dirnameOf(chapterPath);
  for (const img of Array.from(doc.querySelectorAll('img'))) {
    const src = img.getAttribute('src') ?? '';
    if (!src || /^(data:|blob:|https?:|mailto:|\/\/)/i.test(src)) continue;
    const zipPath = resolveZipHref(chapterDir, src);
    const url = imageUrls[zipPath];
    if (url) {
      img.setAttribute('data-pliego-src', src);
      img.setAttribute('src', url);
    }
  }
  return doc.body ? doc.body.innerHTML : bodyHtml;
}

/** Antes de guardar: devuelve a cada imagen su `src` real dentro del EPUB. */
export function restoreChapterHtmlForSaving(html: string): string {
  const doc = parseHtmlDocument(`<!DOCTYPE html><html><body>${html}</body></html>`);
  for (const img of Array.from(doc.querySelectorAll('img[data-pliego-src]'))) {
    const real = img.getAttribute('data-pliego-src');
    if (real) img.setAttribute('src', real);
    img.removeAttribute('data-pliego-src');
  }
  return doc.body ? doc.body.innerHTML : html;
}

/**
 * Construye el XHTML del capítulo con el cuerpo editado. Si el capítulo
 * original era XHTML válido, conserva su <head> y atributos de <body> y
 * sustituye solo el contenido; si no (HTML suelto o XML inválido), genera un
 * XHTML 5 limpio con los espacios de nombres correctos y UTF-8.
 */
export function buildChapterXhtml(
  originalText: string,
  bodyHtml: string,
  options: { title?: string; language?: string } = {},
): string {
  const sanitized = sanitizeBodyHtml(restoreChapterHtmlForSaving(bodyHtml));
  const language = options.language || 'es';
  const title = options.title || 'Capítulo';
  const originalDoc = parseXhtmlOrNull(originalText);
  if (originalDoc) {
    const html = originalDoc.documentElement;
    if (!html.getAttribute('xmlns')) html.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    if (!html.getAttribute('xmlns:epub')) html.setAttribute('xmlns:epub', 'http://www.idpf.org/2007/ops');
    const body = originalDoc.getElementsByTagName('body')[0];
    if (!body) throw new EpubEditError('El capítulo no tiene un cuerpo editable.');
    const fragment = parseHtmlDocument(`<!DOCTYPE html><html><body>${sanitized}</body></html>`);
    while (body.firstChild) body.removeChild(body.firstChild);
    for (const node of Array.from(fragment.body.childNodes)) {
      body.appendChild(originalDoc.importNode(node, true));
    }
    let out = new XMLSerializer().serializeToString(originalDoc);
    out = out.replace(/^<\?xml[^>]*\?>\s*/i, '').replace(/<!DOCTYPE[^>]*>\s*/i, '');
    const result = `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n${out}`;
    assertXhtml(result);
    return result;
  }

  // Respaldo: XHTML 5 nuevo, conservando hojas de estilo y título del original.
  const sourceDoc = parseHtmlDocument(originalText);
  const headParts: string[] = ['<meta charset="utf-8"/>', `<title>${escapeXml(title)}</title>`];
  for (const link of Array.from(sourceDoc.querySelectorAll('head link'))) {
    const rel = (link.getAttribute('rel') ?? '').toLowerCase();
    const href = link.getAttribute('href');
    if (rel === 'stylesheet' && href) {
      headParts.push(`<link rel="stylesheet" type="text/css" href="${escapeXml(href)}"/>`);
    }
  }
  for (const style of Array.from(sourceDoc.querySelectorAll('head style'))) {
    const text = (style.textContent ?? '').replace(/]]>/g, ']]&gt;');
    if (text.trim()) headParts.push(`<style type="text/css">${text}</style>`);
  }
  const bodyElement = sourceDoc.body;
  const bodyAttrs: string[] = [];
  const bodyClass = bodyElement?.getAttribute('class');
  if (bodyClass) bodyAttrs.push(`class="${escapeXml(bodyClass)}"`);
  const bodyId = bodyElement?.getAttribute('id');
  if (bodyId) bodyAttrs.push(`id="${escapeXml(bodyId)}"`);
  const template = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(language)}" lang="${escapeXml(language)}">
<head>
${headParts.join('\n')}
</head>
<body${bodyAttrs.length ? ` ${bodyAttrs.join(' ')}` : ''}>
</body>
</html>
`;
  const doc = parseXhtmlOrNull(template);
  if (!doc) throw new EpubEditError('No se pudo preparar el XHTML del capítulo.');
  const body = doc.getElementsByTagName('body')[0];
  const fragment = parseHtmlDocument(`<!DOCTYPE html><html><body>${sanitized}</body></html>`);
  for (const node of Array.from(fragment.body.childNodes)) {
    body.appendChild(doc.importNode(node, true));
  }
  let out = new XMLSerializer().serializeToString(doc);
  out = out.replace(/^<\?xml[^>]*\?>\s*/i, '');
  const result = `<?xml version="1.0" encoding="utf-8"?>\n${out}`;
  assertXhtml(result);
  return result;
}

function assertXhtml(text: string): void {
  const doc = new DOMParser().parseFromString(text, 'application/xhtml+xml');
  if (doc.getElementsByTagName('parsererror').length > 0 || !doc.documentElement) {
    throw new EpubEditError('El capítulo editado no ha quedado como XHTML válido.');
  }
}

// ------------------------------------------------------- lectura del EPUB ---

interface ManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties: string;
  path: string;
}

interface ParsedOpf {
  opfPath: string;
  opfDir: string;
  title: string;
  language: string;
  manifest: ManifestItem[];
  manifestById: Map<string, ManifestItem>;
  spine: string[];
  doc: Document;
}

function findZipEntry(zip: JSZip, path: string): JSZip.JSZipObject | null {
  const direct = zip.file(path);
  if (direct) return direct;
  const lower = path.toLowerCase();
  for (const key of Object.keys(zip.files)) {
    if (key.toLowerCase() === lower && !zip.files[key].dir) return zip.files[key];
  }
  return null;
}

function zipHas(zip: JSZip, path: string): boolean {
  return Boolean(findZipEntry(zip, path));
}

async function readZipText(zip: JSZip, path: string): Promise<string | null> {
  const entry = findZipEntry(zip, path);
  if (!entry) return null;
  return entry.async('string');
}

async function readOpf(zip: JSZip): Promise<ParsedOpf> {
  const containerText = await readZipText(zip, 'META-INF/container.xml');
  if (!containerText) throw new EpubEditError('El EPUB no tiene META-INF/container.xml.');
  const container = parseXml(containerText, 'El contenedor del EPUB');
  const rootfile = container.getElementsByTagName('rootfile')[0];
  const opfPath = normalizeZipPath(rootfile?.getAttribute('full-path') ?? '');
  if (!opfPath) throw new EpubEditError('El contenedor del EPUB no indica el archivo OPF.');
  const opfText = await readZipText(zip, opfPath);
  if (!opfText) throw new EpubEditError('No se encuentra el archivo OPF dentro del EPUB.');
  const doc = parseXml(opfText, 'El OPF del EPUB');
  const opfDir = dirnameOf(opfPath);
  const title = doc.getElementsByTagName('dc:title')[0]?.textContent?.trim() || '';
  const language = doc.getElementsByTagName('dc:language')[0]?.textContent?.trim() || 'es';
  const manifest: ManifestItem[] = [];
  const manifestById = new Map<string, ManifestItem>();
  for (const item of Array.from(doc.getElementsByTagName('item'))) {
    const id = item.getAttribute('id') ?? '';
    const href = item.getAttribute('href') ?? '';
    if (!id || !href) continue;
    const parsed: ManifestItem = {
      id,
      href,
      mediaType: item.getAttribute('media-type') ?? '',
      properties: item.getAttribute('properties') ?? '',
      path: resolveZipHref(opfDir, href),
    };
    manifest.push(parsed);
    manifestById.set(id, parsed);
  }
  const spineEl = doc.getElementsByTagName('spine')[0];
  const spine: string[] = [];
  if (spineEl) {
    for (const itemref of Array.from(spineEl.getElementsByTagName('itemref'))) {
      const idref = itemref.getAttribute('idref');
      if (idref) spine.push(idref);
    }
  }
  return { opfPath, opfDir, title, language, manifest, manifestById, spine, doc };
}

async function readTocTitles(zip: JSZip, opf: ParsedOpf): Promise<Record<string, string>> {
  const titles: Record<string, string> = {};
  const nav = opf.manifest.find((item) => item.properties.split(/\s+/).includes('nav'));
  if (nav) {
    const text = await readZipText(zip, nav.path);
    if (text) {
      const doc = parseXhtmlOrNull(text) ?? parseHtmlDocument(text);
      const navDir = dirnameOf(nav.path);
      for (const anchor of Array.from(doc.getElementsByTagName('a'))) {
        const href = anchor.getAttribute('href');
        const label = (anchor.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (!href || !label) continue;
        const path = resolveZipHref(navDir, href);
        if (path && !titles[path]) titles[path] = label;
      }
    }
  }
  if (Object.keys(titles).length === 0) {
    const ncx = opf.manifest.find(
      (item) => item.mediaType === 'application/x-dtbncx+xml' || item.href.toLowerCase().endsWith('.ncx'),
    );
    if (ncx) {
      const text = await readZipText(zip, ncx.path);
      if (text) {
        try {
          const doc = parseXml(text, 'El índice NCX');
          const ncxDir = dirnameOf(ncx.path);
          for (const point of Array.from(doc.getElementsByTagName('navPoint'))) {
            const label = (point.getElementsByTagName('text')[0]?.textContent ?? '').replace(/\s+/g, ' ').trim();
            const src = point.getElementsByTagName('content')[0]?.getAttribute('src') ?? '';
            const path = resolveZipHref(ncxDir, src);
            if (label && path && !titles[path]) titles[path] = label;
          }
        } catch {
          // Un NCX dañado no impide editar: los capítulos usan su título o su número.
        }
      }
    }
  }
  return titles;
}

function headingFromHtml(bodyHtml: string): string {
  const match = bodyHtml.match(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]\s*>/i);
  if (!match) return '';
  const text = parseHtmlDocument(`<body>${match[1]}</body>`).body?.textContent ?? '';
  return text.replace(/\s+/g, ' ').trim();
}

export interface EditableChapter {
  /** id del item en el manifiesto OPF. */
  id: string;
  /** href tal como aparece en el manifiesto (relativo al OPF). */
  href: string;
  /** Ruta del archivo dentro del ZIP. */
  path: string;
  title: string;
  mediaType: string;
  /** Texto XHTML original completo. */
  raw: string;
  /** Contenido interior de <body> tal como se editaba antes de tocar nada. */
  bodyHtml: string;
}

export interface EditableEpubImage {
  path: string;
  mediaType: string;
  data: Uint8Array;
}

export interface EditableEpub {
  opfPath: string;
  opfDir: string;
  title: string;
  language: string;
  chapters: EditableChapter[];
  /** Rutas de todas las imágenes del ZIP. */
  imagePaths: string[];
  /** Bytes de las imágenes, para previsualizarlas en el editor sin red. */
  images: EditableEpubImage[];
}

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp'];

function imageMediaTypeForPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'application/octet-stream';
}

/** Abre un EPUB y devuelve su estructura editable. Lanza EpubEditError si no se puede. */
export async function openEditableEpub(
  source: Uint8Array | ArrayBuffer,
  fallbackTitle = 'Sin título',
): Promise<EditableEpub> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(source);
  } catch (error) {
    throw new EpubEditError('No se pudo abrir el EPUB: el archivo no es un ZIP válido.', { cause: error });
  }
  const opf = await readOpf(zip);
  const tocTitles = await readTocTitles(zip, opf);
  const chapters: EditableChapter[] = [];
  for (let index = 0; index < opf.spine.length; index += 1) {
    const item = opf.manifestById.get(opf.spine[index]);
    if (!item) continue;
    const isXhtml =
      item.mediaType === XHTML_MIME ||
      item.mediaType === 'text/html' ||
      /\.x?html?$/i.test(item.path);
    if (!isXhtml) continue;
    const raw = await readZipText(zip, item.path);
    if (raw == null) {
      throw new EpubEditError(`Falta el capítulo «${item.href}» dentro del EPUB.`);
    }
    const bodyHtml = extractBodyHtml(raw);
    const heading = headingFromHtml(bodyHtml);
    const isCover = /cover|portada/i.test(item.id) || /cover|portada/i.test(item.href) || /epub:type\s*=\s*["']cover["']/.test(raw);
    const title = tocTitles[item.path] || heading || (isCover ? 'Portada' : `Capítulo ${index + 1}`);
    chapters.push({
      id: item.id,
      href: item.href,
      path: item.path,
      title,
      mediaType: item.mediaType || XHTML_MIME,
      raw,
      bodyHtml,
    });
  }
  if (chapters.length === 0) {
    throw new EpubEditError('El EPUB no tiene capítulos XHTML en el spine que se puedan editar.');
  }
  const imagePaths = Object.keys(zip.files).filter((path) => {
    if (zip.files[path].dir || path.startsWith('META-INF/')) return false;
    const lower = path.toLowerCase();
    return IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
  });
  const images: EditableEpubImage[] = [];
  for (const path of imagePaths) {
    try {
      const entry = zip.file(path);
      if (!entry) continue;
      const data = await entry.async('uint8array');
      images.push({ path, mediaType: imageMediaTypeForPath(path), data });
    } catch {
      // Una imagen ilegible no impide editar los capítulos.
    }
  }
  return {
    opfPath: opf.opfPath,
    opfDir: opf.opfDir,
    title: opf.title || fallbackTitle,
    language: opf.language || 'es',
    chapters,
    imagePaths,
    images,
  };
}

// ------------------------------------------------------------- imágenes ---

export const ALLOWED_IMAGE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

/** Extensión y tipo MIME admitidos para insertar una imagen en un capítulo. */
export function imageTypeForFile(file: { name: string; type?: string }): { extension: string; mediaType: string } | null {
  const type = (file.type ?? '').toLowerCase();
  if (ALLOWED_IMAGE_TYPES[type]) {
    const extension = ALLOWED_IMAGE_TYPES[type];
    return { extension, mediaType: type === 'image/jpg' ? 'image/jpeg' : type };
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.png')) return { extension: 'png', mediaType: 'image/png' };
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return { extension: 'jpg', mediaType: 'image/jpeg' };
  if (lower.endsWith('.gif')) return { extension: 'gif', mediaType: 'image/gif' };
  if (lower.endsWith('.webp')) return { extension: 'webp', mediaType: 'image/webp' };
  if (lower.endsWith('.svg')) return { extension: 'svg', mediaType: 'image/svg+xml' };
  return null;
}

/** Carpeta de imágenes del EPUB (la que ya usa, o `images` junto al OPF). */
export function imagesDirectoryFor(epub: Pick<EditableEpub, 'opfDir' | 'imagePaths'>): string {
  const first = epub.imagePaths[0];
  if (first) {
    const dir = dirnameOf(first);
    if (dir) return dir;
  }
  return epub.opfDir ? `${epub.opfDir}/images` : 'images';
}

/** Reserva una ruta única dentro del ZIP para una imagen nueva. */
export function planImagePath(
  directory: string,
  originalName: string,
  extension: string,
  existingPaths: Iterable<string>,
): string {
  const taken = new Set(existingPaths);
  const base = originalName
    .replace(/\.[^.]+$/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'imagen';
  let candidate = `${directory}/pliego-${base}.${extension}`;
  let counter = 2;
  while (taken.has(candidate)) {
    candidate = `${directory}/pliego-${base}-${counter}.${extension}`;
    counter += 1;
  }
  return candidate;
}

// ------------------------------------------------------- reconstrucción ---

export interface EditedChapterInput {
  path: string;
  bodyHtml: string;
}

export interface NewImageInput {
  /** Ruta dentro del ZIP (por ejemplo OEBPS/images/pliego-foto.png). */
  path: string;
  mediaType: string;
  data: Uint8Array;
}

export interface RebuildEpubInput {
  original: Uint8Array | ArrayBuffer;
  editedChapters: EditedChapterInput[];
  newImages?: NewImageInput[];
  /** Título nuevo para dc:title (si se cambia). */
  title?: string;
  language?: string;
  modified?: string;
}

export interface RebuildEpubResult {
  data: Uint8Array;
  changedChapters: number;
  addedImages: number;
  opfPath: string;
}

function uniqueId(base: string, taken: Set<string>): string {
  let id = base;
  let counter = 2;
  while (taken.has(id)) {
    id = `${base}-${counter}`;
    counter += 1;
  }
  taken.add(id);
  return id;
}

/**
 * Reconstruye el EPUB: sustituye solo los capítulos editados, añade las
 * imágenes nuevas, actualiza el manifiesto OPF (id único, media-type y
 * `properties="svg"` solo para SVG), cambia el título si se indica y valida
 * el resultado completo. Lanza EpubEditError si la validación falla.
 */
export async function rebuildEditedEpub(input: RebuildEpubInput): Promise<RebuildEpubResult> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(input.original);
  } catch (error) {
    throw new EpubEditError('No se pudo abrir el EPUB original.', { cause: error });
  }
  const opf = await readOpf(zip);
  const takenIds = new Set(opf.manifest.map((item) => item.id));
  const takenPaths = new Set(Object.keys(zip.files));
  let changedChapters = 0;

  for (const edit of input.editedChapters) {
    const path = normalizeZipPath(edit.path);
    const originalText = await readZipText(zip, path);
    if (originalText == null) {
      throw new EpubEditError(`No se encontró el capítulo «${edit.path}» en el EPUB.`);
    }
    const manifestItem = opf.manifest.find((item) => item.path === path);
    const xhtml = buildChapterXhtml(originalText, edit.bodyHtml, {
      title: manifestItem?.href,
      language: input.language || opf.language,
    });
    zip.file(path, xhtml);
    changedChapters += 1;
  }

  let addedImages = 0;
  const manifestEl = opf.doc.getElementsByTagName('manifest')[0];
  if (!manifestEl) throw new EpubEditError('El OPF del EPUB no tiene manifiesto.');
  const OPF_NS = 'http://www.idpf.org/2007/opf';

  for (const image of input.newImages ?? []) {
    const path = normalizeZipPath(image.path);
    if (!path) continue;
    zip.file(path, image.data, { binary: true });
    takenPaths.add(path);
    const existing = opf.manifest.find((item) => item.path === path);
    if (existing) continue;
    const href = relativeZipPath(opf.opfDir, path);
    const id = uniqueId(`pliego-img-${addedImages + 1}`, takenIds);
    const item = opf.doc.createElementNS(OPF_NS, 'item');
    item.setAttribute('id', id);
    item.setAttribute('href', href);
    item.setAttribute('media-type', image.mediaType || 'image/png');
    if ((image.mediaType || '').toLowerCase() === 'image/svg+xml') {
      item.setAttribute('properties', 'svg');
    }
    manifestEl.appendChild(item);
    addedImages += 1;
  }

  if (input.title && input.title.trim()) {
    const titleEl = opf.doc.getElementsByTagName('dc:title')[0];
    if (titleEl) titleEl.textContent = input.title.trim();
  }
  const modified = (input.modified || new Date().toISOString()).replace(/\.\d+Z$/, 'Z');
  for (const meta of Array.from(opf.doc.getElementsByTagName('meta'))) {
    if (meta.getAttribute('property') === 'dcterms:modified') meta.textContent = modified;
  }

  let opfXml = new XMLSerializer().serializeToString(opf.doc);
  opfXml = opfXml.replace(/^<\?xml[^>]*\?>\s*/i, '');
  zip.file(opf.opfPath, `<?xml version="1.0" encoding="utf-8"?>\n${opfXml}`);

  const data = await zip.generateAsync({
    type: 'uint8array',
    mimeType: EPUB_MIME,
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const validation = await validateEpub(data);
  if (!validation.ok) {
    throw new EpubEditError(`El EPUB resultante no es válido: ${validation.errors[0]}`);
  }
  return { data, changedChapters, addedImages, opfPath: opf.opfPath };
}

export interface EpubValidationResult {
  ok: boolean;
  errors: string[];
}

/**
 * Comprueba que el EPUB se puede releer con JSZip, que tiene contenedor y OPF
 * válidos, que todos los href del manifiesto existen en el ZIP y que todos los
 * capítulos del spine existen.
 */
export async function validateEpub(source: Uint8Array | ArrayBuffer): Promise<EpubValidationResult> {
  const errors: string[] = [];
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(source);
  } catch {
    return { ok: false, errors: ['El archivo resultante no es un ZIP legible.'] };
  }
  if (!zipHas(zip, 'mimetype')) errors.push('Falta el archivo mimetype.');
  const containerText = await readZipText(zip, 'META-INF/container.xml');
  if (!containerText) {
    return { ok: false, errors: [...errors, 'Falta META-INF/container.xml.'] };
  }
  let opfPath = '';
  try {
    const container = parseXml(containerText, 'El contenedor');
    opfPath = normalizeZipPath(container.getElementsByTagName('rootfile')[0]?.getAttribute('full-path') ?? '');
  } catch (error) {
    errors.push(error instanceof Error ? error.message : 'El contenedor no es XML válido.');
  }
  if (!opfPath || !zipHas(zip, opfPath)) {
    errors.push('El contenedor no apunta a un OPF existente.');
    return { ok: false, errors };
  }
  const opfText = await readZipText(zip, opfPath);
  if (!opfText) return { ok: false, errors: [...errors, 'No se pudo leer el OPF.'] };
  let opf: ParsedOpf;
  try {
    opf = await readOpf(zip);
  } catch (error) {
    return { ok: false, errors: [...errors, error instanceof Error ? error.message : 'El OPF no es válido.'] };
  }
  for (const item of opf.manifest) {
    if (item.mediaType === 'application/x-dtbncx+xml' || item.href.startsWith('http')) continue;
    if (!item.path || !zipHas(zip, item.path)) {
      errors.push(`Falta el recurso del manifiesto «${item.href}».`);
    }
  }
  if (opf.spine.length === 0) errors.push('El spine no tiene capítulos.');
  for (const idref of opf.spine) {
    const item = opf.manifestById.get(idref);
    if (!item) {
      errors.push(`El spine apunta a «${idref}», que no está en el manifiesto.`);
      continue;
    }
    if (!zipHas(zip, item.path)) errors.push(`Falta el capítulo del spine «${item.href}».`);
  }
  // Los documentos XHTML del spine deben poder leerse (al menos los editados).
  for (const chapter of opf.spine) {
    const item = opf.manifestById.get(chapter);
    if (!item || !/xhtml|html/i.test(item.mediaType || item.path)) continue;
    const text = await readZipText(zip, item.path);
    if (text == null) continue;
    if (parseXhtmlOrNull(text) == null) {
      // Un XHTML del spine que no es XML válido estricto se tolera si el
      // original ya venía así; solo se avisa cuando el archivo no se lee.
      if (!text.trim()) errors.push(`El capítulo «${item.href}» está vacío.`);
    }
  }
  return { ok: errors.length === 0, errors };
}

// ------------------------------------------------ guardar versión editada ---

export interface SaveEditedVersionInput {
  originalBook: Book;
  data: Uint8Array;
  /** Título nuevo (si el usuario lo cambia); si falta, se conserva el original. */
  title?: string;
}

function editedFileName(original: string | undefined, title: string): string {
  const base = (original || `${title}.epub`).replace(/\.epub$/i, '');
  return `${base} (editado).epub`;
}

/**
 * Guarda la versión editada como un libro nuevo de la biblioteca: EPUB
 * corregido, portada, metadatos y serie copiados del original, y
 * `editedFromId` apuntando al original (que no se modifica).
 */
export async function saveEditedVersion(input: SaveEditedVersionInput): Promise<Book> {
  const { originalBook, data } = input;
  const now = new Date().toISOString();
  const bytes = new Uint8Array(data.byteLength);
  bytes.set(data);
  const buffer = bytes.buffer;
  const checksum = await sha256Hex(buffer);
  const title = input.title?.trim() || originalBook.title;
  const bookId = newId('book');
  const fileId = newId('file');
  const file: BookFile = {
    id: fileId,
    bookId,
    name: editedFileName(originalBook.fileName, title),
    mimeType: EPUB_MIME,
    size: bytes.byteLength,
    blob: new Blob([buffer], { type: EPUB_MIME }),
    createdAt: now,
  };
  const book: Book = {
    id: bookId,
    title,
    subtitle: originalBook.subtitle,
    description: originalBook.description,
    language: originalBook.language,
    format: 'epub',
    isbn: originalBook.isbn,
    publisher: originalBook.publisher,
    publicationDate: originalBook.publicationDate,
    authorIds: [...originalBook.authorIds],
    translatorIds: originalBook.translatorIds ? [...originalBook.translatorIds] : undefined,
    seriesId: originalBook.seriesId,
    seriesIndex: originalBook.seriesIndex,
    genreIds: originalBook.genreIds ? [...originalBook.genreIds] : undefined,
    tagIds: [...originalBook.tagIds],
    coverRef: originalBook.coverRef,
    coverHash: originalBook.coverHash,
    coverSourceUrl: originalBook.coverSourceUrl,
    fileRef: fileId,
    fileSize: bytes.byteLength,
    checksum,
    sourceId: originalBook.sourceId ?? LOCAL_SOURCE_ID,
    originalBookId: originalBook.originalBookId,
    editedFromId: originalBook.id,
    addedAt: now,
    updatedAt: now,
    readingStatus: 'unread',
    favorite: false,
    metadata: originalBook.metadata ? { ...originalBook.metadata } : undefined,
    workId: originalBook.workId,
    editionId: originalBook.editionId,
    fileName: file.name,
    publishYear: originalBook.publishYear,
    category: originalBook.category,
  };
  let savedFile = false;
  try {
    await filesRepository.save(file);
    savedFile = true;
    await booksRepository.save(book);
  } catch (error) {
    if (savedFile) await filesRepository.remove(fileId).catch(() => undefined);
    throw new EpubEditError('No se pudo guardar la versión editada en este dispositivo.', { cause: error });
  }
  return book;
}
