import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ProviderCacheEntry } from '@/models';
import { createOpenLibraryProvider, inferSeriesFromEditions, type ProviderCache } from './openLibrary';
import { parseProviderSeries } from '../series';

/** Fixtures reales descargadas de openlibrary.org el 30-12-2026 (tests/fixtures/metadata). */
function fixture(name: string): unknown {
  return JSON.parse(readFileSync(resolve(process.cwd(), 'tests/fixtures/metadata', name), 'utf8'));
}
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
const ROUTES: Array<{ match: RegExp; file: string }> = [
  { match: /\/search\.json\?.*title:"Sharpe y el Tigre de Bengala"/, file: 'search-sharpe-tigre-bengala.json' },
  { match: /\/search\.json\?.*title:"Sharpe's Tiger"/, file: 'search-sharpe-tiger.json' },
  { match: /\/works\/OL21365386W\.json/, file: 'work-OL21365386W.json' },
  { match: /\/works\/OL21365386W\/editions\.json/, file: 'editions-OL21365386W.json' },
  { match: /\/works\/OL31494471W\.json/, file: 'work-OL31494471W.json' },
  { match: /\/works\/OL23309W\.json/, file: 'work-OL23309W.json' },
  { match: /\/works\/OL23309W\/editions\.json/, file: 'editions-OL23309W.json' },
  { match: /\/books\/OL28941161M\.json/, file: 'books-OL28941161M.json' },
  { match: /\/books\/OL43156603M\.json/, file: 'books-OL43156603M.json' },
  { match: /\/books\/OL8109152M\.json/, file: 'books-OL8109152M.json' },
  { match: /\/isbn\/9788435035439\.json/, file: 'isbn-9788435035439.json' },
  { match: /\/authors\/OL2830895A\.json/, file: 'author-OL2830895A.json' },
];
function makeFetch() {
  const calls: string[] = [];
  const impl = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const decoded = decodeURIComponent(url.replace(/\+/g, ' '));
    const route = ROUTES.find((item) => item.match.test(decoded));
    if (!route) return jsonResponse({ error: 'notfound' }, 404);
    return jsonResponse(fixture(route.file));
  });
  return { impl: impl as unknown as typeof fetch, calls };
}
function memoryCache(): ProviderCache {
  const entries = new Map<string, ProviderCacheEntry>();
  return {
    get: async (id) => entries.get(id),
    put: async (entry) => {
      entries.set(entry.id, entry);
    },
  };
}
function makeProvider() {
  const { impl, calls } = makeFetch();
  const provider = createOpenLibraryProvider({
    fetchImpl: impl,
    sleep: async () => {},
    now: () => Date.parse('2026-12-30T12:00:00.000Z'),
    cache: memoryCache(),
  });
  return { provider, calls };
}

describe('parseProviderSeries con series reales de Open Library', () => {
  it('reconoce la posición entre paréntesis final: «Sharpe’s Adventures (8)»', () => {
    expect(parseProviderSeries("Sharpe's Adventures (8)")).toEqual({ name: "Sharpe's Adventures", position: 8 });
    expect(parseProviderSeries("Sharpe's Adventures (1)")).toEqual({ name: "Sharpe's Adventures", position: 1 });
    expect(parseProviderSeries('Saga X (#2)')).toEqual({ name: 'Saga X', position: 2 });
  });

  it('descarta colecciones editoriales numeradas que no son una serie', () => {
    expect(parseProviderSeries('TEA Due -- 972')).toBeNull();
    expect(parseProviderSeries('TEA Due -- 972.')).toBeNull();
    expect(parseProviderSeries('Caja 12')).toBeNull();
  });
});

