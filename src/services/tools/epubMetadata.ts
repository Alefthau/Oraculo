/**
 * Lectura y escritura de los metadatos de un EPUB directamente en su OPF
 * (sin tocar capítulos ni imágenes). Se usa en Herramientas › Revisar una
 * carpeta para llevar los metadatos editados en Pliego a los archivos de la
 * carpeta elegida.
 *
 * Escribe dc:title, dc:creator, dc:publisher, dc:language, dc:description,
 * dc:date, ISBN (dc:identifier), la serie (meta calibre:series y
 * calibre:series_index) y actualiza dcterms:modified. Después valida el EPUB
 * resultante con el mismo validador del importador.
 */
import JSZip from 'jszip';
import { validateEpub } from './epubEditor';

export interface EpubMetadataSnapshot {
  title?: string;
  authors: string[];
  publisher?: string;
  language?: string;
  description?: string;
  publishDate?: string;
  isbn?: string;
  seriesName?: string;
  seriesIndex?: number;
  hasCover: boolean;
}

export interface EpubMetadataUpdate {
  title?: string;
  authors?: string[];
  publisher?: string;
  language?: string;
  description?: string;
  publishDate?: string;
  isbn?: string;
  seriesName?: string;
  seriesIndex?: number;
}

export class EpubMetadataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EpubMetadataError';
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function findOpfPath(zip: JSZip): string | undefined {
  return Object.keys(zip.files).find((name) => !zip.files[name].dir && name.toLowerCase().endsWith('.opf'));
}

function metadataBlock(opf: string): { start: number; end: number } | null {
  const open = /<(?:\w+:)?metadata\b[^>]*>/i.exec(opf);
  if (!open) return null;
  const close = /<\/(?:\w+:)?metadata>/i.exec(opf.slice(open.index + open[0].length));
  if (!close) return null;
  const start = open.index + open[0].length;
  return { start, end: start + close.index };
}

/** Extrae el texto de todos los elementos con un nombre local dado (dc:title, dc:creator…). */
function elementsByLocalName(xml: string, localName: string): Array<{ full: string; text: string; attrs: string; index: number }> {
  const pattern = new RegExp(`<((?:\\w+:)?${localName})\\b([^>]*?)(?:/>|>([\\s\\S]*?)</\\1>)`, 'gi');
  const out: Array<{ full: string; text: string; attrs: string; index: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml))) {
    const inner = (match[3] ?? '').replace(/<[^>]*>/g, '');
    out.push({ full: match[0], text: unescapeXml(inner).trim(), attrs: match[2] ?? '', index: match.index });
  }
  return out;
}

function firstText(xml: string, localName: string): string | undefined {
  const found = elementsByLocalName(xml, localName).find((item) => item.text.length > 0);
  return found?.text;
}

function metaContent(xml: string, name: string): string | undefined {
  const pattern = new RegExp(`<meta\\b[^>]*\\bname\\s*=\\s*"${name}"[^>]*\\/?>`, 'i');
  const tag = pattern.exec(xml)?.[0];
  if (!tag) return undefined;
  const content = /\bcontent\s*=\s*"([^"]*)"/i.exec(tag)?.[1];
  return content != null ? unescapeXml(content).trim() : undefined;
}

