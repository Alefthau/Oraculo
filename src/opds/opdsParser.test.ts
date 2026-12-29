import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OpdsError, isOpdsError, opdsErrorTitle } from './errors';
import {
  formatFromHref,
  isAcquisitionRel,
  mimeToFormat,
  normalizeCatalogUrl,
  normalizeSearchTemplate,
  parseOpdsDocument,
  parseOpenSearchDescription,
  resolveImageHref,
  resolveOpdsHref,
  resolveOpdsTemplate,
} from './opdsParser';

function fixture(name: string): string {
  return readFileSync(resolve(process.cwd(), 'tests/fixtures/opds', name), 'utf8');
}

const CATALOG_URL = 'https://opds.example.test/opds/catalogo.xml';

describe('normalizeCatalogUrl', () => {
  it('acepta https y http y normaliza la dirección', () => {
    expect(normalizeCatalogUrl('https://opds.example.test/opds/catalogo.xml')).toBe(
      'https://opds.example.test/opds/catalogo.xml',
    );
    expect(normalizeCatalogUrl('  http://localhost:8081/opds  ')).toBe('http://localhost:8081/opds');
    expect(normalizeCatalogUrl('https://opds.example.test/opds/catalogo.xml#arriba')).toBe(
      'https://opds.example.test/opds/catalogo.xml',
    );
  });

  it('añade https:// cuando falta el esquema, también con puerto', () => {
    expect(normalizeCatalogUrl('gutenberg.org/ebooks.opds/')).toBe('https://gutenberg.org/ebooks.opds/');
    expect(normalizeCatalogUrl('calibre.example.test:8081/opds')).toBe('https://calibre.example.test:8081/opds');
  });

  it('rechaza direcciones vacías, con espacios o con esquemas que no son web', () => {
    for (const value of ['', '   ', 'ftp://example.test/opds', 'javascript:alert(1)', 'file:///etc/passwd', 'https://exa mple.test/opds']) {
      expect(() => normalizeCatalogUrl(value)).toThrowError(OpdsError);
      try {
        normalizeCatalogUrl(value);
      } catch (error) {
        expect(isOpdsError(error) && error.code).toBe('invalid-url');
      }
    }
  });

  it('no permite usuario ni contraseña dentro de la dirección', () => {
    expect(() => normalizeCatalogUrl('https://ana:secreta@opds.example.test/opds')).toThrowError(
      /No escribas usuario ni contraseña/,
    );
  });
});

describe('utilidades de enlaces y formatos', () => {
  it('resuelve enlaces relativos y descarta esquemas no admitidos', () => {
    expect(resolveOpdsHref('seccion-novela.xml', CATALOG_URL)).toBe(
      'https://opds.example.test/opds/seccion-novela.xml',
    );
    expect(resolveOpdsHref('/opds/seccion-manuales.xml', CATALOG_URL)).toBe(
      'https://opds.example.test/opds/seccion-manuales.xml',
    );
    expect(resolveOpdsHref('ftp://example.test/libro.epub', CATALOG_URL)).toBeUndefined();
    expect(resolveOpdsHref('#fragmento', CATALOG_URL)).toBeUndefined();
    expect(resolveOpdsHref(undefined, CATALOG_URL)).toBeUndefined();
  });

  it('resuelve plantillas sin codificar las llaves', () => {
    expect(resolveOpdsTemplate('/opds/buscar?q={searchTerms}', CATALOG_URL)).toBe(
      'https://opds.example.test/opds/buscar?q={searchTerms}',
    );
    expect(resolveOpdsTemplate('https://otro.test/buscar{?query}', CATALOG_URL)).toBe(
      'https://otro.test/buscar{?query}',
    );
  });

  it('normaliza plantillas OpenSearch de OPDS 2.0 a {searchTerms}', () => {
    expect(normalizeSearchTemplate('https://x.test/buscar{?query}')).toBe('https://x.test/buscar?query={searchTerms}');
    expect(normalizeSearchTemplate('https://x.test/buscar?q={q}')).toBe('https://x.test/buscar?q={searchTerms}');
    expect(normalizeSearchTemplate('https://x.test/buscar?q={searchTerms}')).toBe(
      'https://x.test/buscar?q={searchTerms}',
    );
  });

  it('admite portadas data:image y resuelve las relativas', () => {
    const dataUrl = 'data:image/png;base64,AAAA';
    expect(resolveImageHref(dataUrl, CATALOG_URL)).toBe(dataUrl);
    expect(resolveImageHref('portadas/a.png', CATALOG_URL)).toBe('https://opds.example.test/opds/portadas/a.png');
    expect(resolveImageHref('javascript:alert(1)', CATALOG_URL)).toBeUndefined();
  });

  it('clasifica tipos MIME y extensiones', () => {
    expect(mimeToFormat('application/epub+zip')).toBe('epub');
    expect(mimeToFormat('application/pdf; charset=binary')).toBe('pdf');
    expect(mimeToFormat('application/x-cbr')).toBeNull();
    expect(mimeToFormat(undefined)).toBeNull();
    expect(formatFromHref('https://x.test/libro.EPUB?x=1')).toBe('epub');
    expect(formatFromHref('https://x.test/libro.pdf')).toBe('pdf');
    expect(formatFromHref('https://x.test/libro.cbz')).toBeNull();
  });

  it('reconoce los enlaces de adquisición', () => {
    expect(isAcquisitionRel('acquisition')).toBe(true);
    expect(isAcquisitionRel('http://opds-spec.org/acquisition/open-access')).toBe(true);
    expect(isAcquisitionRel('https://opds-spec.org/acquisition')).toBe(true);
    expect(isAcquisitionRel('http://opds-spec.org/image')).toBe(false);
    expect(isAcquisitionRel('subsection')).toBe(false);
  });
});

