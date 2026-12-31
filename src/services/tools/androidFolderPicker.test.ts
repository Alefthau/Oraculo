import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchAndroidFolderFiles,
  pickAndroidFolder,
  pickAndroidFolderFiles,
  supportsAndroidFolderPicker,
} from './androidFolderPicker';
import type { PliegoAndroidBridge } from '@/utils/env';

function stubBridge(pickFolder: () => boolean, extra: Partial<PliegoAndroidBridge> = {}): void {
  window.PliegoAndroid = { pickFolder, ...extra };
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
  delete window.__pliegoFolderProgress;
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

  it('pide la lista por páginas cuando el resultado solo trae el token y los recuentos', async () => {
    const all = Array.from({ length: 85 }, (_, index) => ({
      path: `sub/archivo-${index}.epub`,
      name: `archivo-${index}.epub`,
      url: `/__pliego_folder/tok/${index}`,
      size: 10 + index,
      mime: 'application/epub+zip',
    }));
    const calls: Array<{ token: string; offset: number; count: number }> = [];
    stubBridge(
      () => {
        queueMicrotask(() => {
          window.__pliegoFolderResult?.(
            JSON.stringify({ name: 'Mi biblioteca', token: 'tok', writable: true, total: 85, books: 85, folders: 2 }),
          );
        });
        return true;
      },
      {
        listFolderPage: (token, offset, count) => {
          calls.push({ token, offset, count });
          return JSON.stringify({ ok: true, total: all.length, offset, entries: all.slice(offset, offset + count) });
        },
      },
    );
    const folder = await pickAndroidFolder();
    expect(calls).toEqual([
      { token: 'tok', offset: 0, count: 80 },
      { token: 'tok', offset: 80, count: 80 },
    ]);
    expect(folder?.name).toBe('Mi biblioteca');
    expect(folder?.token).toBe('tok');
    expect(folder?.writable).toBe(true);
    expect(folder?.totalFiles).toBe(85);
    expect(folder?.bookCount).toBe(85);
    expect(folder?.folderCount).toBe(2);
    expect(folder?.entries).toEqual(all);
    expect(window.__pliegoFolderResult).toBeUndefined();
  });

  it('rechaza si una página de la carpeta llega con error', async () => {
    stubBridge(
      () => {
        queueMicrotask(() => {
          window.__pliegoFolderResult?.(JSON.stringify({ name: 'Carpeta', token: 'tok', total: 2, books: 1 }));
        });
        return true;
      },
      { listFolderPage: () => JSON.stringify({ ok: false, error: 'La carpeta ya no está disponible.' }) },
    );
    await expect(pickAndroidFolder()).rejects.toThrow('La carpeta ya no está disponible.');
  });

  it('avisa del progreso del recorrido antes de entregar el resultado', async () => {
    const seen: Array<{ folders: number; files: number; books: number; path?: string; done?: boolean }> = [];
    stubBridge(
      () => {
        queueMicrotask(() => {
          window.__pliegoFolderProgress?.(
            JSON.stringify({ folders: 2, files: 12, books: 3, path: 'sub/libro.epub', done: false }),
          );
          window.__pliegoFolderProgress?.(JSON.stringify({ folders: 3, files: 20, books: 5, done: true }));
          window.__pliegoFolderResult?.(JSON.stringify({ name: 'Carpeta', token: 'tok', total: 20, books: 5, folders: 3 }));
        });
        return true;
      },
      { listFolderPage: () => JSON.stringify({ ok: true, total: 20, entries: [] }) },
    );
    const folder = await pickAndroidFolder({ onScanProgress: (progress) => seen.push(progress) });
    expect(folder?.entries).toEqual([]);
    expect(seen).toEqual([
      { folders: 2, files: 12, books: 3, path: 'sub/libro.epub', done: false },
      { folders: 3, files: 20, books: 5, path: undefined, done: true },
    ]);
    expect(window.__pliegoFolderProgress).toBeUndefined();
  });

  it('rechaza un resultado paginado si el puente no sabe listar páginas', async () => {
    stubBridge(() => {
      queueMicrotask(() => {
        window.__pliegoFolderResult?.(JSON.stringify({ name: 'Carpeta', token: 'tok', total: 1, books: 1 }));
      });
      return true;
    });
    await expect(pickAndroidFolder()).rejects.toThrow(/no ha devuelto la lista de archivos/);
  });

  it('devuelve el recuento de una carpeta sin libros para que la interfaz lo explique', async () => {
    stubBridge(() => {
      queueMicrotask(() => {
        window.__pliegoFolderResult?.(
          JSON.stringify({ name: 'Vacía', token: 'tok', writable: false, total: 0, books: 0, folders: 1 }),
        );
      });
      return true;
    });
    const result = await pickAndroidFolderFiles({ fetchImpl: (async () => responseWith('')) as unknown as typeof fetch });
    expect(result).not.toBeNull();
    expect(result?.files).toEqual([]);
    expect(result?.totalEntries).toBe(0);
    expect(result?.bookCount).toBe(0);
    expect(result?.folderCount).toBe(1);
  });
});
