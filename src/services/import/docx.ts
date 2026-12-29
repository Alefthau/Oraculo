/**
 * Conversor de DOCX (Word) a documento interno para el EPUB.
 *
 * Lee el paquete ZIP con JSZip y analiza `word/document.xml` con DOMParser:
 * estilos de título (Heading 1–6 / Título 1–6), párrafos, negritas, cursivas,
 * subrayado, tachado, listas (numeradas o con viñetas, según `numbering.xml`),
 * tablas sencillas e imágenes incrustadas (`word/media`). Los metadatos salen
 * de `docProps/core.xml` y la miniatura del paquete, si existe, hace de portada.
 *
 * No se ejecuta nada del documento ni se cargan recursos externos. Campos,
 * comentarios, notas al pie, control de cambios y cuadros de texto se omiten
 * o se muestran como su texto visible.
 */
import JSZip from 'jszip';
import { escapeHtmlText } from '@/services/translations/translationFormat';
import {
  ImportError,
  cleanMetadataText,
  coverToDataUrl,
  parseLanguage,
  parsePublicationDate,
  titleFromFileName,
} from './epubImporter';
import type { InternalEpubImage } from './internalEpub';
import type { ParsedChapter, ParsedDocument } from './parsedDocument';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

interface DocxContext {
  images: InternalEpubImage[];
  /** rId → nombre de archivo dentro de `images`. */
  imageNames: Map<string, string>;
}

interface RunStyle {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
}

const PLAIN_STYLE: RunStyle = { bold: false, italic: false, underline: false, strike: false };

function localNameOf(element: Element): string {
  return (element.localName || element.nodeName || '').toLowerCase().replace(/^.*:/, '');
}

function childElements(element: Element): Element[] {
  return Array.from(element.children ?? []);
}

function childrenByLocalName(element: Element, name: string): Element[] {
  const wanted = name.toLowerCase();
  return childElements(element).filter((child) => localNameOf(child) === wanted);
}

function firstChild(element: Element | undefined | null, name: string): Element | undefined {
  if (!element) return undefined;
  const wanted = name.toLowerCase();
  return childElements(element).find((child) => localNameOf(child) === wanted);
}

function wAttr(element: Element, name: string): string {
  return (
    element.getAttributeNS(W_NS, name) ??
    element.getAttribute(`w:${name}`) ??
    element.getAttribute(name) ??
    ''
  ).trim();
}

function rAttr(element: Element, name: string): string {
  return (
    element.getAttributeNS(R_NS, name) ??
    element.getAttribute(`r:${name}`) ??
    element.getAttribute(name) ??
    ''
  ).trim();
}

function escapeAttr(value: string): string {
  return escapeHtmlText(value).replace(/"/g, '&quot;');
}

function allByLocalName(root: Element, name: string): Element[] {
  const wanted = name.toLowerCase();
  return Array.from(root.getElementsByTagName('*')).filter((element) => localNameOf(element) === wanted);
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function mimeForExtension(extension: string): string {
  switch (extension.toLowerCase()) {
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    case 'bmp':
      return 'image/bmp';
    case 'tif':
    case 'tiff':
      return 'image/tiff';
    default:
      return 'image/jpeg';
  }
}

function parseXml(text: string, fileName: string, what: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new ImportError('corrupt', `«${fileName}» está dañado: ${what} no es un XML válido.`);
  }
  return doc;
}

/** Mapa rId → ruta del archivo dentro del paquete DOCX. */
async function readRelationships(zip: JSZip): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const file = zip.file('word/_rels/document.xml.rels');
  if (!file) return map;
  try {
    const doc = new DOMParser().parseFromString(await file.async('string'), 'application/xml');
    for (const element of Array.from(doc.getElementsByTagName('*'))) {
      if (localNameOf(element) !== 'relationship') continue;
      const id = element.getAttribute('Id') ?? '';
      const target = element.getAttribute('Target') ?? '';
      if (id && target) map.set(id, target);
    }
  } catch {
    // Sin relaciones no hay imágenes; el texto sigue siendo legible.
  }
  return map;
}

