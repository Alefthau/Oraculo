/**
 * Extracción y segmentación de un EPUB para traducirlo entero (Fase 12).
 *
 * Se descomprime el archivo con JSZip (sin depender del lector), se lee
 * `META-INF/container.xml` → paquete OPF → spine, y se recorren los documentos
 * XHTML **en el orden real del spine** (el mismo en el que se leen). De cada
 * documento se extraen bloques de texto: títulos, encabezados, párrafos,
 * elementos de lista, citas y notas al pie, conservando cursivas (`em`),
 * negritas (`strong`) y enlaces (`a`) mediante el serializador seguro de la
 * Fase 11. Las imágenes, tablas y demás contenido no textual se omiten (se
 * avisa de ello); nunca se corta una frase: cada bloque es una unidad textual
 * completa y el troceado en peticiones se hace después, en `plan.ts`.
 */
import JSZip from 'jszip';
import type { TranslationBlockKind } from '@/models';
import { parseLanguage } from '@/services/import/epubImporter';
import { hashTranslationSource, normalizeMarkup, serializeMarkupNode, stripMarkup } from '../translationFormat';
import { detectLanguage } from './detectLanguage';
import {
  TranslationSourceError,
  type ExtractedBlock,
  type ExtractedBook,
  type ExtractedChapter,
  type ExtractedCover,
} from './types';

const SKIP_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'svg',
  'img',
  'image',
  'video',
  'audio',
  'canvas',
  'iframe',
  'object',
  'embed',
  'nav',
  'hr',
  'head',
  'title',
  'meta',
  'link',
  'input',
  'button',
  'select',
  'textarea',
]);

const CONTAINER_TAGS = new Set([
  'div',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'body',
  'html',
  'figure',
  'figcaption',
  'aside',
  'blockquote',
  'ul',
  'ol',
  'dl',
  'dt',
  'dd',
  'pre',
  'center',
  'details',
  'summary',
]);

function attr(element: Element, name: string): string {
  const direct = element.getAttribute(name);
  if (direct != null) return direct;
  const local = name.includes(':') ? name.split(':')[1] : name;
  for (const attribute of Array.from(element.attributes)) {
    if (attribute.localName === local || attribute.name === name) return attribute.value;
  }
  return '';
}

function byLocalName(root: Document | Element, name: string): Element[] {
  const list = root.getElementsByTagNameNS ? root.getElementsByTagNameNS('*', name) : root.getElementsByTagName(name);
  return Array.from(list);
}

function parseMarkupDocument(text: string, xml: boolean): Document {
  const parser = new DOMParser();
  if (xml) {
    const doc = parser.parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length === 0) return doc;
  }
  return parser.parseFromString(text, 'text/html');
}

function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function dirOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index >= 0 ? path.slice(0, index + 1) : '';
}

/** Resuelve un href relativo a un archivo dentro del contenedor. */
export function resolveZipPath(baseFile: string, href: string): string {
  const withoutHash = href.split('#')[0];
  if (!withoutHash) return '';
  const clean = decodeSafe(withoutHash);
  if (clean.startsWith('/')) return normalizePath(clean);
  return normalizePath(dirOf(baseFile) + clean);
}

function findFile(zip: JSZip, path: string): JSZip.JSZipObject | null {
  const exact = zip.file(path);
  if (exact) return exact;
  const lower = path.toLowerCase();
  for (const name of Object.keys(zip.files)) {
    if (name.toLowerCase() === lower && !zip.files[name].dir) return zip.files[name];
  }
  return null;
}

async function readText(zip: JSZip, path: string): Promise<string | null> {
  const file = findFile(zip, path);
  if (!file) return null;
  return file.async('string');
}

async function readBytes(zip: JSZip, path: string): Promise<Uint8Array | null> {
  const file = findFile(zip, path);
  if (!file) return null;
  return file.async('uint8array');
}

