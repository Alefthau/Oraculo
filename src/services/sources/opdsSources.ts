/**
 * Fuentes OPDS y Calibre (Fase 9).
 *
 * Crea, comprueba, edita y elimina fuentes que hablan OPDS 1.2 (Atom/XML) o
 * 2.0 (JSON) y guarda su estado real en IndexedDB (tabla `sources`). La
 * contraseña, si existe, se guarda cifrada en la bóveda cuando está
 * desbloqueada y, si no, solo en memoria hasta cerrar la app; nunca se escribe
 * en claro en la base de datos ni en los registros de la aplicación.
 */
import {
  OpdsError,
  isOpdsError,
  normalizeCatalogUrl,
  opdsClient,
  type OpdsCredentials,
  type OpdsFeed,
  type OpdsRequestOptions,
} from '@/opds';
import { SOURCE_PROVIDER_LABELS, type LibrarySource } from '@/models';
import { secretVault } from '@/services/security/secretVault';
import { sourcesRepository } from '@/storage/repositories';
import { newId } from '@/utils/id';

export const OPDS_AUTH_PREFIX = 'opds-auth:';

/** Clave de la contraseña en la bóveda de secretos (nunca contiene la contraseña). */
export function opdsAuthKey(sourceId: string): string {
  return `${OPDS_AUTH_PREFIX}${sourceId}`;
}

/** Contraseñas que solo viven en memoria mientras la app está abierta. */
const memoryPasswords = new Map<string, string>();

export function isOpdsProvider(provider: LibrarySource['provider']): boolean {
  return provider === 'opds' || provider === 'calibre';
}

export function toOpdsError(error: unknown): OpdsError {
  if (isOpdsError(error)) return error;
  return new OpdsError('http', 'No se pudo completar la operación con el catálogo. Inténtalo de nuevo.', {
    cause: error,
  });
}

/**
 * Valida la URL de la fuente y, en Calibre, apunta a `/opds` cuando solo se
 * escribe el servidor (Calibre-Web y Calibre Content Server publican ahí).
 */
export function normalizeSourceUrl(provider: 'opds' | 'calibre', input: string): string {
  const url = normalizeCatalogUrl(input);
  if (provider === 'calibre') {
    const parsed = new URL(url);
    if (parsed.pathname === '/' || parsed.pathname === '') {
      parsed.pathname = '/opds';
      return parsed.href;
    }
  }
  return url;
}

export function sourceOrigin(source: LibrarySource): string | undefined {
  if (!source.rootUrl) return undefined;
  try {
    return new URL(source.rootUrl).origin;
  } catch {
    return undefined;
  }
}

async function readSourcePassword(sourceId: string): Promise<string | null> {
  const inMemory = memoryPasswords.get(sourceId);
  if (inMemory) return inMemory;
  try {
    return await secretVault.read(opdsAuthKey(sourceId));
  } catch {
    return null;
  }
}

async function storePassword(sourceId: string, password: string): Promise<'vault' | 'memory'> {
  try {
    if (secretVault.isAvailable() && secretVault.isUnlocked()) {
      await secretVault.save(opdsAuthKey(sourceId), password, { remember: true });
      memoryPasswords.delete(sourceId);
      return 'vault';
    }
  } catch {
    // Si la bóveda falla, se conserva solo en memoria.
  }
  memoryPasswords.set(sourceId, password);
  try {
    // Sin copia cifrada anterior: la contraseña no debe quedar en IndexedDB.
    await secretVault.remove(opdsAuthKey(sourceId));
  } catch {
    // La bóveda puede no estar disponible en este contexto.
  }
  return 'memory';
}

async function removeSourcePassword(sourceId: string): Promise<void> {
  memoryPasswords.delete(sourceId);
  try {
    await secretVault.remove(opdsAuthKey(sourceId));
  } catch {
    // Nada que borrar.
  }
}

/** Credenciales para hablar con la fuente (o undefined si es pública). */
export async function getSourceCredentials(source: LibrarySource): Promise<OpdsCredentials | undefined> {
  const username = source.accountLabel?.trim() ?? '';
  const password = await readSourcePassword(source.id);
  if (source.hasPassword && !password) {
    throw new OpdsError(
      'auth-required',
      `La contraseña de «${source.displayName}» no está disponible en esta sesión. Edita la fuente para volver a escribirla.`,
    );
  }
  if (!username && !password) return undefined;
  return { username, password: password ?? '' };
}

/** Opciones de petición para una fuente: credenciales solo hacia su propio origen. */
export async function opdsRequestOptions(source: LibrarySource): Promise<OpdsRequestOptions> {
  const credentials = await getSourceCredentials(source);
  return { credentials, authOrigin: sourceOrigin(source) };
}

export interface OpdsSourceInput {
  provider: 'opds' | 'calibre';
  url: string;
  name?: string;
  username?: string;
  password?: string;
}

/** Añade una fuente OPDS o Calibre después de comprobar que responde como catálogo. */
export async function createOpdsSource(input: OpdsSourceInput): Promise<LibrarySource> {
  const target = normalizeSourceUrl(input.provider, input.url);
  const username = input.username?.trim() ?? '';
  const password = input.password ?? '';
  const credentials = username || password ? { username, password } : undefined;
  const feed = await opdsClient.fetchFeed(target, { credentials });
  const now = new Date().toISOString();
  const id = newId('source');
  let hasPassword = false;
  let passwordStorage: 'vault' | 'memory' | undefined;
  if (password) {
    passwordStorage = await storePassword(id, password);
    hasPassword = true;
  }
  const source: LibrarySource = {
    id,
    provider: input.provider,
    displayName: input.name?.trim() || feed.title || SOURCE_PROVIDER_LABELS[input.provider],
    status: 'connected',
    rootUrl: target,
    accountLabel: username || undefined,
    syncEnabled: false,
    catalogTitle: feed.title,
    catalogVersion: feed.version,
    lastCheckedAt: now,
    hasPassword,
    passwordStorage,
    createdAt: now,
    updatedAt: now,
  };
  await sourcesRepository.save(source);
  return source;
}