/** numId → ¿lista ordenada? según `word/numbering.xml`. */
async function readNumbering(zip: JSZip): Promise<Map<string, boolean>> {
  const result = new Map<string, boolean>();
  const file = zip.file('word/numbering.xml');
  if (!file) return result;
  try {
    const doc = new DOMParser().parseFromString(await file.async('string'), 'application/xml');
    const abstractFormats = new Map<string, string>();
    for (const abstractNum of allByLocalName(doc.documentElement, 'abstractNum')) {
      const abstractId = wAttr(abstractNum, 'abstractNumId');
      const firstLevel = childrenByLocalName(abstractNum, 'lvl').find((lvl) => wAttr(lvl, 'ilvl') === '0') ?? childrenByLocalName(abstractNum, 'lvl')[0];
      const numFmt = firstLevel ? wAttr(firstChild(firstLevel, 'numFmt') ?? firstLevel, 'val') : '';
      abstractFormats.set(abstractId, numFmt || 'decimal');
    }
    for (const num of allByLocalName(doc.documentElement, 'num')) {
      const numId = wAttr(num, 'numId');
      const abstractRef = firstChild(num, 'abstractNumId');
      const abstractId = abstractRef ? wAttr(abstractRef, 'val') : '';
      const format = abstractFormats.get(abstractId) ?? 'decimal';
      result.set(numId, format !== 'bullet' && format !== 'none');
    }
  } catch {
    // Si numbering.xml no se puede leer, las listas se muestran como viñetas.
  }
  return result;
}

/** Carga en memoria las imágenes referenciadas por el documento (para poder renderizar de forma síncrona). */
async function preloadImages(
  zip: JSZip,
  documentRoot: Element,
  rels: Map<string, string>,
  ctx: DocxContext,
): Promise<void> {
  const ids = new Set<string>();
  for (const element of allByLocalName(documentRoot, 'blip')) {
    const id = rAttr(element, 'embed') || rAttr(element, 'link');
    if (id) ids.add(id);
  }
  for (const element of allByLocalName(documentRoot, 'imagedata')) {
    const id = rAttr(element, 'id');
    if (id) ids.add(id);
  }
  for (const id of ids) {
    const target = rels.get(id);
    if (!target) continue;
    const normalized = target.startsWith('/') ? target.slice(1) : `word/${target.replace(/^\.\//, '')}`;
    const file = zip.file(normalized);
    if (!file) continue;
    try {
      const data = await file.async('uint8array');
      if (data.length === 0) continue;
      const extension = normalized.split('.').pop()?.toLowerCase() ?? 'jpg';
      if (!/^(png|jpe?g|gif|webp|bmp|svg|tiff?)$/.test(extension)) continue;
      const fileName = `docx-${ctx.images.length + 1}.${extension === 'jpeg' ? 'jpg' : extension}`;
      ctx.images.push({ fileName, mimeType: mimeForExtension(extension), data });
      ctx.imageNames.set(id, fileName);
    } catch {
      // Una imagen dañada no impide convertir el texto.
    }
  }
}

