import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudError, type CloudProvider, type CloudProviderId } from '@/cloud';
import { clearAllData } from '@/storage/db';
import { sourcesRepository } from '@/storage/repositories';
import type { LibrarySource } from '@/models';

const mocks = vi.hoisted(() => ({
  getCloudProvider: vi.fn(),
  completeBoxWebConnect: vi.fn(),
  importLocalFile: vi.fn(),
}));

vi.mock('@/cloud', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/cloud')>();
  return {
    ...actual,
    getCloudProvider: mocks.getCloudProvider,
    completeBoxWebConnect: mocks.completeBoxWebConnect,
  };
});

vi.mock('@/services/import/localImporter', () => ({
  importLocalFile: mocks.importLocalFile,
}));

import {
  addCloudFolderSource,
  checkCloudSource,
  cloudOriginLabel,
  cloudPermissionsUrl,
  cloudProviderLabel,
  completeBoxWebConnectAndSave,
  connectCloudProvider,
  defaultCloudFolderId,
  disconnectCloudProvider,
  importCloudFile,
  isCloudProvider,
  listCloudFolder,
  openCloudPermissionsPage,
  removeCloudSource,
  updateCloudSourceFolder,
} from './cloudSources';

function fakeProvider(providerId: CloudProviderId, overrides: Partial<CloudProvider> = {}): CloudProvider {
  return {
    id: providerId,
    name: providerId === 'googleDrive' ? 'Google Drive' : 'Box',
    permissionsUrl: providerId === 'googleDrive' ? 'https://myaccount.google.com/permissions' : 'https://app.box.com/account',
    isAvailable: () => true,
    unavailableReason: () => null,
    connect: vi.fn(async () => ({ provider: providerId, accountLabel: 'ana@example.com' })),
    refresh: vi.fn(async () => ({ provider: providerId, accountLabel: 'ana@example.com' })),
    getAccount: vi.fn(async () => ({ provider: providerId, accountLabel: 'ana@example.com' })),
    disconnect: vi.fn(async () => undefined),
    listFolder: vi.fn(async () => ({ items: [], nextPageToken: undefined })),
    listFolders: vi.fn(async () => []),
    getFolder: vi.fn(async (id: string) => ({ id, name: 'Libros' })),
    downloadFile: vi.fn(async (_id: string, options?: { fileName?: string }) => ({
      blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'application/epub+zip' }),
      name: options?.fileName ?? 'archivo.epub',
      mimeType: 'application/epub+zip',
    })),
    folderUrl: (id: string) => `https://nube.test/folder/${id}`,
    fileUrl: (id: string) => `https://nube.test/file/${id}`,
    parseFolderInput: () => null,
    ...overrides,
  };
}

let provider: CloudProvider;

beforeEach(async () => {
  await clearAllData();
  vi.clearAllMocks();
  provider = fakeProvider('googleDrive');
  mocks.getCloudProvider.mockImplementation((id: CloudProviderId) => {
    if (id === provider.id) return provider;
    return fakeProvider(id);
  });
});

describe('utilidades de fuentes en la nube', () => {
  it('identifica proveedores de nube y sus valores por defecto', () => {
    expect(isCloudProvider('googleDrive')).toBe(true);
    expect(isCloudProvider('box')).toBe(true);
    expect(isCloudProvider('opds')).toBe(false);
    expect(defaultCloudFolderId('googleDrive')).toBe('root');
    expect(defaultCloudFolderId('box')).toBe('0');
    expect(cloudProviderLabel('googleDrive')).toBe('Google Drive');
    expect(cloudProviderLabel('box')).toBe('Box');
    expect(cloudPermissionsUrl('googleDrive')).toBe('https://myaccount.google.com/permissions');
    expect(cloudPermissionsUrl('box')).toBe('https://app.box.com/account');
  });

  it('abre la página de permisos con el puente de Windows o con una pestaña nueva', () => {
    const openExternal = vi.fn();
    (window as unknown as { PliegoDesktop?: unknown }).PliegoDesktop = { openExternal };
    expect(openCloudPermissionsPage('box')).toBe('https://app.box.com/account');
    expect(openExternal).toHaveBeenCalledWith('https://app.box.com/account');
    delete (window as unknown as { PliegoDesktop?: unknown }).PliegoDesktop;
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    expect(openCloudPermissionsPage('googleDrive')).toBe('https://myaccount.google.com/permissions');
    expect(openSpy).toHaveBeenCalledWith('https://myaccount.google.com/permissions', '_blank', 'noopener,noreferrer');
    openSpy.mockRestore();
  });
});

