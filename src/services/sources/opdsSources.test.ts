import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpdsError, isOpdsError, parseOpdsDocument } from '@/opds';
import { sourcesRepository } from '@/storage/repositories';
import {
  checkOpdsSource,
  createOpdsSource,
  deleteOpdsSource,
  describeSourceAuth,
  getSourceCredentials,
  normalizeSourceUrl,
  opdsRequestOptions,
  recordOpdsSuccess,
  sourceOrigin,
  updateOpdsSource,
} from './opdsSources';
import type { LibrarySource } from '@/models';

function fixture(name: string): string {
  return readFileSync(resolve(process.cwd(), 'tests/fixtures/opds', name), 'utf8');
}

function mockCatalog() {
  const fn = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/osd.xml')) {
      return Promise.resolve(
        new Response(fixture('osd.xml'), {
          status: 200,
          headers: { 'content-type': 'application/opensearchdescription+xml' },
        }),
      );
    }
    return Promise.resolve(
      new Response(fixture('catalogo.xml'), {
        status: 200,
        headers: { 'content-type': 'application/atom+xml' },
      }),
    );
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  const sources = await sourcesRepository.getAll();
  for (const source of sources) await sourcesRepository.remove(source.id);
});

describe('normalizeSourceUrl', () => {
  it('en Calibre apunta a /opds cuando solo se escribe el servidor', () => {
    expect(normalizeSourceUrl('calibre', 'https://calibre.example.test:8081')).toBe(
      'https://calibre.example.test:8081/opds',
    );
    expect(normalizeSourceUrl('calibre', 'calibre.example.test:8081/')).toBe('https://calibre.example.test:8081/opds');
    expect(normalizeSourceUrl('calibre', 'https://calibre.example.test:8081/opds')).toBe(
      'https://calibre.example.test:8081/opds',
    );
    expect(normalizeSourceUrl('calibre', 'https://lector.example.test/calibre/opds')).toBe(
      'https://lector.example.test/calibre/opds',
    );
  });

  it('en OPDS respeta la ruta tal cual y valida la URL', () => {
    expect(normalizeSourceUrl('opds', 'https://www.gutenberg.org/ebooks.opds/')).toBe(
      'https://www.gutenberg.org/ebooks.opds/',
    );
    expect(normalizeSourceUrl('opds', 'opds.example.test/catalogo.xml')).toBe(
      'https://opds.example.test/catalogo.xml',
    );
    expect(() => normalizeSourceUrl('opds', 'ftp://example.test/opds')).toThrowError(OpdsError);
  });
});

describe('sourceOrigin', () => {
  it('devuelve el origen de la URL del catálogo', () => {
    expect(
      sourceOrigin({ rootUrl: 'https://calibre.example.test:8081/opds' } as LibrarySource),
    ).toBe('https://calibre.example.test:8081');
    expect(sourceOrigin({} as LibrarySource)).toBeUndefined();
  });
});

