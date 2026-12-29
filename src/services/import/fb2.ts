/**
 * Analizador de libros FB2 (FictionBook 2).
 *
 * Usa el DOMParser del navegador en modo XML: nunca ejecuta nada del archivo,
 * solo lee su árbol. Extrae metadatos (título, autores, géneros, anotación,
 * idioma, editorial, año, ISBN), la portada desde `<coverpage>` + `<binary>`,
 * las imágenes incrustadas y el texto por secciones, convirtiendo cursivas,
 * negritas, epígrafes, poemas, citas y tablas a HTML seguro.
 *
 * Si el XML está dañado se lanza un ImportError('corrupt') con un mensaje claro.
 */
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

const XLINK_NS = 'http://www.w3.org/1999/xlink';

interface Fb2Binary {
  id: string;
  mimeType: string;
  bytes: Uint8Array;
}

interface Fb2Context {
  binaries: Map<string, Fb2Binary>;
  images: InternalEpubImage[];
  imageNames: Map<string, string>;
}

function localNameOf(element: Element): string {
  return (element.localName || element.nodeName || '').toLowerCase().replace(/^.*:/, '');
}

function childElements(element: Element): Element[] {
  return Array.from(element.children ?? []);
}

function attr(element: Element, name: string): string {
  return (
    element.getAttributeNS(XLINK_NS, name) ??
    element.getAttribute(`l:${name}`) ??
    element.getAttribute(name) ??
    ''
  ).trim();
}

function escapeAttr(value: string): string {
  return escapeHtmlText(value).replace(/"/g, '&quot;');
}

function textOf(element: Element | null | undefined): string {
  if (!element) return '';
  return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!clean) return new Uint8Array(0);
  const padded = clean.length % 4 === 0 ? clean : clean + '='.repeat(4 - (clean.length % 4));
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function extensionForMime(mimeType: string): string {
  const mime = mimeType.toLowerCase();
  if (mime.includes('png')) return 'png';
  if (mime.includes('gif')) return 'gif';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('svg')) return 'svg';
  if (mime.includes('avif')) return 'avif';
  return 'jpg';
}