describe('carpetas como fuentes', () => {
  it('añade una carpeta tras comprobar el nombre real y el acceso', async () => {
    const source = await addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1', accountLabel: 'ana@example.com' });
    expect(source).toMatchObject({
      provider: 'googleDrive',
      displayName: 'Libros',
      status: 'connected',
      folderId: 'carpeta-1',
      rootUrl: 'https://nube.test/folder/carpeta-1',
      accountLabel: 'ana@example.com',
      authRef: 'cloud:googleDrive',
      syncEnabled: false,
    });
    expect(provider.getFolder).toHaveBeenCalledWith('carpeta-1');
    expect(provider.listFolder).toHaveBeenCalledWith('carpeta-1', {});
    expect(await sourcesRepository.get(source.id)).toMatchObject({ id: source.id, folderId: 'carpeta-1' });
  });

  it('usa la raíz por defecto y respeta el nombre indicado', async () => {
    const source = await addCloudFolderSource({ provider: 'googleDrive', folderId: '  ', name: 'Mi carpeta' });
    expect(source.folderId).toBe('root');
    expect(source.displayName).toBe('Mi carpeta');
    expect(source.accountLabel).toBe('ana@example.com');
  });

  it('no duplica la misma carpeta del mismo proveedor', async () => {
    await addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1' });
    await expect(addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1' })).rejects.toMatchObject({
      code: 'invalid-folder',
    });
    expect(await sourcesRepository.getAll()).toHaveLength(1);
    // La misma carpeta en otro proveedor sí se permite.
    provider = fakeProvider('box');
    const boxSource = await addCloudFolderSource({ provider: 'box', folderId: 'carpeta-1' });
    expect(boxSource.provider).toBe('box');
  });

  it('si la API falla al añadir, no guarda la fuente y muestra el error real', async () => {
    provider = fakeProvider('googleDrive', {
      listFolder: vi.fn(async () => {
        throw new CloudError('forbidden', 'La cuenta de Google Drive no da permiso para ver este contenido.', { provider: 'googleDrive' });
      }),
    });
    await expect(addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1' })).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect(await sourcesRepository.getAll()).toHaveLength(0);
  });

  it('cambia la carpeta de una fuente existente', async () => {
    const source = await addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1' });
    const updated = await updateCloudSourceFolder(source.id, 'carpeta-2');
    expect(updated).toMatchObject({ id: source.id, folderId: 'carpeta-2', rootUrl: 'https://nube.test/folder/carpeta-2', status: 'connected' });
    await expect(updateCloudSourceFolder('no-existe', 'x')).rejects.toMatchObject({ code: 'not-found' });
  });

  it('quita una fuente sin tocar los libros ya importados', async () => {
    const source = await addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1' });
    await removeCloudSource(source.id);
    expect(await sourcesRepository.get(source.id)).toBeUndefined();
  });

  it('comprueba el acceso y guarda el estado real (conectada o con error)', async () => {
    const source = await addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1' });
    await checkCloudSource(source);
    expect((await sourcesRepository.get(source.id))?.status).toBe('connected');
    provider = fakeProvider('googleDrive', {
      listFolder: vi.fn(async () => {
        throw new CloudError('not-found', 'No se encontró la carpeta o el archivo en Google Drive.', { provider: 'googleDrive' });
      }),
    });
    await expect(checkCloudSource(source)).rejects.toMatchObject({ code: 'not-found' });
    const saved = await sourcesRepository.get(source.id);
    expect(saved?.status).toBe('error');
    expect(saved?.errorMessage).toContain('No se encontró la carpeta');
  });

  it('al listar una carpeta con sesión caducada marca la fuente con error', async () => {
    const source = await addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1' });
    provider = fakeProvider('googleDrive', {
      listFolder: vi.fn(async () => {
        throw new CloudError('expired', 'El acceso a Google Drive ha caducado.', { provider: 'googleDrive' });
      }),
    });
    await expect(listCloudFolder(source)).rejects.toMatchObject({ code: 'expired' });
    expect((await sourcesRepository.get(source.id))?.status).toBe('error');
    // Un error de red no cambia el estado guardado.
    provider = fakeProvider('googleDrive', {
      listFolder: vi.fn(async () => {
        throw new CloudError('network', 'Sin conexión con Google Drive.', { provider: 'googleDrive' });
      }),
    });
    await expect(listCloudFolder(source)).rejects.toMatchObject({ code: 'network' });
  });
});

