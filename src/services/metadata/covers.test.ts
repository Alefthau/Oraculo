import { describe, expect, it, vi } from 'vitest';
import type { CoverFile } from '@/models';
import {
  COVER_MAX_BYTES,
  candidateThumbUrl,
  coverUrlVariants,
  downloadCoverForCandidate,
  fetchCoverBlob,
  getCandidateThumbSync,
  isAllowedCoverUrl,
  resetCandidateThumbCache,
  sha256Blob,
  validateCoverAnalysis,
  type CoverAnalysis,
  type CoverDeps,
  type CoverStore,
} from './covers';

function imageResponse(bytes = new Uint8Array([1, 2, 3, 4]), init: { status?: number; type?: string; url?: string; length?: string } = {}) {
  const response = new Response(bytes, {
    status: init.status ?? 200,
    headers: { 'Content-Type': init.type ?? 'image/jpeg', ...(init.length ? { 'Content-Length': init.length } : {}) },
  });
  if (init.url) Object.defineProperty(response, 'url', { value: init.url });
  return response;
}
function memoryStore(): CoverStore & { files: Map<string, CoverFile>; saves: number } {
  const files = new Map<string, CoverFile>();
  const store = {
    files,
    saves: 0,
    get: async (id: string) => files.get(id),
    save: async (file: CoverFile) => {
      store.saves += 1;
      files.set(file.id, file);
    },
  };
  return store;
}
const goodAnalysis = (): Promise<CoverAnalysis> => Promise.resolve({ width: 337, height: 500, blank: false });
const thumb = async () => new Blob([new Uint8Array([9, 9, 9])], { type: 'image/webp' });
type TestCoverDeps = CoverDeps & { store: ReturnType<typeof memoryStore> };
function coverDeps(fetchImpl: typeof fetch, extra: Partial<CoverDeps> = {}): TestCoverDeps {
  const store = memoryStore();
  return { fetchImpl, analyze: goodAnalysis, makeThumb: thumb, now: () => Date.UTC(2026, 0, 2), ...extra, store: (extra.store as ReturnType<typeof memoryStore>) ?? store };
}

describe('URLs y validación de portadas', () => {
  it('solo permite https de covers.openlibrary.org', () => {
    expect(isAllowedCoverUrl('https://covers.openlibrary.org/b/id/15768272-L.jpg?default=false')).toBe(true);
    expect(isAllowedCoverUrl('http://covers.openlibrary.org/b/id/15768272-L.jpg')).toBe(false);
    expect(isAllowedCoverUrl('https://archive.org/download/x.jpg')).toBe(false);
    expect(isAllowedCoverUrl('https://openlibrary.org/b/id/1-L.jpg')).toBe(false);
    expect(isAllowedCoverUrl('no-es-url')).toBe(false);
  });
  it('construye la miniatura de candidato y las variantes L y luego M', () => {
    expect(candidateThumbUrl(15768272)).toBe('https://covers.openlibrary.org/b/id/15768272-S.jpg?default=false');
    expect(coverUrlVariants(15768272)).toEqual([
      'https://covers.openlibrary.org/b/id/15768272-L.jpg?default=false',
      'https://covers.openlibrary.org/b/id/15768272-M.jpg?default=false',
    ]);
    expect(coverUrlVariants(undefined, 'https://covers.openlibrary.org/b/id/55-L.jpg?default=false')).toEqual([
      'https://covers.openlibrary.org/b/id/55-L.jpg?default=false',
      'https://covers.openlibrary.org/b/id/55-M.jpg?default=false',
    ]);
    expect(coverUrlVariants(undefined, 'https://evil.example/b/id/55-L.jpg')).toEqual([]);
    expect(coverUrlVariants()).toEqual([]);
  });
  it('rechaza portadas pequeñas o en blanco y acepta una normal', () => {
    expect(validateCoverAnalysis({ width: 199, height: 500, blank: false })).toMatchObject({ ok: false });
    expect(validateCoverAnalysis({ width: 200, height: 299, blank: false }).reason).toContain('demasiado pequeña');
    expect(validateCoverAnalysis({ width: 337, height: 500, blank: true }).reason).toBe('La portada está en blanco.');
    expect(validateCoverAnalysis({ width: 337, height: 500, blank: false })).toEqual({ ok: true });
  });
  it('calcula el sha256 del contenido', async () => {
    const blob = new Blob(['abc'], { type: 'image/jpeg' });
    const digest = await sha256Blob(blob);
    if (digest.startsWith('fallback-')) {
      expect(digest).toBe(await sha256Blob(blob));
    } else {
      expect(digest).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    }
  });
});

describe('descarga de portadas', () => {
  it('rechaza dominios no permitidos sin llamar a la red', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    await expect(fetchCoverBlob('https://evil.example/portada.jpg', { fetchImpl })).rejects.toThrow('covers.openlibrary.org');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('rechaza respuestas que no son imagen o que pesan demasiado', async () => {
    const html = vi.fn(async () => imageResponse(new Uint8Array([1]), { type: 'text/html' })) as unknown as typeof fetch;
    await expect(fetchCoverBlob('https://covers.openlibrary.org/b/id/1-L.jpg', { fetchImpl: html })).rejects.toThrow('no es una imagen');
    const huge = vi.fn(async () => imageResponse(new Uint8Array([1]), { length: String(COVER_MAX_BYTES + 1) })) as unknown as typeof fetch;
    await expect(fetchCoverBlob('https://covers.openlibrary.org/b/id/1-L.jpg', { fetchImpl: huge })).rejects.toThrow('5 MB');
  });
  it('rechaza redirecciones a dominios ajenos y acepta archive.org', async () => {
    const evil = vi.fn(async () => imageResponse(new Uint8Array([1]), { url: 'https://evil.example/portada.jpg' })) as unknown as typeof fetch;
    await expect(fetchCoverBlob('https://covers.openlibrary.org/b/id/1-L.jpg', { fetchImpl: evil })).rejects.toThrow('dominio no permitido');
    const archive = vi.fn(async () => imageResponse(new Uint8Array([1, 2]), { url: 'https://archive.org/download/portada.jpg' })) as unknown as typeof fetch;
    const blob = await fetchCoverBlob('https://covers.openlibrary.org/b/id/1-L.jpg', { fetchImpl: archive });
    expect(blob.type).toBe('image/jpeg');
    expect(blob.size).toBe(2);
  });
  it('informa del tiempo agotado al descargar', async () => {
    const hanging = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Abortado', 'AbortError')));
      });
    }) as unknown as typeof fetch;
    await expect(fetchCoverBlob('https://covers.openlibrary.org/b/id/1-L.jpg', { fetchImpl: hanging, timeoutMs: 15 })).rejects.toThrow('10 s');
  });
});

