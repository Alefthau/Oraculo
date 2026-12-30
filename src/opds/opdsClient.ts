/**
 * Cliente OPDS real (Fase 9).
 *
 * - Valida la URL (solo http/https, sin credenciales dentro de la dirección).
 * - Detecta OPDS 1.2 (Atom/XML) y OPDS 2.0 (JSON) y los normaliza.
 * - Autenticación básica opcional: la cabecera `Authorization` se envía solo
 *   al origen del catálogo (nunca a CDN de portadas ni a otros hosts) y las
 *   peticiones se hacen sin cookies (`credentials: 'omit'`).
 * - Errores tipados con mensajes claros para el usuario.
 * - Descarga con progreso real y nombre de archivo del servidor.
 */
import { OpdsError } from './errors';
import {
  formatFromHref,
  mimeToFormat,
  normalizeCatalogUrl,
  parseOpdsDocument,
  parseOpenSearchDescription,
  resolveOpdsHref,
} from './opdsParser';
import type {
  OpdsClient,
  OpdsCredentials,
  OpdsDownloadResult,
  OpdsFeed,
  OpdsRequestOptions,
} from './types';

const DEFAULT_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
// La cabecera Accept de los feeds se mantiene corta (menos de 128 caracteres):
// con un valor más largo Chromium la considera cabecera no segura, lanza un
// preflight OPTIONS y un sitio estático (Cloudflare Pages, GitHub Pages)
// responde 405, con lo que el catálogo no se puede abrir desde la web.
// Los feeds OPDS 2.0 (JSON) se siguen reconociendo por su Content-Type.
const FEED_ACCEPT =
  'application/atom+xml, application/opds+json;q=0.9, application/xml;q=0.8, */*;q=0.1';
const OSD_ACCEPT = 'application/opensearchdescription+xml, application/xml;q=0.9, */*;q=0.1';

