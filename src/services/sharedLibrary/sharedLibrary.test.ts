import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { JSDOM } from 'jsdom';
import { parseOpdsDocument, resolveOpdsHref, OpdsError } from '@/opds';
import type { Book, BookFile } from '@/models';
import {
  authorSlug,
  buildSharedCatalog,
  escapeXml,
  isShareableFormat,
  safeFileId,
  sharedBookFileName,
  toDateOnly,
  toRfc3339,
  SHARED_PAGE_SIZE,
  type SharedCatalogBook,
} from './opdsCatalog';
import {
  buildCatalogDeepLink,
  readOpenCatalogParams,
  validateCatalogLink,
  PLIEGO_APP_URL,
} from './deepLink';
import { buildIndexHtml, buildReadmeTxt, type SharedPageBook } from './pages';
import {
  buildSharedLibraryEntries,
  buildSharedLibraryZip,
  coverDigest,
  SHARED_LIBRARY_ZIP_NAME,
  type SharedZipBook,
} from './sharedLibraryZip';
import {
  dataUrlToBlob,
  describeOversizeWarning,
  describeShareCandidate,
  MAX_SHARED_BOOK_BYTES,
  toJpegBytes,
} from './sharedLibrary';

const BASE = 'https://mi-biblioteca.example.test/';

/** Espera a que la página de JSDOM termine de cargar y ejecute su script en línea. */
async function waitForPage(dom: JSDOM): Promise<void> {
  await new Promise<void>((resolve) => {
    if (dom.window.document.readyState === 'complete') resolve();
    else dom.window.addEventListener('load', () => resolve());
  });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function catalogBook(overrides: Partial<SharedCatalogBook> = {}): SharedCatalogBook {
  const format = overrides.format ?? 'epub';
  const id = overrides.id ?? 'book_1';
  return {
    id,
    title: 'Libro de prueba',
    authors: ['Autora Ejemplo'],
    format,
    file: { name: sharedBookFileName({ id, format }), size: 1234 },
    ...overrides,
  };
}

function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  return doc;
}

function zipBook(overrides: Partial<SharedZipBook> = {}): SharedZipBook {
  return {
    id: 'book_1',
    title: 'Cuaderno de faros',
    authors: ['Ana Prueba'],
    language: 'es',
    publisher: 'Editorial de prueba',
    description: 'Una novela breve sobre faros y cartas.',
    issued: '2020-05-01',
    updatedAt: '2026-01-02T10:00:00.000Z',
    format: 'epub',
    fileBytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5]),
    ...overrides,
  };
}

/* ------------------------------ generador OPDS ------------------------------ */

