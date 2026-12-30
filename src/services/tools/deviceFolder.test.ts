import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deleteDeviceFolderFile,
  pickDeviceFolder,
  readDeviceFolderFile,
  supportsDeviceFolderReview,
  writeDeviceFolderFile,
} from './deviceFolder';

const encoder = new TextEncoder();
function decode(base64: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)));
}
afterEach(() => {
  delete window.PliegoAndroid;
  delete window.PliegoDesktop;
  delete window.__pliegoFolderResult;
  vi.unstubAllGlobals();
});

describe('disponibilidad de la revisión de carpetas', () => {
  it('no está disponible en la web normal', () => {
    expect(supportsDeviceFolderReview()).toBe(false);
    return expect(pickDeviceFolder()).rejects.toThrow(/solo está disponible/);
  });
  it('está disponible en Android si el puente ofrece pickFolder', () => {
    window.PliegoAndroid = { pickFolder: () => true };
    expect(supportsDeviceFolderReview()).toBe(true);
  });
  it('está disponible en escritorio si el puente ofrece pickFolder', () => {
    window.PliegoDesktop = { platform: 'win32', pickFolder: async () => ({ name: 'x', path: 'x', files: [] }) };
    expect(supportsDeviceFolderReview()).toBe(true);
  });
});

describe('carpeta del dispositivo en Android', () => {
  function stubAndroid(options: { writable?: boolean } = {}) {
    const written: Array<{ token: string; index: number; base64: string }> = [];
    const deleted: Array<{ token: string; index: number }> = [];
    const files = new Map<number, Uint8Array>([
      [0, encoder.encode('contenido original')],
      [1, encoder.encode('otro')],
    ]);
    window.PliegoAndroid = {
      pickFolder: () => {
        queueMicrotask(() => {
          window.__pliegoFolderResult?.(
            JSON.stringify({
              name: 'Mi biblioteca',
              token: 'tok',
              writable: options.writable ?? true,
              files: [
                { path: 'libros/a.epub', name: 'a.epub', url: '/__pliego_folder/tok/0', size: 17, mime: 'application/epub+zip' },
                { path: 'notas.txt', name: 'notas.txt', url: '/__pliego_folder/tok/1', size: 4, mime: 'text/plain' },
              ],
            }),
          );
        });
        return true;
      },
      writeFolderFile: (token, index, base64) => {
        written.push({ token, index, base64 });
        files.set(index, Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)));
        return JSON.stringify({ ok: true, backup: 'a.epub.pliego-bak' });
      },
      deleteFolderFile: (token, index) => {
        deleted.push({ token, index });
        files.delete(index);
        return JSON.stringify({ ok: true });
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const match = /\/__pliego_folder\/tok\/(\d+)/.exec(String(input));
        const bytes = match ? files.get(Number(match[1])) : undefined;
        if (!bytes) return new Response(null, { status: 404 });
        return new Response(bytes as unknown as BodyInit, { status: 200 });
      }),
    );
    return { written, deleted, files };
  }
  it('convierte el resultado de MainActivity en una carpeta con escritura', async () => {
    const { written } = stubAndroid();
    const folder = await pickDeviceFolder();
    expect(folder).toMatchObject({ platform: 'android', name: 'Mi biblioteca', writable: true });
    expect(folder?.entries).toEqual([
      { index: 0, path: 'libros/a.epub', name: 'a.epub', size: 17 },
      { index: 1, path: 'notas.txt', name: 'notas.txt', size: 4 },
    ]);
    const bytes = await readDeviceFolderFile(folder!, folder!.entries[0]);
    expect(new TextDecoder().decode(bytes)).toBe('contenido original');
    const result = await writeDeviceFolderFile(folder!, folder!.entries[0], encoder.encode('nuevo contenido'));
    expect(result).toEqual({ ok: true, backup: 'a.epub.pliego-bak', error: undefined });
    expect(written).toHaveLength(1);
    expect(written[0].token).toBe('tok');
    expect(written[0].index).toBe(0);
    expect(decode(written[0].base64)).toBe('nuevo contenido');
    const removed = await deleteDeviceFolderFile(folder!, folder!.entries[1]);
    expect(removed.ok).toBe(true);
  });
  it('deja la carpeta en solo lectura si Android no da permiso de escritura', async () => {
    const { written, deleted } = stubAndroid({ writable: false });
    const folder = await pickDeviceFolder();
    expect(folder?.writable).toBe(false);
    const write = await writeDeviceFolderFile(folder!, folder!.entries[0], encoder.encode('x'));
    expect(write.ok).toBe(false);
    expect(write.error).toMatch(/permiso de escritura/);
    const remove = await deleteDeviceFolderFile(folder!, folder!.entries[0]);
    expect(remove.ok).toBe(false);
    expect(remove.error).toMatch(/permiso para borrar/);
    expect(written).toHaveLength(0);
    expect(deleted).toHaveLength(0);
  });
  it('propaga el error de MainActivity al escribir', async () => {
    stubAndroid();
    const folder = await pickDeviceFolder();
    window.PliegoAndroid = {
      ...window.PliegoAndroid,
      writeFolderFile: () => JSON.stringify({ ok: false, error: 'El archivo está bloqueado por otra app.' }),
    };
    const result = await writeDeviceFolderFile(folder!, folder!.entries[0], encoder.encode('x'));
    expect(result).toEqual({ ok: false, error: 'El archivo está bloqueado por otra app.', backup: undefined });
  });
});

