/**
 * Fuentes en la nube (Google Drive y Box).
 *
 * Guarda en IndexedDB (tabla `sources`) las carpetas que el usuario añade como
 * fuente, con su estado real: conectada, con error o desconectada. Los tokens
 * OAuth y las credenciales de la app viven cifrados en la bóveda
 * (`src/cloud/cloudCredentials.ts`); aquí solo se guarda la referencia
 * `cloud:<proveedor>` y el correo visible. Nada se simula: si la API falla, el
 * error real se guarda y se muestra.
 */
import {
  CloudError,
  CLOUD_PROVIDERS,
  cloudCredentials,
  completeBoxWebConnect,
  detectCloudRuntime,
  getCloudProvider,
  isCloudError,
  isTokenExpired,
  toCloudError,
  type BoxCallbackParams,
  type CloudConnectionStatus,
  type CloudDownloadOptions,
  type CloudPage,
  type CloudProvider,
  type CloudProviderId,
  type RemoteFile,
} from '@/cloud';
import { SOURCE_PROVIDER_LABELS, type LibrarySource } from '@/models';
import { importLocalFile, type ImportResult } from '@/services/import/localImporter';
import { getDesktopBridge } from '@/cloud/desktopOAuth';
import { sourcesRepository } from '@/storage/repositories';
import { newId } from '@/utils/id';

export function isCloudProvider(provider: LibrarySource['provider']): provider is CloudProviderId {
  return provider === 'googleDrive' || provider === 'box';
}

export function cloudProviderOf(source: LibrarySource): CloudProvider | null {
  return isCloudProvider(source.provider) ? getCloudProvider(source.provider) : null;
}

/** Carpeta raíz de cada proveedor cuando la fuente no fija una. */
export function defaultCloudFolderId(provider: CloudProviderId): string {
  return provider === 'googleDrive' ? 'root' : '0';
}