describe('descarga, validación y deduplicación para candidatos', () => {
  it('descarga la L, la valida, guarda blob, miniatura y sha256', async () => {
    const fetchImpl = vi.fn(async () => imageResponse(new Uint8Array([1, 2, 3, 4]))) as unknown as typeof fetch;
    const deps = coverDeps(fetchImpl);
    const result = await downloadCoverForCandidate({ coverId: 15768272 }, deps);
    expect(result.cover).not.toBeNull();
    const cover = result.cover as CoverFile;
    expect(cover.width).toBe(337);
    expect(cover.height).toBe(500);
    expect(cover.mime).toBe('image/jpeg');
    expect(cover.size).toBe(4);
    expect(cover.sourceUrl).toBe('https://covers.openlibrary.org/b/id/15768272-L.jpg?default=false');
    expect(cover.createdAt).toBe('2026-01-02T00:00:00.000Z');
    expect(cover.thumbBlob).toBeInstanceOf(Blob);
    expect(cover.id).toBe(cover.sha256);
    expect(cover.sha256).toHaveLength(64);
    expect(deps.store.saves).toBe(1);
    expect(deps.store.files.get(cover.id)).toBe(cover);
  });
  it('si la L falla prueba la M', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      return url.includes('-L.jpg') ? imageResponse(new Uint8Array([1]), { status: 404 }) : imageResponse(new Uint8Array([5, 6, 7]));
    }) as unknown as typeof fetch;
    const deps = coverDeps(fetchImpl);
    const result = await downloadCoverForCandidate({ coverId: 15768272 }, deps);
    expect(result.cover?.sourceUrl).toContain('-M.jpg');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it('si la L es blanca o pequeña prueba la M', async () => {
    const fetchImpl = vi.fn(async () => imageResponse(new Uint8Array([1, 2, 3]))) as unknown as typeof fetch;
    const analyze = vi
      .fn<(blob: Blob) => Promise<CoverAnalysis>>()
      .mockResolvedValueOnce({ width: 337, height: 500, blank: true })
      .mockResolvedValueOnce({ width: 337, height: 500, blank: false });
    const deps = coverDeps(fetchImpl, { analyze });
    const result = await downloadCoverForCandidate({ coverId: 7 }, deps);
    expect(result.cover).not.toBeNull();
    expect(analyze).toHaveBeenCalledTimes(2);
  });
  it('rechaza portada blanca o demasiado pequeña y devuelve el motivo', async () => {
    const fetchImpl = vi.fn(async () => imageResponse(new Uint8Array([1, 2, 3]))) as unknown as typeof fetch;
    const blank = await downloadCoverForCandidate({ coverId: 7 }, coverDeps(fetchImpl, { analyze: async () => ({ width: 337, height: 500, blank: true }) }));
    expect(blank.cover).toBeNull();
    expect(blank.reason).toBe('La portada está en blanco.');
    const small = await downloadCoverForCandidate({ coverId: 7 }, coverDeps(fetchImpl, { analyze: async () => ({ width: 120, height: 180, blank: false }) }));
    expect(small.cover).toBeNull();
    expect(small.reason).toContain('demasiado pequeña');
  });
  it('sin portada en el candidato devuelve null con motivo', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const result = await downloadCoverForCandidate({}, coverDeps(fetchImpl));
    expect(result).toEqual({ cover: null, reason: 'El candidato no tiene portada.' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('deduplica por sha256: misma imagen no se guarda dos veces', async () => {
    const fetchImpl = vi.fn(async () => imageResponse(new Uint8Array([1, 2, 3, 4]))) as unknown as typeof fetch;
    const deps = coverDeps(fetchImpl);
    const first = await downloadCoverForCandidate({ coverId: 15768272 }, deps);
    const second = await downloadCoverForCandidate({ coverId: 999 }, deps);
    expect(second.cover?.id).toBe(first.cover?.id);
    expect(deps.store.saves).toBe(1);
  });
  it('sigue adelante si la miniatura falla', async () => {
    const fetchImpl = vi.fn(async () => imageResponse(new Uint8Array([1, 2, 3, 4]))) as unknown as typeof fetch;
    const deps = coverDeps(fetchImpl, { makeThumb: async () => Promise.reject(new Error('canvas')) });
    const result = await downloadCoverForCandidate({ coverId: 15768272 }, deps);
    expect(result.cover).not.toBeNull();
    expect(result.cover?.thumbBlob).toBeUndefined();
  });
});

describe('miniaturas de la lista de candidatos', () => {
  it('empieza vacía y se puede reiniciar', () => {
    resetCandidateThumbCache();
    expect(getCandidateThumbSync(15768272)).toBeUndefined();
    expect(getCandidateThumbSync(undefined)).toBeUndefined();
  });
});
