import { describe, expect, it, vi } from 'vitest';
import type { ProviderCacheEntry } from '@/models';
import {
  buildSearchAttempts,
  cacheKeyForUrl,
  createOpenLibraryProvider,
  OPEN_LIBRARY_ATTRIBUTION,
  OPEN_LIBRARY_COVERS,
  type OpenLibraryDeps,
  type ProviderCache,
} from './openLibrary';
import { ProviderError, describeProviderError } from './errors';

const EDITION = {
  key: '/books/OL63888934M',
  title: 'El Nombre del Viento',
  publishers: ['Debolsillo'],
  publish_date: '2024',
  languages: [{ key: '/languages/spa' }],
  number_of_pages: 880,
  covers: [15768272],
  isbn_13: ['9788466354028'],
  isbn_10: ['8466354026'],
  works: [{ key: '/works/OL8479867W' }],
  description: { type: '/type/text', value: 'Una novela de fantasía.' },
};
const WORK = {
  key: '/works/OL8479867W',
  title: 'The Name of the Wind',
  authors: [{ author: { key: '/authors/OL2830895A' } }],
  series: [{ series: { key: '/series/OL337960L' }, position: '1' }],
  covers: [15768272],
};
const AUTHOR = { key: '/authors/OL2830895A', name: 'Patrick Rothfuss' };
const SERIES = { key: '/series/OL337960L', name: 'The Kingkiller Chronicle' };
const SEARCH = {
  docs: [
    {
      key: '/works/OL8479867W',
      title: 'El nombre del viento',
      author_name: ['Patrick Rothfuss'],
      first_publish_year: 2007,
      cover_i: 15768272,
      edition_key: ['OL63888934M'],
      isbn: ['9788466354028', '8466354026'],
      series: ['The Kingkiller Chronicle, 1'],
      publisher: ['Plaza & Janés'],
      language: ['spa'],
      number_of_pages_median: 672,
    },
  ],
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

interface RouteTable {
  [fragment: string]: () => Response | Promise<Response>;
}
function makeFetch(routes: RouteTable) {
  const calls: string[] = [];
  const impl = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const key = Object.keys(routes).find((fragment) => url.includes(fragment));
    if (!key) return jsonResponse({ error: 'notfound' }, 404);
    return routes[key]();
  });
  return { impl: impl as unknown as typeof fetch, calls };
}
function memoryCache(): ProviderCache & { entries: Map<string, ProviderCacheEntry> } {
  const entries = new Map<string, ProviderCacheEntry>();
  return {
    entries,
    get: async (id) => entries.get(id),
    put: async (entry) => {
      entries.set(entry.id, entry);
    },
  };
}
const sleep = vi.fn(async (_ms: number, _signal?: AbortSignal) => undefined);
const baseDeps = (fetchImpl: typeof fetch, extra: Partial<OpenLibraryDeps> = {}): OpenLibraryDeps => ({
  fetchImpl,
  sleep,
  now: () => 1_700_000_000_000,
  cache: memoryCache(),
  maxAttempts: 4,
  retryBaseMs: 300,
  timeoutMs: 8000,
  ...extra,
});

