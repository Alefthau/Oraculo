/**
 * Parser y utilidades de URL para catálogos OPDS.
 *
 * - OPDS 1.2: Atom/XML (`<feed>` con entradas y enlaces `rel`).
 * - OPDS 2.0: JSON (`metadata`, `links`, `navigation`, `publications`, `groups`).
 *
 * Todo lo que devuelve el parser está normalizado a `OpdsFeed`/`OpdsEntry`:
 * enlaces absolutos http/https, adquisiciones clasificadas por formato (EPUB
 * o PDF) y secciones navegables marcadas. El parser no hace peticiones de red.
 */
import { OpdsError } from './errors';
import type {
  OpdsAcquisition,
  OpdsBookFormat,
  OpdsEntry,
  OpdsFeed,
  OpdsLink,
} from './types';

/** Valida y normaliza la URL de un catálogo. Lanza `OpdsError('invalid-url')` si no sirve. */
export function normalizeCatalogUrl(input: string): string {
  const raw = (input ?? '').trim();
  if (!raw) {
    throw new OpdsError('invalid-url', 'Escribe la dirección del catálogo (por ejemplo https://www.gutenberg.org/ebooks.opds/).');
  }
  if (/\s/.test(raw)) {
    throw new OpdsError('invalid-url', 'La dirección del catálogo no puede contener espacios.');
  }
  let candidate = raw;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(candidate)) {
    // Un esquema sin «//» que no sea un puerto (localhost:8081) no es una URL web.
    if (/^[a-z][a-z0-9+.-]*:/i.test(candidate) && !/^[^:/]+:\d+/.test(candidate)) {
      throw new OpdsError('invalid-url', 'Solo se admiten direcciones http:// o https://.');
    }
    candidate = `https://${candidate}`;
  }
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new OpdsError('invalid-url', 'La dirección del catálogo no es válida. Revisa que esté bien escrita.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new OpdsError('invalid-url', 'Solo se admiten direcciones http:// o https://.');
  }
  if (!url.hostname) {
    throw new OpdsError('invalid-url', 'La dirección del catálogo no incluye un servidor.');
  }
  if (url.username || url.password) {
    throw new OpdsError(
      'invalid-url',
      'No escribas usuario ni contraseña dentro de la dirección: usa los campos de usuario y contraseña.',
    );
  }
  url.hash = '';
  return url.href;
}