/** Lee los metadatos principales de un EPUB. */
export async function readEpubMetadata(bytes: Uint8Array): Promise<EpubMetadataSnapshot> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new EpubMetadataError('El archivo no es un EPUB válido (no es un ZIP).');
  }
  const opfPath = findOpfPath(zip);
  if (!opfPath) throw new EpubMetadataError('El EPUB no tiene archivo OPF.');
  const opf = await zip.files[opfPath].async('string');
  const block = metadataBlock(opf);
  const meta = block ? opf.slice(block.start, block.end) : opf;
  const authors = elementsByLocalName(meta, 'creator')
    .map((item) => item.text)
    .filter((text) => text.length > 0);
  const identifiers = elementsByLocalName(meta, 'identifier');
  const isbnIdentifier = identifiers.find((item) => /isbn/i.test(item.attrs)) ?? identifiers.find((item) => /^97[89]/.test(item.text.replace(/[^0-9Xx]/g, '')));
  const seriesName = metaContent(meta, 'calibre:series') ?? metaContent(meta, 'belongs-to-collection');
  const seriesIndexText = metaContent(meta, 'calibre:series_index');
  const seriesIndex = seriesIndexText != null && Number.isFinite(Number(seriesIndexText)) ? Number(seriesIndexText) : undefined;
  const hasCover =
    /properties\s*=\s*"[^"]*cover-image/i.test(opf) || /<meta\b[^>]*\bname\s*=\s*"cover"/i.test(opf);
  return {
    title: firstText(meta, 'title'),
    authors,
    publisher: firstText(meta, 'publisher'),
    language: firstText(meta, 'language'),
    description: firstText(meta, 'description'),
    publishDate: firstText(meta, 'date'),
    isbn: isbnIdentifier?.text,
    seriesName,
    seriesIndex,
    hasCover,
  };
}

/** Sustituye el primer elemento con ese nombre local, o lo añade antes de cerrar `<metadata>`. */
function replaceElement(meta: string, localName: string, buildXml: (existingAttrs: string) => string | null): string {
  const found = elementsByLocalName(meta, localName);
  if (found.length === 0) {
    const xml = buildXml('');
    return xml ? `${meta}\n    ${xml}` : meta;
  }
  const first = found[0];
  const replacement = buildXml(first.attrs) ?? '';
  let result = meta.slice(0, first.index) + replacement + meta.slice(first.index + first.full.length);
  // Elimina elementos duplicados del mismo campo (conserva el primero ya sustituido).
  for (const extra of elementsByLocalName(result, localName).slice(1).reverse()) {
    result = result.slice(0, extra.index) + result.slice(extra.index + extra.full.length);
  }
  return result;
}

function upsertMeta(meta: string, name: string, content: string): string {
  const pattern = new RegExp(`<meta\\b[^>]*\\bname\\s*=\\s*"${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*\\/?>`, 'i');
  const tag = `<meta name="${name}" content="${escapeXml(content)}"/>`;
  if (pattern.test(meta)) return meta.replace(pattern, tag);
  return `${meta}\n    ${tag}`;
}

function removeMeta(meta: string, name: string): string {
  const pattern = new RegExp(`\\s*<meta\\b[^>]*\\bname\\s*=\\s*"${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*\\/?>`, 'gi');
  return meta.replace(pattern, '');
}

/**
 * Devuelve una copia del EPUB con los metadatos indicados escritos en su OPF.
 * Solo cambia los campos presentes en `update`; el resto queda como estaba.
 */