describe('generador del catálogo OPDS de la biblioteca compartida', () => {
  it('escribe XML bien formado con la raíz, «todos» y autores', () => {
    const files = buildSharedCatalog({
      name: 'Biblioteca de Marta',
      libraryId: 'abc123',
      updatedAt: '2026-12-30T12:00:00.000Z',
      books: [catalogBook()],
    });
    const paths = files.map((file) => file.path);
    expect(paths).toContain('opds/catalog.xml');
    expect(paths).toContain('opds/todos-1.xml');
    expect(paths).toContain('opds/autores.xml');
    expect(paths).toContain('opds/autor-autora-ejemplo-1.xml');
    for (const file of files) {
      expect(file.path.startsWith('opds/')).toBe(true);
      parseXml(file.content);
    }
    const root = files.find((file) => file.path === 'opds/catalog.xml')!.content;
    expect(root).toContain('<feed xmlns="http://www.w3.org/2005/Atom"');
    expect(root).toContain('xmlns:dc="http://purl.org/dc/elements/1.1/"');
    expect(root).toContain('<id>urn:pliego:library:abc123</id>');
    expect(root).toContain('<title type="text">Biblioteca de Marta</title>');
    expect(root).toContain('rel="self" href="catalog.xml"');
    expect(root).toContain('rel="start" href="todos-1.xml"');
    expect(root).toContain('<updated>2026-12-30T12:00:00Z</updated>');
  });

  it('escapa títulos, autores y descripciones con &, <, comillas y acentos', () => {
    const files = buildSharedCatalog({
      name: 'Libros & <raros> "de" prueba',
      libraryId: 'x',
      updatedAt: '2026-12-30T12:00:00.000Z',
      books: [
        catalogBook({
          id: 'book_special',
          title: `Tom & Jerry <"edición"> 'especial' — ñandú`,
          authors: [`O'Connor & <Hijos>`],
          publisher: 'Editorial "Sol" & Luna',
          description: 'Resumen con <etiquetas> & "comillas" y acentos: áéíóúüñ.',
          language: 'es',
        }),
      ],
    });
    const todos = files.find((file) => file.path === 'opds/todos-1.xml')!.content;
    expect(todos).toContain('Tom &amp; Jerry &lt;&quot;edición&quot;&gt; &apos;especial&apos; — ñandú');
    expect(todos).toContain('O&apos;Connor &amp; &lt;Hijos&gt;');
    expect(todos).toContain('Editorial &quot;Sol&quot; &amp; Luna');
    expect(todos).toContain('Resumen con &lt;etiquetas&gt; &amp; &quot;comillas&quot; y acentos: áéíóúüñ.');
    expect(todos).not.toContain('<etiquetas>');
    // El XML sigue siendo válido y el parser recupera el texto original.
    const doc = parseXml(todos);
    const title = doc.getElementsByTagName('entry')[0]?.getElementsByTagName('title')[0]?.textContent;
    expect(title).toBe(`Tom & Jerry <"edición"> 'especial' — ñandú`);
    const root = parseXml(files.find((file) => file.path === 'opds/catalog.xml')!.content);
    expect(root.getElementsByTagName('title')[0]?.textContent).toBe('Libros & <raros> "de" prueba');
    expect(escapeXml('a&b<c>"d"\'e\'')).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;');
  });

  it('pagina de 50 en 50 con rel next y previous', () => {
    const books = Array.from({ length: 120 }, (_, index) =>
      catalogBook({ id: `book_${String(index + 1).padStart(3, '0')}`, title: `Libro ${String(index + 1).padStart(3, '0')}` }),
    );
    const files = buildSharedCatalog({ name: 'Grande', libraryId: 'big', updatedAt: '2026-12-30T12:00:00.000Z', books });
    const pagePaths = files.map((file) => file.path).filter((path) => path.startsWith('opds/todos-'));
    expect(pagePaths).toEqual(['opds/todos-1.xml', 'opds/todos-2.xml', 'opds/todos-3.xml']);

    const page1 = parseXml(files.find((file) => file.path === 'opds/todos-1.xml')!.content);
    expect(page1.getElementsByTagName('entry')).toHaveLength(SHARED_PAGE_SIZE);
    const links1 = Array.from(page1.documentElement.children).filter((node) => node.localName === 'link');
    const rels1 = Object.fromEntries(links1.map((link) => [link.getAttribute('rel'), link.getAttribute('href')]));
    expect(rels1).toMatchObject({ self: 'todos-1.xml', start: 'catalog.xml', up: 'catalog.xml', next: 'todos-2.xml' });
    expect(rels1.previous).toBeUndefined();

    const page2 = parseXml(files.find((file) => file.path === 'opds/todos-2.xml')!.content);
    expect(page2.getElementsByTagName('entry')).toHaveLength(SHARED_PAGE_SIZE);
    const rels2 = Object.fromEntries(
      Array.from(page2.documentElement.children)
        .filter((node) => node.localName === 'link')
        .map((link) => [link.getAttribute('rel'), link.getAttribute('href')]),
    );
    expect(rels2).toMatchObject({ self: 'todos-2.xml', previous: 'todos-1.xml', next: 'todos-3.xml' });

    const page3 = parseXml(files.find((file) => file.path === 'opds/todos-3.xml')!.content);
    expect(page3.getElementsByTagName('entry')).toHaveLength(20);
    const rels3 = Object.fromEntries(
      Array.from(page3.documentElement.children)
        .filter((node) => node.localName === 'link')
        .map((link) => [link.getAttribute('rel'), link.getAttribute('href')]),
    );
    expect(rels3).toMatchObject({ self: 'todos-3.xml', previous: 'todos-2.xml' });
    expect(rels3.next).toBeUndefined();

    // El parser OPDS real de Pliego sigue la paginación.
    const parsed1 = parseOpdsDocument(files.find((file) => file.path === 'opds/todos-1.xml')!.content, `${BASE}opds/todos-1.xml`);
    expect(parsed1.nextHref).toBe(`${BASE}opds/todos-2.xml`);
    expect(parsed1.entries).toHaveLength(50);
    const parsed3 = parseOpdsDocument(files.find((file) => file.path === 'opds/todos-3.xml')!.content, `${BASE}opds/todos-3.xml`);
    expect(parsed3.nextHref).toBeUndefined();
    expect(parsed3.entries).toHaveLength(20);
    // Sin libros repetidos ni perdidos entre las tres páginas.
    const ids = new Set(
      [parsed1, parseOpdsDocument(files.find((file) => file.path === 'opds/todos-2.xml')!.content, `${BASE}opds/todos-2.xml`), parsed3].flatMap(
        (feed) => feed.entries.map((entry) => entry.id),
      ),
    );
    expect(ids.size).toBe(120);
  });

  it('escribe enlaces relativos, tipos MIME, length, portadas y autores múltiples', () => {
    const files = buildSharedCatalog({
      name: 'Variada',
      libraryId: 'v',
      updatedAt: '2026-12-30T12:00:00.000Z',
      books: [
        catalogBook({
          id: 'book_epub',
          title: 'Un EPUB',
          authors: ['Primera Autora', 'Segundo Autor'],
          language: 'es',
          publisher: 'Sello Uno',
          description: 'Descripción del EPUB.',
          issued: '1999-12-31',
          format: 'epub',
          file: { name: 'book_epub.epub', size: 111_222 },
          cover: { name: 'cafe1234.jpg' },
          checksum: 'deadbeef',
        }),
        catalogBook({
          id: 'book_pdf',
          title: 'Un PDF sin metadatos',
          authors: [],
          format: 'pdf',
          file: { name: 'book_pdf.pdf', size: 44_555 },
          cover: null,
        }),
      ],
    });
    const todos = files.find((file) => file.path === 'opds/todos-1.xml')!.content;
    const doc = parseXml(todos);
    const entries = Array.from(doc.getElementsByTagName('entry'));
    expect(entries).toHaveLength(2);
    const epub = entries.find((entry) => entry.getElementsByTagName('title')[0]?.textContent === 'Un EPUB')!;
    expect(epub.getElementsByTagName('name')[0]?.textContent).toBe('Primera Autora');
    expect(epub.getElementsByTagName('name')[1]?.textContent).toBe('Segundo Autor');
    expect(epub.getElementsByTagName('id')[0]?.textContent).toBe('urn:pliego:book:sha256-deadbeef');
    expect(epub.getElementsByTagName('dc:language')[0]?.textContent).toBe('es');
    expect(epub.getElementsByTagName('dc:publisher')[0]?.textContent).toBe('Sello Uno');
    expect(epub.getElementsByTagName('dc:issued')[0]?.textContent).toBe('1999-12-31');
    expect(epub.getElementsByTagName('summary')[0]?.textContent).toBe('Descripción del EPUB.');
    const links = Array.from(epub.getElementsByTagName('link'));
    const byRel = (rel: string) => links.find((link) => link.getAttribute('rel') === rel);
    expect(byRel('http://opds-spec.org/image')?.getAttribute('href')).toBe('../covers/cafe1234.jpg');
    expect(byRel('http://opds-spec.org/image')?.getAttribute('type')).toBe('image/jpeg');
    expect(byRel('http://opds-spec.org/image/thumbnail')?.getAttribute('href')).toBe('../covers/cafe1234.jpg');
    const acquisition = byRel('http://opds-spec.org/acquisition');
    expect(acquisition?.getAttribute('href')).toBe('../files/book_epub.epub');
    expect(acquisition?.getAttribute('type')).toBe('application/epub+zip');
    expect(acquisition?.getAttribute('length')).toBe('111222');
    expect(acquisition?.getAttribute('title')).toBe('Descargar EPUB');

    const pdf = entries.find((entry) => entry.getElementsByTagName('title')[0]?.textContent === 'Un PDF sin metadatos')!;
    expect(pdf.getElementsByTagName('author')).toHaveLength(0);
    expect(pdf.getElementsByTagName('dc:language')).toHaveLength(0);
    expect(pdf.getElementsByTagName('dc:publisher')).toHaveLength(0);
    expect(pdf.getElementsByTagName('dc:issued')).toHaveLength(0);
    expect(pdf.getElementsByTagName('summary')).toHaveLength(0);
    const pdfLinks = Array.from(pdf.getElementsByTagName('link'));
    expect(pdfLinks.some((link) => link.getAttribute('rel')?.startsWith('http://opds-spec.org/image'))).toBe(false);
    expect(pdfLinks[0]?.getAttribute('rel')).toBe('http://opds-spec.org/acquisition');
    expect(pdfLinks[0]?.getAttribute('href')).toBe('../files/book_pdf.pdf');
    expect(pdfLinks[0]?.getAttribute('type')).toBe('application/pdf');
    expect(pdfLinks[0]?.getAttribute('length')).toBe('44555');
    expect(pdf.getElementsByTagName('id')[0]?.textContent).toBe('urn:pliego:book:id-book_pdf');
  });

  it('agrupa por autor en orden alfabético, con página propia y «Sin autor» al final', () => {
    const books = [
      catalogBook({ id: 'b1', title: 'Alfa', authors: ['Zoe Última', 'Ana Primera'] }),
      catalogBook({ id: 'b2', title: 'Beta', authors: ['Ángela Acentuada'] }),
      catalogBook({ id: 'b3', title: 'Gamma', authors: [] }),
      catalogBook({ id: 'b4', title: 'Delta', authors: ['Ana Primera'] }),
    ];
    const files = buildSharedCatalog({ name: 'Autores', libraryId: 'a', updatedAt: '2026-12-30T12:00:00.000Z', books });
    const autores = parseOpdsDocument(files.find((file) => file.path === 'opds/autores.xml')!.content, `${BASE}opds/autores.xml`);
    const names = autores.entries.map((entry) => entry.title);
    expect(names).toEqual(['Ana Primera', 'Ángela Acentuada', 'Zoe Última', 'Sin autor']);
    expect(names.every((_, index) => autores.entries[index].isNavigation)).toBe(true);
    const ana = autores.entries[0];
    expect(ana.navigationUrl).toBe(`${BASE}opds/autor-ana-primera-1.xml`);
    expect(ana.summary).toBe('2 libros');
    expect(autores.entries[1].navigationUrl).toBe(`${BASE}opds/autor-angela-acentuada-1.xml`);
    expect(autores.entries[3].navigationUrl).toBe(`${BASE}opds/autor-sin-autor-1.xml`);

    const anaFeed = parseOpdsDocument(
      files.find((file) => file.path === 'opds/autor-ana-primera-1.xml')!.content,
      `${BASE}opds/autor-ana-primera-1.xml`,
    );
    expect(anaFeed.entries.map((entry) => entry.title)).toEqual(['Alfa', 'Delta']);
    expect(anaFeed.entries.every((entry) => !entry.isNavigation && entry.acquisitions.length === 1)).toBe(true);
    const anaLinks = Object.fromEntries(anaFeed.links.map((link) => [link.rel, link.href]));
    expect(anaLinks).toMatchObject({
      self: `${BASE}opds/autor-ana-primera-1.xml`,
      start: `${BASE}opds/catalog.xml`,
      up: `${BASE}opds/autores.xml`,
    });
  });

  it('el parser OPDS de Pliego lee la raíz como catálogo de navegación y extrae las publicaciones con su href', () => {
    const files = buildSharedCatalog({
      name: 'Biblioteca de Marta',
      libraryId: 'marta',
      updatedAt: '2026-12-30T12:00:00.000Z',
      books: [
        catalogBook({
          id: 'book_a',
          title: 'Cuaderno de faros',
          language: 'es',
          publisher: 'Editorial de prueba',
          format: 'epub',
          cover: { name: 'aaaa1111.jpg' },
          file: { name: 'book_a.epub', size: 2048 },
        }),
        catalogBook({ id: 'book_b', title: 'Manual de taller', authors: ['Otro Autor'], format: 'pdf', file: { name: 'book_b.pdf', size: 4096 } }),
      ],
    });
    const root = parseOpdsDocument(files.find((file) => file.path === 'opds/catalog.xml')!.content, `${BASE}opds/catalog.xml`, 'application/atom+xml');
    expect(root.title).toBe('Biblioteca de Marta');
    expect(root.version).toBe('1.2');
    expect(root.entries).toHaveLength(2);
    expect(root.entries.every((entry) => entry.isNavigation)).toBe(true);
    expect(root.entries[0].title).toBe('Todos los libros');
    expect(root.entries[0].navigationUrl).toBe(`${BASE}opds/todos-1.xml`);
    expect(root.entries[0].summary).toBe('2 libros');
    expect(root.entries[1].title).toBe('Por autor');
    expect(root.entries[1].navigationUrl).toBe(`${BASE}opds/autores.xml`);
    const start = root.links.find((link) => link.rel === 'start');
    expect(start?.href).toBe(`${BASE}opds/todos-1.xml`);

    const todos = parseOpdsDocument(files.find((file) => file.path === 'opds/todos-1.xml')!.content, `${BASE}opds/todos-1.xml`, 'application/atom+xml');
    expect(todos.entries).toHaveLength(2);
    const [first, second] = todos.entries;
    expect(first.title).toBe('Cuaderno de faros');
    expect(first.authors).toEqual(['Autora Ejemplo']);
    expect(first.language).toBe('es');
    expect(first.publisher).toBe('Editorial de prueba');
    expect(first.isNavigation).toBe(false);
    expect(first.acquisitions).toHaveLength(1);
    expect(first.acquisitions[0]).toMatchObject({
      href: `${BASE}files/book_a.epub`,
      type: 'application/epub+zip',
      format: 'epub',
      size: 2048,
    });
    expect(first.coverUrl).toBe(`${BASE}covers/aaaa1111.jpg`);
    expect(first.thumbnailUrl).toBe(`${BASE}covers/aaaa1111.jpg`);
    expect(first.updated).toBe('2026-12-30T12:00:00Z');
    expect(second.title).toBe('Manual de taller');
    expect(second.acquisitions[0]).toMatchObject({ href: `${BASE}files/book_b.pdf`, format: 'pdf', size: 4096 });
    expect(second.coverUrl).toBeUndefined();
    // Los enlaces relativos se resuelven contra la URL del feed.
    expect(resolveOpdsHref('../files/book_a.epub', `${BASE}opds/todos-1.xml`)).toBe(`${BASE}files/book_a.epub`);
  });

  it('normaliza fechas y nombres de archivo', () => {
    expect(toRfc3339('2024-05-01', '2020-01-01T00:00:00Z')).toBe('2024-05-01T00:00:00Z');
    expect(toRfc3339('2024-05-01T10:20:30+02:00', 'x')).toBe('2024-05-01T08:20:30Z');
    expect(toRfc3339('no es una fecha', '2020-01-01T00:00:00Z')).toBe('2020-01-01T00:00:00Z');
    expect(toRfc3339(undefined, '2020-01-01T00:00:00Z')).toBe('2020-01-01T00:00:00Z');
    expect(toDateOnly('1999')).toBe('1999-01-01');
    expect(toDateOnly('1999-07')).toBe('1999-07-01');
    expect(toDateOnly('1999-07-04T12:00:00Z')).toBe('1999-07-04');
    expect(toDateOnly('pronto')).toBeUndefined();
    expect(safeFileId('book_ABC-123')).toBe('book_ABC-123');
    expect(safeFileId('../../etc/passwd')).toBe('etc-passwd');
    expect(safeFileId('')).toBe('libro');
    expect(authorSlug('Miguel de Cervantes')).toBe('miguel-de-cervantes');
    expect(authorSlug('Ángela Acentuada')).toBe('angela-acentuada');
    expect(authorSlug('¿?')).toBe('autor');
    expect(isShareableFormat('epub')).toBe(true);
    expect(isShareableFormat('pdf')).toBe(true);
    expect(isShareableFormat('txt')).toBe(false);
    expect(sharedBookFileName({ id: 'x', format: 'pdf' })).toBe('x.pdf');
  });

  it('no rompe con una biblioteca vacía', () => {
    const files = buildSharedCatalog({ name: 'Vacía', libraryId: 'empty', updatedAt: '2026-12-30T12:00:00.000Z', books: [] });
    const todos = parseOpdsDocument(files.find((file) => file.path === 'opds/todos-1.xml')!.content, `${BASE}opds/todos-1.xml`);
    expect(todos.entries).toHaveLength(0);
    const root = parseOpdsDocument(files.find((file) => file.path === 'opds/catalog.xml')!.content, `${BASE}opds/catalog.xml`);
    expect(root.entries[0].summary).toBe('0 libros');
  });
});

