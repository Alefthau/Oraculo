import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { ReaderError } from '@/reader/epub/epubErrors';
import { ComicArchiveError, openComicArchive } from './comicArchive';
import { describeComicError } from './comicErrors';

function fixture(name: string): ArrayBuffer {
  const buffer = readFileSync(resolve(process.cwd(), 'tests/fixtures', name));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

describe('archivo de cómic CBZ', () => {
  it('abre el CBZ, ordena las 10 páginas y lee ComicInfo.xml', async () => {
    const archive = await openComicArchive(fixture('el-faro-de-hierro.cbz'), 'cbz');
    expect(archive.kind).toBe('cbz');
    expect(archive.pages).toEqual([
      '01.jpg', '02.jpg', '03.jpg', '04.jpg', '05.jpg',
      '06.jpg', '07.jpg', '08.jpg', '09.jpg', '10.jpg',
    ]);
    expect(archive.entries).toHaveLength(11);
    expect(archive.entries).toContain('ComicInfo.xml');
    const first = await archive.readPage('01.jpg');
    expect(first.type).toBe('image/jpeg');
    expect(first.size).toBeGreaterThan(5000);
    const bytes = new Uint8Array(await first.arrayBuffer());
    // Cabecera JPEG
    expect(Array.from(bytes.slice(0, 3))).toEqual([0xff, 0xd8, 0xff]);
    const info = await archive.readText?.('ComicInfo.xml');
    expect(info).toContain('<Series>Las crónicas del muelle</Series>');
    expect(info).toContain('<Number>3</Number>');
    archive.close();
  });

  it('rechaza un archivo que no es un ZIP válido', async () => {
    await expect(openComicArchive(fixture('roto.cbz'), 'cbz')).rejects.toMatchObject({
      name: 'ComicArchiveError',
      code: 'corrupt',
    });
  });

  it('rechaza un CBZ sin páginas de imagen', async () => {
    const zip = new JSZip();
    zip.file('leeme.txt', 'no hay imágenes');
    const data = await zip.generateAsync({ type: 'arraybuffer' });
    await expect(openComicArchive(data, 'cbz')).rejects.toMatchObject({ name: 'ComicArchiveError', code: 'empty' });
  });
});

describe('describeComicError', () => {
  it('traduce los códigos del archivo a mensajes claros', () => {
    expect(describeComicError(new ComicArchiveError('corrupt', 'x')).title).toContain('dañado');
    expect(describeComicError(new ComicArchiveError('password', 'x')).title).toContain('protegido');
    expect(describeComicError(new ComicArchiveError('engine', 'x')).canRetry).toBe(true);
    expect(describeComicError(new ComicArchiveError('empty', 'x')).canRetry).toBe(false);
  });

  it('traduce los errores del lector', () => {
    expect(describeComicError(new ReaderError('book-not-found')).title).toContain('ya no está en tu biblioteca');
    expect(describeComicError(new ReaderError('unsupported')).title).toContain('no es un cómic');
    expect(describeComicError(new ReaderError('file-missing')).canRetry).toBe(false);
    expect(describeComicError(new Error('raro')).canRetry).toBe(true);
  });
});