function renderRun(run: Element, inherited: RunStyle, ctx: DocxContext): string {
  const style: RunStyle = { ...inherited };
  let hidden = false;
  const rPr = firstChild(run, 'rPr');
  if (rPr) {
    for (const property of childElements(rPr)) {
      const tag = localNameOf(property);
      const value = wAttr(property, 'val');
      const enabled = !(value === '0' || value === 'false' || value === 'none' || value === 'off');
      if (tag === 'b') style.bold = enabled;
      else if (tag === 'i') style.italic = enabled;
      else if (tag === 'u') style.underline = enabled;
      else if (tag === 'strike' || tag === 'dstrike') style.strike = enabled;
      else if (tag === 'vanish') hidden = enabled;
      else if (tag === 'rStyle') {
        const name = value.toLowerCase().replace(/\s+/g, '');
        if (name === 'strong') style.bold = true;
        else if (name === 'emphasis' || name === 'subtleemphasis') style.italic = true;
      }
    }
  }
  if (hidden) return '';

  let out = '';
  for (const node of Array.from(run.childNodes)) {
    if (node.nodeType === 3) {
      out += escapeHtmlText(node.nodeValue ?? '');
      continue;
    }
    if (node.nodeType !== 1) continue;
    const element = node as Element;
    const tag = localNameOf(element);
    if (tag === 't') out += escapeHtmlText(element.textContent ?? '');
    else if (tag === 'tab') out += ' ';
    else if (tag === 'br' || tag === 'cr') out += '<br/>';
    else if (tag === 'noBreakHyphen') out += '-';
    else if (tag === 'drawing' || tag === 'pict' || tag === 'object') {
      for (const blip of allByLocalName(element, 'blip')) {
        const id = rAttr(blip, 'embed') || rAttr(blip, 'link');
        const fileName = ctx.imageNames.get(id);
        if (fileName) out += `<img src="images/${escapeAttr(fileName)}" alt=""/>`;
      }
      for (const imageData of allByLocalName(element, 'imagedata')) {
        const id = rAttr(imageData, 'id');
        const fileName = ctx.imageNames.get(id);
        if (fileName) out += `<img src="images/${escapeAttr(fileName)}" alt=""/>`;
      }
    }
  }
  if (!out) return '';
  let html = out;
  if (style.strike) html = `<s>${html}</s>`;
  if (style.underline) html = `<u>${html}</u>`;
  if (style.italic) html = `<em>${html}</em>`;
  if (style.bold) html = `<strong>${html}</strong>`;
  return html;
}

function renderInline(element: Element, style: RunStyle, ctx: DocxContext): string {
  let out = '';
  for (const node of Array.from(element.childNodes)) {
    if (node.nodeType === 3) {
      out += escapeHtmlText(node.nodeValue ?? '');
      continue;
    }
    if (node.nodeType !== 1) continue;
    const child = node as Element;
    const tag = localNameOf(child);
    if (tag === 'r') out += renderRun(child, style, ctx);
    else if (tag === 'hyperlink' || tag === 'ins' || tag === 'smartTag' || tag === 'sdt' || tag === 'sdtContent' || tag === 'moveTo') {
      out += renderInline(child, style, ctx);
    }
    // pPr, del, moveFrom, bookmarks, comments, proofErr… se ignoran.
  }
  return out;
}

interface ParagraphInfo {
  kind: 'heading' | 'title' | 'subtitle' | 'list' | 'paragraph';
  level: number;
  ordered: boolean;
  numId: string;
  html: string;
  text: string;
}

function analyzeParagraph(paragraph: Element, ctx: DocxContext, numbering: Map<string, boolean>): ParagraphInfo {
  const pPr = firstChild(paragraph, 'pPr');
  const styleElement = pPr ? firstChild(pPr, 'pStyle') : undefined;
  const styleId = styleElement ? wAttr(styleElement, 'val') : '';
  const compactStyle = styleId.toLowerCase().replace(/\s+/g, '');
  const html = renderInline(paragraph, PLAIN_STYLE, ctx).trim();
  const text = collapse(paragraph.textContent ?? '');

  let kind: ParagraphInfo['kind'] = 'paragraph';
  let level = 0;
  const headingMatch = compactStyle.match(/^(?:heading|t[ií]tulo|ttulo|berschrift|titre|titolo|titolo|kop)([1-6])$/);
  if (headingMatch) {
    kind = 'heading';
    level = Number(headingMatch[1]);
  } else if (compactStyle === 'title' || compactStyle === 'título' || compactStyle === 'titulo') {
    kind = 'title';
    level = 1;
  } else if (compactStyle === 'subtitle' || compactStyle === 'subtítulo' || compactStyle === 'subtitulo') {
    kind = 'subtitle';
  } else if (pPr) {
    const outline = firstChild(pPr, 'outlineLvl');
    if (outline) {
      const value = Number(wAttr(outline, 'val'));
      if (Number.isFinite(value) && value >= 0 && value <= 5) {
        kind = 'heading';
        level = value + 1;
      }
    }
  }

  let ordered = false;
  let numId = '';
  const numPr = pPr ? firstChild(pPr, 'numPr') : undefined;
  if (numPr && kind === 'paragraph') {
    const numIdElement = firstChild(numPr, 'numId');
    numId = numIdElement ? wAttr(numIdElement, 'val') : '';
    if (numId && numId !== '0') {
      kind = 'list';
      ordered = numbering.get(numId) ?? true;
    }
  }

  return { kind, level, ordered, numId, html, text };
}

