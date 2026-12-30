import { describe, expect, it, vi } from 'vitest';
import { DRIVE_ROOT_ID, DriveClient } from './driveClient';

interface Call {
  url: string;
  headers: Headers;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function makeClient(handler: (url: string, init: RequestInit, headers: Headers) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const headers = new Headers(init.headers);
    calls.push({ url, headers });
    return handler(url, init, headers);
  });
  const client = new DriveClient({ getToken: async () => 'token-drive', fetchImpl: fetchImpl as unknown as typeof fetch });
  return { client, calls, fetchImpl };
}

describe('DriveClient', () => {
  it('pide la cuenta conectada con el token Bearer', async () => {
    const { client, calls } = makeClient(() => jsonResponse({ user: { displayName: 'Ana', emailAddress: 'ana@example.com' } }));
    await expect(client.about()).resolves.toEqual({ displayName: 'Ana', emailAddress: 'ana@example.com' });
    expect(calls[0].url).toContain('https://www.googleapis.com/drive/v3/about?fields=');
    expect(calls[0].headers.get('Authorization')).toBe('Bearer token-drive');
  });

  it('resuelve la raíz sin llamar a la API y consulta el nombre real de una carpeta', async () => {
    const { client, calls } = makeClient(() => jsonResponse({ id: 'carpeta-1', name: 'Libros', mimeType: 'application/vnd.google-apps.folder' }));
    await expect(client.getFolder('')).resolves.toEqual({ id: DRIVE_ROOT_ID, name: 'Mi unidad' });
    expect(calls).toHaveLength(0);
    await expect(client.getFolder('carpeta-1')).resolves.toEqual({ id: 'carpeta-1', name: 'Libros' });
    expect(calls[0].url).toContain('/files/carpeta-1?fields=');
    expect(calls[0].url).toContain('supportsAllDrives=true');
  });

  it('rechaza como carpeta un archivo que no es carpeta', async () => {
    const { client } = makeClient(() => jsonResponse({ id: 'x', name: 'novela.epub', mimeType: 'application/epub+zip' }));
    await expect(client.getFolder('x')).rejects.toMatchObject({ code: 'invalid-folder' });
  });

  it('lista una carpeta con subcarpetas, documentos nativos y libros, y respeta la paginación', async () => {
    const { client, calls } = makeClient((url) => {
      if (url.includes('pageToken=pagina-2')) {
        return jsonResponse({
          files: [{ id: 'f3', name: 'Manual de taller.pdf', mimeType: 'application/pdf', size: '2048', modifiedTime: '2026-01-02T10:00:00Z' }],
        });
      }
      return jsonResponse({
        nextPageToken: 'pagina-2',
        files: [
          { id: 'd1', name: 'Subcarpeta', mimeType: 'application/vnd.google-apps.folder' },
          { id: 'g1', name: 'Notas', mimeType: 'application/vnd.google-apps.document' },
          { id: 'f1', name: 'Cuaderno de faros.epub', mimeType: 'application/epub+zip', size: '1024', modifiedTime: '2026-01-01T09:00:00Z' },
          { id: 'f2', name: 'foto.png', mimeType: 'image/png', size: '500' },
          { id: 'sin-nombre', mimeType: 'application/pdf' },
        ],
      });
    });
    const page = await client.listFolder('carpeta-1');
    expect(calls[0].url).toContain('/drive/v3/files?');
    const params = new URL(calls[0].url).searchParams;
    expect(params.get('q')).toBe("'carpeta-1' in parents and trashed = false");
    expect(params.get('orderBy')).toBe('folder,name_natural');
    expect(params.get('pageSize')).toBe('100');
    expect(page.nextPageToken).toBe('pagina-2');
    expect(page.items.map((item) => item.id)).toEqual(['d1', 'g1', 'f1', 'f2']);
    expect(page.items[0]).toMatchObject({ isFolder: true, name: 'Subcarpeta' });
    expect(page.items[1]).toMatchObject({ isFolder: false, nativeDocument: true });
    expect(page.items[1].format).toBeUndefined();
    expect(page.items[2]).toMatchObject({ isFolder: false, nativeDocument: false, format: 'epub', size: 1024, modifiedAt: '2026-01-01T09:00:00Z' });
    expect(page.items[3].format).toBeUndefined();
    const second = await client.listFolder('carpeta-1', { pageToken: 'pagina-2' });
    expect(second.nextPageToken).toBeUndefined();
    expect(second.items[0]).toMatchObject({ name: 'Manual de taller.pdf', format: 'pdf', size: 2048 });
  });

  it('lista todas las subcarpetas paginando hasta el final', async () => {
    const { client, calls } = makeClient((url) => {
      if (url.includes('pageToken=p2')) {
        return jsonResponse({ files: [{ id: 'd2', name: 'Otra', mimeType: 'application/vnd.google-apps.folder' }] });
      }
      return jsonResponse({
        nextPageToken: 'p2',
        files: [
          { id: 'd1', name: 'Primera', mimeType: 'application/vnd.google-apps.folder' },
          { id: 'f1', name: 'libro.epub', mimeType: 'application/epub+zip' },
        ],
      });
    });
    await expect(client.listFolders('root')).resolves.toEqual([
      { id: 'd1', name: 'Primera' },
      { id: 'd2', name: 'Otra' },
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toContain('pageToken=p2');
  });

  it('descarga un archivo informando del progreso', async () => {
    const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
    const { client, calls } = makeClient(
      () => new Response(body, { status: 200, headers: { 'Content-Type': 'application/epub+zip', 'Content-Length': '5' } }),
    );
    const progress: Array<[number, number | null]> = [];
    const download = await client.downloadFile('f1', {
      fileName: 'Cuaderno de faros.epub',
      mimeType: 'application/epub+zip',
      onProgress: (loaded, total) => progress.push([loaded, total]),
    });
    expect(calls[0].url).toContain('/files/f1?alt=media&supportsAllDrives=true');
    expect(download.name).toBe('Cuaderno de faros.epub');
    expect(download.mimeType).toBe('application/epub+zip');
    expect(download.blob.size).toBe(5);
    expect(await download.blob.arrayBuffer()).toEqual(new Uint8Array([1, 2, 3, 4, 5]).buffer);
    expect(progress).toEqual([
      [3, 5],
      [5, 5],
      [5, 5],
    ]);
  });

  it('descarga sin progreso cuando no se pide callback', async () => {
    const { client } = makeClient(() => new Response(new Uint8Array([9, 8, 7]), { status: 200, headers: { 'Content-Type': 'application/pdf' } }));
    const download = await client.downloadFile('f2', { fileName: 'manual.pdf' });
    expect(download.blob.size).toBe(3);
    expect(download.mimeType).toBe('application/pdf');
  });

  it('traduce errores de la API (401, 403, 404, 429, red)', async () => {
    const cases: Array<[number, string, string]> = [
      [401, '{"error":{"message":"Invalid Credentials"}}', 'expired'],
      [403, '{"error":{"errors":[{"reason":"storageQuotaExceeded"}]}}', 'quota'],
      [403, '{"error":{"errors":[{"reason":"insufficientFilePermissions"}]}}', 'forbidden'],
      [404, '{"error":{"message":"File not found"}}', 'not-found'],
      [429, '{}', 'rate-limit'],
      [500, '<html>error</html>', 'http'],
    ];
    for (const [status, text, code] of cases) {
      const { client } = makeClient(() => new Response(text, { status }));
      await expect(client.listFolder('root')).rejects.toMatchObject({ code, status, provider: 'googleDrive' });
    }
    const offline = new DriveClient({
      getToken: async () => 't',
      fetchImpl: vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }) as unknown as typeof fetch,
    });
    await expect(offline.listFolder('root')).rejects.toMatchObject({ code: 'network' });
  });

  it('avisa si la respuesta no es JSON legible', async () => {
    const { client } = makeClient(() => new Response('<html>no</html>', { status: 200 }));
    await expect(client.about()).rejects.toMatchObject({ code: 'invalid-response' });
    await expect(client.listFolder('root')).rejects.toMatchObject({ code: 'invalid-response' });
  });

  it('propaga la cancelación de la descarga', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new DOMException('Aborted', 'AbortError'));
      },
    });
    const { client } = makeClient(() => new Response(body, { status: 200 }));
    await expect(client.downloadFile('f1', { onProgress: () => undefined })).rejects.toMatchObject({ code: 'cancelled' });
  });
});
