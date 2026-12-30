import { describe, expect, it, vi } from 'vitest';
import { BOX_ROOT_ID, BoxClient } from './boxClient';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function makeClient(handler: (url: string, init: RequestInit, headers: Headers) => Response | Promise<Response>) {
  const calls: Array<{ url: string; headers: Headers; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const headers = new Headers(init.headers);
    calls.push({ url, headers, init });
    return handler(url, init, headers);
  });
  const client = new BoxClient({ getToken: async () => 'token-box', fetchImpl: fetchImpl as unknown as typeof fetch });
  return { client, calls, fetchImpl };
}

describe('BoxClient', () => {
  it('consulta la cuenta conectada', async () => {
    const { client, calls } = makeClient(() => jsonResponse({ name: 'Ana', login: 'ana@example.com' }));
    await expect(client.me()).resolves.toEqual({ name: 'Ana', login: 'ana@example.com' });
    expect(calls[0].url).toContain('https://api.box.com/2.0/users/me?fields=');
    expect(calls[0].headers.get('Authorization')).toBe('Bearer token-box');
  });

  it('resuelve la raíz sin llamar a la API y consulta el nombre de una carpeta', async () => {
    const { client, calls } = makeClient(() => jsonResponse({ id: '42', type: 'folder', name: 'Libros' }));
    await expect(client.getFolder('')).resolves.toEqual({ id: BOX_ROOT_ID, name: 'Todos los archivos' });
    expect(calls).toHaveLength(0);
    await expect(client.getFolder('42')).resolves.toEqual({ id: '42', name: 'Libros' });
    expect(calls[0].url).toContain('/2.0/folders/42?fields=');
  });

  it('rechaza como carpeta un elemento que no es carpeta', async () => {
    const { client } = makeClient(() => jsonResponse({ id: '7', type: 'file', name: 'novela.epub' }));
    await expect(client.getFolder('7')).rejects.toMatchObject({ code: 'invalid-folder' });
  });

  it('lista la carpeta con offset y calcula la página siguiente con total_count', async () => {
    const { client, calls } = makeClient(() =>
      jsonResponse({
        total_count: 3,
        entries: [
          { id: '10', type: 'folder', name: 'Subcarpeta' },
          { id: '11', type: 'file', name: 'Cuaderno de faros.epub', size: 1234, modified_at: '2026-01-01T09:00:00Z' },
          { id: '12', type: 'web_link', name: 'Enlace' },
        ],
      }),
    );
    const page = await client.listFolder('42');
    const params = new URL(calls[0].url).searchParams;
    expect(calls[0].url).toContain('/2.0/folders/42/items?');
    expect(params.get('limit')).toBe('100');
    expect(params.get('offset')).toBe('0');
    expect(params.get('fields')).toBe('id,type,name,size,modified_at');
    expect(page.items.map((item) => item.id)).toEqual(['10', '11']);
    expect(page.items[0]).toMatchObject({ isFolder: true });
    expect(page.items[1]).toMatchObject({ isFolder: false, format: 'epub', size: 1234, modifiedAt: '2026-01-01T09:00:00Z' });
    // 3 elementos en total y solo 3 entradas recibidas: no hay más páginas.
    expect(page.nextPageToken).toBeUndefined();
  });

  it('pide la página siguiente cuando quedan elementos', async () => {
    const { client, calls } = makeClient((url) => {
      if (url.includes('offset=2')) {
        return jsonResponse({ total_count: 3, entries: [{ id: '13', type: 'file', name: 'manual.pdf' }] });
      }
      return jsonResponse({
        total_count: 3,
        entries: [
          { id: '11', type: 'file', name: 'a.epub' },
          { id: '12', type: 'file', name: 'b.pdf' },
        ],
      });
    });
    const first = await client.listFolder('0');
    expect(first.nextPageToken).toBe('2');
    const second = await client.listFolder('0', { pageToken: first.nextPageToken });
    expect(new URL(calls[1].url).searchParams.get('offset')).toBe('2');
    expect(second.items.map((item) => item.id)).toEqual(['13']);
    expect(second.nextPageToken).toBeUndefined();
  });

  it('lista todas las subcarpetas paginando', async () => {
    const { client } = makeClient((url) => {
      if (url.includes('offset=1')) {
        return jsonResponse({ total_count: 2, entries: [{ id: '20', type: 'folder', name: 'Segunda' }] });
      }
      return jsonResponse({ total_count: 2, entries: [{ id: '10', type: 'folder', name: 'Primera' }] });
    });
    await expect(client.listFolders('0')).resolves.toEqual([
      { id: '10', name: 'Primera' },
      { id: '20', name: 'Segunda' },
    ]);
  });

  it('descarga el contenido y sigue la redirección sin enviar el token a otro dominio', async () => {
    const { client, calls } = makeClient((url) => {
      if (url === 'https://dl.boxcloud.com/temp/abc') {
        return new Response(new Uint8Array([7, 7, 7]), {
          status: 200,
          headers: { 'Content-Type': 'application/pdf', 'Content-Length': '3' },
        });
      }
      return new Response(null, { status: 302, headers: { Location: 'https://dl.boxcloud.com/temp/abc' } });
    });
    const progress: number[] = [];
    const download = await client.downloadFile('11', {
      fileName: 'manual.pdf',
      mimeType: 'application/pdf',
      onProgress: (loaded) => progress.push(loaded),
    });
    expect(calls[0].url).toContain('/2.0/files/11/content');
    expect(calls[0].headers.get('Authorization')).toBe('Bearer token-box');
    expect(calls[1].url).toBe('https://dl.boxcloud.com/temp/abc');
    expect(calls[1].headers.get('Authorization')).toBeNull();
    expect(download.blob.size).toBe(3);
    expect(download.mimeType).toBe('application/pdf');
    expect(download.name).toBe('manual.pdf');
    expect(progress.length).toBeGreaterThan(0);
  });

  it('descarga con el flujo normal cuando la respuesta ya trae el contenido', async () => {
    const { client, calls } = makeClient(
      () => new Response(new Uint8Array([1, 2]), { status: 200, headers: { 'Content-Type': 'application/epub+zip' } }),
    );
    const download = await client.downloadFile('11', { fileName: 'libro.epub' });
    expect(calls).toHaveLength(1);
    expect(download.blob.size).toBe(2);
    expect(download.mimeType).toBe('application/epub+zip');
  });

  it('avisa si la redirección no trae destino o falla', async () => {
    const noLocation = makeClient(() => new Response(null, { status: 302 }));
    await expect(noLocation.client.downloadFile('11')).rejects.toMatchObject({ code: 'invalid-response' });
    const brokenRedirect = makeClient((url) => {
      if (url.startsWith('https://dl.boxcloud.com')) return new Response('error', { status: 403 });
      return new Response(null, { status: 302, headers: { Location: 'https://dl.boxcloud.com/x' } });
    });
    await expect(brokenRedirect.client.downloadFile('11')).rejects.toMatchObject({ code: 'forbidden', status: 403 });
  });

  it('traduce errores de la API (401, 403, 404, 429, 500 y red)', async () => {
    const cases: Array<[number, string, string]> = [
      [401, '{"code":"unauthorized"}', 'expired'],
      [403, '{"code":"access_denied_insufficient_permissions"}', 'forbidden'],
      [404, '{"code":"not_found"}', 'not-found'],
      [429, '{}', 'rate-limit'],
      [500, '<html>error</html>', 'http'],
    ];
    for (const [status, text, code] of cases) {
      const { client } = makeClient(() => new Response(text, { status }));
      await expect(client.listFolder('0')).rejects.toMatchObject({ code, status, provider: 'box' });
    }
    const offline = new BoxClient({
      getToken: async () => 't',
      fetchImpl: vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch,
    });
    await expect(offline.listFolder('0')).rejects.toMatchObject({ code: 'network' });
  });

  it('avisa si la respuesta no es JSON legible', async () => {
    const { client } = makeClient(() => new Response('<html>no</html>', { status: 200 }));
    await expect(client.me()).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(client.listFolder('0')).rejects.toMatchObject({ code: 'invalid-response' });
  });
});