describe('parseOpdsDocument · OPDS 1.2 (Atom/XML)', () => {
  it('lee el feed raíz con secciones de navegación y descripción OpenSearch', () => {
    const feed = parseOpdsDocument(fixture('catalogo.xml'), CATALOG_URL, 'application/atom+xml');
    expect(feed.version).toBe('1.2');
    expect(feed.title).toBe('Biblioteca de Faros');
    expect(feed.subtitle).toBe('Catálogo de prueba para Pliego');
    expect(feed.searchDescriptionUrl).toBe('https://opds.example.test/opds/osd.xml');
    expect(feed.searchTemplate).toBeUndefined();
    expect(feed.entries).toHaveLength(2);
    const [novela, manuales] = feed.entries;
    expect(novela.title).toBe('Novela');
    expect(novela.isNavigation).toBe(true);
    expect(novela.navigationUrl).toBe('https://opds.example.test/opds/seccion-novela.xml');
    expect(novela.authors).toEqual([]);
    expect(manuales.navigationUrl).toBe('https://opds.example.test/opds/seccion-manuales.xml');
  });

  it('lee publicaciones con adquisiciones EPUB/PDF, portada, tamaño, idioma y paginación', () => {
    const feed = parseOpdsDocument(
      fixture('seccion-novela.xml'),
      'https://opds.example.test/opds/seccion-novela.xml',
      'application/atom+xml',
    );
    expect(feed.title).toBe('Novela');
    expect(feed.nextHref).toBe('https://opds.example.test/opds/seccion-novela-2.xml');
    expect(feed.entries).toHaveLength(3);

    const [cuaderno, manual, cuentos] = feed.entries;
    expect(cuaderno.title).toBe('Cuaderno de faros');
    expect(cuaderno.authors).toEqual(['Ana Ruiz']);
    expect(cuaderno.language).toBe('es');
    expect(cuaderno.publisher).toBe('Ediciones del Cabo');
    expect(cuaderno.summary).toContain('Cinco relatos breves');
    expect(cuaderno.isNavigation).toBe(false);
    expect(cuaderno.acquisitions).toEqual([
      {
        href: 'https://opds.example.test/opds/libros/cuaderno-de-faros.epub',
        type: 'application/epub+zip',
        title: 'EPUB',
        rel: 'http://opds-spec.org/acquisition/open-access',
        format: 'epub',
        size: 16568,
      },
    ]);
    expect(cuaderno.coverUrl).toBe('https://opds.example.test/opds/portadas/cuaderno-de-faros.png');
    expect(cuaderno.thumbnailUrl).toBe('https://opds.example.test/opds/portadas/cuaderno-de-faros.png');
    expect(cuaderno.size).toBe(16568);

    expect(manual.acquisitions.map((item) => item.format)).toEqual(['pdf']);
    expect(manual.acquisitions[0].href).toBe('https://opds.example.test/opds/libros/manual-de-taller.pdf');
    expect(manual.size).toBe(7957);

    // Formato no admitido: no se ofrece descarga pero se indica el tipo.
    expect(cuentos.acquisitions).toEqual([]);
    expect(cuentos.unsupportedTypes).toEqual(['application/vnd.comicbook+zip']);
    expect(cuentos.isNavigation).toBe(false);
  });

  it('reconoce una plantilla de búsqueda directa y portadas data:', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <id>urn:test</id>
        <title>Catálogo directo</title>
        <link rel="search" href="/buscar?q={searchTerms}" type="application/atom+xml"/>
        <entry>
          <id>urn:test:1</id>
          <title>Libro con portada incrustada</title>
          <link rel="http://opds-spec.org/acquisition" href="/libros/uno.epub" type="application/octet-stream"/>
          <link rel="http://opds-spec.org/image" href="data:image/png;base64,AAAA"/>
        </entry>
      </feed>`;
    const feed = parseOpdsDocument(xml, 'https://opds.example.test/opds/feed.xml');
    expect(feed.searchTemplate).toBe('https://opds.example.test/buscar?q={searchTerms}');
    expect(feed.entries[0].acquisitions[0].format).toBe('epub');
    expect(feed.entries[0].coverUrl).toBe('data:image/png;base64,AAAA');
  });

  it('indica cuando el catálogo anuncia búsqueda sin plantilla utilizable', () => {
    const xml = `<?xml version="1.0"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <id>urn:test</id><title>Sin búsqueda</title>
        <link rel="search" href="/ayuda" type="text/html"/>
      </feed>`;
    const feed = parseOpdsDocument(xml, 'https://opds.example.test/opds/feed.xml');
    expect(feed.searchTemplate).toBeUndefined();
    expect(feed.searchNote).toContain('no publica una plantilla OpenSearch utilizable');
  });
});

describe('parseOpdsDocument · OPDS 2.0 (JSON)', () => {
  const url = 'https://opds.example.test/json/catalogo.json';

  it('lee metadatos, navegación, publicaciones, grupos y búsqueda con plantilla', () => {
    const feed = parseOpdsDocument(fixture('json/catalogo.json'), url, 'application/opds+json');
    expect(feed.version).toBe('2.0');
    expect(feed.title).toBe('Catálogo JSON de ejemplo');
    expect(feed.subtitle).toBe('OPDS 2.0 de prueba para Pliego');
    expect(feed.searchTemplate).toBe('https://opds.example.test/json/buscar?query={searchTerms}');
    expect(feed.entries).toHaveLength(4);

    const [ensayo, cuaderno, manuales, cartas] = feed.entries;
    expect(ensayo.isNavigation).toBe(true);
    expect(ensayo.navigationUrl).toBe('https://opds.example.test/json/seccion-ensayo.json');

    expect(cuaderno.title).toBe('Cuaderno de faros (JSON)');
    expect(cuaderno.authors).toEqual(['Ana Ruiz']);
    expect(cuaderno.language).toBe('es');
    expect(cuaderno.summary).toBe('Publicación OPDS 2.0 con EPUB y PDF.');
    expect(cuaderno.acquisitions.map((item) => item.format)).toEqual(['epub', 'pdf']);
    expect(cuaderno.acquisitions[0].size).toBe(16568);
    expect(cuaderno.size).toBe(16568);
    expect(cuaderno.coverUrl).toBe('https://opds.example.test/opds/portadas/cuaderno-de-faros.png');

    // Entradas dentro de «groups» (con navegación y publicaciones).
    expect(manuales.title).toBe('Manuales');
    expect(manuales.isNavigation).toBe(true);
    expect(cartas.title).toBe('Cartas del faro (JSON)');
    expect(cartas.authors).toEqual(['Varios autores']);
    expect(cartas.acquisitions.map((item) => item.format)).toEqual(['epub']);
  });

  it('lee un subfeed JSON con autores en lista y sin búsqueda', () => {
    const feed = parseOpdsDocument(
      fixture('json/seccion-ensayo.json'),
      'https://opds.example.test/json/seccion-ensayo.json',
      'application/json',
    );
    expect(feed.version).toBe('2.0');
    expect(feed.title).toBe('Ensayo');
    expect(feed.searchTemplate).toBeUndefined();
    expect(feed.entries).toHaveLength(1);
    expect(feed.entries[0].authors).toEqual(['Nuria Vela']);
    expect(feed.entries[0].language).toBe('es');
    expect(feed.entries[0].acquisitions[0].format).toBe('epub');
  });
});

describe('parseOpdsDocument · errores', () => {
  it('rechaza páginas HTML como «no es un catálogo OPDS»', () => {
    try {
      parseOpdsDocument(fixture('no-opds.html'), 'https://opds.example.test/', 'text/html');
      throw new Error('debía lanzar');
    } catch (error) {
      expect(isOpdsError(error)).toBe(true);
      expect((error as OpdsError).code).toBe('not-opds');
      expect((error as OpdsError).message).toContain('página web');
    }
  });

  it('rechaza XML dañado como error de lectura', () => {
    expect(() => parseOpdsDocument('<feed><title>roto</title>', 'https://x.test/opds')).toThrowError(OpdsError);
    try {
      parseOpdsDocument('<feed><title>roto</title>', 'https://x.test/opds');
    } catch (error) {
      expect(isOpdsError(error) && error.code).toBe('parse');
    }
  });

  it('rechaza XML que no es Atom ni OPDS', () => {
    try {
      parseOpdsDocument('<?xml version="1.0"?><rss><channel><title>Noticias</title></channel></rss>', 'https://x.test/feed');
      throw new Error('debía lanzar');
    } catch (error) {
      expect(isOpdsError(error) && error.code).toBe('not-opds');
      expect((error as OpdsError).message).toContain('rss');
    }
  });

  it('rechaza JSON que no es un catálogo OPDS 2.0 y JSON dañado', () => {
    try {
      parseOpdsDocument('{"hola":"mundo"}', 'https://x.test/api', 'application/json');
      throw new Error('debía lanzar');
    } catch (error) {
      expect(isOpdsError(error) && error.code).toBe('not-opds');
    }
    try {
      parseOpdsDocument('{"metadata": ', 'https://x.test/api', 'application/json');
      throw new Error('debía lanzar');
    } catch (error) {
      expect(isOpdsError(error) && error.code).toBe('parse');
    }
  });

  it('rechaza documentos vacíos o de texto plano', () => {
    for (const body of ['', '   ', 'hola, esto es texto plano']) {
      try {
        parseOpdsDocument(body, 'https://x.test/opds', 'text/plain');
        throw new Error('debía lanzar');
      } catch (error) {
        expect(isOpdsError(error) && error.code).toBe('not-opds');
      }
    }
  });

  it('tiene títulos legibles para cada código de error', () => {
    expect(opdsErrorTitle(new OpdsError('auth-required', 'x'))).toBe('Este catálogo pide usuario y contraseña');
    expect(opdsErrorTitle(new OpdsError('not-opds', 'x'))).toBe('La dirección no es un catálogo OPDS');
    expect(opdsErrorTitle(new OpdsError('network', 'x'))).toBe('No se pudo conectar con el catálogo');
    expect(opdsErrorTitle(new OpdsError('not-found', 'x'))).toBe('No se encontró el catálogo');
    expect(opdsErrorTitle(new OpdsError('http', 'x'))).toBe('No se pudo abrir el catálogo');
  });
});

describe('parseOpenSearchDescription', () => {
  it('prefiere la plantilla Atom frente a la HTML y resuelve plantillas relativas', () => {
    const template = parseOpenSearchDescription(
      fixture('osd.xml'),
      'https://opds.example.test/opds/osd.xml',
    );
    expect(template).toBe('https://opds.example.test/opds/buscar?q={searchTerms}');

    const relative = parseOpenSearchDescription(
      `<?xml version="1.0"?>
       <OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
         <ShortName>Local</ShortName>
         <Url type="application/atom+xml" template="/opds/buscar?q={searchTerms}"/>
       </OpenSearchDescription>`,
      'https://calibre.example.test:8081/opds/osd.xml',
    );
    expect(relative).toBe('https://calibre.example.test:8081/opds/buscar?q={searchTerms}');
  });

  it('usa una plantilla XML genérica si no hay Atom y devuelve undefined si no sirve', () => {
    const xmlOnly = parseOpenSearchDescription(
      `<?xml version="1.0"?>
       <OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
         <Url type="application/xml" template="https://x.test/buscar?q={searchTerms}"/>
       </OpenSearchDescription>`,
      'https://x.test/osd.xml',
    );
    expect(xmlOnly).toBe('https://x.test/buscar?q={searchTerms}');

    const htmlOnly = parseOpenSearchDescription(
      `<?xml version="1.0"?>
       <OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
         <Url type="text/html" template="https://x.test/buscar?q={searchTerms}"/>
       </OpenSearchDescription>`,
      'https://x.test/osd.xml',
    );
    expect(htmlOnly).toBeUndefined();

    const notOsd = parseOpenSearchDescription('<?xml version="1.0"?><feed><title>No</title></feed>', 'https://x.test/osd.xml');
    expect(notOsd).toBeUndefined();
  });
});
