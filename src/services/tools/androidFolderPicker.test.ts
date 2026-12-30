import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchAndroidFolderFiles,
  pickAndroidFolder,
  pickAndroidFolderFiles,
  supportsAndroidFolderPicker,
} from './androidFolderPicker';

function stubBridge(pickFolder: () => boolean): void {
  window.PliegoAndroid = { pickFolder };
}

function responseWith(content: string, type = ''): Response {
  return {
    ok: true,
    blob: async () => new Blob([content], { type }),
  } as unknown as Response;
}

afterEach(() => {
  delete window.PliegoAndroid;
  delete window.__pliegoFolderResult;
});

describe('Selector de carpetas de Android', () => {
  it('no está disponible fuera del APK', () => {
    expect(supportsAndroidFolderPicker()).toBe(false);
    return expect(pickAndroidFolder()).rejects.toThrow(/no está disponible/);
  });

  it('recibe la lista de archivos que entrega MainActivity', async () => {
    stubBridge(() => {
      queueMicrotask(() => {
        window.__pliegoFolderResult?.(
          JSON.stringify({
            name: 'Mi biblioteca',
            files: [
              { path: 'sub/libro.epub', name: 'libro.epub', url: '/__pliego_folder/tok/0', size: 1234, mime: 'application/epub+zip' },
              { path: 'nota.txt', name: 'nota.txt', url: '/__pliego_folder/tok/1', size: 20, mime: 'text/plain' },
              { path: '', name: 'ignorar', url: '/x' },
            ],
          }),
        );
      });
      return true;
    });
    expect(supportsAndroidFolderPicker()).toBe(true);
    const folder = await pickAndroidFolder();
    expect(folder).toEqual({
      name: 'Mi biblioteca',
      token: undefined,
      writable: false,
      entries: [
        { path: 'sub/libro.epub', name: 'libro.epub', url: '/__pliego_folder/tok/0', size: 1234, mime: 'application/epub+zip' },
        { path: 'nota.txt', name: 'nota.txt', url: '/__pliego_folder/tok/1', size: 20, mime: 'text/plain' },
      ],
    });
    expect(window.__pliegoFolderResult).toBeUndefined();
  });

  it('conserva el token y el permiso de escritura que entrega MainActivity', async () => {
    stubBridge(() => {
      queueMicrotask(() => {
        window.__pliegoFolderResult?.(
          JSON.stringify({
            name: 'Biblioteca',
            token: 'tok',
            writable: true,
            files: [{ path: 'a.epub', name: 'a.epub', url: '/__pliego_folder/tok/0', size: 10 }],
          }),
        );
      });
      return true;
    });
    const folder = await pickAndroidFolder();
    expect(folder?.token).toBe('tok');
    expect(folder?.writable).toBe(true);
  });
  it('resuelve null si el usuario cancela', async () => {
    stubBridge(() => {
      queueMicrotask(() => window.__pliegoFolderResult?.(null));
      return true;
    });
    await expect(pickAndroidFolder()).resolves.toBeNull();
  });

  it('rechaza si el puente no puede abrir el selector', async () => {
    stubBridge(() => false);
    await expect(pickAndroidFolder()).rejects.toThrow(/no está disponible/);
    stubBridge(() => {
      throw new Error('boom');
    });
    await expect(pickAndroidFolder()).rejects.toThrow(/No se pudo abrir/);
  });

  it('rechaza errores que llegan desde Android', async () => {
    stubBridge(() => {
      queueMicrotask(() => window.__pliegoFolderResult?.(JSON.stringify({ error: 'Sin permiso de lectura' })));
      return true;
    });
    await expect(pickAndroidFolder()).rejects.toThrow('Sin permiso de lectura');
  });

  it('descarga solo los formatos admitidos y visibles, con su ruta relativa', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => responseWith(`contenido de ${String(url)}`, 'application/octet-stream'));
    const progress: number[] = [];
    const result = await fetchAndroidFolderFiles(
      {
        name: 'Carpeta',
        entries: [
          { path: 'raiz.epub', name: 'raiz.epub', url: '/__pliego_folder/t/0', mime: 'application/epub+zip' },
          { path: 'sub/cap.pdf', name: 'cap.pdf', url: '/__pliego_folder/t/1', mime: 'application/pdf' },
          { path: 'libro.mobi', name: 'libro.mobi', url: '/__pliego_folder/t/2', mime: '' },
          { path: '.oculto/libro.epub', name: 'libro.epub', url: '/__pliego_folder/t/3', mime: 'application/epub+zip' },
          { path: 'foto.jpg', name: 'foto.jpg', url: '/__pliego_folder/t/4', mime: 'image/jpeg' },
        ],
      },
      { fetchImpl: fetchImpl as unknown as typeof fetch, onProgress: (p) => progress.push(p.done) },
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.skipped).toBe(3);
    expect(result.files).toHaveLength(2);
    expect(result.files.map((file) => (file as File & { webkitRelativePath?: string }).webkitRelativePath)).toEqual([
      'Carpeta/raiz.epub',
      'Carpeta/sub/cap.pdf',
    ]);
    expect(result.files[0].name).toBe('raiz.epub');
    expect(result.files[1].type).toBe('application/pdf');
    expect(progress.at(-1)).toBe(2);
  });

  it('falla con un mensaje claro si un archivo no se puede leer', async () => {
    const fetchImpl = async () => ({ ok: false, status: 404 } as Response);
    await expect(
      fetchAndroidFolderFiles(
        { name: 'C', entries: [{ path: 'a.epub', name: 'a.epub', url: '/__pliego_folder/t/0' }] },
        { fetchImpl: fetchImpl as unknown as typeof fetch },
      ),
    ).rejects.toThrow(/No se pudo leer «a.epub»/);
  });

  it('une selector y descarga en pickAndroidFolderFiles', async () => {
    stubBridge(() => {
      queueMicrotask(() => {
        window.__pliegoFolderResult?.(
          JSON.stringify({ name: 'Carpeta', files: [{ path: 'sub/a.txt', name: 'a.txt', url: '/__pliego_folder/t/0', mime: 'text/plain' }] }),
        );
      });
      return true;
    });
    const result = await pickAndroidFolderFiles({ fetchImpl: (async () => responseWith('hola', 'text/plain')) as unknown as typeof fetch });
    expect(result?.name).toBe('Carpeta');
    expect(result?.files).toHaveLength(1);
    expect((result?.files[0] as File & { webkitRelativePath?: string }).webkitRelativePath).toBe('Carpeta/sub/a.txt');
  });
});