function renderTable(table: Element, ctx: DocxContext, numbering: Map<string, boolean>): string {
  const rows = childrenByLocalName(table, 'tr').map((row) => {
    const cells = childrenByLocalName(row, 'tc').map((cell) => {
      const content = childElements(cell)
        .map((child) => {
          const tag = localNameOf(child);
          if (tag === 'p') {
            const info = analyzeParagraph(child, ctx, numbering);
            return info.html;
          }
          if (tag === 'tbl') return renderTable(child, ctx, numbering);
          return '';
        })
        .filter(Boolean)
        .join('<br/>');
      return `<td>${content}</td>`;
    });
    return `<tr>${cells.join('')}</tr>`;
  });
  return rows.length > 0 ? `<table>\n${rows.join('\n')}\n</table>` : '';
}

async function readCoreProperties(zip: JSZip): Promise<{
  title?: string;
  creator?: string;
  description?: string;
  language?: string;
  created?: string;
}> {
  const file = zip.file('docProps/core.xml');
  if (!file) return {};
  try {
    const doc = new DOMParser().parseFromString(await file.async('string'), 'application/xml');
    const get = (name: string): string => {
      const element = allByLocalName(doc.documentElement, name)[0];
      return element ? (element.textContent ?? '').trim() : '';
    };
    return {
      title: cleanMetadataText(get('title'), 300),
      creator: cleanMetadataText(get('creator'), 300),
      description: cleanMetadataText(get('description')) || cleanMetadataText(get('subject')),
      language: get('language') || undefined,
      created: get('created') || undefined,
    };
  } catch {
    return {};
  }
}