function isFootnoteElement(element: Element): boolean {
  const type = attr(element, 'epub:type').toLowerCase();
  if (type.includes('footnote') || type.includes('endnote') || type.includes('rearnote')) return true;
  if (attr(element, 'role').toLowerCase() === 'doc-footnote') return true;
  const className = attr(element, 'class').toLowerCase();
  return /\b(footnote|footnotes|endnote|nota|notas)\b/.test(className);
}

/** Convierte nodos en marcado permitido (em, strong, a). */
function nodesToMarkup(nodes: Node[], skipLists = false): string {
  let result = '';
  for (const node of nodes) {
    if (skipLists && node.nodeType === 1) {
      const tag = (node as Element).tagName.toLowerCase();
      if (tag === 'ul' || tag === 'ol') continue;
    }
    result += serializeMarkupNode(node);
  }
  return result;
}

interface WalkContext {
  inFootnote: boolean;
  inQuote: boolean;
  blocks: ExtractedBlock[];
}

function pushBlock(ctx: WalkContext, kind: TranslationBlockKind, markup: string): void {
  const sourceText = normalizeMarkup(markup);
  const sourcePlain = stripMarkup(sourceText);
  if (!sourcePlain) return;
  // Separadores sin letras ni cifras (por ejemplo «* * *»): no se traducen.
  if (!/[A-Za-zÀ-ÖØ-öø-ÿ0-9]/.test(sourcePlain)) return;
  ctx.blocks.push({
    kind,
    sourceText,
    sourcePlain,
    sourceHash: hashTranslationSource(sourceText),
  });
}

function walk(container: Node, ctx: WalkContext): void {
  let inlineRun: Node[] = [];
  const flushInline = () => {
    if (inlineRun.length === 0) return;
    const kind: TranslationBlockKind = ctx.inFootnote ? 'footnote' : ctx.inQuote ? 'quote' : 'paragraph';
    pushBlock(ctx, kind, nodesToMarkup(inlineRun));
    inlineRun = [];
  };
  for (const child of Array.from(container.childNodes)) {
    if (child.nodeType === 3) {
      inlineRun.push(child);
      continue;
    }
    if (child.nodeType !== 1) continue;
    const element = child as Element;
    const tag = element.tagName.toLowerCase();
    if (SKIP_TAGS.has(tag)) {
      flushInline();
      continue;
    }
    if (tag === 'table') {
      flushInline();
      continue;
    }
    if (/^h[1-6]$/.test(tag)) {
      flushInline();
      const kind: TranslationBlockKind = tag === 'h1' ? 'title' : 'heading';
      pushBlock(ctx, kind, nodesToMarkup(Array.from(element.childNodes)));
      continue;
    }
    if (tag === 'p') {
      flushInline();
      const kind: TranslationBlockKind = ctx.inFootnote ? 'footnote' : ctx.inQuote ? 'quote' : 'paragraph';
      pushBlock(ctx, kind, nodesToMarkup(Array.from(element.childNodes)));
      continue;
    }
    if (tag === 'li') {
      flushInline();
      pushBlock(ctx, 'list', nodesToMarkup(Array.from(element.childNodes), true));
      // Si el elemento de lista contiene otra lista anidada, se recorre aparte.
      for (const nested of Array.from(element.children)) {
        const nestedTag = nested.tagName.toLowerCase();
        if (nestedTag === 'ul' || nestedTag === 'ol') walk(nested, ctx);
      }
      continue;
    }
    if (tag === 'blockquote') {
      flushInline();
      walk(element, { ...ctx, inQuote: true });
      continue;
    }
    if (tag === 'aside' && isFootnoteElement(element)) {
      flushInline();
      walk(element, { ...ctx, inFootnote: true });
      continue;
    }
    if (CONTAINER_TAGS.has(tag) || tag === 'aside') {
      flushInline();
      walk(element, ctx);
      continue;
    }
    // Cualquier otra etiqueta en línea se acumula en el bloque en curso.
    inlineRun.push(child);
  }
  flushInline();
}