describe('conectar y desconectar la cuenta', () => {
  it('conectar actualiza las fuentes existentes con el correo de la cuenta', async () => {
    const source = await addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1', accountLabel: undefined });
    const label = await connectCloudProvider('googleDrive');
    expect(label).toBe('ana@example.com');
    const saved = await sourcesRepository.get(source.id);
    expect(saved).toMatchObject({ status: 'connected', accountLabel: 'ana@example.com' });
    expect(saved?.errorMessage).toBeUndefined();
  });

  it('propaga el error de conexión como CloudError en español', async () => {
    provider = fakeProvider('googleDrive', {
      connect: vi.fn(async () => {
        throw new CloudError('cancelled', 'Se cerró la ventana de inicio de sesión de Google sin dar permiso.', { provider: 'googleDrive' });
      }),
    });
    await expect(connectCloudProvider('googleDrive')).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('completa la vuelta de Box y marca sus fuentes como conectadas', async () => {
    provider = fakeProvider('box');
    const source = await addCloudFolderSource({ provider: 'box', folderId: '42' });
    mocks.completeBoxWebConnect.mockResolvedValue({ account: { provider: 'box', accountLabel: 'ana@example.com' } });
    await expect(completeBoxWebConnectAndSave({ code: 'c', state: 's' })).resolves.toBe('ana@example.com');
    expect((await sourcesRepository.get(source.id))?.status).toBe('connected');
    mocks.completeBoxWebConnect.mockRejectedValue(new CloudError('state-mismatch', 'La respuesta de Box no coincide.', { provider: 'box' }));
    await expect(completeBoxWebConnectAndSave({ code: 'c', state: 'otro' })).rejects.toMatchObject({ code: 'state-mismatch' });
  });

  it('desconectar revoca y deja las fuentes como «No conectada»', async () => {
    const source = await addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1' });
    await disconnectCloudProvider('googleDrive');
    expect(provider.disconnect).toHaveBeenCalledWith({ revoke: true });
    const saved = await sourcesRepository.get(source.id);
    expect(saved?.status).toBe('disconnected');
    expect(saved?.errorMessage).toBeUndefined();
  });

  it('la etiqueta de origen de un libro importado incluye el proveedor', () => {
    const base: LibrarySource = {
      id: 'source-1',
      provider: 'googleDrive',
      displayName: 'Libros',
      status: 'connected',
      syncEnabled: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    expect(cloudOriginLabel(base)).toBe('Libros');
    expect(cloudOriginLabel({ ...base, accountLabel: 'ana@example.com' })).toBe('Libros (Google Drive)');
  });
});

describe('importar un archivo de la nube', () => {
  it('descarga con progreso e importa con el flujo local', async () => {
    const source = await addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1', accountLabel: 'ana@example.com' });
    const onProgress = vi.fn();
    mocks.importLocalFile.mockResolvedValue({ fileName: 'Cuaderno de faros.epub', status: 'imported', message: 'ok', book: { id: 'b1' } });
    const result = await importCloudFile(
      source,
      { id: 'f1', name: 'Cuaderno de faros.epub', isFolder: false, mimeType: 'application/epub+zip', format: 'epub' },
      { onProgress },
    );
    expect(result.status).toBe('imported');
    expect(provider.downloadFile).toHaveBeenCalledWith(
      'f1',
      expect.objectContaining({ fileName: 'Cuaderno de faros.epub', mimeType: 'application/epub+zip', onProgress }),
    );
    const [file, options] = mocks.importLocalFile.mock.calls[0];
    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe('Cuaderno de faros.epub');
    expect((file as File).size).toBe(3);
    expect(options).toEqual({
      sourceId: source.id,
      originUrl: 'https://nube.test/file/f1',
      originLabel: 'Libros (Google Drive)',
    });
    expect((await sourcesRepository.get(source.id))?.status).toBe('connected');
  });

  it('rechaza carpetas, documentos nativos de Google y formatos no admitidos sin descargar', async () => {
    const source = await addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1' });
    await expect(importCloudFile(source, { id: 'd', name: 'Subcarpeta', isFolder: true })).rejects.toMatchObject({
      code: 'unsupported-format',
    });
    await expect(
      importCloudFile(source, { id: 'g', name: 'Notas', isFolder: false, mimeType: 'application/vnd.google-apps.document', nativeDocument: true }),
    ).rejects.toThrow(/documento nativo de Google/);
    await expect(
      importCloudFile(source, { id: 'z', name: 'libro.mobi', isFolder: false, mimeType: 'application/x-mobipocket-ebook' }),
    ).rejects.toThrow(/no es un formato que Pliego pueda leer/);
    expect(provider.downloadFile).not.toHaveBeenCalled();
    expect(mocks.importLocalFile).not.toHaveBeenCalled();
  });

  it('si falla la descarga guarda el error en la fuente y lo explica', async () => {
    const source = await addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1' });
    provider = fakeProvider('googleDrive', {
      downloadFile: vi.fn(async () => {
        throw new CloudError('expired', 'El acceso a Google Drive ha caducado o se ha revocado.', { provider: 'googleDrive' });
      }),
    });
    await expect(
      importCloudFile(source, { id: 'f1', name: 'Cuaderno de faros.epub', isFolder: false, format: 'epub' }),
    ).rejects.toMatchObject({ code: 'expired' });
    const saved = await sourcesRepository.get(source.id);
    expect(saved?.status).toBe('error');
    expect(saved?.errorMessage).toContain('ha caducado');
    expect(mocks.importLocalFile).not.toHaveBeenCalled();
  });

  it('devuelve el resultado de duplicado del importador sin marcarlo como error', async () => {
    const source = await addCloudFolderSource({ provider: 'googleDrive', folderId: 'carpeta-1' });
    mocks.importLocalFile.mockResolvedValue({ fileName: 'Cuaderno de faros.epub', status: 'duplicate', message: 'Ya está en tu biblioteca.' });
    const result = await importCloudFile(source, { id: 'f1', name: 'Cuaderno de faros.epub', isFolder: false, format: 'epub' });
    expect(result.status).toBe('duplicate');
    expect((await sourcesRepository.get(source.id))?.status).toBe('connected');
  });
});