describe('constantes y utilidades del proveedor', () => {
  it('expone la atribución y la caché usa claves estables', () => {
    expect(OPEN_LIBRARY_ATTRIBUTION).toBe('Datos: Open Library');
    expect(OPEN_LIBRARY_COVERS).toBe('https://covers.openlibrary.org');
    const a = cacheKeyForUrl('https://openlibrary.org/isbn/9788466354028.json');
    expect(a).toBe(cacheKeyForUrl('https://openlibrary.org/isbn/9788466354028.json'));
    expect(a).not.toBe(cacheKeyForUrl('https://openlibrary.org/isbn/9780000000000.json'));
    expect(a.startsWith('ol:')).toBe(true);
  });
  it('construye consultas en orden: título y autor, título sin subtítulo, subtítulo y nombre de archivo', () => {
    const attempts = buildSearchAttempts({
      title: 'El nombre del viento: Crónica del asesino de reyes',
      author: 'Patrick Rothfuss',
      fileName: 'rothfuss-el-nombre-del-viento.epub',
    });
    expect(attempts[0]).toBe('title:"El nombre del viento" AND author:"Patrick Rothfuss"');
    expect(attempts[1]).toBe('title:"El nombre del viento"');
    expect(attempts).toContain('title:"El nombre del viento: Crónica del asesino de reyes"');
    expect(attempts[attempts.length - 1]).toBe('El nombre del viento Patrick Rothfuss');
  });
  it('sin autor ni título usa el nombre de archivo como último recurso', () => {
    const attempts = buildSearchAttempts({ title: '', fileName: 'cien-anos-de-soledad-garcia-marquez.epub' });
    expect(attempts.length).toBeGreaterThan(0);
    expect(attempts[0]).toContain('title:"cien anos de soledad garcia marquez"');
  });
  it('describe los errores del proveedor en español', () => {
    expect(describeProviderError(new ProviderError('not_found', 'x'))).toContain('no tiene');
    expect(describeProviderError(new ProviderError('rate_limited', 'x'))).toContain('limitado las peticiones');
    expect(describeProviderError(new ProviderError('circuit_open', 'x'))).toContain('varios errores');
    expect(describeProviderError(new ProviderError('timeout', 'x'))).toContain('tardó');
    expect(describeProviderError(new Error('raro'))).toBe('raro');
    expect(describeProviderError(null)).toContain('No se pudo consultar');
  });
});

describe('búsqueda por ISBN', () => {
  it('resuelve edición, obra, autoría y serie con ISBN-13', async () => {
    const fetchMock = makeFetch({
      '/isbn/9788466354028.json': () => jsonResponse(EDITION),
      '/works/OL8479867W.json': () => jsonResponse(WORK),
      '/authors/OL2830895A.json': () => jsonResponse(AUTHOR),
      '/series/OL337960L.json': () => jsonResponse(SERIES),
    });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    const candidate = await provider.lookupIsbn!('978-84-663-5402-8');
    expect(candidate).toMatchObject({
      providerId: 'openlibrary',
      providerKey: '/works/OL8479867W',
      workKey: '/works/OL8479867W',
      editionKey: '/books/OL63888934M',
      title: 'El Nombre del Viento',
      authors: ['Patrick Rothfuss'],
      publisher: 'Debolsillo',
      publishYear: 2024,
      language: 'es',
      pageCount: 880,
      isbn: '9788466354028',
      coverId: 15768272,
      seriesName: 'The Kingkiller Chronicle',
      seriesPosition: 1,
    });
    expect(candidate?.coverUrl).toBe('https://covers.openlibrary.org/b/id/15768272-L.jpg?default=false');
    expect(candidate?.description).toBe('Una novela de fantasía.');
    expect(fetchMock.calls[0]).toBe('https://openlibrary.org/isbn/9788466354028.json');
  });
  it('acepta ISBN-10 y consulta la edición por ISBN-13', async () => {
    const fetchMock = makeFetch({
      '/isbn/9788466354028.json': () => jsonResponse(EDITION),
      '/works/OL8479867W.json': () => jsonResponse(WORK),
      '/authors/OL2830895A.json': () => jsonResponse(AUTHOR),
      '/series/OL337960L.json': () => jsonResponse(SERIES),
    });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    const candidate = await provider.lookupIsbn!('84-663-5402-6');
    expect(candidate?.title).toBe('El Nombre del Viento');
    expect(fetchMock.calls[0]).toContain('/isbn/9788466354028.json');
  });
  it('devuelve null si la edición no existe ni en 13 ni en 10 y no reintenta un 404', async () => {
    const fetchMock = makeFetch({});
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    const candidate = await provider.lookupIsbn!('9788466354028');
    expect(candidate).toBeNull();
    expect(fetchMock.calls).toHaveLength(2);
    expect(fetchMock.calls[1]).toContain('/isbn/8466354026.json');
  });
  it('devuelve null con un ISBN inválido sin tocar la red', async () => {
    const fetchMock = makeFetch({});
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    expect(await provider.lookupIsbn!('123')).toBeNull();
    expect(fetchMock.calls).toHaveLength(0);
  });
  it('toma el nombre de la serie de la edición cuando la obra no la trae', async () => {
    const workWithoutSeries = { ...WORK, series: undefined };
    const editionWithSeries = { ...EDITION, series: ['Crónica del asesino de reyes #1'] };
    const fetchMock = makeFetch({
      '/isbn/9788466354028.json': () => jsonResponse(editionWithSeries),
      '/works/OL8479867W.json': () => jsonResponse(workWithoutSeries),
      '/authors/OL2830895A.json': () => jsonResponse(AUTHOR),
    });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    const candidate = await provider.lookupIsbn!('9788466354028');
    expect(candidate?.seriesName).toBe('Crónica del asesino de reyes');
    expect(candidate?.seriesPosition).toBe(1);
  });
});