describe('carpeta del dispositivo en la app de escritorio', () => {
  function stubDesktop() {
    const stored = new Map<number, Uint8Array>([
      [0, encoder.encode('original')],
      [1, encoder.encode('borrar')],
    ]);
    window.PliegoDesktop = {
      platform: 'win32',
      pickFolder: async () => ({
        name: 'Biblioteca',
        path: 'C:\\Biblioteca',
        files: [
          { index: 0, path: 'sub/a.epub', name: 'a.epub', size: 8 },
          { index: 1, path: 'b.pdf', name: 'b.pdf', size: 6 },
        ],
      }),
      readFolderFile: async (index: number) => new Uint8Array(stored.get(index) ?? new Uint8Array()),
      writeFolderFile: async (index: number, data: Uint8Array) => {
        stored.set(index, new Uint8Array(data));
        return { ok: true, backup: 'a.epub.pliego-bak' };
      },
      deleteFolderFile: async (index: number) => {
        stored.delete(index);
        return { ok: true };
      },
    };
    return { stored };
  }
  it('elige, lee, escribe y borra archivos a través del puente de Electron', async () => {
    const { stored } = stubDesktop();
    const folder = await pickDeviceFolder();
    expect(folder).toMatchObject({ platform: 'desktop', name: 'Biblioteca', writable: true });
    expect(folder?.entries[0]).toEqual({ index: 0, path: 'sub/a.epub', name: 'a.epub', size: 8 });
    expect(new TextDecoder().decode(await readDeviceFolderFile(folder!, folder!.entries[0]))).toBe('original');
    const write = await writeDeviceFolderFile(folder!, folder!.entries[0], encoder.encode('cambiado'));
    expect(write).toEqual({ ok: true, backup: 'a.epub.pliego-bak', error: undefined });
    expect(new TextDecoder().decode(stored.get(0)!)).toBe('cambiado');
    const remove = await deleteDeviceFolderFile(folder!, folder!.entries[1]);
    expect(remove.ok).toBe(true);
    expect(stored.has(1)).toBe(false);
  });
  it('devuelve null si se cancela el diálogo', async () => {
    stubDesktop();
    window.PliegoDesktop = { ...window.PliegoDesktop, pickFolder: async () => null };
    await expect(pickDeviceFolder()).resolves.toBeNull();
  });
  it('marca solo lectura si el puente no permite escribir', async () => {
    stubDesktop();
    const { writeFolderFile: _write, deleteFolderFile: _delete, ...rest } = window.PliegoDesktop!;
    window.PliegoDesktop = rest;
    const folder = await pickDeviceFolder();
    expect(folder?.writable).toBe(false);
    const result = await writeDeviceFolderFile(folder!, folder!.entries[0], encoder.encode('x'));
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/no permite escribir/);
  });
  it('convierte errores del puente en resultados con mensaje', async () => {
    stubDesktop();
    const folder = await pickDeviceFolder();
    window.PliegoDesktop = {
      ...window.PliegoDesktop,
      writeFolderFile: async () => {
        throw new Error('EACCES: permiso denegado');
      },
      deleteFolderFile: async () => {
        throw new Error('EBUSY');
      },
    };
    expect((await writeDeviceFolderFile(folder!, folder!.entries[0], encoder.encode('x'))).error).toMatch(/EACCES/);
    expect((await deleteDeviceFolderFile(folder!, folder!.entries[0])).error).toMatch(/EBUSY/);
  });
});