export interface OpdsSourcePatch {
  name?: string;
  url?: string;
  username?: string;
  /** Contraseña nueva; vacía u omitida conserva la actual. */
  password?: string;
  /** Borra la contraseña guardada. */
  clearPassword?: boolean;
}

/** Edita nombre, URL y credenciales después de comprobar el catálogo. */
export async function updateOpdsSource(source: LibrarySource, patch: OpdsSourcePatch): Promise<LibrarySource> {
  const provider = source.provider === 'calibre' ? 'calibre' : 'opds';
  const target = normalizeSourceUrl(provider, patch.url ?? source.rootUrl ?? '');
  const username = (patch.username ?? source.accountLabel ?? '').trim();
  const newPassword = patch.password ?? '';
  let password = await readSourcePassword(source.id);
  let hasPassword = Boolean(source.hasPassword);
  let passwordStorage = source.passwordStorage;
  if (patch.clearPassword) {
    await removeSourcePassword(source.id);
    password = null;
    hasPassword = false;
    passwordStorage = undefined;
  }
  if (source.hasPassword && !newPassword && !password && !patch.clearPassword) {
    throw new OpdsError(
      'auth-required',
      'La contraseña guardada no está disponible en esta sesión. Escribe la contraseña para guardar los cambios.',
    );
  }
  const probePassword = newPassword || password || '';
  const credentials = username || probePassword ? { username, password: probePassword } : undefined;
  const feed = await opdsClient.fetchFeed(target, { credentials });
  const now = new Date().toISOString();
  if (newPassword) {
    passwordStorage = await storePassword(source.id, newPassword);
    hasPassword = true;
  }
  const updated: LibrarySource = {
    ...source,
    displayName: patch.name?.trim() || source.displayName,
    rootUrl: target,
    accountLabel: username || undefined,
    status: 'connected',
    catalogTitle: feed.title,
    catalogVersion: feed.version,
    lastCheckedAt: now,
    hasPassword,
    passwordStorage,
    errorMessage: undefined,
    updatedAt: now,
  };
  await sourcesRepository.save(updated);
  return updated;
}

/** Comprueba la conexión y guarda el estado real (conectada o con error). */
export async function checkOpdsSource(source: LibrarySource): Promise<OpdsFeed> {
  const now = new Date().toISOString();
  try {
    const options = await opdsRequestOptions(source);
    const feed = await opdsClient.fetchFeed(source.rootUrl ?? '', options);
    await sourcesRepository.save({
      ...source,
      status: 'connected',
      catalogTitle: feed.title,
      catalogVersion: feed.version,
      lastCheckedAt: now,
      errorMessage: undefined,
      updatedAt: now,
    });
    return feed;
  } catch (error) {
    const opdsError = toOpdsError(error);
    await sourcesRepository.save({
      ...source,
      status: 'error',
      lastCheckedAt: now,
      errorMessage: opdsError.message,
      updatedAt: now,
    });
    throw opdsError;
  }
}

/** Elimina la fuente y su contraseña; los libros ya descargados siguen en la biblioteca. */
export async function deleteOpdsSource(sourceId: string): Promise<void> {
  await removeSourcePassword(sourceId);
  await sourcesRepository.remove(sourceId);
}

/** ¿El feed recibido es la raíz del catálogo (y no una sección o una búsqueda)? */
function isRootFeed(source: LibrarySource, feed: OpdsFeed): boolean {
  if (!source.rootUrl) return true;
  try {
    const clean = (value: string) => new URL(value).href.replace(/\/$/, '');
    return clean(feed.url) === clean(source.rootUrl);
  } catch {
    return feed.url === source.rootUrl;
  }
}

/**
 * Guarda que el catálogo respondió bien (al navegar por él). El título del
 * catálogo solo se toma de la raíz: una sección o una búsqueda tienen su
 * propio título y no deben sustituir al del catálogo.
 */
export async function recordOpdsSuccess(source: LibrarySource, feed: OpdsFeed): Promise<void> {
  const now = new Date().toISOString();
  const catalogTitle = isRootFeed(source, feed) ? feed.title : (source.catalogTitle ?? feed.title);
  await sourcesRepository.save({
    ...source,
    status: 'connected',
    catalogTitle,
    catalogVersion: feed.version,
    lastCheckedAt: now,
    errorMessage: undefined,
    updatedAt: now,
  });
}

/** Guarda que el catálogo falló (al navegar por él). */
export async function recordOpdsFailure(source: LibrarySource, error: OpdsError): Promise<void> {
  const now = new Date().toISOString();
  await sourcesRepository.save({
    ...source,
    status: 'error',
    lastCheckedAt: now,
    errorMessage: error.message,
    updatedAt: now,
  });
}

/** Descripción corta de la autenticación de una fuente, para mostrar en la interfaz. */
export function describeSourceAuth(source: LibrarySource): string {
  if (!source.accountLabel && !source.hasPassword) return 'Sin autenticación';
  if (source.hasPassword && source.passwordStorage === 'vault') return 'Usuario y contraseña · contraseña cifrada';
  if (source.hasPassword && source.passwordStorage === 'memory') return 'Usuario y contraseña · contraseña solo en memoria';
  return 'Usuario y contraseña';
}