describe('búsqueda por título y autor', () => {
  it('consulta search.json con campos y límite, y mapea el resultado', async () => {
    const fetchMock = makeFetch({ '/search.json': () => jsonResponse(SEARCH) });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    const results = await provider.search({ title: 'El nombre del viento', author: 'Patrick Rothfuss', limit: 5 });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      providerKey: '/works/OL8479867W',
      title: 'El nombre del viento',
      authors: ['Patrick Rothfuss'],
      publishYear: 2007,
      coverId: 15768272,
      language: 'es',
      isbn: '9788466354028',
      pageCount: 672,
      seriesName: 'The Kingkiller Chronicle',
      seriesPosition: 1,
    });
    const url = new URL(fetchMock.calls[0]);
    expect(url.origin + url.pathname).toBe('https://openlibrary.org/search.json');
    expect(url.searchParams.get('q')).toBe('title:"El nombre del viento" AND author:"Patrick Rothfuss"');
    expect(url.searchParams.get('fields')).toContain('author_name');
    expect(url.searchParams.get('limit')).toBe('5');
  });
  it('si el ISBN no existe en Open Library continúa con la búsqueda por texto', async () => {
    const fetchMock = makeFetch({ '/search.json': () => jsonResponse(SEARCH) });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    const results = await provider.search({ isbn: '9788466354028', title: 'El nombre del viento', author: 'Patrick Rothfuss' });
    expect(fetchMock.calls[0]).toContain('/isbn/9788466354028.json');
    expect(fetchMock.calls.some((url) => url.includes('/search.json'))).toBe(true);
    expect(results[0].title).toBe('El nombre del viento');
  });
  it('deduplica obras repetidas y respeta el límite', async () => {
    const docs = [
      ...SEARCH.docs,
      ...SEARCH.docs,
      { key: '/works/OL2W', title: 'El nombre del viento II', author_name: ['Otro'] },
    ];
    const fetchMock = makeFetch({ '/search.json': () => jsonResponse({ docs }) });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    const results = await provider.search({ title: 'El nombre del viento', limit: 1 });
    expect(results).toHaveLength(1);
    const all = await provider.search({ title: 'El nombre del viento', limit: 5 }, { bypassCache: true });
    expect(all.map((item) => item.providerKey)).toEqual(['/works/OL8479867W', '/works/OL2W']);
  });
  it('ignora documentos sin título o sin clave', async () => {
    const fetchMock = makeFetch({ '/search.json': () => jsonResponse({ docs: [{ title: 'Sin clave' }, { key: '/works/X' }, ...SEARCH.docs] }) });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    const results = await provider.search({ title: 'El nombre del viento' });
    expect(results).toHaveLength(1);
  });
  it('rechaza respuestas sin docs como invalid_response', async () => {
    const fetchMock = makeFetch({ '/search.json': () => jsonResponse({ error: 'raro' }) });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl, { maxAttempts: 1 }));
    await expect(provider.search({ title: 'x' })).rejects.toMatchObject({ code: 'invalid_response' });
  });
});