/** Resuelve un enlace relativo contra la URL del feed; solo admite http y https. */
export function resolveOpdsHref(href: string | null | undefined, baseUrl: string): string | undefined {
  const raw = href?.trim();
  if (!raw || raw.startsWith('#')) return undefined;
  try {
    const url = new URL(raw, baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

/** Resuelve una plantilla con marcadores (`{searchTerms}`, `{?query}`…) sin codificar las llaves. */
export function resolveOpdsTemplate(template: string | null | undefined, baseUrl: string): string | undefined {
  const raw = template?.trim();
  if (!raw) return undefined;
  const index = raw.search(/\{[^}]+\}/);
  if (index === -1) return resolveOpdsHref(raw, baseUrl);
  const prefix = raw.slice(0, index);
  const suffix = raw.slice(index);
  const resolvedPrefix = resolveOpdsHref(prefix, baseUrl);
  if (!resolvedPrefix) return undefined;
  return `${resolvedPrefix}${suffix}`;
}

/** Normaliza plantillas de búsqueda de OPDS 2.0 (`{?query}`, `{query}`) a `{searchTerms}`. */
export function normalizeSearchTemplate(href: string): string {
  return href
    .replace(/\{\?([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, name: string) => `?${name}={searchTerms}`)
    .replace(/\{(?:query|q|search_term)\}/gi, '{searchTerms}');
}

/** Resuelve la URL de una portada o miniatura (admite también `data:image/…`). */
export function resolveImageHref(href: string | null | undefined, baseUrl: string): string | undefined {
  const raw = href?.trim();
  if (!raw) return undefined;
  if (/^data:image\/[a-z0-9.+-]+(;base64)?,/i.test(raw)) return raw;
  return resolveOpdsHref(raw, baseUrl);
}

/** Tipo MIME de adquisición → formato admitido por Pliego. */
export function mimeToFormat(type: string | null | undefined): OpdsBookFormat | null {
  if (!type) return null;
  const mime = type.toLowerCase().split(';')[0].trim();
  if (mime === 'application/epub+zip' || mime === 'application/epub' || mime === 'application/x-epub+zip') return 'epub';
  if (mime === 'application/pdf' || mime === 'application/x-pdf') return 'pdf';
  return null;
}

/** Último recurso si el catálogo no declara tipo MIME: extensión del enlace. */
export function formatFromHref(href: string): OpdsBookFormat | null {
  try {
    const path = new URL(href).pathname.toLowerCase();
    if (path.endsWith('.epub')) return 'epub';
    if (path.endsWith('.pdf')) return 'pdf';
  } catch {
    return null;
  }
  return null;
}

/** ¿El `rel` de un enlace es de adquisición (descarga)? */
export function isAcquisitionRel(rel: string): boolean {
  const value = rel.toLowerCase();
  return value === 'acquisition' || value.startsWith('http://opds-spec.org/acquisition') || value.startsWith('https://opds-spec.org/acquisition');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean || undefined;
}

function cleanText(value: string | null | undefined, max = 800): string | undefined {
  const text = value?.replace(/\s+/g, ' ').trim();
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function parseLength(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const number = Number(value.trim());
  return Number.isFinite(number) && number > 0 ? Math.round(number) : undefined;
}

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || 'Catálogo OPDS';
  } catch {
    return 'Catálogo OPDS';
  }
}

/* ------------------------------ XML / Atom ------------------------------ */

function parseXml(xml: string): Document {
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(xml, 'application/xml');
  } catch (error) {
    throw new OpdsError('parse', 'El catálogo OPDS no se pudo leer: el XML no es válido.', { cause: error });
  }
  const root = doc.documentElement;
  const errorNode = root?.localName === 'parsererror' ? root : doc.getElementsByTagName('parsererror')[0];
  if (!root || errorNode) {
    throw new OpdsError('parse', 'El catálogo OPDS no se pudo leer: el XML no es válido.');
  }
  return doc;
}

function elementChildren(parent: Element, name?: string): Element[] {
  const result: Element[] = [];
  const nodes = Array.from(parent.childNodes);
  for (const node of nodes) {
    if (node.nodeType !== 1) continue;
    const element = node as Element;
    if (!name || element.localName === name) result.push(element);
  }
  return result;
}

function firstChildText(parent: Element, name: string): string | undefined {
  const child = elementChildren(parent, name)[0];
  return child?.textContent ?? undefined;
}

function isThumbnailRel(rel: string): boolean {
  return (
    rel === 'http://opds-spec.org/image/thumbnail' ||
    rel === 'http://opds-spec.org/cover-thumbnail' ||
    rel === 'http://opds-spec.org/thumbnail' ||
    rel === 'thumbnail' ||
    rel === 'x-stanza-cover-image-thumbnail'
  );
}

function isCoverRel(rel: string): boolean {
  return (
    rel === 'http://opds-spec.org/image' ||
    rel === 'http://opds-spec.org/cover' ||
    rel === 'cover' ||
    rel === 'x-stanza-cover-image'
  );
}

function atomLink(element: Element, baseUrl: string): OpdsLink | undefined {
  const rawHref = element.getAttribute('href');
  const rel = (element.getAttribute('rel') ?? '').trim() || 'alternate';
  const templated = element.getAttribute('templated') === 'true';
  const href =
    rawHref && (rawHref.includes('{') || templated)
      ? resolveOpdsTemplate(rawHref, baseUrl)
      : resolveOpdsHref(rawHref, baseUrl);
  if (!href) return undefined;
  const link: OpdsLink = { rel, href };
  const type = element.getAttribute('type')?.trim();
  if (type) link.type = type;
  const title = element.getAttribute('title')?.trim();
  if (title) link.title = title;
  if (templated) link.templated = true;
  const length = parseLength(element.getAttribute('length'));
  if (length) link.length = length;
  return link;
}

function parseAtomEntry(entry: Element, feedUrl: string, index: number, feedId: string): OpdsEntry {
  const links: OpdsLink[] = [];
  for (const linkElement of elementChildren(entry, 'link')) {
    const link = atomLink(linkElement, feedUrl);
    if (link) links.push(link);
  }
  const acquisitions: OpdsAcquisition[] = [];
  const unsupported = new Set<string>();
  for (const link of links) {
    if (!isAcquisitionRel(link.rel)) continue;
    const type = link.type ?? '';
    const format =
      mimeToFormat(type) ?? (!type || type.toLowerCase().includes('octet-stream') ? formatFromHref(link.href) : null);
    if (format) {
      if (!acquisitions.some((item) => item.href === link.href && item.format === format)) {
        acquisitions.push({
          href: link.href,
          type: type || (format === 'epub' ? 'application/epub+zip' : 'application/pdf'),
          title: link.title,
          rel: link.rel,
          format,
          size: link.length,
        });
      }
    } else if (type) {
      unsupported.add(type);
    }
  }

  let coverUrl: string | undefined;
  let thumbnailUrl: string | undefined;
  for (const linkElement of elementChildren(entry, 'link')) {
    const rel = (linkElement.getAttribute('rel') ?? '').trim().toLowerCase();
    const href = resolveImageHref(linkElement.getAttribute('href'), feedUrl);
    if (!href) continue;
    if (!thumbnailUrl && isThumbnailRel(rel)) thumbnailUrl = href;
    if (!coverUrl && isCoverRel(rel)) coverUrl = href;
  }

  const navLink = links.find(
    (link) =>
      link.rel === 'subsection' ||
      link.rel.startsWith('http://opds-spec.org/sort/') ||
      link.rel.startsWith('https://opds-spec.org/sort/') ||
      link.rel === 'http://opds-spec.org/facet' ||
      ((link.type ?? '').toLowerCase().includes('opds-catalog') &&
        !isAcquisitionRel(link.rel) &&
        link.rel !== 'self'),
  );
  const isNavigation = acquisitions.length === 0 && Boolean(navLink);

  const authors: string[] = [];
  for (const authorElement of elementChildren(entry, 'author')) {
    const name = cleanText(firstChildText(authorElement, 'name') ?? firstChildText(authorElement, 'email'), 200);
    if (name && !authors.includes(name)) authors.push(name);
  }

  const id =
    cleanText(firstChildText(entry, 'id'), 300) ??
    links.find((link) => link.rel === 'alternate' || link.rel === 'self')?.href ??
    `${feedId}#entry-${index + 1}`;
  const summary = cleanText(firstChildText(entry, 'summary') ?? firstChildText(entry, 'content'), 800);
  const size = acquisitions.find((item) => item.size)?.size ?? links.find((link) => isAcquisitionRel(link.rel) && link.length)?.length;

  return {
    id,
    title: cleanText(firstChildText(entry, 'title'), 300) ?? 'Sin título',
    authors,
    summary,
    language: cleanText(firstChildText(entry, 'language'), 40),
    publisher: cleanText(firstChildText(entry, 'publisher'), 200),
    updated: cleanText(firstChildText(entry, 'updated') ?? firstChildText(entry, 'published'), 40),
    links,
    acquisitions,
    unsupportedTypes: [...unsupported],
    coverUrl,
    thumbnailUrl,
    size,
    isNavigation,
    navigationUrl: isNavigation ? navLink?.href : undefined,
  };
}

function applySearchLinks(feed: OpdsFeed, links: OpdsLink[]): void {
  const searchLinks = links.filter((link) => link.rel === 'search');
  if (searchLinks.length === 0) return;
  for (const link of searchLinks) {
    if ((link.type ?? '').toLowerCase().includes('opensearchdescription')) {
      feed.searchDescriptionUrl = link.href;
      return;
    }
  }
  for (const link of searchLinks) {
    const template = normalizeSearchTemplate(link.href);
    if (template.includes('{searchTerms}')) {
      feed.searchTemplate = template;
      return;
    }
  }
  feed.searchNote = 'El catálogo anuncia búsqueda, pero no publica una plantilla OpenSearch utilizable.';
}

function parseAtomFeed(xml: string, feedUrl: string): OpdsFeed {
  const doc = parseXml(xml);
  const root = doc.documentElement;
  if (root.localName !== 'feed') {
    throw new OpdsError(
      'not-opds',
      `La dirección responde con un documento XML (${root.localName}), pero no con un catálogo OPDS.`,
    );
  }
  const feedId = cleanText(firstChildText(root, 'id'), 300) ?? feedUrl;
  const links: OpdsLink[] = [];
  for (const linkElement of elementChildren(root, 'link')) {
    const link = atomLink(linkElement, feedUrl);
    if (link) links.push(link);
  }
  const entries: OpdsEntry[] = [];
  elementChildren(root, 'entry').forEach((entry, index) => {
    entries.push(parseAtomEntry(entry, feedUrl, index, feedId));
  });
  const feed: OpdsFeed = {
    id: feedId,
    title: cleanText(firstChildText(root, 'title'), 300) ?? hostLabel(feedUrl),
    subtitle: cleanText(firstChildText(root, 'subtitle'), 400),
    version: '1.2',
    url: feedUrl,
    links,
    entries,
    nextHref: links.find((link) => link.rel === 'next')?.href,
  };
  applySearchLinks(feed, links);
  return feed;
}

/** Lee una descripción OpenSearch (XML) y devuelve la plantilla Atom con `{searchTerms}`. */
export function parseOpenSearchDescription(xml: string, baseUrl: string): string | undefined {
  const doc = parseXml(xml);
  const root = doc.documentElement;
  if (root.localName.toLowerCase() !== 'opensearchdescription') return undefined;
  const urlElements = Array.from(root.getElementsByTagName('*')).filter((element) => element.localName.toLowerCase() === 'url');
  const candidates = urlElements
    .map((element) => ({
      type: (element.getAttribute('type') ?? '').toLowerCase(),
      template: element.getAttribute('template') ?? '',
    }))
    .filter((candidate) => candidate.template);
  const preferred =
    candidates.find((candidate) => candidate.type.includes('atom') || candidate.type.includes('opds')) ??
    candidates.find((candidate) => candidate.type.includes('xml') && !candidate.type.includes('html'));
  if (!preferred) return undefined;
  const template = resolveOpdsTemplate(normalizeSearchTemplate(preferred.template), baseUrl);
  if (!template || !template.includes('{searchTerms}')) return undefined;
  return template;
}

/* ------------------------------ OPDS 2.0 (JSON) ------------------------------ */

function opds2Link(item: unknown, baseUrl: string): OpdsLink | undefined {
  if (!isRecord(item)) return undefined;
  const rawHref = str(item.href);
  if (!rawHref) return undefined;
  const templated = item.templated === true || rawHref.includes('{');
  const href = templated
    ? resolveOpdsTemplate(normalizeSearchTemplate(rawHref), baseUrl)
    : resolveOpdsHref(rawHref, baseUrl);
  if (!href) return undefined;
  const link: OpdsLink = { rel: str(item.rel) ?? 'self', href };
  const type = str(item.type);
  if (type) link.type = type;
  const title = str(item.title);
  if (title) link.title = title;
  if (templated) link.templated = true;
  const length =
    typeof item.length === 'number' ? item.length : parseLength(typeof item.length === 'string' ? item.length : undefined);
  if (length && length > 0) link.length = Math.round(length);
  return link;
}

function opds2Authors(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  const names: string[] = [];
  for (const item of list) {
    const name = typeof item === 'string' ? str(item) : isRecord(item) ? str(item.name) : undefined;
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

function opds2NavigationEntry(item: unknown, baseUrl: string): OpdsEntry | undefined {
  if (!isRecord(item)) return undefined;
  const href = resolveOpdsHref(str(item.href), baseUrl);
  if (!href) return undefined;
  const rel = str(item.rel) ?? 'subsection';
  const type = str(item.type);
  const properties = isRecord(item.properties) ? item.properties : undefined;
  return {
    id: str(item.id) ?? href,
    title: str(item.title) ?? hostLabel(href),
    authors: [],
    summary: str(properties?.summary),
    links: [{ rel, href, ...(type ? { type } : {}) }],
    acquisitions: [],
    unsupportedTypes: [],
    isNavigation: true,
    navigationUrl: href,
  };
}

function opds2PublicationEntry(item: unknown, baseUrl: string): OpdsEntry | undefined {
  if (!isRecord(item)) return undefined;
  const metadata = isRecord(item.metadata) ? item.metadata : {};
  const rawLinks = Array.isArray(item.links) ? item.links : [];
  const links: OpdsLink[] = [];
  for (const rawLink of rawLinks) {
    const link = opds2Link(rawLink, baseUrl);
    if (link) links.push(link);
  }
  const acquisitions: OpdsAcquisition[] = [];
  const unsupported = new Set<string>();
  for (const link of links) {
    if (!isAcquisitionRel(link.rel)) continue;
    const type = link.type ?? '';
    const format =
      mimeToFormat(type) ?? (!type || type.toLowerCase().includes('octet-stream') ? formatFromHref(link.href) : null);
    if (format) {
      if (!acquisitions.some((entry) => entry.href === link.href && entry.format === format)) {
        acquisitions.push({
          href: link.href,
          type: type || (format === 'epub' ? 'application/epub+zip' : 'application/pdf'),
          title: link.title,
          rel: link.rel,
          format,
          size: link.length,
        });
      }
    } else if (type) {
      unsupported.add(type);
    }
  }

  let coverUrl: string | undefined;
  let thumbnailUrl: string | undefined;
  const images = Array.isArray(item.images) ? item.images : [];
  for (const image of images) {
    if (!isRecord(image)) continue;
    const href = resolveImageHref(str(image.href), baseUrl);
    if (!href) continue;
    const rel = (str(image.rel) ?? '').toLowerCase();
    const isThumb = rel.includes('thumbnail') || rel === 'thumb';
    if (!thumbnailUrl && isThumb) thumbnailUrl = href;
    if (!coverUrl && !isThumb) coverUrl = href;
  }
  if (!coverUrl) coverUrl = thumbnailUrl;

  const languageValue = metadata.language;
  const language = Array.isArray(languageValue) ? str(languageValue[0]) : str(languageValue);
  const publisherValue = metadata.publisher;
  const publisher = str(publisherValue) ?? (isRecord(publisherValue) ? str(publisherValue.name) : undefined);
  const title = str(metadata.title) ?? 'Sin título';
  const id = str(metadata.identifier) ?? links[0]?.href ?? title;
  const size = acquisitions.find((entry) => entry.size)?.size;

  return {
    id,
    title,
    authors: opds2Authors(metadata.author),
    summary: str(metadata.description),
    language,
    publisher,
    updated: str(metadata.modified),
    links,
    acquisitions,
    unsupportedTypes: [...unsupported],
    coverUrl,
    thumbnailUrl,
    size,
    isNavigation: false,
  };
}

function collectOpds2Items(container: Record<string, unknown>, baseUrl: string, out: OpdsEntry[], depth: number): void {
  if (depth > 3) return;
  const navigation = Array.isArray(container.navigation) ? container.navigation : [];
  for (const item of navigation) {
    const entry = opds2NavigationEntry(item, baseUrl);
    if (entry) out.push(entry);
  }
  const publications = Array.isArray(container.publications) ? container.publications : [];
  for (const item of publications) {
    const entry = opds2PublicationEntry(item, baseUrl);
    if (entry) out.push(entry);
  }
  const groups = Array.isArray(container.groups) ? container.groups : [];
  for (const group of groups) {
    if (isRecord(group)) collectOpds2Items(group, baseUrl, out, depth + 1);
  }
}

function parseOpds2Feed(data: unknown, feedUrl: string): OpdsFeed {
  if (!isRecord(data)) {
    throw new OpdsError('not-opds', 'La dirección responde con JSON, pero no parece un catálogo OPDS 2.0.');
  }
  const metadata = isRecord(data.metadata) ? data.metadata : undefined;
  const rawLinks = Array.isArray(data.links) ? data.links : [];
  const links: OpdsLink[] = [];
  for (const rawLink of rawLinks) {
    const link = opds2Link(rawLink, feedUrl);
    if (link) links.push(link);
  }
  const hasContent =
    Array.isArray(data.navigation) || Array.isArray(data.publications) || Array.isArray(data.groups);
  const selfLink = links.some((link) => link.rel === 'self' && (link.type ?? '').includes('opds+json'));
  if (!metadata && !hasContent && !selfLink) {
    throw new OpdsError('not-opds', 'La dirección responde con JSON, pero no parece un catálogo OPDS 2.0.');
  }
  const entries: OpdsEntry[] = [];
  collectOpds2Items(data, feedUrl, entries, 0);
  const feed: OpdsFeed = {
    id: str(metadata?.identifier) ?? feedUrl,
    title: str(metadata?.title) ?? hostLabel(feedUrl),
    subtitle: str(metadata?.subtitle),
    version: '2.0',
    url: feedUrl,
    links,
    entries,
    nextHref: links.find((link) => link.rel === 'next')?.href,
  };
  applySearchLinks(feed, links);
  return feed;
}

/**
 * Interpreta el cuerpo de un feed OPDS (Atom/XML o JSON) y lo normaliza.
 * Lanza `OpdsError('not-opds')` si no es un catálogo y `OpdsError('parse')` si
 * el documento está dañado.
 */
export function parseOpdsDocument(body: string, url: string, contentType?: string): OpdsFeed {
  const trimmed = body.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new OpdsError('not-opds', 'La dirección respondió con un documento vacío.');
  }
  const mime = (contentType ?? '').toLowerCase();
  if (mime.includes('text/html') || /^<!doctype html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) {
    throw new OpdsError(
      'not-opds',
      'La dirección responde con una página web, no con un catálogo OPDS. Comprueba que es la URL del catálogo (suele terminar en /opds o .opds).',
    );
  }
  const looksJson = trimmed.startsWith('{') || trimmed.startsWith('[');
  const looksXml = trimmed.startsWith('<');
  if (looksJson || (mime.includes('json') && !looksXml)) {
    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch (error) {
      throw new OpdsError('parse', 'El catálogo OPDS 2.0 no se pudo leer: el JSON no es válido.', { cause: error });
    }
    return parseOpds2Feed(data, url);
  }
  if (looksXml || mime.includes('xml') || mime.includes('atom')) {
    return parseAtomFeed(trimmed, url);
  }
  throw new OpdsError(
    'not-opds',
    'La dirección responde, pero no parece un catálogo OPDS (ni Atom/XML ni JSON de OPDS 2.0).',
  );
}