/** Analiza un DOCX y devuelve el documento común para el EPUB interno. */
export async function parseDocx(buffer: ArrayBuffer, fileName: string): Promise<ParsedDocument> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch (error) {
    throw new ImportError('corrupt', `«${fileName}» está dañado o no es un archivo DOCX válido.`, { cause: error });
  }
  const documentFile = zip.file('word/document.xml');
  if (!documentFile) {
    throw new ImportError('corrupt', `«${fileName}» no es un DOCX válido: falta word/document.xml.`);
  }
  let xml: string;
  try {
    xml = await documentFile.async('string');
  } catch (error) {
    throw new ImportError('corrupt', `«${fileName}» está dañado: no se pudo leer el documento.`, { cause: error });
  }
  const doc = parseXml(xml, fileName, 'el documento');
  const root = doc.documentElement;
  const body = allByLocalName(root, 'body')[0];
  if (!body) {
    throw new ImportError('corrupt', `«${fileName}» no es un DOCX válido: el documento no tiene cuerpo.`);
  }

  const rels = await readRelationships(zip);
  const numbering = await readNumbering(zip);
  const ctx: DocxContext = { images: [], imageNames: new Map() };
  await preloadImages(zip, root, rels, ctx);

  const core = await readCoreProperties(zip);
  const title = core.title || titleFromFileName(fileName);
  const language = parseLanguage(core.language);

  // Portada: miniatura del paquete, si Word la incluyó.
  let coverDataUrl: string | undefined;
  for (const thumbName of ['docProps/thumbnail.jpeg', 'docProps/thumbnail.jpg', 'docProps/thumbnail.png']) {
    const thumb = zip.file(thumbName);
    if (!thumb) continue;
    try {
      const data = await thumb.async('uint8array');
      const mime = thumbName.endsWith('.png') ? 'image/png' : 'image/jpeg';
      coverDataUrl = await coverToDataUrl(new Blob([data.buffer as ArrayBuffer], { type: mime }));
      if (coverDataUrl) break;
    } catch {
      // Sin miniatura se sigue sin portada.
    }
  }

  // Bloques del cuerpo (incluye el contenido de controles sdt).
  const blocks: Element[] = [];
  const pushBlocks = (parent: Element) => {
    for (const child of childElements(parent)) {
      const tag = localNameOf(child);
      if (tag === 'p' || tag === 'tbl') blocks.push(child);
      else if (tag === 'sdt') {
        const content = firstChild(child, 'sdtContent');
        if (content) pushBlocks(content);
      }
    }
  };
  pushBlocks(body);

  const chapters: ParsedChapter[] = [];
  let current: { title: string; parts: string[] } = { title, parts: [] };
  let listBuffer: { ordered: boolean; numId: string; items: string[] } | null = null;

  const flushList = () => {
    if (!listBuffer) return;
    const tag = listBuffer.ordered ? 'ol' : 'ul';
    current.parts.push(`<${tag}>\n${listBuffer.items.map((item) => `<li>${item}</li>`).join('\n')}\n</${tag}>`);
    listBuffer = null;
  };
  const flushChapter = () => {
    flushList();
    if (current.parts.some((part) => part.trim().length > 0)) {
      chapters.push({ title: current.title || title, html: current.parts.join('\n') });
    }
  };

  for (const block of blocks) {
    const tag = localNameOf(block);
    if (tag === 'tbl') {
      flushList();
      const tableHtml = renderTable(block, ctx, numbering);
      if (tableHtml) current.parts.push(tableHtml);
      continue;
    }
    const info = analyzeParagraph(block, ctx, numbering);
    if (info.kind === 'heading' || info.kind === 'title') {
      flushList();
      if (!info.html && !info.text) continue;
      const headingHtml = info.html || escapeHtmlText(info.text);
      if (info.level <= 2) {
        const headingTitle = info.text || `Capítulo ${chapters.length + 1}`;
        const hasContent = current.parts.some((part) => part.trim().length > 0);
        if (hasContent) {
          chapters.push({ title: current.title || title, html: current.parts.join('\n') });
          current = { title: headingTitle, parts: [`<h2 class="chapter-title">${headingHtml}</h2>`] };
        } else {
          current = { title: headingTitle, parts: [`<h2 class="chapter-title">${headingHtml}</h2>`] };
        }
      } else {
        current.parts.push(`<h${Math.min(6, info.level)}>${headingHtml}</h${Math.min(6, info.level)}>`);
      }
      continue;
    }
    if (info.kind === 'subtitle') {
      flushList();
      if (info.html) current.parts.push(`<p class="subtitle">${info.html}</p>`);
      continue;
    }
    if (info.kind === 'list') {
      if (!info.html) continue;
      if (listBuffer && listBuffer.ordered === info.ordered && listBuffer.numId === info.numId) {
        listBuffer.items.push(info.html);
      } else {
        flushList();
        listBuffer = { ordered: info.ordered, numId: info.numId, items: [info.html] };
      }
      continue;
    }
    flushList();
    if (info.html) current.parts.push(`<p>${info.html}</p>`);
  }
  flushChapter();

  if (chapters.length === 0) {
    throw new ImportError('no-content', `«${fileName}» no contiene texto legible.`);
  }

  return {
    title,
    authors: core.creator ? [core.creator] : [],
    description: core.description,
    language,
    publicationDate: parsePublicationDate(core.created),
    chapters,
    images: ctx.images,
    coverDataUrl,
  };
}