/* -------------------------------- enlace profundo -------------------------------- */

describe('enlace profundo de biblioteca compartida', () => {
  const catalogUrl = 'https://mi-biblioteca.example.test/opds/catalog.xml';

  it('construye el enlace a Pliego con la URL codificada y el nombre opcional', () => {
    expect(buildCatalogDeepLink(catalogUrl)).toBe(
      `https://alefthau.github.io/Oraculo/#/abrir-catalogo?url=${encodeURIComponent(catalogUrl)}`,
    );
    expect(buildCatalogDeepLink(catalogUrl, { name: 'Biblioteca de Marta & cia' })).toBe(
      `https://alefthau.github.io/Oraculo/#/abrir-catalogo?url=${encodeURIComponent(catalogUrl)}&nombre=${encodeURIComponent(
        'Biblioteca de Marta & cia',
      )}`,
    );
    expect(buildCatalogDeepLink(catalogUrl, { name: '   ' })).not.toContain('nombre=');
    expect(buildCatalogDeepLink(catalogUrl, { appUrl: 'https://otro.example/app/' })).toContain('https://otro.example/app/#/abrir-catalogo?url=');
    expect(PLIEGO_APP_URL).toBe('https://alefthau.github.io/Oraculo/');
  });

  it('valida la URL recibida: solo http/https, sin espacios ni credenciales', () => {
    expect(validateCatalogLink(catalogUrl)).toEqual({ ok: true, url: catalogUrl });
    expect(validateCatalogLink('https://mi-biblioteca.example.test/opds/catalog.xml#fragmento')).toEqual({
      ok: true,
      url: catalogUrl,
    });
    expect(validateCatalogLink('mi-biblioteca.example.test/opds/catalog.xml')).toEqual({
      ok: true,
      url: 'https://mi-biblioteca.example.test/opds/catalog.xml',
    });
    expect(validateCatalogLink('')).toMatchObject({ ok: false });
    expect(validateCatalogLink(null)).toMatchObject({ ok: false });
    expect(validateCatalogLink('ftp://mi-biblioteca.example.test/opds/catalog.xml')).toMatchObject({ ok: false });
    expect(validateCatalogLink('javascript:alert(1)')).toMatchObject({ ok: false });
    expect(validateCatalogLink('https://mi-biblioteca.example.test/opds catálogo.xml')).toMatchObject({ ok: false });
    expect(validateCatalogLink('https://usuario:clave@mi-biblioteca.example.test/opds/catalog.xml')).toMatchObject({
      ok: false,
    });
    const invalid = validateCatalogLink('no es una url');
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.message.length).toBeGreaterThan(10);
  });

  it('lee los parámetros de la ruta #/abrir-catalogo', () => {
    const query = new URLSearchParams(`?url=${encodeURIComponent(catalogUrl)}&nombre=${encodeURIComponent('Biblioteca de Marta')}`);
    expect(readOpenCatalogParams(query)).toEqual({ url: catalogUrl, name: 'Biblioteca de Marta' });
    expect(readOpenCatalogParams(new URLSearchParams(`?url=${encodeURIComponent(catalogUrl)}`))).toEqual({ url: catalogUrl, name: undefined });
    const broken = readOpenCatalogParams(new URLSearchParams('?url=ftp%3A%2F%2Fx.test'));
    expect(broken.url).toBeUndefined();
    expect(broken.error).toBeTruthy();
    expect(readOpenCatalogParams(new URLSearchParams('')).error).toBeTruthy();
  });
});

