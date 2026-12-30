/**
 * Proveedor Open Library (gratuito, sin clave ni registro, con CORS).
 *
 * - ISBN: /isbn/{isbn}.json (prueba ISBN-13 y ISBN-10) + obra + autoría + serie.
 * - Texto: /search.json con `fields` y `limit`, por título y autor, por título
 *   sin subtítulo y por nombre de archivo limpio.
 * - Portadas: https://covers.openlibrary.org/b/id/{cover_i}-L.jpg?default=false
 * - Caché: JSON bruto en `providerCache` con TTL de 30 días.
 * - Red: timeout de 8 s, hasta 4 intentos con espera exponencial ante 429/5xx
 *   y circuito abierto tras 5 operaciones fallidas seguidas.
 */
import type {
  BookProvider,
  CanonicalCandidate,
  ProviderCacheEntry,
  ProviderQuery,
  ProviderSearchOptions,
} from '@/models';
import { PROVIDER_CACHE_TTL_DAYS } from '@/models';
import { providerCacheRepository } from '@/storage/repositories';
import { ProviderError } from './errors';
import { isbn13To10, normalizeLanguage, normalizeText, parseFileName, splitTitle, toIsbn13, yearFromDate } from '../normalize';
import { parseProviderSeries } from '../series';
import { inferCategoryFromSubjects } from '../categories';

export const OPEN_LIBRARY_ID = 'openlibrary';
export const OPEN_LIBRARY_NAME = 'Open Library';
export const OPEN_LIBRARY_ATTRIBUTION = 'Datos: Open Library';
export const OPEN_LIBRARY_BASE = 'https://openlibrary.org';
export const OPEN_LIBRARY_COVERS = 'https://covers.openlibrary.org';
export const OPEN_LIBRARY_TIMEOUT_MS = 8000;
export const OPEN_LIBRARY_MAX_ATTEMPTS = 4;
export const OPEN_LIBRARY_RETRY_BASE_MS = 300;
export const OPEN_LIBRARY_CIRCUIT_THRESHOLD = 5;
export const OPEN_LIBRARY_CIRCUIT_COOLDOWN_MS = 60_000;
const SEARCH_FIELDS =
  'key,title,subtitle,author_name,first_publish_year,cover_i,edition_key,isbn,series,publisher,language,number_of_pages_median,subject';