describe('alta, comprobación y edición de fuentes', () => {
  it('crea una fuente Calibre real, guarda estado, título y versión del catálogo', async () => {
    const fetchMock = mockCatalog();
    const source = await createOpdsSource({
      provider: 'calibre',
      url: 'https://calibre.example.test:8081',
    });
    expect(fetchMock).toHaveBeenCalled();
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://calibre.example.test:8081/opds');
    expect(source.id).toMatch(/^source_/);
    expect(source.provider).toBe('calibre');
    expect(source.rootUrl).toBe('https://calibre.example.test:8081/opds');
    expect(source.displayName).toBe('Biblioteca de Faros');
    expect(source.status).toBe('connected');
    expect(source.catalogVersion).toBe('1.2');
    expect(source.hasPassword).toBe(false);
    const stored = await sourcesRepository.get(source.id);
    expect(stored?.catalogTitle).toBe('Biblioteca de Faros');
    expect(stored?.lastCheckedAt).toBeTruthy();
  });

  it('guarda la contraseña fuera del registro de la fuente y la usa solo contra su origen', async () => {
    mockCatalog();
    const source = await createOpdsSource({
      provider: 'opds',
      url: 'https://opds.example.test/opds/catalogo.xml',
      name: 'Mi catálogo',
      username: 'ana',
      password: 'secreta-123',
    });
    expect(source.displayName).toBe('Mi catálogo');
    expect(source.hasPassword).toBe(true);
    expect(source.accountLabel).toBe('ana');
    expect(['vault', 'memory']).toContain(source.passwordStorage);
    const stored = await sourcesRepository.get(source.id);
    expect(JSON.stringify(stored)).not.toContain('secreta-123');
    expect(describeSourceAuth(source)).toMatch(/contraseña cifrada|contraseña solo en memoria/);

    const credentials = await getSourceCredentials(source);
    expect(credentials).toEqual({ username: 'ana', password: 'secreta-123' });
    const options = await opdsRequestOptions(source);
    expect(options.authOrigin).toBe('https://opds.example.test');
  });

  it('pide volver a escribir la contraseña si no está disponible en la sesión', async () => {
    const source: LibrarySource = {
      id: 'source_sin_clave',
      provider: 'opds',
      displayName: 'Catálogo privado',
      status: 'connected',
      rootUrl: 'https://opds.example.test/opds/catalogo.xml',
      accountLabel: 'ana',
      hasPassword: true,
      syncEnabled: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await expect(getSourceCredentials(source)).rejects.toMatchObject({
      code: 'auth-required',
      message: expect.stringContaining('no está disponible en esta sesión'),
    });
  });

  it('al editar guarda nombre y URL nuevos y permite quitar la contraseña', async () => {
    mockCatalog();
    const source = await createOpdsSource({
      provider: 'opds',
      url: 'https://opds.example.test/opds/catalogo.xml',
      username: 'ana',
      password: 'secreta-123',
    });
    const updated = await updateOpdsSource(source, {
      name: 'Biblioteca renombrada',
      url: 'https://otro.example.test/opds/catalogo.xml',
      clearPassword: true,
    });
    expect(updated.displayName).toBe('Biblioteca renombrada');
    expect(updated.rootUrl).toBe('https://otro.example.test/opds/catalogo.xml');
    expect(updated.hasPassword).toBe(false);
    expect(updated.passwordStorage).toBeUndefined();
    expect(await getSourceCredentials(updated)).toEqual({ username: 'ana', password: '' });
  });

  it('al comprobar guarda el error real y lanza el OpdsError', async () => {
    mockCatalog();
    const source = await createOpdsSource({ provider: 'opds', url: 'https://opds.example.test/opds/catalogo.xml' });
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('', { status: 404 }))));
    let caught: unknown;
    try {
      await checkOpdsSource(source);
    } catch (error) {
      caught = error;
    }
    expect(isOpdsError(caught) && (caught as OpdsError).code).toBe('not-found');
    const stored = await sourcesRepository.get(source.id);
    expect(stored?.status).toBe('error');
    expect(stored?.errorMessage).toContain('HTTP 404');
  });

  it('al eliminar la fuente borra su registro y no toca la biblioteca', async () => {
    mockCatalog();
    const source = await createOpdsSource({ provider: 'opds', url: 'https://opds.example.test/opds/catalogo.xml' });
    await deleteOpdsSource(source.id);
    expect(await sourcesRepository.get(source.id)).toBeUndefined();
  });

  it('al navegar conserva el título del catálogo y solo lo toma de la raíz', async () => {
    mockCatalog();
    const source = await createOpdsSource({ provider: 'opds', url: 'https://opds.example.test/opds/catalogo.xml' });
    expect(source.catalogTitle).toBe('Biblioteca de Faros');
    const section = parseOpdsDocument(fixture('seccion-novela.xml'), 'https://opds.example.test/opds/seccion-novela.xml');
    await recordOpdsSuccess(source, section);
    const stored = await sourcesRepository.get(source.id);
    expect(stored?.catalogTitle).toBe('Biblioteca de Faros');
    expect(stored?.status).toBe('connected');
    const root = parseOpdsDocument(fixture('catalogo.xml'), 'https://opds.example.test/opds/catalogo.xml');
    await recordOpdsSuccess({ ...source, catalogTitle: 'Título viejo' }, root);
    expect((await sourcesRepository.get(source.id))?.catalogTitle).toBe('Biblioteca de Faros');
  });
  it('describeSourceAuth distingue catálogos públicos y con credenciales', () => {
    const base = { id: 's', provider: 'opds', displayName: 'X', status: 'connected', syncEnabled: false } as LibrarySource;
    expect(describeSourceAuth(base)).toBe('Sin autenticación');
    expect(describeSourceAuth({ ...base, accountLabel: 'ana' })).toBe('Usuario y contraseña');
    expect(describeSourceAuth({ ...base, accountLabel: 'ana', hasPassword: true, passwordStorage: 'vault' })).toBe(
      'Usuario y contraseña · contraseña cifrada',
    );
  });
});
