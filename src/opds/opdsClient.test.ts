import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpdsError, isOpdsError } from './errors';
import {
  basicAuthHeader,
  downloadOpdsResource,
  fetchFeed,
  fetchOpdsBlob,
  opdsClient,
  opdsSearchUrl,
} from './opdsClient';

function fixture(name: string): string {
  return readFileSync(resolve(process.cwd(), 'tests/fixtures/opds', name), 'utf8');
}

type FetchMock = ReturnType<typeof vi.fn>;

function mockFetch(handler: (url: string, init?: RequestInit) => Promise<Response> | Response): FetchMock {
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init)),
  );
  vi.stubGlobal('fetch', fn);
  return fn as unknown as FetchMock;
}

function headerOf(init: RequestInit | undefined, name: string): string | undefined {
  const headers = init?.headers as Record<string, string> | undefined;
  if (!headers) return undefined;
  const key = Object.keys(headers).find((item) => item.toLowerCase() === name.toLowerCase());
  return key ? headers[key] : undefined;
}

async function expectOpdsError(promise: Promise<unknown>, code: string, message?: RegExp): Promise<OpdsError> {
  try {
    await promise;
  } catch (error) {
    expect(isOpdsError(error)).toBe(true);
    const opdsError = error as OpdsError;
    expect(opdsError.code).toBe(code);
    if (message) expect(opdsError.message).toMatch(message);
    return opdsError;
  }
  throw new Error(`debía lanzar OpdsError(${code})`);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('basicAuthHeader', () => {
  it('construye la cabecera Basic con usuario y contraseña en UTF-8', () => {
    expect(basicAuthHeader({ username: 'ana', password: 'secreta' })).toBe(`Basic ${btoa('ana:secreta')}`);
    const unicode = basicAuthHeader({ username: 'año', password: 'ñandú' });
    const decoded = Buffer.from((unicode ?? '').replace('Basic ', ''), 'base64').toString('utf8');
    expect(decoded).toBe('año:ñandú');
  });

  it('devuelve undefined si no hay credenciales', () => {
    expect(basicAuthHeader(undefined)).toBeUndefined();
    expect(basicAuthHeader({ username: '', password: '' })).toBeUndefined();
  });
});

describe('fetchFeed', () => {
  it('descarga y parsea un catálogo Atom con cabeceras correctas y sin cookies', async () => {
    const fetchMock = mockFetch((url) => {
      if (url.endsWith('/osd.xml')) {
        return new Response(fixture('osd.xml'), {
          status: 200,
          headers: { 'content-type': 'application/opensearchdescription+xml' },
        });
      }
      return new Response(fixture('catalogo.xml'), {
        status: 200,
        headers: { 'content-type': 'application/atom+xml; charset=utf-8' },
      });
    });
    const feed = await fetchFeed('https://opds.example.test/opds/catalogo.xml');
    expect(feed.title).toBe('Biblioteca de Faros');
    expect(feed.version).toBe('1.2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://opds.example.test/opds/catalogo.xml');
    expect(headerOf(init, 'accept')).toContain('application/atom+xml');
    // Menos de 128 caracteres: así el navegador no lanza un preflight OPTIONS que un sitio estático rechaza con 405.
    expect(headerOf(init, 'accept')!.length).toBeLessThan(128);
    expect(headerOf(init, 'authorization')).toBeUndefined();
    expect(init.credentials).toBe('omit');
    expect(init.cache).toBe('no-store');
    const [osdUrl, osdInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(osdUrl).toBe('https://opds.example.test/opds/osd.xml');
    expect(headerOf(osdInit, 'accept')).toContain('application/opensearchdescription+xml');
  });

  it('resuelve la descripción OpenSearch anunciada y obtiene la plantilla de búsqueda', async () => {
    const fetchMock = mockFetch((url) => {
      if (url.endsWith('/osd.xml')) {
        return new Response(fixture('osd.xml'), {
          status: 200,
          headers: { 'content-type': 'application/opensearchdescription+xml' },
        });
      }
      return new Response(fixture('catalogo.xml'), {
        status: 200,
        headers: { 'content-type': 'application/atom+xml' },
      });
    });
    const credentials = { username: 'ana', password: 'secreta' };
    const feed = await fetchFeed('https://opds.example.test/opds/catalogo.xml', {
      credentials,
      authOrigin: 'https://opds.example.test',
    });
    expect(feed.searchDescriptionUrl).toBe('https://opds.example.test/opds/osd.xml');
    expect(feed.searchTemplate).toBe('https://opds.example.test/opds/buscar?q={searchTerms}');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const expectedAuth = `Basic ${btoa('ana:secreta')}`;
    for (const call of fetchMock.mock.calls) {
      expect(headerOf(call[1] as RequestInit, 'authorization')).toBe(expectedAuth);
    }
  });

  it('si la descripción OpenSearch falla, mantiene el feed y explica que la búsqueda no está disponible', async () => {
    mockFetch((url) => {
      if (url.endsWith('/osd.xml')) return new Response('<html>404</html>', { status: 404 });
      return new Response(fixture('catalogo.xml'), {
        status: 200,
        headers: { 'content-type': 'application/atom+xml' },
      });
    });
    const feed = await fetchFeed('https://opds.example.test/opds/catalogo.xml');
    expect(feed.title).toBe('Biblioteca de Faros');
    expect(feed.searchTemplate).toBeUndefined();
    expect(feed.searchNote).toBe('El catálogo anuncia búsqueda, pero su descripción OpenSearch no está disponible.');
  });

  it('envía Authorization solo al origen del catálogo, nunca a otro host', async () => {
    const fetchMock = mockFetch(() => new Response(fixture('catalogo.xml'), {
      status: 200,
      headers: { 'content-type': 'application/atom+xml' },
    }));
    const credentials = { username: 'ana', password: 'secreta' };
    await fetchFeed('https://opds.example.test/opds/catalogo.xml', {
      credentials,
      authOrigin: 'https://opds.example.test',
    });
    await fetchFeed('https://cdn.example.test/opds/catalogo.xml', {
      credentials,
      authOrigin: 'https://opds.example.test',
    });
    const calls = fetchMock.mock.calls.map((call) => ({
      url: String(call[0]),
      init: call[1] as RequestInit,
    }));
    const expectedAuth = `Basic ${btoa('ana:secreta')}`;
    const catalogCalls = calls.filter((call) => call.url.startsWith('https://opds.example.test/'));
    const cdnCalls = calls.filter((call) => call.url.startsWith('https://cdn.example.test/'));
    expect(catalogCalls.length).toBeGreaterThanOrEqual(1);
    expect(cdnCalls.length).toBeGreaterThanOrEqual(1);
    for (const call of catalogCalls) {
      expect(headerOf(call.init, 'authorization')).toBe(expectedAuth);
    }
    for (const call of cdnCalls) {
      expect(headerOf(call.init, 'authorization')).toBeUndefined();
    }
  });

  it('rechaza una URL no válida sin hacer peticiones', async () => {
    const fetchMock = mockFetch(() => new Response('', { status: 200 }));
    await expectOpdsError(fetchFeed('ftp://example.test/opds'), 'invalid-url');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('parsea catálogos OPDS 2.0 (JSON)', async () => {
    mockFetch(() => new Response(fixture('json/catalogo.json'), {
      status: 200,
      headers: { 'content-type': 'application/opds+json' },
    }));
    const feed = await fetchFeed('https://opds.example.test/json/catalogo.json');
    expect(feed.version).toBe('2.0');
    expect(feed.title).toBe('Catálogo JSON de ejemplo');
    expect(feed.searchTemplate).toBe('https://opds.example.test/json/buscar?query={searchTerms}');
    expect(feed.entries.some((entry) => entry.acquisitions.some((item) => item.format === 'epub'))).toBe(true);
  });
});

describe('opdsClient.search', () => {
  it('sustituye {searchTerms} codificado y devuelve los resultados', async () => {
    const fetchMock = mockFetch(() => new Response(fixture('busqueda.xml'), {
      status: 200,
      headers: { 'content-type': 'application/atom+xml' },
    }));
    const feed = await opdsClient.search('https://opds.example.test/opds/buscar?q={searchTerms}', 'faro del norte');
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://opds.example.test/opds/buscar?q=faro%20del%20norte');
    expect(feed.title).toBe('Resultados de búsqueda');
    expect(feed.entries.map((entry) => entry.title)).toEqual(['Cuaderno de faros', 'Manual de taller']);
  });

  it('valida la consulta y la plantilla', async () => {
    await expectOpdsError(opdsClient.search('https://x.test/buscar?q={searchTerms}', '   '), 'invalid-query');
    await expectOpdsError(opdsClient.search('https://x.test/buscar', 'faro'), 'search-unavailable');
    expect(() => opdsSearchUrl('https://x.test/buscar?q={searchTerms}', 'faro')).not.toThrow();
  });
});

describe('errores del cliente', () => {
  it('convierte un fallo de red en OpdsError(network)', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    await expectOpdsError(fetchFeed('https://opds.example.test/opds'), 'network', /No se pudo conectar con el catálogo/);
  });

  it('corta por tiempo de espera con OpdsError(timeout)', async () => {
    mockFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    await expectOpdsError(
      fetchFeed('https://opds.example.test/opds', { timeoutMs: 20 }),
      'timeout',
      /tardó demasiado/,
    );
  });

  it('distingue 401 sin credenciales (pide usuario) de 401 con credenciales (no son válidas)', async () => {
    mockFetch(() => new Response('', { status: 401, headers: { 'www-authenticate': 'Basic realm="Catálogo"' } }));
    const anonymous = await expectOpdsError(fetchFeed('https://opds.example.test/opds'), 'auth-required');
    expect(anonymous.message).toBe('Este catálogo requiere usuario y contraseña.');
    expect(anonymous.status).toBe(401);

    const withCredentials = await expectOpdsError(
      fetchFeed('https://opds.example.test/opds', { credentials: { username: 'ana', password: 'mal' } }),
      'auth-required',
    );
    expect(withCredentials.message).toBe('El usuario o la contraseña no son válidos para este catálogo.');
  });

  it('traduce 403, 404 y 500 a errores con su código y estado', async () => {
    mockFetch(() => new Response('', { status: 403 }));
    const forbidden = await expectOpdsError(fetchFeed('https://opds.example.test/opds'), 'forbidden');
    expect(forbidden.status).toBe(403);

    mockFetch(() => new Response('', { status: 404 }));
    const notFound = await expectOpdsError(fetchFeed('https://opds.example.test/opds'), 'not-found');
    expect(notFound.message).toContain('HTTP 404');

    mockFetch(() => new Response('', { status: 500 }));
    const server = await expectOpdsError(fetchFeed('https://opds.example.test/opds'), 'http');
    expect(server.message).toContain('HTTP 500');
  });

  it('rechaza una página HTML como no OPDS', async () => {
    mockFetch(() => new Response(fixture('no-opds.html'), {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    }));
    await expectOpdsError(fetchFeed('https://opds.example.test/'), 'not-opds', /página web/);
  });
});

describe('downloadOpdsResource', () => {
  it('descarga con progreso, nombre del servidor y formato detectado', async () => {
    const epub = readFileSync(resolve(process.cwd(), 'tests/fixtures/opds/libros/cuaderno-de-faros.epub'));
    mockFetch(() => new Response(epub, {
      status: 200,
      headers: {
        'content-type': 'application/epub+zip',
        'content-length': String(epub.byteLength),
        'content-disposition': "attachment; filename*=UTF-8''Cuaderno%20de%20faros.epub",
      },
    }));
    const progress: Array<[number, number | undefined]> = [];
    const result = await downloadOpdsResource('https://opds.example.test/opds/libros/cuaderno-de-faros.epub', {
      onProgress: (loaded, total) => progress.push([loaded, total]),
    });
    expect(result.fileName).toBe('Cuaderno de faros.epub');
    expect(result.format).toBe('epub');
    expect(result.mimeType).toBe('application/epub+zip');
    expect(result.size).toBe(epub.byteLength);
    expect(progress[0]).toEqual([0, epub.byteLength]);
    expect(progress[progress.length - 1]).toEqual([epub.byteLength, epub.byteLength]);
  });

  it('usa el nombre de la URL y añade la extensión si el servidor no la da', async () => {
    mockFetch(() => new Response('%PDF-1.4 prueba', {
      status: 200,
      headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="manual"' },
    }));
    const result = await downloadOpdsResource('https://opds.example.test/opds/libros/manual-de-taller.pdf');
    expect(result.fileName).toBe('manual.pdf');
    expect(result.format).toBe('pdf');

    mockFetch(() => new Response('datos', { status: 200, headers: { 'content-type': 'application/octet-stream' } }));
    const fromUrl = await downloadOpdsResource('https://opds.example.test/opds/libros/manual-de-taller.pdf');
    expect(fromUrl.fileName).toBe('manual-de-taller.pdf');
    expect(fromUrl.format).toBe('pdf');
  });

  it('propaga errores HTTP de la descarga y rechaza enlaces no http', async () => {
    mockFetch(() => new Response('', { status: 404 }));
    await expectOpdsError(downloadOpdsResource('https://opds.example.test/opds/libros/no-existe.epub'), 'not-found');
    await expectOpdsError(downloadOpdsResource('ftp://example.test/libro.epub'), 'invalid-url');
  });

  it('fetchOpdsBlob devuelve el blob de una portada con autenticación del mismo origen', async () => {
    const fetchMock = mockFetch(() => new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 200,
      headers: { 'content-type': 'image/png' },
    }));
    const blob = await fetchOpdsBlob('https://opds.example.test/opds/portadas/a.png', {
      credentials: { username: 'ana', password: 'secreta' },
      authOrigin: 'https://opds.example.test',
    });
    expect(blob.size).toBe(4);
    expect(headerOf(fetchMock.mock.calls[0][1] as RequestInit, 'authorization')).toBe(`Basic ${btoa('ana:secreta')}`);
  });
});
