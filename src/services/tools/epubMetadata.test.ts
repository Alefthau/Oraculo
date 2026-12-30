import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { EpubMetadataError, readEpubMetadata, writeEpubMetadata } from './epubMetadata';

function fixtureBytes(name = 'cuaderno-de-faros.epub'): Uint8Array {
  return new Uint8Array(readFileSync(resolve(process.cwd(), 'tests/fixtures', name)));
}

describe('lectura de metadatos de un EPUB', () => {
  it('lee título, autoría, editorial, idioma, fecha, descripción y portada', async () => {
    const snapshot = await readEpubMetadata(fixtureBytes());
    expect(snapshot.title).toBe('Cuaderno de faros');
    expect(snapshot.authors).toEqual(['Marta Salgado']);
    expect(snapshot.language).toBe('es');
    expect(snapshot.publisher).toBe('Ediciones del Acantilado');
    expect(snapshot.publishDate).toBe('2024-03-15');
    expect(snapshot.description).toMatch(/farero/);
    expect(snapshot.hasCover).toBe(true);
    expect(snapshot.seriesName).toBeUndefined();
  });
  it('rechaza archivos que no son EPUB o que no tienen OPF', async () => {
    await expect(readEpubMetadata(new Uint8Array([1, 2, 3]))).rejects.toBeInstanceOf(EpubMetadataError);
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    await expect(readEpubMetadata(bytes)).rejects.toThrow(/OPF/);
  });
  it('lee la serie de Calibre y el ISBN si están', async () => {
    const zip = await JSZip.loadAsync(fixtureBytes());
    const opfPath = Object.keys(zip.files).find((name) => name.endsWith('.opf'))!;
    let opf = await zip.files[opfPath].async('string');
    opf = opf.replace(
      '</metadata>',
      '  <dc:identifier opf:scheme="ISBN">9788401234567</dc:identifier>\n    <meta name="calibre:series" content="Crónicas del faro"/>\n    <meta name="calibre:series_index" content="2"/>\n  </metadata>',
    );
    zip.file(opfPath, opf);
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const snapshot = await readEpubMetadata(bytes);
    expect(snapshot.isbn).toBe('9788401234567');
    expect(snapshot.seriesName).toBe('Crónicas del faro');
    expect(snapshot.seriesIndex).toBe(2);
  });
});

describe('escritura de metadatos en un EPUB', () => {
  it('escribe todos los campos, los vuelve a leer y deja el EPUB válido', async () => {
    const original = fixtureBytes();
    const next = await writeEpubMetadata(
      original,
      {
        title: 'El nombre del viento',
        authors: ['Patrick Rothfuss', 'Coautora Ejemplo'],
        publisher: 'Debolsillo',
        language: 'es',
        description: 'Kvothe narra su historia.',
        publishDate: '2024-05-01',
        isbn: '9788466354028',
        seriesName: 'Crónica del Asesino de Reyes',
        seriesIndex: 1,
      },
      { now: new Date('2026-12-30T10:00:00.000Z') },
    );
    const snapshot = await readEpubMetadata(next);
    expect(snapshot.title).toBe('El nombre del viento');
    expect(snapshot.authors).toEqual(['Patrick Rothfuss', 'Coautora Ejemplo']);
    expect(snapshot.publisher).toBe('Debolsillo');
    expect(snapshot.language).toBe('es');
    expect(snapshot.description).toBe('Kvothe narra su historia.');
    expect(snapshot.publishDate).toBe('2024-05-01');
    expect(snapshot.isbn).toBe('9788466354028');
    expect(snapshot.seriesName).toBe('Crónica del Asesino de Reyes');
    expect(snapshot.seriesIndex).toBe(1);
    expect(snapshot.hasCover).toBe(true);
  });
  it('solo cambia los campos presentes y conserva capítulos y portada', async () => {
    const original = fixtureBytes();
    const next = await writeEpubMetadata(original, { title: 'Otro título' });
    const snapshot = await readEpubMetadata(next);
    expect(snapshot.title).toBe('Otro título');
    expect(snapshot.authors).toEqual(['Marta Salgado']);
    expect(snapshot.publisher).toBe('Ediciones del Acantilado');
    const before = await JSZip.loadAsync(original);
    const after = await JSZip.loadAsync(next);
    for (const name of ['OEBPS/ch1.xhtml', 'OEBPS/ch2.xhtml', 'OEBPS/images/faro.png', 'mimetype']) {
      expect(await after.files[name].async('uint8array')).toEqual(await before.files[name].async('uint8array'));
    }
    expect(Object.keys(after.files)[0]).toBe('mimetype');
    expect(await after.files['mimetype'].async('string')).toBe('application/epub+zip');
  });
  it('escapa los caracteres especiales del XML', async () => {
    const next = await writeEpubMetadata(fixtureBytes(), { title: 'Faros & tormentas <tomo 1>', description: 'Una "cita" y \'otra\'.' });
    const snapshot = await readEpubMetadata(next);
    expect(snapshot.title).toBe('Faros & tormentas <tomo 1>');
    expect(snapshot.description).toBe('Una "cita" y \'otra\'.');
  });
  it('actualiza dcterms:modified con la fecha indicada', async () => {
    const next = await writeEpubMetadata(fixtureBytes(), { title: 'X' }, { now: new Date('2026-12-30T10:11:12.000Z') });
    const zip = await JSZip.loadAsync(next);
    const opf = await zip.files['OEBPS/content.opf'].async('string');
    expect(opf).toMatch(/dcterms:modified">2026-12-30T10:11:12Z</);
  });
  it('quita la serie si se envía vacía', async () => {
    const withSeries = await writeEpubMetadata(fixtureBytes(), { seriesName: 'Serie X', seriesIndex: 3 });
    expect((await readEpubMetadata(withSeries)).seriesName).toBe('Serie X');
    const cleared = await writeEpubMetadata(withSeries, { seriesName: '' });
    const snapshot = await readEpubMetadata(cleared);
    expect(snapshot.seriesName).toBeUndefined();
    expect(snapshot.seriesIndex).toBeUndefined();
  });
  it('lanza EpubMetadataError si el archivo no es un ZIP', async () => {
    await expect(writeEpubMetadata(new Uint8Array([1, 2, 3]), { title: 'X' })).rejects.toBeInstanceOf(EpubMetadataError);
  });
});