describe('serie a partir de las ediciones de una obra', () => {
  it('toma la serie que comparten al menos dos ediciones (Sharpe’s Tiger)', () => {
    const editions = fixture('editions-OL23309W.json') as { entries: unknown[] };
    expect(inferSeriesFromEditions(editions.entries)).toEqual({ name: "Sharpe's Adventures", position: 1 });
  });

  it('no se inventa serie si solo una edición la trae o ninguna la tiene', () => {
    expect(inferSeriesFromEditions([{ series: ["Sharpe's Adventures (1)"] }, { series: [] }, { series: ['TEA Due -- 972'] }])).toBeUndefined();
    const spanish = fixture('editions-OL21365386W.json') as { entries: unknown[] };
    expect(inferSeriesFromEditions(spanish.entries)).toBeUndefined();
  });
});

describe('búsqueda real de «Sharpe y el Tigre de Bengala»', () => {
  it('el candidato español (Bernard Cornwell, Edhasa 2003) no tiene serie en Open Library y no se inventa', async () => {
    const { provider, calls } = makeProvider();
    const candidates = await provider.search({ title: 'Sharpe y el Tigre de Bengala', author: 'Bernard Cornwell', limit: 5 });
    expect(candidates.length).toBe(2);
    const first = candidates[0];
    expect(first).toMatchObject({
      title: 'Sharpe y el Tigre de Bengala',
      authors: ['Bernard Cornwell'],
      publisher: 'Edhasa',
      publishYear: 2003,
      language: 'es',
      isbn: '9788435035439',
      pageCount: 432,
      workKey: '/works/OL21365386W',
      editionKey: 'OL28941161M',
    });
    // La edición española no tiene serie ni materias que permitan clasificarla.
    expect(first.seriesName).toBeUndefined();
    expect(first.category).toBeUndefined();
    // Se consultaron la edición y las ediciones de la obra para comprobar si había serie.
    expect(calls.some((url) => url.includes('/books/OL28941161M.json'))).toBe(true);
    expect(calls.some((url) => url.includes('/works/OL21365386W/editions.json'))).toBe(true);
  });

  it('la segunda edición española (2020) se clasifica por sus materias («Historia» y «Novelas» empatan; gana la primera)', async () => {
    const { provider } = makeProvider();
    const candidates = await provider.search({ title: 'Sharpe y el Tigre de Bengala', author: 'Bernard Cornwell', limit: 5 });
    const second = candidates[1];
    expect(second.title).toContain('Sharpe y el tigre de Bengala');
    expect(second.publishYear).toBe(2020);
    expect(second.category).toBe('Historia');
  });

  it('«Sharpe’s Tiger» recupera serie y posición desde las ediciones de la obra', async () => {
    const { provider } = makeProvider();
    const candidates = await provider.search({ title: "Sharpe's Tiger", author: 'Bernard Cornwell', limit: 5 });
    const first = candidates.find((item) => item.workKey === '/works/OL23309W');
    expect(first).toBeDefined();
    expect(first?.title).toBe("Sharpe's Tiger");
    expect(first?.seriesName).toBe("Sharpe's Adventures");
    expect(first?.seriesPosition).toBe(1);
    expect(first?.category).toBeDefined();
  });

  it('la búsqueda incluye el campo subject en la consulta a /search.json', async () => {
    const { provider, calls } = makeProvider();
    await provider.search({ title: "Sharpe's Tiger", author: 'Bernard Cornwell', limit: 5 });
    const searchCall = calls.find((url) => url.includes('/search.json'));
    expect(searchCall).toContain('subject');
  });
});

describe('consulta por ISBN real de la edición española', () => {
  it('9788435035439 devuelve Edhasa 2003 sin serie (no hay señal en la obra ni en sus ediciones)', async () => {
    const { provider, calls } = makeProvider();
    const candidate = await provider.lookupIsbn?.('9788435035439');
    expect(candidate).toMatchObject({
      title: 'Sharpe y el Tigre de Bengala',
      publisher: 'Edhasa',
      publishYear: 2003,
      language: 'es',
      isbn: '9788435035439',
      pageCount: 432,
      workKey: '/works/OL21365386W',
    });
    expect(candidate?.seriesName).toBeUndefined();
    expect(candidate?.category).toBeUndefined();
    expect(calls.some((url) => url.includes('/works/OL21365386W/editions.json'))).toBe(true);
  });
});
