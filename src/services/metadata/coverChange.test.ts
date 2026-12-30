import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAllData } from '@/storage/db';
import { booksRepository, coverFilesRepository, fieldSourcesRepository } from '@/storage/repositories';
import { makeBook } from '@/test/metadataFixtures';
import {
  MANUAL_COVER_MAX_BYTES,
  coverBlobFromFile,
  extractCoverFromEpub,
  saveManualCoverBlob,
  setBookCover,
  setBookCoverFromCandidate,
  setBookCoverFromFile,
  validateManualCoverAnalysis,
} from './coverChange';
import { coverFileRef } from './coverRefs';

function fixtureBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(process.cwd(), 'tests/fixtures', name)));
}
function fakeImage(name: string, type = 'image/png', bytes = [137, 80, 78, 71, 1, 2, 3]): File {
  return new File([new Uint8Array(bytes)], name, { type });
}
const BIG_ANALYSIS = async () => ({ width: 600, height: 900, blank: false });
const THUMB = async () => new Blob([new Uint8Array([9, 9, 9])], { type: 'image/jpeg' });
async function seedBook(overrides: Parameters<typeof makeBook>[0] = {}) {
  await booksRepository.save(makeBook({ id: 'book-1', ...overrides }));
}
beforeEach(async () => {
  await clearAllData();
});
describe('validación de portada manual', () => {
  it('acepta imágenes grandes que no estén en blanco y rechaza pequeñas o en blanco', () => {
    expect(validateManualCoverAnalysis({ width: 600, height: 900, blank: false })).toEqual({ ok: true });
    expect(validateManualCoverAnalysis({ width: 99, height: 900, blank: false }).ok).toBe(false);
    expect(validateManualCoverAnalysis({ width: 600, height: 149, blank: false }).reason).toMatch(/demasiado pequeña/);
    expect(validateManualCoverAnalysis({ width: 600, height: 900, blank: true }).reason).toMatch(/en blanco/);
  });
});
describe('portada desde EPUB', () => {
  it('saca la imagen de portada declarada en un EPUB 3', async () => {
    const blob = await extractCoverFromEpub(fixtureBytes('cuaderno-de-faros.epub'));
    expect(blob).not.toBeNull();
    expect(blob?.type).toBe('image/png');
    expect(blob?.size).toBeGreaterThan(10);
  });
  it('usa la primera imagen si el EPUB no declara portada', async () => {
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file('META-INF/container.xml', '<container/>');
    zip.file('OEBPS/content.opf', '<package><metadata></metadata><manifest></manifest></package>');
    zip.file('OEBPS/Images/foto.jpg', new Uint8Array([255, 216, 255, 224, 1, 2, 3]));
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const blob = await extractCoverFromEpub(bytes);
    expect(blob?.type).toBe('image/jpeg');
  });
  it('devuelve null si el archivo no es un EPUB o no tiene imágenes', async () => {
    expect(await extractCoverFromEpub(new Uint8Array([1, 2, 3]))).toBeNull();
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file('OEBPS/content.opf', '<package><metadata></metadata><manifest></manifest></package>');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    expect(await extractCoverFromEpub(bytes)).toBeNull();
  });
  it('coverBlobFromFile distingue EPUB, imagen y archivos no admitidos', async () => {
    const epub = await coverBlobFromFile(new File([fixtureBytes('cuaderno-de-faros.epub') as BlobPart], 'libro.epub', { type: 'application/epub+zip' }));
    expect(epub?.fromEpub).toBe(true);
    const image = await coverBlobFromFile(fakeImage('portada.png'));
    expect(image?.fromEpub).toBe(false);
    expect(await coverBlobFromFile(new File(['hola'], 'notas.txt', { type: 'text/plain' }))).toBeNull();
  });
});
describe('guardar y asignar portada manual', () => {
  it('rechaza archivos vacíos, demasiado grandes o que no son imagen', async () => {
    const empty = new File([], 'vacia.png', { type: 'image/png' });
    expect((await saveManualCoverBlob(empty, { analyze: BIG_ANALYSIS, makeThumb: THUMB })).reason).toMatch(/vacío/);
    const huge = new Blob([new Uint8Array(MANUAL_COVER_MAX_BYTES + 1)], { type: 'image/png' });
    expect((await saveManualCoverBlob(huge, { analyze: BIG_ANALYSIS, makeThumb: THUMB })).reason).toMatch(/12 MB/);
    const broken = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const failing = vi.fn(async () => {
      throw new Error('no es imagen');
    });
    expect((await saveManualCoverBlob(broken, { analyze: failing, makeThumb: THUMB })).reason).toMatch(/no es una imagen/);
  });
  it('guarda la imagen una sola vez (deduplicada por sha256)', async () => {
    const image = fakeImage('portada.png');
    const first = await saveManualCoverBlob(image, { analyze: BIG_ANALYSIS, makeThumb: THUMB });
    expect(first.cover?.width).toBe(600);
    expect(first.cover?.thumbBlob).toBeTruthy();
    const second = await saveManualCoverBlob(image, { analyze: BIG_ANALYSIS, makeThumb: THUMB });
    expect(second.cover?.sha256).toBe(first.cover?.sha256);
  });
  it('cambia la portada del libro desde una imagen y anota la fuente manual', async () => {
    await seedBook({ coverRef: 'old' });
    const result = await setBookCoverFromFile('book-1', fakeImage('portada.png'), { analyze: BIG_ANALYSIS, makeThumb: THUMB });
    expect(result.ok).toBe(true);
    const book = await booksRepository.get('book-1');
    expect(book?.coverRef).toBe(coverFileRef(result.sha256!));
    expect(book?.coverHash).toBe(result.sha256);
    const source = await fieldSourcesRepository.get('book-1:cover');
    expect(source).toMatchObject({ field: 'cover', source: 'manual', value: coverFileRef(result.sha256!) });
    expect(await coverFilesRepository.get(result.sha256!)).toBeTruthy();
  });
  it('cambia la portada desde un EPUB y limpia la URL de origen', async () => {
    await seedBook({ coverSourceUrl: 'https://covers.openlibrary.org/b/id/1-L.jpg' });
    const file = new File([fixtureBytes('cuaderno-de-faros.epub') as BlobPart], 'cuaderno.epub', { type: 'application/epub+zip' });
    const result = await setBookCoverFromFile('book-1', file, { analyze: BIG_ANALYSIS, makeThumb: THUMB });
    expect(result.ok).toBe(true);
    const book = await booksRepository.get('book-1');
    expect(book?.coverRef).toBe(coverFileRef(result.sha256!));
    expect(book?.coverSourceUrl).toBeUndefined();
  });
  it('no cambia la portada si el campo está bloqueado', async () => {
    await seedBook({ coverRef: 'vieja', lockedFields: ['cover'] });
    const result = await setBookCoverFromFile('book-1', fakeImage('portada.png'), { analyze: BIG_ANALYSIS, makeThumb: THUMB });
    expect(result).toMatchObject({ ok: false, locked: true });
    expect(result.reason).toMatch(/bloqueada/);
    expect((await booksRepository.get('book-1'))?.coverRef).toBe('vieja');
  });
  it('falla con claridad si el archivo no sirve como portada', async () => {
    await seedBook();
    const result = await setBookCoverFromFile('book-1', new File(['x'], 'notas.txt', { type: 'text/plain' }));
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Elige una imagen/);
  });
  it('setBookCover no toca libros que no existen', async () => {
    const result = await setBookCover('fantasma', { sha256: 'a'.repeat(64) });
    expect(result.ok).toBe(false);
  });
});
describe('portada desde Open Library', () => {
  const JPEG = new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 255, 217]);
  it('descarga la portada del candidato y la asigna al libro', async () => {
    await seedBook();
    const fetchImpl = vi.fn(
      async () => new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': String(JPEG.length) } }),
    );
    const result = await setBookCoverFromCandidate(
      'book-1',
      { coverId: 15768272, coverUrl: 'https://covers.openlibrary.org/b/id/15768272-L.jpg' },
      { fetchImpl: fetchImpl as unknown as typeof fetch, analyze: BIG_ANALYSIS, makeThumb: THUMB },
    );
    expect(result.ok).toBe(true);
    expect(fetchImpl).toHaveBeenCalled();
    const book = await booksRepository.get('book-1');
    expect(book?.coverSourceUrl).toMatch(/covers\.openlibrary\.org/);
    expect(book?.coverRef).toBe(coverFileRef(result.sha256!));
  });
  it('no descarga nada si la portada está bloqueada', async () => {
    await seedBook({ lockedFields: ['cover'] });
    const fetchImpl = vi.fn();
    const result = await setBookCoverFromCandidate(
      'book-1',
      { coverId: 1, coverUrl: 'https://covers.openlibrary.org/b/id/1-L.jpg' },
      { fetchImpl: fetchImpl as unknown as typeof fetch, analyze: BIG_ANALYSIS, makeThumb: THUMB },
    );
    expect(result).toMatchObject({ ok: false, locked: true });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('explica el fallo si el candidato no tiene portada', async () => {
    await seedBook();
    const result = await setBookCoverFromCandidate('book-1', {}, { analyze: BIG_ANALYSIS, makeThumb: THUMB });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/portada/);
  });
});
