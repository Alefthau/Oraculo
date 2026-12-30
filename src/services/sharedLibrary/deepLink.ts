/**
 * Enlace profundo para abrir una biblioteca compartida en Pliego:
 * `https://alefthau.github.io/Oraculo/#/abrir-catalogo?url=<url>&nombre=<nombre>`.
 *
 * La URL del catálogo viaja codificada en el parámetro `url`; `nombre` es
 * opcional y solo se usa como pista si el catálogo no publica título.
 */
import { OpdsError, normalizeCatalogUrl } from '@/opds';

/** Dirección pública de Pliego (GitHub Pages). */
export const PLIEGO_APP_URL = 'https://alefthau.github.io/Oraculo/';
/** Ruta interna (tras la almohadilla) que abre una biblioteca compartida. */
export const OPEN_CATALOG_ROUTE = '/abrir-catalogo';

export interface CatalogDeepLinkOptions {
  /** Nombre sugerido de la biblioteca (parámetro `nombre`). */
  name?: string;
  /** Origen de la app; por defecto, la dirección pública de Pliego. */
  appUrl?: string;
}

/** Construye el enlace profundo que abre `catalogUrl` en Pliego. */
export function buildCatalogDeepLink(catalogUrl: string, options: CatalogDeepLinkOptions = {}): string {
  const appUrl = options.appUrl ?? PLIEGO_APP_URL;
  const base = `${appUrl.replace(/\/+$/, '')}/#${OPEN_CATALOG_ROUTE}`;
  const params = [`url=${encodeURIComponent(catalogUrl)}`];
  const name = (options.name ?? '').trim();
  if (name) params.push(`nombre=${encodeURIComponent(name)}`);
  return `${base}?${params.join('&')}`;
}

export type CatalogLinkCheck = { ok: true; url: string } | { ok: false; message: string };

/** Valida la URL recibida en el enlace profundo (solo http/https, sin espacios ni credenciales). */
export function validateCatalogLink(raw: string | null | undefined): CatalogLinkCheck {
  const value = (raw ?? '').trim();
  if (!value) {
    return {
      ok: false,
      message: 'El enlace no trae la dirección de ninguna biblioteca (falta el parámetro «url»).',
    };
  }
  try {
    return { ok: true, url: normalizeCatalogUrl(value) };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof OpdsError && error.message
          ? error.message
          : 'La dirección de la biblioteca no es válida. Debe empezar por http:// o https://.',
    };
  }
}

export interface OpenCatalogParams {
  /** URL validada del catálogo, si el enlace la trae y es correcta. */
  url?: string;
  /** Nombre sugerido de la biblioteca (parámetro `nombre`). */
  name?: string;
  /** Mensaje de error si el enlace no sirve. */
  error?: string;
}

/** Lee los parámetros de la ruta `#/abrir-catalogo`. */
export function readOpenCatalogParams(search: URLSearchParams): OpenCatalogParams {
  const name = (search.get('nombre') ?? '').trim() || undefined;
  const check = validateCatalogLink(search.get('url'));
  if (!check.ok) return { name, error: check.message };
  return { url: check.url, name };
}
