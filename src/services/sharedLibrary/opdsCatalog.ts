/**
 * Generador del catálogo OPDS 1.2 (Atom/XML) de una «Biblioteca compartida».
 *
 * El ZIP que produce Pliego es un sitio estático: este módulo escribe los
 * feeds que lo describen, todos dentro de `opds/` y con enlaces RELATIVOS
 * entre ellos y hacia `../files/` y `../covers/`, para que la biblioteca
 * funcione en cualquier alojamiento (Cloudflare Pages, GitHub Pages…) sin
 * saber de antemano su dirección.
 *
 * Es un módulo puro (sin IndexedDB ni DOM): recibe los datos ya resueltos y
 * devuelve la lista de archivos de texto. Así se puede probar con el parser
 * OPDS real de Pliego.
 */
import { formatLabel } from '@/models/book';

export const SHARED_PAGE_SIZE = 50;
export const ATOM_NS = 'http://www.w3.org/2005/Atom';
export const DC_NS = 'http://purl.org/dc/elements/1.1/';
export const OPDS_NS = 'http://opds-spec.org/2010/catalog';
export const OPDS_NAVIGATION_TYPE = 'application/atom+xml;profile=opds-catalog;kind=navigation';
export const OPDS_ACQUISITION_TYPE = 'application/atom+xml;profile=opds-catalog;kind=acquisition';
export const OPDS_ACQUISITION_REL = 'http://opds-spec.org/acquisition';
export const OPDS_IMAGE_REL = 'http://opds-spec.org/image';
export const OPDS_THUMBNAIL_REL = 'http://opds-spec.org/image/thumbnail';
export const EPUB_MIME = 'application/epub+zip';
export const PDF_MIME = 'application/pdf';

/** Formatos que se pueden compartir en la biblioteca estática. */
export const SHAREABLE_FORMATS = ['epub', 'pdf'] as const;
export type ShareableFormat = (typeof SHAREABLE_FORMATS)[number];

export function isShareableFormat(format: string): format is ShareableFormat {
  return (SHAREABLE_FORMATS as readonly string[]).includes(format);
}

/** Tipo MIME con el que se anuncia cada archivo en el catálogo. */
export function mimeForFormat(format: ShareableFormat): string {
  return format === 'pdf' ? PDF_MIME : EPUB_MIME;
}

/** Extensión canónica de cada formato compartible. */
export function extensionForFormat(format: ShareableFormat): string {
  return format === 'pdf' ? 'pdf' : 'epub';
}

export interface SharedCatalogBook {
  /** Id local del libro (Book.id). */
  id: string;
  title: string;
  authors: string[];
  language?: string;
  publisher?: string;
  description?: string;
  /** Fecha de publicación o edición (cualquier formato que entienda Date). */
  issued?: string;
  /** Última modificación del libro (ISO). */
  updatedAt?: string;
  format: ShareableFormat;
  /** Archivo dentro de `files/` (solo el nombre, p. ej. `book_123.epub`). */
  file: { name: string; size?: number };
  /** Portada dentro de `covers/` (solo el nombre), si el libro tiene. */
  cover?: { name: string } | null;
  /** sha256 del archivo, si se conoce: da un id estable entre exportaciones. */
  checksum?: string;
}

export interface SharedCatalogInput {
  /** Nombre visible de la biblioteca. */
  name: string;
  subtitle?: string;
  /** Identificador estable de la biblioteca (para los URN de los feeds). */
  libraryId: string;
  /** Fecha de generación (ISO). */
  updatedAt: string;
  books: SharedCatalogBook[];
}

export interface CatalogFile {
  /** Ruta dentro del ZIP, con `opds/` delante. */
  path: string;
  content: string;
}

/* ------------------------------- utilidades ------------------------------- */