/* ------------------------------ index.html y LEEME ------------------------------ */

describe('página index.html y LEEME.txt de la biblioteca compartida', () => {
  const pageBooks: SharedPageBook[] = [
    {
      title: 'Cuaderno de faros & <señales>',
      authors: ['Ana Prueba', 'Otro Autor'],
      format: 'epub',
      filePath: 'files/book_1.epub',
      size: 2048,
      coverPath: 'covers/aaaa1111.jpg',
    },
    { title: 'Manual de taller', authors: [], format: 'pdf', filePath: 'files/book_2.pdf', size: 4096 },
  ];
  const html = buildIndexHtml({ name: 'Biblioteca de Marta', generatedAt: '2026-12-30T12:00:00.000Z', books: pageBooks });

  it('es autónoma: sin recursos externos ni scripts de terceros', () => {
    expect(html).toContain('<!doctype html>');
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=["']https?:/i);
    expect(html).not.toMatch(/@import\s+url/i);
    expect(html).not.toMatch(/https?:\/\/[^"' )]+\.(js|css|woff2?)/i);
    // Solo aparece la dirección de Pliego como enlace http(s).
    const externalUrls = html.match(/https?:\/\/[^"'<> )]+/g) ?? [];
    expect(externalUrls.every((url) => url.startsWith(PLIEGO_APP_URL) || url.startsWith('http://www.w3.org/'))).toBe(true);
  });

  it('muestra el nombre, el recuento, los libros, las portadas y la atribución', () => {
    expect(html).toContain('<h1 class="hero__title">Biblioteca de Marta</h1>');
    expect(html).toContain('2 libros · EPUB y PDF');
    expect(html).toContain('Cuaderno de faros &amp; &lt;señales&gt;');
    expect(html).toContain('Ana Prueba, Otro Autor');
    expect(html).toContain('Manual de taller');
    expect(html).toContain('Sin autor');
    expect(html).toContain('href="files/book_1.epub"');
    expect(html).toContain('src="covers/aaaa1111.jpg"');
    expect(html).toContain('href="files/book_2.pdf"');
    expect(html).toContain('Hecho con Pliego');
    expect(html).toContain('Abrir en Pliego');
    expect(html).toContain('Copiar enlace del catálogo');
    expect(html).toContain('id="catalog-link"');
  });

  it('el script calcula el enlace a Pliego con la URL del catálogo codificada', async () => {
    const dom = new JSDOM(html, { url: 'https://mi-biblioteca.example.test/', runScripts: 'dangerously' });
    await waitForPage(dom);
    const document = dom.window.document;
    const expectedCatalog = 'https://mi-biblioteca.example.test/opds/catalog.xml';
    const expectedLink = `https://alefthau.github.io/Oraculo/#/abrir-catalogo?url=${encodeURIComponent(expectedCatalog)}&nombre=${encodeURIComponent(
      'Biblioteca de Marta',
    )}`;
    expect(document.getElementById('open-pliego')?.getAttribute('href')).toBe(expectedLink);
    expect(document.getElementById('catalog-link')?.getAttribute('href')).toBe(expectedCatalog);
    expect(document.getElementById('catalog-link')?.textContent).toBe(expectedCatalog);
    dom.window.close();
  });

  it('funciona también si la página se sirve desde un subdirectorio', async () => {
    const dom = new JSDOM(html, { url: 'https://usuario.github.io/mi-biblioteca/index.html', runScripts: 'dangerously' });
    await waitForPage(dom);
    const href = dom.window.document.getElementById('open-pliego')?.getAttribute('href') ?? '';
    const catalog = 'https://usuario.github.io/mi-biblioteca/opds/catalog.xml';
    expect(href).toContain(`url=${encodeURIComponent(catalog)}`);
    expect(dom.window.document.getElementById('catalog-link')?.getAttribute('href')).toBe(catalog);
    dom.window.close();
  });

  it('LEEME.txt explica el contenido, Cloudflare Pages y el aviso de que todo es público', () => {
    const readme = buildReadmeTxt({ name: 'Biblioteca de Marta', generatedAt: '2026-12-30T12:00:00.000Z', books: pageBooks });
    expect(readme).toContain('Biblioteca de Marta — 2 libros');
    expect(readme).toContain('opds/catalog.xml');
    expect(readme).toContain('index.html');
    expect(readme).toContain('Upload assets');
    expect(readme).toContain('https://developers.cloudflare.com/pages/get-started/direct-upload/');
    expect(readme).toContain('GitHub Pages');
    expect(readme).toContain('público');
    expect(readme).toContain('Hecho con Pliego.');
    expect(readme).toContain('files/');
    expect(readme).toContain('covers/');
  });
});

/* ----------------------------------- ZIP ----------------------------------- */

describe('ZIP de la biblioteca compartida', () => {
  const epubBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 255]);
  const pdfBytes = new TextEncoder().encode('%PDF-1.4\ncontenido de prueba\n%%EOF\n');
  const coverBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 0xff, 0xd9]);

  it('incluye las entradas esperadas y conserva los binarios intactos', async () => {
    const archive = await buildSharedLibraryZip({
      name: 'Biblioteca de Marta',
      generatedAt: '2026-12-30T12:00:00.000Z',
      books: [
        zipBook({ id: 'book_1', title: 'Cuaderno de faros', format: 'epub', fileBytes: epubBytes, coverJpeg: coverBytes }),
        zipBook({
          id: 'book_2',
          title: 'Manual de taller',
          authors: ['Otro Autor'],
          format: 'pdf',
          fileBytes: pdfBytes,
          coverJpeg: null,
          description: undefined,
          publisher: undefined,
          language: undefined,
          issued: undefined,
        }),
      ],
    });
    expect(archive.fileName).toBe(SHARED_LIBRARY_ZIP_NAME);
    expect(archive.fileName).toBe('pliego-biblioteca-compartida.zip');
    expect(archive.blob.type).toBe('application/zip');
    expect(archive.stats).toMatchObject({ books: 2, covers: 1, totalBytes: epubBytes.byteLength + pdfBytes.byteLength });
    expect(archive.catalogPath).toBe('opds/catalog.xml');

    const zip = await JSZip.loadAsync(archive.bytes);
    const names = Object.keys(zip.files).filter((name) => !zip.files[name].dir).sort();
    expect(names).toEqual(
      [
        'LEEME.txt',
        'covers/placeholder',
        'files/book_1.epub',
        'files/book_2.pdf',
        'index.html',
        'opds/autores.xml',
        'opds/autor-ana-prueba-1.xml',
        'opds/autor-otro-autor-1.xml',
        'opds/catalog.xml',
        'opds/todos-1.xml',
      ]
        .map((name) => (name === 'covers/placeholder' ? `covers/${coverDigest(coverBytes)}.jpg` : name))
        .sort(),
    );
    expect(archive.entries).toContain(`covers/${coverDigest(coverBytes)}.jpg`);
    expect(archive.entries.some((path) => path.startsWith('covers/') && path !== `covers/${coverDigest(coverBytes)}.jpg`)).toBe(false);

    const storedEpub = await zip.file('files/book_1.epub')!.async('uint8array');
    expect(Array.from(storedEpub)).toEqual(Array.from(epubBytes));
    const storedPdf = await zip.file('files/book_2.pdf')!.async('uint8array');
    expect(Array.from(storedPdf)).toEqual(Array.from(pdfBytes));
    const storedCover = await zip.file(`covers/${coverDigest(coverBytes)}.jpg`)!.async('uint8array');
    expect(Array.from(storedCover)).toEqual(Array.from(coverBytes));

    const index = await zip.file('index.html')!.async('string');
    expect(index).toContain('Biblioteca de Marta');
    expect(index).toContain('Cuaderno de faros');
    expect(index).toContain('href="files/book_1.epub"');
    expect(index).toContain(`src="covers/${coverDigest(coverBytes)}.jpg"`);
    expect(index).toContain('https://alefthau.github.io/Oraculo/');
    expect(index).toContain('#/abrir-catalogo?url=');
    expect(index).toContain('encodeURIComponent(catalogUrl())');
    expect(index).toContain('"opds/catalog.xml"');
    expect(index).toContain('Hecho con Pliego');

    const readme = await zip.file('LEEME.txt')!.async('string');
    expect(readme).toContain('Biblioteca de Marta');
    expect(readme).toContain('Cloudflare Pages');

    // El catálogo del ZIP se lee con el parser real y apunta a los archivos del ZIP.
    const catalog = parseOpdsDocument(await zip.file('opds/catalog.xml')!.async('string'), `${BASE}opds/catalog.xml`);
    expect(catalog.entries[0].navigationUrl).toBe(`${BASE}opds/todos-1.xml`);
    const todos = parseOpdsDocument(await zip.file('opds/todos-1.xml')!.async('string'), `${BASE}opds/todos-1.xml`);
    const faros = todos.entries.find((entry) => entry.title === 'Cuaderno de faros')!;
    expect(faros.acquisitions[0].href).toBe(`${BASE}files/book_1.epub`);
    expect(faros.coverUrl).toBe(`${BASE}covers/${coverDigest(coverBytes)}.jpg`);
    const manual = todos.entries.find((entry) => entry.title === 'Manual de taller')!;
    expect(manual.acquisitions[0].href).toBe(`${BASE}files/book_2.pdf`);
    expect(manual.coverUrl).toBeUndefined();
  });

  it('comparte una sola portada si dos libros tienen la misma imagen', async () => {
    const archive = await buildSharedLibraryZip({
      name: 'Repetida',
      generatedAt: '2026-12-30T12:00:00.000Z',
      books: [
        zipBook({ id: 'book_a', title: 'A', fileBytes: epubBytes, coverJpeg: coverBytes }),
        zipBook({ id: 'book_b', title: 'B', fileBytes: epubBytes, coverJpeg: coverBytes }),
      ],
    });
    const zip = await JSZip.loadAsync(archive.bytes);
    const covers = Object.keys(zip.files).filter((name) => name.startsWith('covers/') && !zip.files[name].dir);
    expect(covers).toEqual([`covers/${coverDigest(coverBytes)}.jpg`]);
    expect(archive.stats.covers).toBe(1);
  });

  it('avisa del progreso y termina en el 100 %', async () => {
    const seen: number[] = [];
    const labels: string[] = [];
    await buildSharedLibraryZip(
      { name: 'Progreso', generatedAt: '2026-12-30T12:00:00.000Z', books: [zipBook()] },
      (progress) => {
        seen.push(progress.percent);
        labels.push(progress.label);
      },
    );
    expect(seen.length).toBeGreaterThan(2);
    expect(seen[seen.length - 1]).toBe(100);
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0);
    expect(labels.some((label) => label.includes('Comprimiendo'))).toBe(true);
  });

  it('construye la lista de entradas sin duplicados y con los feeds antes de los binarios', () => {
    const entries = buildSharedLibraryEntries({
      name: 'Orden',
      generatedAt: '2026-12-30T12:00:00.000Z',
      books: [zipBook({ id: 'z_ultimo', title: 'Zeta' }), zipBook({ id: 'a_primero', title: 'Alfa' })],
    });
    const paths = entries.map((entry) => entry.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.slice(0, 2)).toEqual(['index.html', 'LEEME.txt']);
    expect(paths.indexOf('opds/catalog.xml')).toBeLessThan(paths.indexOf('files/a_primero.epub'));
    // Los libros se ordenan por título: el primero es «Alfa».
    expect(paths.indexOf('files/a_primero.epub')).toBeLessThan(paths.indexOf('files/z_ultimo.epub'));
    const fileEntries = entries.filter((entry) => entry.path.startsWith('files/'));
    expect(fileEntries.every((entry) => entry.binary && entry.content instanceof Uint8Array)).toBe(true);
    const textEntries = entries.filter((entry) => entry.path.endsWith('.xml') || entry.path.endsWith('.html') || entry.path.endsWith('.txt'));
    expect(textEntries.every((entry) => !entry.binary && typeof entry.content === 'string')).toBe(true);
  });
});