/** Cabecera `Authorization: Basic …` a partir de usuario y contraseña (UTF-8). */
export function basicAuthHeader(credentials?: OpdsCredentials): string | undefined {
  if (!credentials) return undefined;
  const username = credentials.username ?? '';
  const password = credentials.password ?? '';
  if (!username && !password) return undefined;
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function hasCredentials(options: OpdsRequestOptions): boolean {
  return Boolean(options.credentials && (options.credentials.username || options.credentials.password));
}

function authFor(target: string, options: OpdsRequestOptions): string | undefined {
  if (!options.credentials) return undefined;
  if (options.authOrigin) {
    try {
      if (new URL(target).origin !== options.authOrigin) return undefined;
    } catch {
      return undefined;
    }
  }
  return basicAuthHeader(options.credentials);
}

function httpError(status: number, withCredentials: boolean, what = 'catálogo'): OpdsError {
  if (status === 401) {
    return new OpdsError(
      'auth-required',
      withCredentials
        ? 'El usuario o la contraseña no son válidos para este catálogo.'
        : 'Este catálogo requiere usuario y contraseña.',
      { status },
    );
  }
  if (status === 403) {
    return new OpdsError('forbidden', 'El catálogo rechazó el acceso (HTTP 403). Comprueba el usuario y la contraseña.', {
      status,
    });
  }
  if (status === 404) {
    return new OpdsError('not-found', 'No se encontró ningún catálogo en esa dirección (HTTP 404).', { status });
  }
  return new OpdsError('http', `El ${what} respondió con un error (HTTP ${status}).`, { status });
}

async function request(
  url: string,
  options: OpdsRequestOptions,
  accept: string,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const external = options.signal;
  const onAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const headers: Record<string, string> = { Accept: accept };
    const authorization = authFor(url, options);
    if (authorization) headers.Authorization = authorization;
    return await fetch(url, {
      method: 'GET',
      headers,
      credentials: 'omit',
      redirect: 'follow',
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch (error) {
    if (timedOut) {
      throw new OpdsError('timeout', 'El catálogo tardó demasiado en responder. Inténtalo de nuevo más tarde.', {
        cause: error,
      });
    }
    if (external?.aborted) {
      throw new OpdsError('network', 'Se canceló la petición al catálogo.', { cause: error });
    }
    throw new OpdsError('network', 'No se pudo conectar con el catálogo. Comprueba la dirección y tu conexión.', {
      cause: error,
    });
  } finally {
    clearTimeout(timer);
    external?.removeEventListener('abort', onAbort);
  }
}

async function resolveSearchDescription(feed: OpdsFeed, options: OpdsRequestOptions): Promise<void> {
  const osdUrl = feed.searchDescriptionUrl;
  if (!osdUrl) return;
  try {
    const response = await request(osdUrl, options, OSD_ACCEPT, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    if (!response.ok) throw new OpdsError('http', `HTTP ${response.status}`, { status: response.status });
    const text = await response.text();
    const template = parseOpenSearchDescription(text, osdUrl);
    if (template) {
      feed.searchTemplate = template;
    } else {
      feed.searchNote = 'El catálogo anuncia búsqueda, pero su descripción OpenSearch no incluye una plantilla Atom utilizable.';
    }
  } catch (error) {
    if (error instanceof OpdsError && error.code === 'timeout') {
      feed.searchNote = 'El catálogo anuncia búsqueda, pero su descripción OpenSearch tardó demasiado en responder.';
    } else {
      feed.searchNote = 'El catálogo anuncia búsqueda, pero su descripción OpenSearch no está disponible.';
    }
  }
}

async function loadFeed(target: string, options: OpdsRequestOptions): Promise<OpdsFeed> {
  const response = await request(target, options, FEED_ACCEPT, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  if (!response.ok) throw httpError(response.status, hasCredentials(options));
  let body: string;
  try {
    body = await response.text();
  } catch (error) {
    throw new OpdsError('network', 'La conexión se cortó mientras se leía el catálogo.', { cause: error });
  }
  const feed = parseOpdsDocument(body, target, response.headers.get('content-type') ?? undefined);
  if (feed.searchDescriptionUrl) await resolveSearchDescription(feed, options);
  return feed;
}

/** Descarga un feed OPDS (Atom/XML o JSON) y lo normaliza. */
export async function fetchFeed(url: string, options: OpdsRequestOptions = {}): Promise<OpdsFeed> {
  const target = normalizeCatalogUrl(url);
  return loadFeed(target, options);
}

/** Construye la URL de búsqueda a partir de la plantilla OpenSearch del catálogo. */
export function opdsSearchUrl(searchTemplate: string, query: string): string {
  const term = query.trim();
  if (!term) throw new OpdsError('invalid-query', 'Escribe qué quieres buscar en el catálogo.');
  if (!searchTemplate || !searchTemplate.includes('{searchTerms}')) {
    throw new OpdsError('search-unavailable', 'Este catálogo no publica una plantilla de búsqueda compatible.');
  }
  const target = searchTemplate.split('{searchTerms}').join(encodeURIComponent(term));
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    throw new OpdsError('invalid-url', 'La plantilla de búsqueda del catálogo no es válida.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new OpdsError('invalid-url', 'La plantilla de búsqueda del catálogo no es válida.');
  }
  return parsed.href;
}

async function search(searchTemplate: string, query: string, options: OpdsRequestOptions = {}): Promise<OpdsFeed> {
  const target = opdsSearchUrl(searchTemplate, query);
  return loadFeed(target, options);
}

export interface OpdsDownloadOptions extends OpdsRequestOptions {
  /** Progreso de la descarga: bytes recibidos y total si el servidor lo declara. */
  onProgress?: (loaded: number, total?: number) => void;
}

function fileNameFromDisposition(header: string | null): string | undefined {
  if (!header) return undefined;
  const extended = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(header);
  if (extended) {
    try {
      const value = decodeURIComponent(extended[2].trim().replace(/^"|"$/g, ''));
      if (value) return value;
    } catch {
      // sigue con el nombre simple
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i.exec(header);
  const value = plain ? (plain[1] ?? plain[2])?.trim() : undefined;
  return value || undefined;
}

function fileNameFromUrl(url: string): string | undefined {
  try {
    const segment = new URL(url).pathname.split('/').filter(Boolean).pop();
    if (!segment) return undefined;
    const decoded = decodeURIComponent(segment);
    return decoded || undefined;
  } catch {
    return undefined;
  }
}

function sanitizeFileName(name: string): string {
  const clean = name
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 150);
  return clean || 'libro';
}

function ensureExtension(name: string, format: string | null): string {
  if (!format) return name;
  return name.toLowerCase().endsWith(`.${format}`) ? name : `${name}.${format}`;
}

/** Descarga un recurso del catálogo (libro o portada) con autenticación opcional y progreso. */
export async function downloadOpdsResource(
  href: string,
  options: OpdsDownloadOptions = {},
): Promise<OpdsDownloadResult> {
  const target = resolveOpdsHref(href, href);
  if (!target) throw new OpdsError('invalid-url', 'El enlace de descarga del catálogo no es válido.');
  const response = await request(target, options, '*/*', options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS);
  if (!response.ok) throw httpError(response.status, hasCredentials(options), 'servidor');
  const mimeType =
    (response.headers.get('content-type') ?? 'application/octet-stream').split(';')[0].trim() || 'application/octet-stream';
  const totalHeader = Number(response.headers.get('content-length'));
  const total = Number.isFinite(totalHeader) && totalHeader > 0 ? totalHeader : undefined;
  let blob: Blob;
  try {
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks: BlobPart[] = [];
      let loaded = 0;
      options.onProgress?.(0, total);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value as BlobPart);
          loaded += value.byteLength;
          options.onProgress?.(loaded, total);
        }
      }
      blob = new Blob(chunks, { type: mimeType });
    } else {
      blob = await response.blob();
      options.onProgress?.(blob.size, total ?? blob.size);
    }
  } catch (error) {
    throw new OpdsError('network', 'La descarga se interrumpió antes de terminar. Inténtalo de nuevo.', { cause: error });
  }
  const format = mimeToFormat(mimeType) ?? formatFromHref(target);
  const rawName =
    fileNameFromDisposition(response.headers.get('content-disposition')) ?? fileNameFromUrl(target) ?? 'libro';
  const fileName = ensureExtension(sanitizeFileName(rawName), format);
  return { blob, fileName, mimeType, size: blob.size, format };
}

/** Descarga un recurso pequeño (portada o miniatura) y devuelve su Blob. */
export async function fetchOpdsBlob(href: string, options: OpdsRequestOptions = {}): Promise<Blob> {
  const result = await downloadOpdsResource(href, options);
  return result.blob;
}

export const opdsClient: OpdsClient = { fetchFeed, search };