/** Escapa texto para XML (contenido y atributos) y retira caracteres no válidos. */
export function escapeXml(value: string): string {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cleanText(value: string | undefined | null, max?: number): string {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (max && text.length > max) return `${text.slice(0, max - 1).trimEnd()}…`;
  return text;
}

/** Convierte una fecha a RFC 3339 en UTC (`2024-05-01T10:00:00Z`); si no se entiende, usa el respaldo. */
export function toRfc3339(value: string | undefined | null, fallback: string): string {
  const raw = (value ?? '').trim();
  if (!raw) return fallback;
  let candidate = raw;
  if (/^\d{4}$/.test(candidate)) candidate = `${candidate}-01-01`;
  else if (/^\d{4}-\d{2}$/.test(candidate)) candidate = `${candidate}-01`;
  const date = new Date(candidate);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Fecha corta W3CDTF (`AAAA-MM-DD`) para `dc:issued`; undefined si no es una fecha válida. */
export function toDateOnly(value: string | undefined | null): string | undefined {
  const raw = (value ?? '').trim();
  if (!raw) return undefined;
  let candidate = raw;
  if (/^\d{4}$/.test(candidate)) candidate = `${candidate}-01-01`;
  else if (/^\d{4}-\d{2}$/.test(candidate)) candidate = `${candidate}-01`;
  const date = new Date(candidate);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString().slice(0, 10);
}

/** Nombre de archivo seguro para un id local. */
export function safeFileId(id: string): string {
  const clean = String(id ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'libro';
}

/** Nombre del archivo del libro dentro de `files/`. */
export function sharedBookFileName(book: Pick<SharedCatalogBook, 'id' | 'format'>): string {
  return `${safeFileId(book.id)}.${extensionForFormat(book.format)}`;
}

/** Nombre de la portada dentro de `covers/`. */
export function sharedCoverFileName(hash: string): string {
  return `${safeFileId(hash)}.jpg`;
}

/** Parte final de un URN a partir de un texto arbitrario. */
function urnToken(value: string): string {
  const clean = String(value ?? '')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'libro';
}

/** Slug legible para el nombre de archivo de un autor (`Cervantes, Miguel de` → `cervantes-miguel-de`). */
export function authorSlug(name: string): string {
  const clean = String(name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'autor';
}

export const UNKNOWN_AUTHOR_LABEL = 'Sin autor';

/* ------------------------------ piezas XML ------------------------------ */

interface FeedLink {
  rel: string;
  href: string;
  type: string;
  title?: string;
}

function renderLink(link: FeedLink): string {
  const title = link.title ? ` title="${escapeXml(link.title)}"` : '';
  return `  <link rel="${escapeXml(link.rel)}" href="${escapeXml(link.href)}" type="${escapeXml(link.type)}"${title}/>`;
}

function renderFeed(options: {
  id: string;
  title: string;
  subtitle?: string;
  updated: string;
  authorName: string;
  links: FeedLink[];
  entries: string[];
}): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<feed xmlns="${ATOM_NS}" xmlns:dc="${DC_NS}" xmlns:opds="${OPDS_NS}" xml:lang="es">`,
    `  <id>${escapeXml(options.id)}</id>`,
    `  <title type="text">${escapeXml(options.title)}</title>`,
    `  <updated>${escapeXml(options.updated)}</updated>`,
    `  <author><name>${escapeXml(options.authorName)}</name></author>`,
  ];
  if (options.subtitle) lines.push(`  <subtitle type="text">${escapeXml(options.subtitle)}</subtitle>`);
  for (const link of options.links) lines.push(renderLink(link));
  for (const entry of options.entries) lines.push(entry);
  lines.push('</feed>', '');
  return lines.join('\n');
}

function renderNavigationEntry(options: {
  id: string;
  title: string;
  updated: string;
  href: string;
  type: string;
  content: string;
}): string {
  return [
    '  <entry>',
    `    <id>${escapeXml(options.id)}</id>`,
    `    <title type="text">${escapeXml(options.title)}</title>`,
    `    <updated>${escapeXml(options.updated)}</updated>`,
    `    <content type="text">${escapeXml(options.content)}</content>`,
    `    <link rel="subsection" href="${escapeXml(options.href)}" type="${escapeXml(options.type)}"/>`,
    '  </entry>',
  ].join('\n');
}

function renderPublicationEntry(book: SharedCatalogBook, fallbackUpdated: string): string {
  const updated = toRfc3339(book.updatedAt, fallbackUpdated);
  // El id depende solo del libro (su sha256 si se conoce), no de la biblioteca:
  // así el mismo libro conserva su identidad si se comparte en otra biblioteca.
  const idBase = book.checksum ? `sha256:${book.checksum}` : `id:${book.id}`;
  const lines: string[] = [
    '  <entry>',
    `    <id>urn:pliego:book:${escapeXml(urnToken(idBase))}</id>`,
    `    <title type="text">${escapeXml(cleanText(book.title) || 'Sin título')}</title>`,
    `    <updated>${escapeXml(updated)}</updated>`,
  ];
  const authors = book.authors.map((name) => cleanText(name, 200)).filter(Boolean);
  for (const name of authors) lines.push(`    <author><name>${escapeXml(name)}</name></author>`);
  const language = cleanText(book.language, 40);
  if (language) lines.push(`    <dc:language>${escapeXml(language)}</dc:language>`);
  const publisher = cleanText(book.publisher, 200);
  if (publisher) lines.push(`    <dc:publisher>${escapeXml(publisher)}</dc:publisher>`);
  const issued = toDateOnly(book.issued);
  if (issued) lines.push(`    <dc:issued>${escapeXml(issued)}</dc:issued>`);
  const summary = cleanText(book.description, 1200);
  if (summary) lines.push(`    <summary type="text">${escapeXml(summary)}</summary>`);
  if (book.cover) {
    const coverHref = `../covers/${book.cover.name}`;
    lines.push(
      `    <link rel="${OPDS_IMAGE_REL}" href="${escapeXml(coverHref)}" type="image/jpeg"/>`,
      `    <link rel="${OPDS_THUMBNAIL_REL}" href="${escapeXml(coverHref)}" type="image/jpeg"/>`,
    );
  }
  const fileHref = `../files/${book.file.name}`;
  const length = book.file.size && book.file.size > 0 ? ` length="${Math.round(book.file.size)}"` : '';
  lines.push(
    `    <link rel="${OPDS_ACQUISITION_REL}" href="${escapeXml(fileHref)}" type="${escapeXml(
      mimeForFormat(book.format),
    )}"${length} title="${escapeXml(`Descargar ${book.format === 'pdf' ? 'PDF' : 'EPUB'}`)}"/>`,
    '  </entry>',
  );
  return lines.join('\n');
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function paginate<T>(items: T[], size: number): T[][] {
  if (items.length === 0) return [[]];
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += size) pages.push(items.slice(i, i + size));
  return pages;
}