export interface ProviderCache {
  get(id: string): Promise<ProviderCacheEntry | undefined>;
  put(entry: ProviderCacheEntry): Promise<void>;
}
const defaultCache: ProviderCache = {
  get: (id) => providerCacheRepository.get(id),
  put: (entry) => providerCacheRepository.save(entry),
};
export interface OpenLibraryDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
  cache?: ProviderCache;
  timeoutMs?: number;
  maxAttempts?: number;
  retryBaseMs?: number;
}
interface ResolvedDeps {
  fetchImpl: typeof fetch;
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  now: () => number;
  cache: ProviderCache;
  timeoutMs: number;
  maxAttempts: number;
  retryBaseMs: number;
}
function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Cancelado', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Cancelado', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
function resolveDeps(deps: OpenLibraryDeps = {}): ResolvedDeps {
  return {
    fetchImpl: deps.fetchImpl ?? ((input, init) => fetch(input, init)),
    sleep: deps.sleep ?? defaultSleep,
    now: deps.now ?? (() => Date.now()),
    cache: deps.cache ?? defaultCache,
    timeoutMs: deps.timeoutMs ?? OPEN_LIBRARY_TIMEOUT_MS,
    maxAttempts: deps.maxAttempts ?? OPEN_LIBRARY_MAX_ATTEMPTS,
    retryBaseMs: deps.retryBaseMs ?? OPEN_LIBRARY_RETRY_BASE_MS,
  };
}
/** Hash corto y estable (djb2) para la clave de caché. */
export function cacheKeyForUrl(url: string): string {
  let hash = 5381;
  for (let index = 0; index < url.length; index += 1) hash = ((hash << 5) + hash + url.charCodeAt(index)) >>> 0;
  return `ol:${hash.toString(36)}:${url.length}`;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : [];
}
function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function parseRetryAfter(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 30_000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.min(Math.max(0, date - Date.now()), 30_000);
  return undefined;
}
async function fetchWithTimeout(
  url: string,
  deps: ResolvedDeps,
  signal: AbortSignal | undefined,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, deps.timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await deps.fetchImpl(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timedOut) {
      throw new ProviderError('timeout', `Open Library tardó más de ${Math.round(deps.timeoutMs / 1000)} s en responder.`);
    }
    throw new ProviderError('network', 'No se pudo conectar con Open Library.', { cause: error });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
interface CircuitState {
  failures: number;
  openUntil: number;
}
async function requestJson(
  url: string,
  deps: ResolvedDeps,
  circuit: CircuitState,
  options: ProviderSearchOptions,
): Promise<unknown> {
  const key = cacheKeyForUrl(url);
  if (!options.bypassCache) {
    try {
      const cached = await deps.cache.get(key);
      if (cached && Date.parse(cached.expiresAt) > deps.now()) return cached.data;
    } catch {
      // La caché es una optimización: si falla, se sigue con la red.
    }
  }
  if (circuit.openUntil > deps.now()) {
    throw new ProviderError('circuit_open', 'Open Library no responde tras varios errores seguidos.');
  }
  let attempt = 0;
  let lastError: ProviderError | null = null;
  while (attempt < deps.maxAttempts) {
    attempt += 1;
    try {
      const response = await fetchWithTimeout(url, deps, options.signal);
      if (response.status === 404) {
        throw new ProviderError('not_found', 'Open Library no tiene ese dato.', { status: 404 });
      }
      if (response.status === 429 || response.status >= 500) {
        const retryAfterMs = parseRetryAfter(response.headers?.get?.('Retry-After') ?? null);
        lastError =
          response.status === 429
            ? new ProviderError('rate_limited', 'Open Library ha limitado las peticiones.', { status: 429, retryAfterMs })
            : new ProviderError('http', `Open Library respondió con un error ${response.status}.`, {
                status: response.status,
                retryAfterMs,
              });
        if (attempt >= deps.maxAttempts) break;
        const wait = Math.max(retryAfterMs ?? 0, deps.retryBaseMs * 2 ** (attempt - 1));
        await deps.sleep(wait, options.signal);
        continue;
      }
      if (!response.ok) {
        throw new ProviderError('http', `Open Library respondió con un error ${response.status}.`, { status: response.status });
      }
      let data: unknown;
      try {
        data = await response.json();
      } catch (cause) {
        throw new ProviderError('invalid_response', 'La respuesta de Open Library no es un JSON válido.', { cause });
      }
      circuit.failures = 0;
      circuit.openUntil = 0;
      try {
        const fetchedAt = deps.now();
        await deps.cache.put({
          id: key,
          providerId: OPEN_LIBRARY_ID,
          url,
          data,
          fetchedAt: new Date(fetchedAt).toISOString(),
          expiresAt: new Date(fetchedAt + PROVIDER_CACHE_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString(),
        });
      } catch {
        // Sin caché local se sigue funcionando.
      }
      return data;
    } catch (error) {
      if (error instanceof ProviderError) {
        if (error.code === 'not_found') throw error;
        if (error.code === 'http' && error.status != null && error.status >= 400 && error.status < 500) {
          // Un 4xx que no es 429 no se reintenta.
          lastError = error;
          break;
        }
        lastError = error;
      } else if (options.signal?.aborted) {
        throw error;
      } else {
        lastError = new ProviderError('network', 'No se pudo conectar con Open Library.', { cause: error });
      }
      if (attempt >= deps.maxAttempts) break;
      await deps.sleep(deps.retryBaseMs * 2 ** (attempt - 1), options.signal);
    }
  }
  circuit.failures += 1;
  if (circuit.failures >= OPEN_LIBRARY_CIRCUIT_THRESHOLD) {
    circuit.openUntil = deps.now() + OPEN_LIBRARY_CIRCUIT_COOLDOWN_MS;
  }
  throw lastError ?? new ProviderError('network', 'No se pudo conectar con Open Library.');
}
// ------------------------------------------------------------ mapeo de datos ---
interface SearchDoc {
  key?: unknown;
  title?: unknown;
  subtitle?: unknown;
  author_name?: unknown;
  first_publish_year?: unknown;
  cover_i?: unknown;
  edition_key?: unknown;
  isbn?: unknown;
  series?: unknown;
  publisher?: unknown;
  language?: unknown;
  number_of_pages_median?: unknown;
  subject?: unknown;
}
/**
 * Deduce la serie de una obra a partir de la lista de sus ediciones
 * (`/works/{id}/editions.json`): solo acepta un nombre de serie que
 * compartan al menos dos ediciones (una edición suelta puede ser una
 * colección editorial numerada) y toma la posición más frecuente.
 */
export function inferSeriesFromEditions(entries: unknown): { name: string; position?: number } | undefined {
  if (!Array.isArray(entries)) return undefined;
  const byName = new Map<string, { name: string; count: number; positions: Map<number, number> }>();
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const parsed = parseProviderSeries(asStringArray(entry.series)[0]);
    if (!parsed) continue;
    const key = normalizeText(parsed.name);
    if (!key) continue;
    let row = byName.get(key);
    if (!row) {
      row = { name: parsed.name, count: 0, positions: new Map() };
      byName.set(key, row);
    }
    row.count += 1;
    if (parsed.position != null) row.positions.set(parsed.position, (row.positions.get(parsed.position) ?? 0) + 1);
  }
  const best = [...byName.values()].sort((a, b) => b.count - a.count)[0];
  if (!best || best.count < 2) return undefined;
  const position = [...best.positions.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return { name: best.name, position };
}
function coverUrlFor(coverId: number | undefined): string | undefined {
  return coverId ? `${OPEN_LIBRARY_COVERS}/b/id/${coverId}-L.jpg?default=false` : undefined;
}
function candidateFromDoc(doc: SearchDoc, query: ProviderQuery): CanonicalCandidate | null {
  const title = asString(doc.title);
  const key = asString(doc.key);
  if (!title || !key) return null;
  const coverId = asNumber(doc.cover_i);
  const isbns = asStringArray(doc.isbn);
  const queryIsbn = query.isbn;
  const isbn =
    queryIsbn && isbns.some((value) => normalizeText(value) === normalizeText(queryIsbn))
      ? queryIsbn
      : isbns.find((value) => value.length === 13) ?? isbns[0];
  const seriesText = asStringArray(doc.series)[0];
  const series = parseProviderSeries(seriesText);
  return {
    providerId: OPEN_LIBRARY_ID,
    providerKey: key,
    workKey: key,
    editionKey: asStringArray(doc.edition_key)[0],
    title,
    subtitle: asString(doc.subtitle),
    authors: asStringArray(doc.author_name),
    publisher: asStringArray(doc.publisher)[0],
    publishYear: asNumber(doc.first_publish_year),
    language: normalizeLanguage(asStringArray(doc.language)[0]),
    isbn,
    pageCount: asNumber(doc.number_of_pages_median),
    coverId,
    coverUrl: coverUrlFor(coverId),
    category: inferCategoryFromSubjects(asStringArray(doc.subject)),
    seriesName: series?.name,
    seriesPosition: series?.position ?? undefined,
  };
}
function descriptionText(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (isRecord(value) && typeof value.value === 'string') return value.value.trim() || undefined;
  return undefined;
}
function quoteField(field: string, value: string): string {
  return `${field}:"${value.replace(/"/g, ' ').replace(/\s+/g, ' ').trim()}"`;
}
/** Consultas de texto en orden: título+autor, título sin subtítulo, subtítulo, nombre de archivo. */
export function buildSearchAttempts(query: ProviderQuery): string[] {
  const attempts: string[] = [];
  const add = (value: string) => {
    const clean = value.trim();
    if (clean && !attempts.includes(clean)) attempts.push(clean);
  };
  const full = query.title?.trim() ?? '';
  const main = full ? splitTitle(full).main : '';
  const author = query.author?.trim();
  if (main && author) add(`${quoteField('title', main)} AND ${quoteField('author', author)}`);
  if (main) add(quoteField('title', main));
  if (full && main && normalizeText(full) !== normalizeText(main)) add(quoteField('title', full));
  const file = query.fileName ? parseFileName(query.fileName) : null;
  if (file?.title && normalizeText(file.title) !== normalizeText(main)) {
    if (file.author) add(`${quoteField('title', file.title)} AND ${quoteField('author', file.author)}`);
    add(quoteField('title', file.title));
  }
  if (main && author) add(`${main} ${author}`);
  if (main && !author) add(main);
  return attempts;
}
async function searchDocs(
  q: string,
  limit: number,
  deps: ResolvedDeps,
  circuit: CircuitState,
  options: ProviderSearchOptions,
): Promise<SearchDoc[]> {
  const params = new URLSearchParams({ q, fields: SEARCH_FIELDS, limit: String(limit) });
  const url = `${OPEN_LIBRARY_BASE}/search.json?${params.toString()}`;
  const data = await requestJson(url, deps, circuit, options);
  if (!isRecord(data) || !Array.isArray(data.docs)) {
    throw new ProviderError('invalid_response', 'Open Library devolvió una búsqueda sin resultados legibles.');
  }
  return data.docs.filter(isRecord) as SearchDoc[];
}
/**
 * Crea una instancia del proveedor Open Library. Las dependencias son
 * inyectables para las pruebas (fetch simulado, reloj, espera y caché).
 */
export function createOpenLibraryProvider(depsInput: OpenLibraryDeps = {}): BookProvider & { resetCircuit: () => void } {
  const deps = resolveDeps(depsInput);
  const circuit: CircuitState = { failures: 0, openUntil: 0 };

  /** Ficha de una edición concreta (`/books/{id}.json`); undefined si no existe o falla. */
  async function fetchEditionRecord(
    editionKey: string,
    options: ProviderSearchOptions,
  ): Promise<Record<string, unknown> | undefined> {
    try {
      const data = await requestJson(`${OPEN_LIBRARY_BASE}/books/${editionKey}.json`, deps, circuit, options);
      return isRecord(data) ? data : undefined;
    } catch (error) {
      if (error instanceof ProviderError) return undefined;
      throw error;
    }
  }
  /** Serie mayoritaria entre las ediciones de una obra; undefined si no hay señal clara. */
  async function seriesFromWorkEditions(
    workRef: string,
    options: ProviderSearchOptions,
  ): Promise<{ name: string; position?: number } | undefined> {
    try {
      const data = await requestJson(`${OPEN_LIBRARY_BASE}${workRef}/editions.json?limit=100`, deps, circuit, options);
      return isRecord(data) ? inferSeriesFromEditions(data.entries) : undefined;
    } catch (error) {
      if (error instanceof ProviderError) return undefined;
      throw error;
    }
  }
  /** Completa la serie de un candidato de búsqueda mirando su edición y las ediciones de la obra. */
  async function enrichCandidateSeries(
    candidate: CanonicalCandidate,
    options: ProviderSearchOptions,
  ): Promise<{ name: string; position?: number } | undefined> {
    if (candidate.editionKey) {
      const edition = await fetchEditionRecord(candidate.editionKey, options);
      const parsed = parseProviderSeries(edition ? asStringArray(edition.series)[0] : undefined);
      if (parsed) return { name: parsed.name, position: parsed.position ?? undefined };
    }
    if (candidate.workKey) return seriesFromWorkEditions(candidate.workKey, options);
    return undefined;
  }

  async function lookupIsbn(isbn: string, options: ProviderSearchOptions = {}): Promise<CanonicalCandidate | null> {
    const isbn13 = toIsbn13(isbn);
    if (!isbn13) return null;
    const isbn10 = isbn13To10(isbn13);
    const variants = [isbn13, isbn10].filter((value): value is string => Boolean(value));
    let edition: Record<string, unknown> | null = null;
    let usedIsbn = isbn13;
    for (const variant of variants) {
      try {
        const data = await requestJson(`${OPEN_LIBRARY_BASE}/isbn/${variant}.json`, deps, circuit, options);
        if (isRecord(data)) {
          edition = data;
          usedIsbn = variant;
          break;
        }
      } catch (error) {
        if (error instanceof ProviderError && error.code === 'not_found') continue;
        throw error;
      }
    }
    if (!edition) return null;
    const works = Array.isArray(edition.works) ? edition.works : [];
    const workRef = isRecord(works[0]) ? asString(works[0].key) : undefined;
    let work: Record<string, unknown> | null = null;
    if (workRef) {
      try {
        const data = await requestJson(`${OPEN_LIBRARY_BASE}${workRef}.json`, deps, circuit, options);
        if (isRecord(data)) work = data;
      } catch (error) {
        if (!(error instanceof ProviderError && error.code === 'not_found')) throw error;
      }
    }
    // Autoría: primero la edición y, si no trae nombres, la obra (claves /authors/…).
    const authors: string[] = [];
    const authorRefs: Array<{ name?: string; key?: string }> = [];
    for (const entry of Array.isArray(edition.authors) ? edition.authors : []) {
      if (!isRecord(entry)) continue;
      const name = asString(entry.name);
      const key = asString(entry.key);
      if (name) authorRefs.push({ name });
      else if (key) authorRefs.push({ key });
    }
    if (authorRefs.length === 0 && work && Array.isArray(work.authors)) {
      for (const entry of work.authors) {
        if (isRecord(entry) && isRecord(entry.author)) {
          const key = asString(entry.author.key);
          if (key) authorRefs.push({ key });
        }
      }
    }
    for (const ref of authorRefs.slice(0, 4)) {
      if (ref.name) {
        authors.push(ref.name);
        continue;
      }
      if (!ref.key) continue;
      try {
        const data = await requestJson(`${OPEN_LIBRARY_BASE}${ref.key}.json`, deps, circuit, options);
        const name = isRecord(data) ? asString(data.name) : undefined;
        if (name) authors.push(name);
      } catch (error) {
        if (!(error instanceof ProviderError && error.code === 'not_found')) throw error;
      }
    }
    // Serie de la obra: [{ series: { key }, position }] → nombre en /series/{id}.json.
    let seriesName: string | undefined;
    let seriesPosition: number | undefined;
    const workSeries = work && Array.isArray(work.series) && isRecord(work.series[0]) ? work.series[0] : undefined;
    if (workSeries) {
      const position = Number.parseFloat(String(workSeries.position ?? ''));
      if (Number.isFinite(position)) seriesPosition = position;
      const seriesRef = isRecord(workSeries.series) ? workSeries.series : undefined;
      const seriesKey = seriesRef ? asString(seriesRef.key) : undefined;
      seriesName = seriesRef ? asString(seriesRef.name) : undefined;
      if (!seriesName && seriesKey) {
        try {
          const data = await requestJson(`${OPEN_LIBRARY_BASE}${seriesKey}.json`, deps, circuit, options);
          seriesName = isRecord(data) ? asString(data.name) : undefined;
        } catch (error) {
          if (!(error instanceof ProviderError && error.code === 'not_found')) throw error;
        }
      }
    }
    if (!seriesName) {
      const rawSeries = asStringArray(edition.series)[0];
      const parsed = parseProviderSeries(rawSeries);
      if (parsed) {
        seriesName = parsed.name;
        if (seriesPosition == null && parsed.position != null) seriesPosition = parsed.position;
      }
    }
    // Si ni la obra ni esta edición traen serie, se mira el resto de ediciones de la obra.
    if (!seriesName && workRef) {
      const fromEditions = await seriesFromWorkEditions(workRef, options);
      if (fromEditions) {
        seriesName = fromEditions.name;
        if (seriesPosition == null) seriesPosition = fromEditions.position;
      }
    }
    const category = inferCategoryFromSubjects([
      ...(work ? asStringArray(work.subjects) : []),
      ...asStringArray(edition.subjects),
    ]);
    const covers = Array.isArray(edition.covers) ? edition.covers : [];
    const workCovers = work && Array.isArray(work.covers) ? work.covers : [];
    const coverId =
      covers.find((value): value is number => typeof value === 'number' && value > 0) ??
      workCovers.find((value): value is number => typeof value === 'number' && value > 0);
    const languages = Array.isArray(edition.languages) ? edition.languages : [];
    const languageKey = isRecord(languages[0]) ? asString(languages[0].key) : undefined;
    const title = asString(edition.title) ?? (work ? asString(work.title) : undefined);
    if (!title) return null;
    const publishYear = yearFromDate(asString(edition.publish_date) ?? null) ?? yearFromDate(work ? asString(work.first_publish_date) ?? null : null);
    return {
      providerId: OPEN_LIBRARY_ID,
      providerKey: workRef ?? asString(edition.key) ?? usedIsbn,
      workKey: workRef,
      editionKey: asString(edition.key),
      title,
      subtitle: asString(edition.subtitle) ?? (work ? asString(work.subtitle) : undefined),
      authors,
      publisher: asStringArray(edition.publishers)[0],
      publishYear,
      language: normalizeLanguage(languageKey?.split('/').pop()),
      isbn: asStringArray(edition.isbn_13)[0] ?? asStringArray(edition.isbn_10)[0] ?? usedIsbn,
      pageCount: asNumber(edition.number_of_pages),
      description: descriptionText(edition.description) ?? (work ? descriptionText(work.description) : undefined),
      coverId,
      coverUrl: coverUrlFor(coverId),
      category,
      seriesName,
      seriesPosition,
    };
  }

  async function search(query: ProviderQuery, options: ProviderSearchOptions = {}): Promise<CanonicalCandidate[]> {
    if (query.isbn) {
      try {
        const byIsbn = await lookupIsbn(query.isbn, options);
        if (byIsbn) return [byIsbn];
      } catch (error) {
        if (!(error instanceof ProviderError) || error.code !== 'not_found') throw error;
      }
    }
    const limit = Math.min(20, Math.max(1, query.limit ?? 8));
    const attempts = buildSearchAttempts(query);
    const seen = new Set<string>();
    const results: CanonicalCandidate[] = [];
    for (const attempt of attempts) {
      const docs = await searchDocs(attempt, limit, deps, circuit, options);
      for (const doc of docs) {
        const candidate = candidateFromDoc(doc, query);
        if (!candidate) continue;
        const dedupe = candidate.workKey ?? candidate.providerKey;
        if (seen.has(dedupe)) continue;
        seen.add(dedupe);
        results.push(candidate);
      }
      if (results.length > 0) break;
    }
    const top = results.slice(0, limit);
    // Los dos primeros candidatos sin serie se completan con la edición o las
    // ediciones de la obra; un fallo aquí nunca invalida la búsqueda.
    for (const candidate of top.filter((item) => !item.seriesName).slice(0, 2)) {
      try {
        const series = await enrichCandidateSeries(candidate, options);
        if (series) {
          candidate.seriesName = series.name;
          if (candidate.seriesPosition == null) candidate.seriesPosition = series.position;
        }
      } catch (error) {
        if (options.signal?.aborted) throw error;
      }
    }
    return top;
  }

  return {
    id: OPEN_LIBRARY_ID,
    name: OPEN_LIBRARY_NAME,
    attribution: OPEN_LIBRARY_ATTRIBUTION,
    search,
    lookupIsbn,
    resetCircuit: () => {
      circuit.failures = 0;
      circuit.openUntil = 0;
    },
  };
}
/** Proveedor por defecto de la aplicación (solo Open Library). */
export const openLibraryProvider = createOpenLibraryProvider();
/** Lista de proveedores activos: adaptadores intercambiables tras `BookProvider`. */
export const METADATA_PROVIDERS: BookProvider[] = [openLibraryProvider];
export function getProvider(providerId: string): BookProvider | undefined {
  return METADATA_PROVIDERS.find((provider) => provider.id === providerId);
}