function registerImage(href: string, ctx: Fb2Context): string | undefined {
  const id = href.replace(/^#/, '');
  if (!id) return undefined;
  const existing = ctx.imageNames.get(id);
  if (existing) return existing;
  const binary = ctx.binaries.get(id);
  if (!binary || binary.bytes.length === 0) return undefined;
  const fileName = `fb2-${ctx.images.length + 1}.${extensionForMime(binary.mimeType)}`;
  ctx.images.push({ fileName, mimeType: binary.mimeType || 'image/jpeg', data: binary.bytes });
  ctx.imageNames.set(id, fileName);
  return fileName;
}

function renderInlineNode(node: Node, ctx: Fb2Context): string {
  if (node.nodeType === 3) return escapeHtmlText(node.nodeValue ?? '');
  if (node.nodeType !== 1) return '';
  const element = node as Element;
  const tag = localNameOf(element);
  const inner = () => renderInlineChildren(element, ctx);
  switch (tag) {
    case 'emphasis':
      return `<em>${inner()}</em>`;
    case 'strong':
      return `<strong>${inner()}</strong>`;
    case 'strikethrough':
      return `<s>${inner()}</s>`;
    case 'sub':
      return `<sub>${inner()}</sub>`;
    case 'sup':
      return `<sup>${inner()}</sup>`;
    case 'code':
      return `<code>${inner()}</code>`;
    case 'style':
    case 'span':
      return inner();
    case 'a': {
      const href = attr(element, 'href');
      const label = inner();
      if (/^(https?:\/\/|mailto:)/i.test(href)) {
        return `<a href="${escapeAttr(href)}" rel="noopener noreferrer">${label}</a>`;
      }
      // Los enlaces internos (notas, anclas) se muestran como texto: el EPUB
      // interno reparte el libro en archivos y el destino podría estar en otro.
      return label;
    }
    case 'image': {
      const fileName = registerImage(attr(element, 'href'), ctx);
      if (!fileName) return '';
      return `<img src="images/${escapeAttr(fileName)}" alt=""/>`;
    }
    case 'p': {
      // Un párrafo dentro de un bloque en línea (poco frecuente): se conserva como texto.
      return `<span>${inner()}</span>`;
    }
    default:
      return inner();
  }
}

function renderInlineChildren(element: Element, ctx: Fb2Context): string {
  let out = '';
  element.childNodes.forEach((child) => {
    out += renderInlineNode(child, ctx);
  });
  return out;
}

function renderBlockNode(node: Node, ctx: Fb2Context, depth: number): string {
  if (node.nodeType === 3) {
    const text = (node.nodeValue ?? '').trim();
    return text ? `<p>${escapeHtmlText(text)}</p>` : '';
  }
  if (node.nodeType !== 1) return '';
  const element = node as Element;
  const tag = localNameOf(element);
  const inner = () => renderInlineChildren(element, ctx);
  const blocks = () =>
    childElements(element)
      .map((child) => renderBlockNode(child, ctx, depth))
      .filter(Boolean)
      .join('\n');
  switch (tag) {
    case 'p':
      return `<p>${inner()}</p>`;
    case 'title': {
      const text = textOf(element);
      if (!text) return '';
      const level = depth <= 0 ? 2 : depth === 1 ? 3 : 4;
      return `<h${level}>${inner()}</h${level}>`;
    }
    case 'subtitle':
      return `<p class="subtitle">${inner()}</p>`;
    case 'epigraph':
      return `<blockquote class="epigraph">\n${blocks()}\n</blockquote>`;
    case 'annotation':
      return `<blockquote class="annotation">\n${blocks()}\n</blockquote>`;
    case 'cite':
      return `<blockquote>\n${blocks()}\n</blockquote>`;
    case 'poem':
      return `<div class="poem">\n${blocks()}\n</div>`;
    case 'stanza':
      return `<div class="stanza">\n${blocks()}\n</div>`;
    case 'v':
      return `<p class="verse">${inner()}</p>`;
    case 'date':
      return `<p class="date">${inner()}</p>`;
    case 'text-author':
      return `<p class="author">${inner()}</p>`;
    case 'empty-line':
      return '<p class="empty-line">&#160;</p>';
    case 'image': {
      const fileName = registerImage(attr(element, 'href'), ctx);
      return fileName ? `<p class="image"><img src="images/${escapeAttr(fileName)}" alt=""/></p>` : '';
    }
    case 'table': {
      const rows = childElements(element)
        .filter((row) => localNameOf(row) === 'tr')
        .map((row) => {
          const cells = childElements(row)
            .map((cell) => {
              const cellTag = localNameOf(cell) === 'th' ? 'th' : 'td';
              return `<${cellTag}>${renderInlineChildren(cell, ctx)}</${cellTag}>`;
            })
            .join('');
          return `<tr>${cells}</tr>`;
        })
        .join('\n');
      return rows ? `<table>\n${rows}\n</table>` : '';
    }
    case 'section':
      return `<div class="section">\n${blocks()}\n</div>`;
    case 'title-info':
    case 'document-info':
    case 'publish-info':
    case 'binary':
      return '';
    default:
      return blocks();
  }
}

function directTitle(section: Element): string {
  const title = childElements(section).find((child) => localNameOf(child) === 'title');
  return title ? textOf(title) : '';
}

function collectSectionChapters(
  section: Element,
  ctx: Fb2Context,
  out: ParsedChapter[],
  parentTitle: string,
  depth: number,
  prefix: string,
): void {
  const title = directTitle(section);
  const children = childElements(section);
  const childSections = children.filter((child) => localNameOf(child) === 'section');
  const contentNodes = children.filter((child) => localNameOf(child) !== 'title' && localNameOf(child) !== 'section');
  const contentHtml = contentNodes
    .map((child) => renderBlockNode(child, ctx, depth + 1))
    .filter(Boolean)
    .join('\n');
  const hasText = contentHtml.replace(/<[^>]+>/g, '').replace(/&#160;/g, '').trim().length > 0 || contentHtml.includes('<img');

  if (hasText) {
    const heading = title ? `<h2 class="chapter-title">${escapeHtmlText(title)}</h2>\n` : '';
    out.push({
      title: `${prefix}${title || parentTitle || `Capítulo ${out.length + 1}`}`,
      html: `${heading}${contentHtml}`.trim(),
    });
  }
  for (const child of childSections) {
    collectSectionChapters(child, ctx, out, title || parentTitle, depth + 1, prefix);
  }
}

function flattenText(element: Element | null): string {
  if (!element) return '';
  const parts: string[] = [];
  const walk = (node: Element) => {
    for (const child of childElements(node)) {
      if (localNameOf(child) === 'p') {
        const text = textOf(child);
        if (text) parts.push(text);
      } else {
        walk(child);
      }
    }
  };
  walk(element);
  if (parts.length === 0) {
    const text = textOf(element);
    if (text) parts.push(text);
  }
  return parts.join(' ');
}

function allByLocalName(root: Element, name: string): Element[] {
  return Array.from(root.getElementsByTagName('*')).filter((element) => localNameOf(element) === name);
}

function firstByLocalName(root: Element, name: string): Element | null {
  return allByLocalName(root, name)[0] ?? null;
}

function readAuthors(titleInfo: Element | null): string[] {
  if (!titleInfo) return [];
  const authors = childElements(titleInfo).filter((child) => localNameOf(child) === 'author');
  const names: string[] = [];
  for (const author of authors) {
    const parts = ['first-name', 'middle-name', 'last-name']
      .map((tag) => textOf(childElements(author).find((child) => localNameOf(child) === tag)))
      .filter(Boolean);
    let name = parts.join(' ').trim();
    if (!name) name = textOf(childElements(author).find((child) => localNameOf(child) === 'nickname'));
    if (name) names.push(name);
  }
  return Array.from(new Set(names));
}

/** Analiza el XML de un FB2 y devuelve el documento común para el EPUB interno. */
export async function parseFb2(xmlText: string, fileName: string): Promise<ParsedDocument> {
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  } catch (error) {
    throw new ImportError('corrupt', `«${fileName}» está dañado: no se pudo leer el XML del FB2.`, { cause: error });
  }
  const parserError = doc.getElementsByTagName('parsererror')[0] ?? firstByLocalName(doc.documentElement, 'parsererror');
  if (parserError) {
    throw new ImportError('corrupt', `«${fileName}» está dañado: el XML del FB2 no es válido.`);
  }
  const root = doc.documentElement;
  if (!root || localNameOf(root) !== 'fictionbook') {
    throw new ImportError('corrupt', `«${fileName}» no es un FB2 válido: falta el elemento FictionBook.`);
  }

  // Binarios (imágenes y portada incrustadas en base64)
  const binaries = new Map<string, Fb2Binary>();
  for (const binary of allByLocalName(root, 'binary')) {
    const id = (binary.getAttribute('id') ?? '').trim();
    if (!id) continue;
    const mimeType = (binary.getAttribute('content-type') ?? 'image/jpeg').trim() || 'image/jpeg';
    try {
      const bytes = base64ToBytes(binary.textContent ?? '');
      if (bytes.length > 0) binaries.set(id, { id, mimeType, bytes });
    } catch {
      // Un binario dañado se ignora; el resto del libro se conserva.
    }
  }
  const ctx: Fb2Context = { binaries, images: [], imageNames: new Map() };

  const description = childElements(root).find((child) => localNameOf(child) === 'description') ?? null;
  const titleInfo = description ? childElements(description).find((child) => localNameOf(child) === 'title-info') ?? null : null;
  const publishInfo = description ? childElements(description).find((child) => localNameOf(child) === 'publish-info') ?? null : null;

  const pick = (parent: Element | null, tag: string): Element | null =>
    parent ? childElements(parent).find((child) => localNameOf(child) === tag) ?? null : null;

  const title = textOf(pick(titleInfo, 'book-title')) || titleFromFileName(fileName);
  const authors = readAuthors(titleInfo);
  const annotation = pick(titleInfo, 'annotation');
  const descriptionText = cleanMetadataText(flattenText(annotation));
  const language = parseLanguage(textOf(pick(titleInfo, 'lang')));
  const publisher = cleanMetadataText(textOf(pick(publishInfo, 'publisher')), 200);
  const isbn = cleanMetadataText(textOf(pick(publishInfo, 'isbn')), 40)?.replace(/[\s-]/g, '');
  const titleDate = pick(titleInfo, 'date');
  const publicationDate =
    parsePublicationDate(textOf(pick(publishInfo, 'year'))) ||
    parsePublicationDate(titleDate ? attr(titleDate, 'value') : '') ||
    parsePublicationDate(textOf(titleDate));

  // Portada: primera imagen de <coverpage>
  let coverDataUrl: string | undefined;
  let coverImage: string | undefined;
  const coverpage = pick(titleInfo, 'coverpage');
  if (coverpage) {
    const coverHref = childElements(coverpage)
      .filter((child) => localNameOf(child) === 'image')
      .map((child) => attr(child, 'href'))
      .find(Boolean);
    if (coverHref) {
      const binaryId = coverHref.replace(/^#/, '');
      const binary = binaries.get(binaryId);
      if (binary) {
        coverImage = registerImage(coverHref, ctx);
        try {
          coverDataUrl = await coverToDataUrl(new Blob([binary.bytes.buffer as ArrayBuffer], { type: binary.mimeType }));
        } catch {
          coverDataUrl = undefined;
        }
      }
    }
  }

  // Cuerpo principal y cuerpos adicionales (notas, comentarios…)
  const chapters: ParsedChapter[] = [];
  const bodies = childElements(root).filter((child) => localNameOf(child) === 'body');
  for (const body of bodies) {
    const bodyName = (body.getAttribute('name') ?? '').trim().toLowerCase();
    const isNotes = bodyName === 'notes' || bodyName === 'comments' || bodyName === 'footnotes';
    const prefix = isNotes ? 'Notas · ' : '';
    const sections = childElements(body).filter((child) => localNameOf(child) === 'section');
    if (sections.length > 0) {
      // Bloques sueltos del cuerpo (epígrafe, poema de apertura…) van al primer capítulo.
      const preambleHtml = childElements(body)
        .filter((child) => localNameOf(child) !== 'title' && localNameOf(child) !== 'section')
        .map((child) => renderBlockNode(child, ctx, 0))
        .filter(Boolean)
        .join('\n');
      const before = chapters.length;
      for (const section of sections) collectSectionChapters(section, ctx, chapters, '', 0, prefix);
      if (preambleHtml.trim()) {
        if (chapters.length > before) {
          const first = chapters[before];
          const splitAt = first.html.indexOf('</h2>');
          const merged =
            splitAt >= 0
              ? `${first.html.slice(0, splitAt + 5)}\n${preambleHtml}${first.html.slice(splitAt + 5)}`
              : `${preambleHtml}\n${first.html}`;
          chapters[before] = { ...first, html: merged };
        } else {
          const bodyTitle =
            textOf(childElements(body).find((child) => localNameOf(child) === 'title')) || (isNotes ? 'Notas' : title);
          chapters.push({ title: `${prefix}${bodyTitle}`, html: preambleHtml });
        }
      }
      continue;
    }
    // Cuerpo sin secciones: se trata como un capítulo con sus bloques directos.
    const contentHtml = childElements(body)
      .filter((child) => localNameOf(child) !== 'title')
      .map((child) => renderBlockNode(child, ctx, 0))
      .filter(Boolean)
      .join('\n');
    const bodyTitle = textOf(childElements(body).find((child) => localNameOf(child) === 'title')) || (isNotes ? 'Notas' : title);
    if (contentHtml.trim()) {
      chapters.push({ title: `${prefix}${bodyTitle}`, html: contentHtml });
    }
  }

  if (chapters.length === 0) {
    throw new ImportError('no-content', `«${fileName}» no contiene texto legible.`);
  }

  return {
    title,
    authors,
    description: descriptionText,
    language,
    publisher,
    publicationDate,
    isbn: isbn && isbn.length >= 10 ? isbn : undefined,
    chapters,
    images: ctx.images,
    coverImage,
    coverDataUrl,
  };
}