/** Extrae los bloques de texto de un documento XHTML del spine. */
export function extractBlocksFromDocument(doc: Document): ExtractedBlock[] {
  const body = doc.body ?? doc.getElementsByTagName('body')[0] ?? doc.documentElement;
  if (!body) return [];
  const ctx: WalkContext = { inFootnote: false, inQuote: false, blocks: [] };
  walk(body, ctx);
  return ctx.blocks;
}

interface ManifestItem {
  id: string;
  href: string;
  path: string;
  mediaType: string;
  properties: string;
}

function parseNavTitles(doc: Document, navPath: string): Map<string, string> {
  const titles = new Map<string, string>();
  const navs = Array.from(doc.getElementsByTagName('nav'));
  const toc =
    navs.find((nav) => attr(nav, 'epub:type').toLowerCase().split(/\s+/).includes('toc')) ?? navs[0] ?? null;
  const scope: Document | Element = toc ?? doc;
  for (const anchor of byLocalName(scope, 'a')) {
    const href = attr(anchor, 'href');
    if (!href || href.startsWith('http') || href.startsWith('mailto')) continue;
    const path = resolveZipPath(navPath, href);
    const title = (anchor.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (path && title && !titles.has(path)) titles.set(path, title);
  }
  return titles;
}

function parseNcxTitles(doc: Document, ncxPath: string): Map<string, string> {
  const titles = new Map<string, string>();
  for (const point of byLocalName(doc, 'navPoint')) {
    const label = byLocalName(point, 'text')[0];
    const content = byLocalName(point, 'content')[0];
    if (!label || !content) continue;
    const src = attr(content, 'src');
    if (!src) continue;
    const path = resolveZipPath(ncxPath, src);
    const title = (label.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (path && title && !titles.has(path)) titles.set(path, title);
  }
  return titles;
}

function guessMime(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return 'image/jpeg';
}

/**
 * Extrae un EPUB completo: metadatos, portada, capítulos en orden de spine y
 * bloques textuales con su hash.
 */
export async function extractEpub(data: ArrayBuffer | Uint8Array, fallbackTitle = 'Libro sin título'): Promise<ExtractedBook> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data);
  } catch (error) {
    throw new TranslationSourceError('corrupt', 'No se pudo abrir el EPUB: el archivo está dañado o no es un EPUB.', {
      cause: error,
    });
  }
  const containerText = await readText(zip, 'META-INF/container.xml');
  if (!containerText) {
    throw new TranslationSourceError('corrupt', 'El EPUB no tiene META-INF/container.xml: no es un EPUB válido.');
  }
  const containerDoc = parseMarkupDocument(containerText, true);
  const rootfile = byLocalName(containerDoc, 'rootfile')[0];
  const opfPath = rootfile ? attr(rootfile, 'full-path') : '';
  if (!opfPath) throw new TranslationSourceError('corrupt', 'El EPUB no indica su paquete OPF.');
  const opfText = await readText(zip, opfPath);
  if (!opfText) throw new TranslationSourceError('corrupt', 'No se encontró el paquete OPF del EPUB.');
  const opf = parseMarkupDocument(opfText, true);

  const metadata = byLocalName(opf, 'metadata')[0] ?? opf.documentElement;
  const textOf = (name: string): string => {
    const node = byLocalName(metadata, name)[0];
    return (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  };
  const title = textOf('title') || fallbackTitle;
  const creator = textOf('creator') || undefined;
  const identifier = textOf('identifier') || undefined;
  const publisher = textOf('publisher') || undefined;
  const declaredLanguage = parseLanguage(textOf('language'));

  const manifest = new Map<string, ManifestItem>();
  for (const item of byLocalName(opf, 'item')) {
    const id = attr(item, 'id');
    const href = attr(item, 'href');
    if (!id || !href) continue;
    manifest.set(id, {
      id,
      href,
      path: resolveZipPath(opfPath, href),
      mediaType: attr(item, 'media-type').toLowerCase(),
      properties: attr(item, 'properties').toLowerCase(),
    });
  }

  const spineElement = byLocalName(opf, 'spine')[0];
  const spineItems: ManifestItem[] = [];
  if (spineElement) {
    for (const itemref of byLocalName(spineElement, 'itemref')) {
      if (attr(itemref, 'linear').toLowerCase() === 'no') continue;
      const item = manifest.get(attr(itemref, 'idref'));
      if (!item) continue;
      if (item.mediaType && !/x?html/.test(item.mediaType)) continue;
      spineItems.push(item);
    }
  }
  if (spineItems.length === 0) {
    throw new TranslationSourceError('empty', 'El EPUB no tiene capítulos de texto en su spine.');
  }

  // Índice (nav de EPUB 3 o NCX de EPUB 2) para poner título a cada capítulo.
  const tocTitles = new Map<string, string>();
  const navItem = [...manifest.values()].find((item) => item.properties.split(/\s+/).includes('nav'));
  if (navItem) {
    const navText = await readText(zip, navItem.path);
    if (navText) {
      for (const [key, value] of parseNavTitles(parseMarkupDocument(navText, false), navItem.path)) {
        if (!tocTitles.has(key)) tocTitles.set(key, value);
      }
    }
  }
  if (tocTitles.size === 0) {
    const tocId = spineElement ? attr(spineElement, 'toc') : '';
    const ncxItem =
      (tocId ? manifest.get(tocId) : undefined) ??
      [...manifest.values()].find((item) => item.mediaType.includes('dtbncx'));
    if (ncxItem) {
      const ncxText = await readText(zip, ncxItem.path);
      if (ncxText) {
        for (const [key, value] of parseNcxTitles(parseMarkupDocument(ncxText, true), ncxItem.path)) {
          if (!tocTitles.has(key)) tocTitles.set(key, value);
        }
      }
    }
  }

  const warnings: string[] = [];
  const chapters: ExtractedChapter[] = [];
  for (const item of spineItems) {
    const text = await readText(zip, item.path);
    if (!text) {
      warnings.push(`No se encontró el documento «${item.path}» del spine.`);
      continue;
    }
    const doc = parseMarkupDocument(text, false);
    const blocks = extractBlocksFromDocument(doc);
    if (blocks.length === 0) continue;
    const firstHeading = blocks.find((block) => block.kind === 'title' || block.kind === 'heading');
    const chapterTitle = tocTitles.get(item.path) || firstHeading?.sourcePlain || `Capítulo ${chapters.length + 1}`;
    chapters.push({ index: chapters.length, title: chapterTitle, href: item.path, blocks });
  }
  if (chapters.length === 0) {
    throw new TranslationSourceError('empty', 'El EPUB no contiene texto traducible (puede ser solo imágenes o portada).');
  }

  // Portada: EPUB 3 (properties="cover-image") o EPUB 2 (meta name="cover").
  let cover: ExtractedCover | undefined;
  let coverItem = [...manifest.values()].find((item) => item.properties.split(/\s+/).includes('cover-image'));
  if (!coverItem) {
    const meta = byLocalName(metadata, 'meta').find((node) => attr(node, 'name').toLowerCase() === 'cover');
    const coverId = meta ? attr(meta, 'content') : '';
    if (coverId) coverItem = manifest.get(coverId);
  }
  if (coverItem && /^image\//.test(coverItem.mediaType || 'image/')) {
    const bytes = await readBytes(zip, coverItem.path);
    if (bytes && bytes.length > 0) {
      cover = {
        data: bytes,
        mimeType: coverItem.mediaType || guessMime(coverItem.path),
        fileName: coverItem.path.split('/').pop(),
      };
    }
  }

  let language = declaredLanguage;
  let languageSource: ExtractedBook['languageSource'] = 'metadata';
  if (!language) {
    const sample = chapters
      .slice(0, 3)
      .flatMap((chapter) => chapter.blocks.slice(0, 20))
      .map((block) => block.sourcePlain)
      .join(' ');
    language = detectLanguage(sample);
    languageSource = language ? 'detected' : 'unknown';
  }

  return {
    format: 'epub',
    title,
    author: creator,
    language,
    languageSource,
    identifier,
    publisher,
    cover,
    chapters,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}
