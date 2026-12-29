import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { buildInternalEpub, chapterFileName } from './internalEpub';

describe('EPUB 3 interno para formatos convertidos', () => {
  it('coloca mimetype primero y sin compresión, y guarda capítulos, nav y OPF', async () => {
    const built = await buildInternalEpub({
      title: 'Cartas del faro',
      author: 'Elena Marín',
      language: 'es',
      description: 'Una descripción breve.',
      chapters: [
        { title: 'Capítulo I', html: '<p>Primer capítulo.</p>' },
        { title: 'Capítulo II', html: '<p>Segundo capítulo.</p>' },
      ],
      sourceFormat: 'txt',
      generator: 'Pliego',
    });
    expect(built.chapterCount).toBe(2);
    expect(built.mimeType).toBe('application/epub+zip');
    const bytes = built.data;
    // Cabecera local del primer archivo: debe ser «mimetype» y método 0 (store).
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const method = bytes[8] | (bytes[9] << 8);
    expect(method).toBe(0);
    const firstNameLength = bytes[26] | (bytes[27] << 8);
    const firstName = new TextDecoder().decode(bytes.slice(30, 30 + firstNameLength));
    expect(firstName).toBe('mimetype');

    const zip = await JSZip.loadAsync(bytes);
    expect(await zip.file('mimetype')?.async('string')).toBe('application/epub+zip');
    const container = await zip.file('META-INF/container.xml')?.async('string');
    expect(container).toContain('OEBPS/content.opf');
    const opf = await zip.file('OEBPS/content.opf')?.async('string');
    expect(opf).toContain('<dc:title id="title">Cartas del faro</dc:title>');
    expect(opf).toContain('<dc:creator id="creator">Elena Marín</dc:creator>');
    expect(opf).toContain('<dc:source>TXT</dc:source>');
    expect(opf).toContain('chapter-001.xhtml');
    expect(opf).toContain('chapter-002.xhtml');
    const nav = await zip.file('OEBPS/nav.xhtml')?.async('string');
    expect(nav).toContain('Capítulo I');
    expect(nav).toContain('Capítulo II');
    expect(nav).toContain('chapter-002.xhtml');
    const chapter = await zip.file('OEBPS/chapter-002.xhtml')?.async('string');
    expect(chapter).toContain('<p>Segundo capítulo.</p>');
    expect(chapter).toContain('lang="es"');
  });

  it('añade la portada y las imágenes al manifiesto', async () => {
    const built = await buildInternalEpub({
      title: 'Manual de riego',
      chapters: [{ title: 'Uno', html: '<p>Texto con <img src="images/docx-1.png" alt=""/></p>' }],
      images: [
        { fileName: 'docx-1.png', mimeType: 'image/png', data: new Uint8Array([1, 2, 3, 4]) },
        { fileName: 'cover.jpg', mimeType: 'image/jpeg', data: new Uint8Array([5, 6, 7]) },
      ],
      coverImage: 'cover.jpg',
      sourceFormat: 'docx',
    });
    const zip = await JSZip.loadAsync(built.data);
    expect(zip.file('OEBPS/images/docx-1.png')).toBeTruthy();
    expect(zip.file('OEBPS/images/cover.jpg')).toBeTruthy();
    expect(zip.file('OEBPS/cover.xhtml')).toBeTruthy();
    const opf = await zip.file('OEBPS/content.opf')?.async('string');
    expect(opf).toContain('properties="cover-image"');
    expect(opf).toContain('href="cover.xhtml"');
    expect(opf).toContain('href="images/docx-1.png"');
  });

  it('numera los capítulos con tres cifras', () => {
    expect(chapterFileName(0)).toBe('chapter-001.xhtml');
    expect(chapterFileName(41)).toBe('chapter-042.xhtml');
  });

  it('falla si no hay capítulos', async () => {
    await expect(buildInternalEpub({ title: 'Vacío', chapters: [] })).rejects.toThrow();
  });
});