export function cloudProviderLabel(provider: CloudProviderId): string {
  return CLOUD_PROVIDERS[provider].name;
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Estado real de la cuenta de un proveedor (lee los estados de la bóveda sin desbloquearla). */
export async function getCloudProviderStatus(providerId: CloudProviderId): Promise<CloudConnectionStatus> {
  const provider = getCloudProvider(providerId);
  const runtime = detectCloudRuntime();
  const unavailable = !provider.isAvailable(runtime);
  const unavailableReason = provider.unavailableReason(runtime) ?? undefined;
  const vaultAvailable = cloudCredentials.isAvailable();
  const base: CloudConnectionStatus = {
    provider: providerId,
    configured: false,
    connected: false,
    expired: false,
    vaultLocked: false,
    vaultUnavailable: !vaultAvailable,
    unavailable,
    unavailableReason,
  };
  if (!vaultAvailable) return base;

  const keys =
    providerId === 'googleDrive'
      ? { app: [cloudCredentialsKey('googleClientId')], token: cloudCredentialsKey('googleToken') }
      : { app: [cloudCredentialsKey('boxClientId'), cloudCredentialsKey('boxClientSecret')], token: cloudCredentialsKey('boxToken') };
  const appStatuses = await Promise.all(keys.app.map((key) => cloudCredentials.status(key)));
  const tokenStatus = await cloudCredentials.status(keys.token);
  const statuses = [...appStatuses, tokenStatus];
  const configured = appStatuses.every((status) => status !== 'none' && status !== 'unavailable');
  const vaultLocked = statuses.some((status) => status === 'locked');
  const result: CloudConnectionStatus = { ...base, configured, vaultLocked };
  if (vaultLocked) return result;
  if (tokenStatus === 'none' || tokenStatus === 'unavailable') return result;

  try {
    if (providerId === 'googleDrive') {
      const token = await cloudCredentials.getGoogleToken();
      if (!token) return result;
      result.connected = true;
      result.accountLabel = token.accountLabel ?? token.email ?? 'Cuenta de Google';
      result.expiresAt = token.expiresAt;
      result.expired = isTokenExpired(token.expiresAt);
    } else {
      const token = await cloudCredentials.getBoxToken();
      if (!token) return result;
      result.connected = true;
      result.accountLabel = token.accountLabel ?? 'Cuenta de Box';
      result.expiresAt = token.expiresAt;
      // Box se renueva solo con el refresh token; solo está caducada si no lo hay.
      result.expired = !token.refreshToken && isTokenExpired(token.expiresAt);
    }
  } catch (error) {
    if (isCloudError(error) && error.code === 'vault-locked') {
      result.vaultLocked = true;
      return result;
    }
    throw error;
  }
  return result;
}

function cloudCredentialsKey(name: 'googleClientId' | 'googleToken' | 'boxClientId' | 'boxClientSecret' | 'boxToken'): Parameters<typeof cloudCredentials.status>[0] {
  const map = {
    googleClientId: 'cloud:google:client-id',
    googleToken: 'cloud:google:token',
    boxClientId: 'cloud:box:client-id',
    boxClientSecret: 'cloud:box:client-secret',
    boxToken: 'cloud:box:token',
  } as const;
  return map[name];
}

/** Marca todas las fuentes de un proveedor como conectadas con la cuenta dada. */
async function markProviderSources(providerId: CloudProviderId, patch: (source: LibrarySource) => LibrarySource): Promise<void> {
  const all = await sourcesRepository.getAll();
  const mine = all.filter((source) => source.provider === providerId);
  for (const source of mine) {
    await sourcesRepository.save({ ...patch(source), updatedAt: nowIso() });
  }
}

/** Conecta la cuenta (OAuth real) y actualiza el estado de sus fuentes. */
export async function connectCloudProvider(providerId: CloudProviderId): Promise<string> {
  const provider = getCloudProvider(providerId);
  try {
    const account = await provider.connect();
    await markProviderSources(providerId, (source) => ({
      ...source,
      status: 'connected',
      accountLabel: account.accountLabel,
      errorMessage: undefined,
      lastCheckedAt: nowIso(),
    }));
    return account.accountLabel;
  } catch (error) {
    throw toCloudError(error, providerId);
  }
}

/** Completa la vuelta de Box en web (código + state) y actualiza las fuentes. */
export async function completeBoxWebConnectAndSave(callback: BoxCallbackParams): Promise<string> {
  try {
    const { account } = await completeBoxWebConnect(callback);
    await markProviderSources('box', (source) => ({
      ...source,
      status: 'connected',
      accountLabel: account.accountLabel,
      errorMessage: undefined,
      lastCheckedAt: nowIso(),
    }));
    return account.accountLabel;
  } catch (error) {
    throw toCloudError(error, 'box');
  }
}

/** Desconecta la cuenta: revoca y borra los tokens; sus fuentes quedan «No conectada». */
export async function disconnectCloudProvider(providerId: CloudProviderId, options: { revoke?: boolean } = {}): Promise<void> {
  const provider = getCloudProvider(providerId);
  try {
    await provider.disconnect({ revoke: options.revoke !== false });
  } catch (error) {
    throw toCloudError(error, providerId);
  }
  await markProviderSources(providerId, (source) => ({
    ...source,
    status: 'disconnected',
    errorMessage: undefined,
  }));
}

/** Enlace a la página oficial de permisos para revocar el acceso a mano. */
export function cloudPermissionsUrl(providerId: CloudProviderId): string {
  return getCloudProvider(providerId).permissionsUrl;
}

/**
 * Abre la página de permisos de la cuenta (Google o Box) para que el usuario
 * pueda revocar el acceso de Pliego desde allí.
 */
export function openCloudPermissionsPage(providerId: CloudProviderId): string {
  const url = cloudPermissionsUrl(providerId);
  const bridge = getDesktopBridge();
  if (bridge && 'openExternal' in bridge && typeof (bridge as { openExternal?: unknown }).openExternal === 'function') {
    (bridge as { openExternal: (target: string) => void }).openExternal(url);
  } else if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
  return url;
}

export interface AddCloudFolderInput {
  provider: CloudProviderId;
  folderId: string;
  name?: string;
  accountLabel?: string;
}

/** Añade una carpeta de Drive o Box como fuente tras comprobar que la cuenta tiene acceso. */
export async function addCloudFolderSource(input: AddCloudFolderInput): Promise<LibrarySource> {
  const provider = getCloudProvider(input.provider);
  const folderId = input.folderId.trim() || defaultCloudFolderId(input.provider);
  const all = await sourcesRepository.getAll();
  const duplicate = all.find((source) => source.provider === input.provider && (source.folderId ?? defaultCloudFolderId(input.provider)) === folderId);
  if (duplicate) {
    throw new CloudError('invalid-folder', `Esta carpeta ya está en tus fuentes como «${duplicate.displayName}».`, {
      provider: input.provider,
    });
  }
  let folderName = input.name?.trim();
  try {
    const folder = await provider.getFolder(folderId);
    if (!folderName) folderName = folder.name;
    await provider.listFolder(folderId, {});
  } catch (error) {
    throw toCloudError(error, input.provider);
  }
  let accountLabel = input.accountLabel;
  if (!accountLabel) {
    try {
      accountLabel = (await provider.getAccount())?.accountLabel;
    } catch {
      accountLabel = undefined;
    }
  }
  const now = nowIso();
  const source: LibrarySource = {
    id: newId('source'),
    provider: input.provider,
    displayName: folderName || cloudProviderLabel(input.provider),
    status: 'connected',
    rootUrl: provider.folderUrl(folderId),
    folderId,
    accountLabel,
    authRef: `cloud:${input.provider}`,
    syncEnabled: false,
    lastCheckedAt: now,
    createdAt: now,
    updatedAt: now,
  };
  await sourcesRepository.save(source);
  return source;
}

/** Cambia la carpeta de una fuente existente (comprueba acceso antes de guardar). */
export async function updateCloudSourceFolder(sourceId: string, folderId: string, name?: string): Promise<LibrarySource> {
  const source = await sourcesRepository.get(sourceId);
  if (!source) throw new CloudError('not-found', 'La fuente ya no existe.');
  if (!isCloudProvider(source.provider)) throw new CloudError('not-found', 'La fuente no es de la nube.');
  const provider = getCloudProvider(source.provider);
  const targetId = folderId.trim() || defaultCloudFolderId(source.provider);
  let folderName = name?.trim();
  try {
    const folder = await provider.getFolder(targetId);
    if (!folderName) folderName = folder.name;
    await provider.listFolder(targetId, {});
  } catch (error) {
    throw toCloudError(error, source.provider);
  }
  const updated: LibrarySource = {
    ...source,
    folderId: targetId,
    displayName: folderName || source.displayName,
    rootUrl: provider.folderUrl(targetId),
    status: 'connected',
    errorMessage: undefined,
    lastCheckedAt: nowIso(),
    updatedAt: nowIso(),
  };
  await sourcesRepository.save(updated);
  return updated;
}

/** Quita una fuente de la nube de Fuentes. Los libros ya importados siguen en la biblioteca. */
export async function removeCloudSource(sourceId: string): Promise<void> {
  await sourcesRepository.remove(sourceId);
}

/** Comprueba el acceso real a la carpeta y guarda el estado. */
export async function checkCloudSource(source: LibrarySource): Promise<void> {
  const provider = cloudProviderOf(source);
  if (!provider) return;
  const providerId = source.provider as CloudProviderId;
  try {
    await provider.listFolder(source.folderId ?? defaultCloudFolderId(providerId), {});
    await sourcesRepository.save({
      ...source,
      status: 'connected',
      lastCheckedAt: nowIso(),
      errorMessage: undefined,
      updatedAt: nowIso(),
    });
  } catch (error) {
    const cloudError = toCloudError(error, providerId);
    await sourcesRepository.save({
      ...source,
      status: 'error',
      lastCheckedAt: nowIso(),
      errorMessage: cloudError.message,
      updatedAt: nowIso(),
    });
    throw cloudError;
  }
}

/**
 * Lista una página de una carpeta de la fuente (con token de página). Sin
 * `folderId` se usa la carpeta configurada en la fuente; el explorador pasa la
 * subcarpeta en la que está navegando.
 */
export async function listCloudFolder(source: LibrarySource, pageToken?: string, folderId?: string): Promise<CloudPage> {
  const provider = cloudProviderOf(source);
  if (!provider) throw new CloudError('not-found', 'La fuente no es de la nube.');
  const providerId = source.provider as CloudProviderId;
  try {
    return await provider.listFolder(folderId || source.folderId || defaultCloudFolderId(providerId), { pageToken });
  } catch (error) {
    const cloudError = toCloudError(error, providerId);
    if (cloudError.code === 'expired' || cloudError.code === 'auth-required') {
      await recordCloudSourceStatus(source.id, 'error', cloudError.message).catch(() => undefined);
    }
    throw cloudError;
  }
}

/** Lista todas las subcarpetas de una carpeta (para el explorador de carpetas). */
export async function listCloudSubfolders(providerId: CloudProviderId, folderId: string) {
  const provider = getCloudProvider(providerId);
  try {
    return await provider.listFolders(folderId);
  } catch (error) {
    throw toCloudError(error, providerId);
  }
}

/** Guarda el estado de una fuente tras una operación real. */
export async function recordCloudSourceStatus(sourceId: string, status: LibrarySource['status'], errorMessage?: string): Promise<void> {
  const source = await sourcesRepository.get(sourceId);
  if (!source) return;
  await sourcesRepository.save({
    ...source,
    status,
    errorMessage,
    lastCheckedAt: nowIso(),
    updatedAt: nowIso(),
  });
}

/** Nombre legible del origen para la ficha del libro importado. */
export function cloudOriginLabel(source: LibrarySource): string {
  return source.accountLabel ? `${source.displayName} (${SOURCE_PROVIDER_LABELS[source.provider] ?? source.provider})` : source.displayName;
}

/**
 * Descarga un archivo de la nube y lo importa con el mismo flujo que un archivo
 * local (metadatos, portada, formatos, duplicados…). Informa del progreso.
 */
export async function importCloudFile(
  source: LibrarySource,
  file: RemoteFile,
  options: CloudDownloadOptions = {},
): Promise<ImportResult> {
  const provider = cloudProviderOf(source);
  if (!provider) {
    throw new CloudError('not-found', 'La fuente no es de la nube.');
  }
  const providerId = source.provider as CloudProviderId;
  if (file.isFolder) {
    throw new CloudError('unsupported-format', 'Las carpetas no se pueden importar como libros.', { provider: providerId });
  }
  if (file.nativeDocument) {
    throw new CloudError(
      'unsupported-format',
      `«${file.name}» es un documento nativo de Google (Docs, Hojas o Presentaciones) y no se puede descargar como libro. Expórtalo a EPUB o PDF y vuelve a subirlo.`,
      { provider: providerId },
    );
  }
  if (!file.format) {
    throw new CloudError(
      'unsupported-format',
      `«${file.name}» no es un formato que Pliego pueda leer. Formatos compatibles: EPUB, PDF, TXT, Markdown, FB2, cómics CBZ/CBR, DOCX y RTF.`,
      { provider: providerId },
    );
  }
  let download;
  try {
    download = await provider.downloadFile(file.id, {
      fileName: file.name,
      mimeType: file.mimeType,
      onProgress: options.onProgress,
      signal: options.signal,
    });
  } catch (error) {
    const cloudError = toCloudError(error, providerId);
    await recordCloudSourceStatus(source.id, 'error', cloudError.message).catch(() => undefined);
    throw cloudError;
  }
  const localFile = new File([download.blob], file.name, { type: file.mimeType || download.mimeType || 'application/octet-stream' });
  const result = await importLocalFile(localFile, {
    sourceId: source.id,
    originUrl: provider.fileUrl(file.id),
    originLabel: cloudOriginLabel(source),
  });
  if (result.status !== 'error') {
    await recordCloudSourceStatus(source.id, 'connected').catch(() => undefined);
  }
  return result;
}
