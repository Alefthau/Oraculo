import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import type { DeviceFolderEntry, DeviceFolderHandle } from './deviceFolder';
import { analyzeDeviceFolder, extensionOf, imageSignatureLooksValid, isSkippedFolderFile } from './folderReview';

function fixtureBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(process.cwd(), 'tests/fixtures', name)));
}
function makeFolder(files: Record<string, Uint8Array>): { folder: DeviceFolderHandle; readFile: (entry: DeviceFolderEntry) => Promise<Uint8Array> } {
  const entries: DeviceFolderEntry[] = Object.entries(files).map(([path, bytes], index) => ({
    index,
    path,
    name: path.split('/').pop() ?? path,
    size: bytes.byteLength,
  }));
  const folder: DeviceFolderHandle = { platform: 'desktop', name: 'Prueba', writable: true, entries };
  const readFile = async (entry: DeviceFolderEntry) => {
    const bytes = files[entry.path];
    if (!bytes) throw new Error('no está');
    return bytes;
  };
  return { folder, readFile };
}
const PDF_OK = new TextEncoder().encode('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
const PDF_BAD = new TextEncoder().encode('esto no es un pdf');
const PDF_TRUNCATED = new TextEncoder().encode('%PDF-1.7\ncontenido sin final');
const TEXT_OK = new TextEncoder().encode('Capítulo I\n\nHabía una vez un faro.\n');

describe('utilidades de revisión de carpeta', () => {
  it('detecta archivos que se omiten (ocultos, copias de Pliego y __MACOSX)', () => {
    expect(isSkippedFolderFile('.oculto')).toBe(true);
    expect(isSkippedFolderFile('sub/.DS_Store')).toBe(true);
    expect(isSkippedFolderFile('__MACOSX/a.pdf')).toBe(true);
    expect(isSkippedFolderFile('libro.epub.pliego-bak')).toBe(true);
    expect(isSkippedFolderFile('.libro.epub.pliego-tmp')).toBe(true);
    expect(isSkippedFolderFile('sub/libro.epub')).toBe(false);
  });
  it('extrae la extensión y valida firmas de imagen', () => {
    expect(extensionOf('Libro.EPUB')).toBe('epub');
    expect(extensionOf('sin-extension')).toBe('');
    expect(imageSignatureLooksValid('a.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]))).toBe(true);
    expect(imageSignatureLooksValid('a.png', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toBe(false);
    expect(imageSignatureLooksValid('a.jpg', new Uint8Array([255, 216, 255, 224, 0, 0]))).toBe(true);
    expect(imageSignatureLooksValid('a.jpg', new Uint8Array([0, 0, 0, 0]))).toBe(false);
  });
});

describe('análisis de una carpeta', () => {
  it('señala archivos de 0 KB, dañados y duplicados exactos', async () => {
    const epub = fixtureBytes('cuaderno-de-faros.epub');
    const { folder, readFile } = makeFolder({
      'vacio.epub': new Uint8Array(0),
      'roto.pdf': PDF_BAD,
      'truncado.pdf': PDF_TRUNCATED,
      'bien.pdf': PDF_OK,
      'notas.txt': TEXT_OK,
      'libros/cuaderno.epub': epub,
      'copia/cuaderno-de-faros.epub': epub,
    });
    const progress = vi.fn();
    const report = await analyzeDeviceFolder(folder, { readFile, onProgress: progress });
    expect(progress).toHaveBeenCalled();
    expect(report.analyzed).toBe(6);
    const kinds = report.groups.map((group) => group.kind);
    expect(kinds).toContain('duplicate');
    expect(kinds).toContain('damaged');
    expect(kinds).toContain('empty');
    const empty = report.groups.find((group) => group.kind === 'empty')!;
    expect(empty.items.map((item) => item.entry.path)).toEqual(['vacio.epub']);
    expect(empty.items[0]).toMatchObject({ checked: true, fileSize: 0 });
    const damaged = report.groups.find((group) => group.kind === 'damaged')!;
    expect(damaged.items.map((item) => item.entry.path).sort()).toEqual(['roto.pdf', 'truncado.pdf']);
    expect(damaged.items.every((item) => item.checked)).toBe(true);
    expect(damaged.items.find((item) => item.entry.name === 'roto.pdf')?.reason).toMatch(/cabecera/);
    expect(damaged.items.find((item) => item.entry.name === 'truncado.pdf')?.reason).toMatch(/truncado/);
    const duplicate = report.groups.find((group) => group.kind === 'duplicate')!;
    expect(duplicate.items).toHaveLength(2);
    const keep = duplicate.items.find((item) => item.recommendedKeep)!;
    expect(keep.entry.path).toBe('libros/cuaderno.epub');
    expect(keep.checked).toBe(false);
    const copy = duplicate.items.find((item) => !item.recommendedKeep)!;
    expect(copy.entry.path).toBe('copia/cuaderno-de-faros.epub');
    expect(copy.checked).toBe(true);
    expect(report.totalItems).toBe(5);
    expect(report.checkedCount).toBe(4);
  });
  it('omite archivos ocultos y copias de seguridad sin contarlos como analizados', async () => {
    const { folder, readFile } = makeFolder({
      '.oculto.txt': TEXT_OK,
      'libro.epub.pliego-bak': fixtureBytes('cuaderno-de-faros.epub'),
      '__MACOSX/x.pdf': PDF_OK,
      'notas.txt': TEXT_OK,
    });
    const report = await analyzeDeviceFolder(folder, { readFile });
    expect(report.analyzed).toBe(1);
    expect(report.skipped).toBe(3);
    expect(report.groups).toEqual([]);
  });
  it('detecta un EPUB con capítulos XHTML rotos o con enlaces a recursos ausentes', async () => {
    const zip = await JSZip.loadAsync(fixtureBytes('cuaderno-de-faros.epub'));
    zip.file('OEBPS/ch2.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><body><p>roto</body></html>');
    zip.file('OEBPS/ch3.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><body><a href="no-existe.xhtml">ir</a></body></html>');
    const broken = await zip.generateAsync({ type: 'uint8array' });
    const { folder, readFile } = makeFolder({ 'roto.epub': broken });
    const report = await analyzeDeviceFolder(folder, { readFile });
    expect(report.groups.map((group) => group.kind)).toEqual(['damaged']);
    const item = report.groups[0].items[0];
    expect(item.reason).toMatch(/EPUB/);
    expect(item.detail).toMatch(/XHTML roto|enlace roto/);
  });
  it('marca como dañado un EPUB que no es un ZIP o al que le falta un capítulo', async () => {
    const zip = await JSZip.loadAsync(fixtureBytes('cuaderno-de-faros.epub'));
    zip.remove('OEBPS/ch4.xhtml');
    const missingChapter = await zip.generateAsync({ type: 'uint8array' });
    const { folder, readFile } = makeFolder({
      'nozip.epub': new TextEncoder().encode('no soy un epub'),
      'sin-capitulo.epub': missingChapter,
    });
    const report = await analyzeDeviceFolder(folder, { readFile });
    const damaged = report.groups.find((group) => group.kind === 'damaged')!;
    expect(damaged.items).toHaveLength(2);
    expect(damaged.items.find((item) => item.entry.name === 'nozip.epub')?.reason).toMatch(/ZIP/);
    expect(damaged.items.find((item) => item.entry.name === 'sin-capitulo.epub')?.reason).toMatch(/EPUB dañado/);
  });
  it('trata un error de lectura como archivo dañado sin detener el análisis', async () => {
    const { folder } = makeFolder({ 'a.pdf': PDF_OK, 'b.pdf': PDF_OK });
    const readFile = async (entry: DeviceFolderEntry) => {
      if (entry.name === 'b.pdf') throw new Error('sin permiso');
      return PDF_OK;
    };
    const report = await analyzeDeviceFolder(folder, { readFile });
    const damaged = report.groups.find((group) => group.kind === 'damaged')!;
    expect(damaged.items.map((item) => item.entry.name)).toEqual(['b.pdf']);
    expect(damaged.items[0].reason).toMatch(/No se pudo leer/);
  });
  it('reconoce CBZ, FB2, DOCX, RTF y texto como válidos o dañados', async () => {
    const cbz = new JSZip();
    cbz.file('pagina1.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]));
    const cbzBytes = await cbz.generateAsync({ type: 'uint8array' });
    const docx = new JSZip();
    docx.file('word/document.xml', '<w:document/>');
    const docxBytes = await docx.generateAsync({ type: 'uint8array' });
    const enc = new TextEncoder();
    const { folder, readFile } = makeFolder({
      'bien.cbz': cbzBytes,
      'malo.cbz': enc.encode('no zip'),
      'bien.fb2': enc.encode('<FictionBook><body>Hola</body></FictionBook>'),
      'malo.fb2': enc.encode('<otra cosa/>'),
      'bien.docx': docxBytes,
      'malo.docx': enc.encode('no zip'),
      'bien.rtf': enc.encode('{\\rtf1\\ansi Hola}'),
      'malo.rtf': enc.encode('hola'),
      'bien.md': enc.encode('# Título\n\nTexto.'),
      'malo.txt': enc.encode('   \n\t '),
    });
    const report = await analyzeDeviceFolder(folder, { readFile });
    const damaged = report.groups.find((group) => group.kind === 'damaged')!;
    expect(damaged.items.map((item) => item.entry.name).sort()).toEqual(['malo.cbz', 'malo.docx', 'malo.fb2', 'malo.rtf', 'malo.txt']);
  });
});