describe('reintentos, tiempo de espera y circuito', () => {
  it('reintenta un 429 respetando Retry-After y luego acierta', async () => {
    sleep.mockClear();
    let calls = 0;
    const fetchMock = makeFetch({
      '/search.json': () => {
        calls += 1;
        return calls === 1 ? jsonResponse({ error: 'rate' }, 429, { 'Retry-After': '1' }) : jsonResponse(SEARCH);
      },
    });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    const results = await provider.search({ title: 'El nombre del viento' });
    expect(results).toHaveLength(1);
    expect(calls).toBe(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(1000, undefined);
  });
  it('reintenta 5xx con espera exponencial hasta agotar los intentos', async () => {
    sleep.mockClear();
    const fetchMock = makeFetch({ '/search.json': () => jsonResponse({}, 503) });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl, { retryBaseMs: 100 }));
    await expect(provider.search({ title: 'x' })).rejects.toMatchObject({ code: 'http', status: 503 });
    expect(fetchMock.calls).toHaveLength(4);
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([100, 200, 400]);
  });
  it('no reintenta un 404 y lo informa como not_found', async () => {
    sleep.mockClear();
    const fetchMock = makeFetch({ '/search.json': () => jsonResponse({}, 404) });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    await expect(provider.search({ title: 'x' })).rejects.toMatchObject({ code: 'not_found' });
    expect(fetchMock.calls).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });
  it('no reintenta otros 4xx', async () => {
    const fetchMock = makeFetch({ '/search.json': () => jsonResponse({}, 400) });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    await expect(provider.search({ title: 'x' })).rejects.toMatchObject({ code: 'http', status: 400 });
    expect(fetchMock.calls).toHaveLength(1);
  });
  it('marca tiempo agotado cuando la petición no responde a tiempo', async () => {
    const hanging = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Abortado', 'AbortError')));
      });
    }) as unknown as typeof fetch;
    const provider = createOpenLibraryProvider(baseDeps(hanging, { timeoutMs: 15, maxAttempts: 1 }));
    await expect(provider.search({ title: 'x' })).rejects.toMatchObject({ code: 'timeout' });
  });
  it('abre el circuito tras 5 fallos seguidos y lo cierra tras la espera', async () => {
    let clock = 1_000_000;
    let failing = true;
    const fetchMock = makeFetch({
      '/search.json': () => (failing ? jsonResponse({}, 500) : jsonResponse(SEARCH)),
    });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl, { maxAttempts: 1, now: () => clock }));
    for (let index = 0; index < 5; index += 1) {
      await expect(provider.search({ title: 'x' }, { bypassCache: true })).rejects.toMatchObject({ code: 'http' });
    }
    const callsBefore = fetchMock.calls.length;
    await expect(provider.search({ title: 'x' }, { bypassCache: true })).rejects.toMatchObject({ code: 'circuit_open' });
    expect(fetchMock.calls.length).toBe(callsBefore);
    failing = false;
    clock += 61_000;
    const results = await provider.search({ title: 'El nombre del viento' });
    expect(results).toHaveLength(1);
    provider.resetCircuit();
  });
});

describe('caché del proveedor', () => {
  it('guarda la respuesta 30 días y la reutiliza sin tocar la red', async () => {
    let clock = 1_700_000_000_000;
    const cache = memoryCache();
    const fetchMock = makeFetch({ '/search.json': () => jsonResponse(SEARCH) });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl, { cache, now: () => clock }));
    await provider.search({ title: 'El nombre del viento' });
    await provider.search({ title: 'El nombre del viento' });
    expect(fetchMock.calls).toHaveLength(1);
    expect(cache.entries.size).toBe(1);
    const entry = [...cache.entries.values()][0];
    expect(Date.parse(entry.expiresAt) - Date.parse(entry.fetchedAt)).toBe(30 * 24 * 60 * 60 * 1000);
    expect(entry.providerId).toBe('openlibrary');
    clock += 31 * 24 * 60 * 60 * 1000;
    await provider.search({ title: 'El nombre del viento' });
    expect(fetchMock.calls).toHaveLength(2);
  });
  it('con bypassCache ignora la caché y vuelve a preguntar', async () => {
    const fetchMock = makeFetch({ '/search.json': () => jsonResponse(SEARCH) });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl));
    await provider.search({ title: 'El nombre del viento' });
    await provider.search({ title: 'El nombre del viento' }, { bypassCache: true });
    expect(fetchMock.calls).toHaveLength(2);
  });
  it('sigue funcionando si la caché falla', async () => {
    const brokenCache: ProviderCache = {
      get: async () => {
        throw new Error('disco');
      },
      put: async () => {
        throw new Error('disco');
      },
    };
    const fetchMock = makeFetch({ '/search.json': () => jsonResponse(SEARCH) });
    const provider = createOpenLibraryProvider(baseDeps(fetchMock.impl, { cache: brokenCache }));
    const results = await provider.search({ title: 'El nombre del viento' });
    expect(results).toHaveLength(1);
  });
});