export async function writeEpubMetadata(
  bytes: Uint8Array,
  update: EpubMetadataUpdate,
  options: { now?: Date } = {},
): Promise<Uint8Array> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new EpubMetadataError('El archivo no es un EPUB válido (no es un ZIP).');
  }
  const opfPath = findOpfPath(zip);
  if (!opfPath) throw new EpubMetadataError('El EPUB no tiene archivo OPF.');
  const opf = await zip.files[opfPath].async('string');
  const block = metadataBlock(opf);
  if (!block) throw new EpubMetadataError('El OPF no tiene bloque de metadatos.');
  let meta = opf.slice(block.start, block.end);

  if (update.title != null) {
    const title = update.title.trim();
    if (title) {
      meta = replaceElement(meta, 'title', () => `<dc:title>${escapeXml(title)}</dc:title>`);
    }
  }
  if (update.authors) {
    const authors = update.authors.map((name) => name.trim()).filter(Boolean);
    if (authors.length > 0) {
      const existing = elementsByLocalName(meta, 'creator');
      const firstAttrs = existing[0]?.attrs ?? '';
      const creators = authors
        .map((name, index) => {
          const attrs = index === 0 ? firstAttrs : firstAttrs.replace(/\s+id\s*=\s*"[^"]*"/i, '');
          return `<dc:creator${attrs}>${escapeXml(name)}</dc:creator>`;
        })
        .join('\n    ');
      if (existing.length > 0) {
        const first = existing[0];
        let next = meta.slice(0, first.index) + creators + meta.slice(first.index + first.full.length);
        for (const extra of elementsByLocalName(next, 'creator').slice(authors.length).reverse()) {
          next = next.slice(0, extra.index) + next.slice(extra.index + extra.full.length);
        }
        meta = next;
      } else {
        meta = `${meta}\n    ${creators}`;
      }
    }
  }
  if (update.publisher != null) {
    const publisher = update.publisher.trim();
    meta = publisher
      ? replaceElement(meta, 'publisher', () => `<dc:publisher>${escapeXml(publisher)}</dc:publisher>`)
      : replaceElement(meta, 'publisher', () => '');
  }
  if (update.language != null) {
    const language = update.language.trim();
    if (language) meta = replaceElement(meta, 'language', () => `<dc:language>${escapeXml(language)}</dc:language>`);
  }
  if (update.description != null) {
    const description = update.description.trim();
    meta = description
      ? replaceElement(meta, 'description', () => `<dc:description>${escapeXml(description)}</dc:description>`)
      : replaceElement(meta, 'description', () => '');
  }
  if (update.publishDate != null) {
    const date = update.publishDate.trim();
    if (date) meta = replaceElement(meta, 'date', () => `<dc:date>${escapeXml(date)}</dc:date>`);
  }
  if (update.isbn != null) {
    const isbn = update.isbn.replace(/[^0-9Xx]/g, '');
    if (isbn) {
      const tag = `<dc:identifier opf:scheme="ISBN">${escapeXml(isbn)}</dc:identifier>`;
      const existing = elementsByLocalName(meta, 'identifier').find((item) => /isbn/i.test(item.attrs));
      if (existing) {
        meta = meta.slice(0, existing.index) + tag + meta.slice(existing.index + existing.full.length);
      } else {
        meta = `${meta}\n    ${tag}`;
      }
    }
  }
  if (update.seriesName != null) {
    const series = update.seriesName.trim();
    if (series) {
      meta = upsertMeta(meta, 'calibre:series', series);
    } else {
      meta = removeMeta(meta, 'calibre:series');
      meta = removeMeta(meta, 'calibre:series_index');
    }
  }
  if (update.seriesIndex != null && Number.isFinite(update.seriesIndex)) {
    meta = upsertMeta(meta, 'calibre:series_index', String(update.seriesIndex));
  }
  // dcterms:modified (EPUB 3) con la fecha actual en UTC.
  const now = options.now ?? new Date();
  const modified = `${now.toISOString().slice(0, 19)}Z`;
  const modifiedPattern = /<meta\b[^>]*\bproperty\s*=\s*"dcterms:modified"[^>]*>[\s\S]*?<\/meta>/i;
  if (modifiedPattern.test(meta)) {
    meta = meta.replace(modifiedPattern, `<meta property="dcterms:modified">${modified}</meta>`);
  }

  let nextOpf = opf.slice(0, block.start) + meta + opf.slice(block.end);
  // `opf:scheme` necesita su espacio de nombres declarado en el paquete; si el
  // EPUB original no lo traía (los EPUB 3 suelen usar solo `xmlns` y `dc`),
  // se añade para que el OPF siga siendo XML válido.
  if (/\bopf:scheme\s*=/.test(nextOpf) && !/\bxmlns:opf\s*=/.test(nextOpf)) {
    nextOpf = nextOpf.replace(/<(?:\w+:)?package\b/, (tag) => `${tag} xmlns:opf="http://www.idpf.org/2007/opf"`);
  }
  zip.file(opfPath, nextOpf);
  const hadMimetype = Boolean(zip.files['mimetype'] && !zip.files['mimetype'].dir);
  if (hadMimetype) {
    // El mimetype de un EPUB va sin comprimir y en primer lugar.
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  }
  const output = await zip.generateAsync({
    type: 'uint8array',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  const result = new Uint8Array(output);
  const validation = await validateEpub(result);
  if (!validation.ok) {
    throw new EpubMetadataError(`El EPUB resultante no es válido: ${validation.errors.join(' · ')}`);
  }
  return result;
}