/* ------------------------------- catálogo ------------------------------- */

/**
 * Construye todos los feeds del catálogo:
 * - `opds/catalog.xml`: feed de navegación raíz (self + start).
 * - `opds/todos-N.xml`: publicaciones, 50 por página, con rel next/previous.
 * - `opds/autores.xml`: índice de autores como navegación.
 * - `opds/autor-<slug>-N.xml`: publicaciones de cada autor, 50 por página.
 */
export function buildSharedCatalog(input: SharedCatalogInput): CatalogFile[] {
  const name = cleanText(input.name) || 'Biblioteca compartida';
  const updated = toRfc3339(input.updatedAt, new Date(0).toISOString());
  const libraryId = urnToken(input.libraryId);
  const books = [...input.books].sort((a, b) =>
    cleanText(a.title).localeCompare(cleanText(b.title), 'es', { sensitivity: 'base' }),
  );
  const files: CatalogFile[] = [];

  /* --- Publicaciones: todas --- */
  const pages = paginate(books, SHARED_PAGE_SIZE);
  pages.forEach((pageBooks, index) => {
    const number = index + 1;
    const total = pages.length;
    const links: FeedLink[] = [
      { rel: 'self', href: `todos-${number}.xml`, type: OPDS_ACQUISITION_TYPE },
      { rel: 'start', href: 'catalog.xml', type: OPDS_NAVIGATION_TYPE },
      { rel: 'up', href: 'catalog.xml', type: OPDS_NAVIGATION_TYPE },
    ];
    if (number > 1) links.push({ rel: 'previous', href: `todos-${number - 1}.xml`, type: OPDS_ACQUISITION_TYPE });
    if (number < total) links.push({ rel: 'next', href: `todos-${number + 1}.xml`, type: OPDS_ACQUISITION_TYPE });
    links.push({ rel: 'first', href: 'todos-1.xml', type: OPDS_ACQUISITION_TYPE });
    links.push({ rel: 'last', href: `todos-${total}.xml`, type: OPDS_ACQUISITION_TYPE });
    const entries = pageBooks.map((book) => renderPublicationEntry(book, updated));
    files.push({
      path: `opds/todos-${number}.xml`,
      content: renderFeed({
        id: `urn:pliego:library:${libraryId}:todos:${number}`,
        title: total > 1 ? `Todos los libros (${number} de ${total})` : 'Todos los libros',
        subtitle: total > 1 ? `Página ${number} de ${total} · ${plural(books.length, 'libro', 'libros')}` : plural(books.length, 'libro', 'libros'),
        updated,
        authorName: name,
        links,
        entries,
      }),
    });
  });

  /* --- Autores --- */
  interface AuthorGroup {
    name: string;
    slug: string;
    books: SharedCatalogBook[];
  }
  const groups = new Map<string, AuthorGroup>();
  const usedSlugs = new Map<string, string>();
  const groupFor = (authorName: string): AuthorGroup => {
    const existing = groups.get(authorName);
    if (existing) return existing;
    const base = authorSlug(authorName);
    let slug = base;
    let suffix = 2;
    while (usedSlugs.has(slug) && usedSlugs.get(slug) !== authorName) {
      slug = `${base}-${suffix}`;
      suffix += 1;
    }
    usedSlugs.set(slug, authorName);
    const group: AuthorGroup = { name: authorName, slug, books: [] };
    groups.set(authorName, group);
    return group;
  };
  for (const book of books) {
    const authors = book.authors.map((author) => cleanText(author, 200)).filter(Boolean);
    const unique = [...new Set(authors.length > 0 ? authors : [UNKNOWN_AUTHOR_LABEL])];
    for (const author of unique) groupFor(author).books.push(book);
  }
  const authorGroups = [...groups.values()].sort((a, b) => {
    // «Sin autor» siempre al final.
    if (a.name === UNKNOWN_AUTHOR_LABEL) return 1;
    if (b.name === UNKNOWN_AUTHOR_LABEL) return -1;
    return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
  });
  const authorEntries = authorGroups.map((group) =>
    renderNavigationEntry({
      id: `urn:pliego:library:${libraryId}:autor:${group.slug}`,
      title: group.name,
      updated,
      href: `autor-${group.slug}-1.xml`,
      type: OPDS_ACQUISITION_TYPE,
      content: plural(group.books.length, 'libro', 'libros'),
    }),
  );
  files.push({
    path: 'opds/autores.xml',
    content: renderFeed({
      id: `urn:pliego:library:${libraryId}:autores`,
      title: 'Autores',
      subtitle: plural(authorGroups.length, 'autor', 'autores'),
      updated,
      authorName: name,
      links: [
        { rel: 'self', href: 'autores.xml', type: OPDS_NAVIGATION_TYPE },
        { rel: 'start', href: 'catalog.xml', type: OPDS_NAVIGATION_TYPE },
        { rel: 'up', href: 'catalog.xml', type: OPDS_NAVIGATION_TYPE },
      ],
      entries: authorEntries,
    }),
  });
  for (const group of authorGroups) {
    const groupPages = paginate(group.books, SHARED_PAGE_SIZE);
    groupPages.forEach((pageBooks, index) => {
      const number = index + 1;
      const total = groupPages.length;
      const links: FeedLink[] = [
        { rel: 'self', href: `autor-${group.slug}-${number}.xml`, type: OPDS_ACQUISITION_TYPE },
        { rel: 'start', href: 'catalog.xml', type: OPDS_NAVIGATION_TYPE },
        { rel: 'up', href: 'autores.xml', type: OPDS_NAVIGATION_TYPE },
      ];
      if (number > 1) {
        links.push({ rel: 'previous', href: `autor-${group.slug}-${number - 1}.xml`, type: OPDS_ACQUISITION_TYPE });
      }
      if (number < total) {
        links.push({ rel: 'next', href: `autor-${group.slug}-${number + 1}.xml`, type: OPDS_ACQUISITION_TYPE });
      }
      const entries = pageBooks.map((book) => renderPublicationEntry(book, updated));
      files.push({
        path: `opds/autor-${group.slug}-${number}.xml`,
        content: renderFeed({
          id: `urn:pliego:library:${libraryId}:autor:${group.slug}:${number}`,
          title: total > 1 ? `${group.name} (${number} de ${total})` : group.name,
          subtitle: plural(group.books.length, 'libro', 'libros'),
          updated,
          authorName: name,
          links,
          entries,
        }),
      });
    });
  }

  /* --- Raíz: feed de navegación --- */
  const rootEntries = [
    renderNavigationEntry({
      id: `urn:pliego:library:${libraryId}:todos`,
      title: 'Todos los libros',
      updated,
      href: 'todos-1.xml',
      type: OPDS_ACQUISITION_TYPE,
      content: plural(books.length, 'libro', 'libros'),
    }),
    renderNavigationEntry({
      id: `urn:pliego:library:${libraryId}:autores`,
      title: 'Por autor',
      updated,
      href: 'autores.xml',
      type: OPDS_NAVIGATION_TYPE,
      content: plural(authorGroups.length, 'autor', 'autores'),
    }),
  ];
  const root = renderFeed({
    id: `urn:pliego:library:${libraryId}`,
    title: name,
    subtitle:
      cleanText(input.subtitle) ||
      `${plural(books.length, 'libro', 'libros')} en EPUB y PDF · Biblioteca compartida con Pliego`,
    updated,
    authorName: name,
    links: [
      { rel: 'self', href: 'catalog.xml', type: OPDS_NAVIGATION_TYPE },
      { rel: 'start', href: 'todos-1.xml', type: OPDS_ACQUISITION_TYPE },
    ],
    entries: rootEntries,
  });
  files.unshift({ path: 'opds/catalog.xml', content: root });
  return files;
}

/** Comprueba que un formato de libro se puede compartir (y avisa con un texto claro si no). */
export function describeUnshareableFormat(format: string): string {
  if (isShareableFormat(format)) return '';
  return `Formato no admitido: ${formatLabel(format)}. Solo se comparten EPUB y PDF.`;
}