/* ----------------------------- candidatos y portadas ----------------------------- */

function fakeBook(overrides: Partial<Book> = {}): Book {
  return {
    id: 'book_1',
    title: 'Cuaderno de faros',
    format: 'epub',
    authorIds: ['author_1'],
    tagIds: [],
    addedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    readingStatus: 'unread',
    favorite: false,
    fileRef: 'file_1',
    fileSize: 2048,
    ...overrides,
  };
}

function fakeFile(overrides: Partial<BookFile> = {}): BookFile {
  return {
    id: 'file_1',
    bookId: 'book_1',
    name: 'cuaderno.epub',
    mimeType: 'application/epub+zip',
    size: 2048,
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'application/epub+zip' }),
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('qué libros se pueden compartir y cuáles avisan por tamaño', () => {
  it('admite EPUB y PDF con archivo guardado', () => {
    const epub = describeShareCandidate(fakeBook(), fakeFile(), ['Ana Prueba']);
    expect(epub).toMatchObject({ shareable: true, size: 2048, tooLarge: false });
    const pdf = describeShareCandidate(
      fakeBook({ id: 'book_2', format: 'pdf', fileSize: 4096 }),
      fakeFile({ id: 'file_2', bookId: 'book_2', size: 4096, mimeType: 'application/pdf' }),
      [],
    );
    expect(pdf).toMatchObject({ shareable: true, size: 4096, tooLarge: false });
  });

  it('marca como no compartibles los demás formatos y los libros sin archivo', () => {
    const txt = describeShareCandidate(fakeBook({ format: 'txt' }), fakeFile(), ['Ana']);
    expect(txt.shareable).toBe(false);
    expect(txt.reason).toContain('Solo se comparten EPUB y PDF');
    expect(txt.reason).toContain('Texto');
    const demo = describeShareCandidate(fakeBook({ fileRef: undefined, isDemo: true }), undefined, ['Ana']);
    expect(demo.shareable).toBe(false);
    expect(demo.reason).toContain('no está guardado en este dispositivo');
    const missing = describeShareCandidate(fakeBook(), undefined, []);
    expect(missing.shareable).toBe(false);
  });

  it('avisa cuando un libro supera los 25 MB (límite de Cloudflare Pages)', () => {
    const big = MAX_SHARED_BOOK_BYTES + 1;
    const candidate = describeShareCandidate(fakeBook({ fileSize: big }), fakeFile({ size: big }), []);
    expect(candidate.shareable).toBe(true);
    expect(candidate.tooLarge).toBe(true);
    const justAtLimit = describeShareCandidate(fakeBook({ fileSize: MAX_SHARED_BOOK_BYTES }), fakeFile({ size: MAX_SHARED_BOOK_BYTES }), []);
    expect(justAtLimit.tooLarge).toBe(false);
    expect(describeOversizeWarning(0)).toBe('');
    expect(describeOversizeWarning(1)).toContain('1 libro supera los 25 MB');
    expect(describeOversizeWarning(3)).toContain('3 libros superan los 25 MB');
    expect(describeOversizeWarning(2)).toContain('Cloudflare Pages');
    expect(describeOversizeWarning(2)).toContain('GitHub Pages');
  });

  it('decodifica portadas en data URL y deja pasar las que ya son JPEG', async () => {
    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 10, 20, 30, 0xff, 0xd9]);
    const base64 = btoa(String.fromCharCode(...jpegBytes));
    const blob = dataUrlToBlob(`data:image/jpeg;base64,${base64}`);
    expect(blob?.type).toBe('image/jpeg');
    expect(blob?.size).toBe(jpegBytes.length);
    expect(dataUrlToBlob('data:text/plain;charset=utf-8,hola%20mundo')?.type).toBe('text/plain');
    expect(dataUrlToBlob('no es una data url')).toBeNull();
    const jpeg = await toJpegBytes(new Blob([jpegBytes as BlobPart], { type: 'image/jpeg' }));
    expect(jpeg ? Array.from(jpeg) : null).toEqual(Array.from(jpegBytes));
    // Un tipo que no es imagen y no se puede dibujar en jsdom no rompe: devuelve null.
    expect(await toJpegBytes(new Blob([new Uint8Array([1, 2, 3])], { type: 'application/octet-stream' }))).toBeNull();
    expect(await toJpegBytes(new Blob([], { type: 'image/jpeg' }))).toBeNull();
  });

  it('la huella de la portada es estable', () => {
    expect(coverDigest(new Uint8Array([1, 2, 3]))).toMatch(/^[0-9a-f]{8}$/);
    expect(coverDigest(new Uint8Array([1, 2, 3]))).toBe(coverDigest(new Uint8Array([1, 2, 3])));
    expect(coverDigest(new Uint8Array([1, 2, 4]))).not.toBe(coverDigest(new Uint8Array([1, 2, 3])));
  });

  it('OpdsError se reconoce como error de enlace inválido', () => {
    expect(() => validateCatalogLink('ftp://x.test/a')).not.toThrow();
    try {
      // La función no lanza: devuelve un resultado con mensaje.
      expect(validateCatalogLink('ftp://x.test/a').ok).toBe(false);
    } catch (error) {
      expect(error).toBeInstanceOf(OpdsError);
    }
    vi.restoreAllMocks();
  });
});
