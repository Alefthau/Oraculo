import JSZip from 'jszip';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Book } from '@/models';
import { buildInternalEpub } from '@/services/import/internalEpub';
import { importLocalFile } from '@/services/import/localImporter';
import { booksRepository, filesRepository } from '@/storage/repositories';
import {
  EpubEditError,
  buildChapterXhtml,
  extractBodyHtml,
  imageTypeForFile,
  imagesDirectoryFor,
  openEditableEpub,
  planImagePath,
  prepareChapterHtmlForEditing,
  rebuildEditedEpub,
  relativeZipPath,
  restoreChapterHtmlForSaving,
  saveEditedVersion,
  validateEpub,
} from './epubEditor';

async function sampleEpub(): Promise<Uint8Array> {
  const built = await buildInternalEpub({
    title: 'Cuaderno de faros',
    author: 'Elena Marín',
    language: 'es',
    chapters: [
      { title: 'El faro', html: '<p>Primera línea.</p><p>Segunda línea.</p>' },
      { title: 'La tormenta', html: '<p>El mar rugía.</p><ul><li>Uno</li><li>Dos</li></ul>' },
    ],
    images: [{ fileName: 'mapa.png', mimeType: 'image/png', data: new Uint8Array([137, 80, 78, 71]) }],
  });
  return built.data;
}

function sampleBook(overrides: Partial<Book> = {}): Book {
  const now = new Date().toISOString();
  return {
    id: 'book-original',
    title: 'Cuaderno de faros',
    format: 'epub',
    authorIds: ['author-1'],
    tagIds: ['tag-1'],
    seriesId: 'series-1',
    seriesIndex: 2,
    language: 'es',
    publisher: 'Editorial Faro',
    isbn: '9781234567890',
    coverRef: 'data:image/png;base64,AAAA',
    fileRef: 'file-original',
    fileSize: 1000,
    checksum: 'abc',
    sourceId: 'local',
    addedAt: now,
    updatedAt: now,
    readingStatus: 'unread',
    favorite: false,
    metadata: { seriesName: 'Faro', seriesNumber: 2, pageCount: 120 },
    ...overrides,
  };
}

beforeEach(async () => {
  await filesRepository.clear?.();
  await booksRepository.clear?.();
});

describe('Editor de EPUB · lectura', () => {
  it('abre el EPUB y expone los capítulos del spine con sus títulos del índice', async () => {
    const epub = await openEditableEpub(await sampleEpub());
    expect(epub.title).toBe('Cuaderno de faros');
    expect(epub.opfPath).toBe('OEBPS/content.opf');
    expect(epub.opfDir).toBe('OEBPS');
    expect(epub.chapters.map((c) => c.title)).toEqual(['El faro', 'La tormenta']);
    expect(epub.chapters[0].bodyHtml).toContain('Primera línea.');
    expect(epub.chapters[1].bodyHtml).toContain('<li>Dos</li>');
    expect(epub.imagePaths).toContain('OEBPS/images/mapa.png');
  });

  it('rechaza un archivo que no es un ZIP', async () => {
    await expect(openEditableEpub(new Uint8Array([1, 2, 3, 4]))).rejects.toBeInstanceOf(EpubEditError);
  });

  it('rechaza un EPUB sin capítulos XHTML en el spine', async () => {
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file(
      'META-INF/container.xml',
      '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    );
    zip.file(
      'content.opf',
      '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Vacío</dc:title><dc:language>es</dc:language></metadata><manifest><item id="img" href="a.png" media-type="image/png"/></manifest><spine></spine></package>',
    );
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    await expect(openEditableEpub(bytes)).rejects.toThrow(/no tiene capítulos XHTML/i);
  });
});

describe('Editor de EPUB · XHTML', () => {
  it('sustituye el cuerpo conservando el head y genera XHTML válido', () => {
    const original = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="es" lang="es">
<head><meta charset="utf-8"/><title>El faro</title><link rel="stylesheet" type="text/css" href="styles/pliego.css"/></head>
<body class="capitulo"><section epub:type="chapter"><p>Viejo</p></section></body>
</html>`;
    const out = buildChapterXhtml(original, '<p>Nuevo <strong>texto</strong> &amp; más</p><p>Otro<br>párrafo</p>');
    expect(out.startsWith('<?xml version="1.0" encoding="utf-8"?>')).toBe(true);
    expect(out).toContain('href="styles/pliego.css"');
    expect(out).toContain('<p>Nuevo <strong>texto</strong> &amp; más</p>');
    expect(out).toContain('<br />');
    expect(out).not.toContain('Viejo');
    const parsed = new DOMParser().parseFromString(out, 'application/xhtml+xml');
    expect(parsed.getElementsByTagName('parsererror').length).toBe(0);
    expect(parsed.getElementsByTagName('strong')[0].textContent).toBe('texto');
  });

  it('genera XHTML 5 limpio cuando el original no es XML válido', () => {
    const original = '<html><head><title>Viejo</title><link rel="stylesheet" href="estilo.css"></head><body><p>Hola<br>mundo</p></body></html>';
    const out = buildChapterXhtml(original, '<h2>Nuevo</h2><p>Texto con <em>énfasis</em></p>', { language: 'es' });
    expect(out).toContain('xmlns="http://www.w3.org/1999/xhtml"');
    expect(out).toContain('xmlns:epub="http://www.idpf.org/2007/ops"');
    expect(out).toContain('href="estilo.css"');
    expect(out).toContain('<h2>Nuevo</h2>');
    const parsed = new DOMParser().parseFromString(out, 'application/xhtml+xml');
    expect(parsed.getElementsByTagName('parsererror').length).toBe(0);
    expect(parsed.getElementsByTagName('em')[0].textContent).toBe('énfasis');
  });

  it('elimina scripts, estilos y atributos de evento al sanitizar', () => {
    const out = buildChapterXhtml('<html><body></body></html>', '<p onclick="alert(1)">Seguro</p><script>alert(1)</script><iframe src="x"></iframe><p><a href="javascript:alert(1)">enlace</a></p>');
    expect(out).not.toContain('script');
    expect(out).not.toContain('onclick');
    expect(out).not.toContain('iframe');
    expect(out).not.toContain('javascript:');
    expect(out).toContain('Seguro');
  });

  it('prepara las imágenes para el editor y restaura su src real al guardar', () => {
    const prepared = prepareChapterHtmlForEditing(
      '<p>Texto</p><p><img src="images/mapa.png" alt="Mapa"></p>',
      'OEBPS/chapter-001.xhtml',
      { 'OEBPS/images/mapa.png': 'blob:mapa' },
    );
    expect(prepared).toContain('src="blob:mapa"');
    expect(prepared).toContain('data-pliego-src="images/mapa.png"');
    const restored = restoreChapterHtmlForSaving(prepared);
    expect(restored).toContain('src="images/mapa.png"');
    expect(restored).not.toContain('data-pliego-src');
  });

  it('calcula rutas relativas y planifica nombres de imagen únicos', () => {
    expect(relativeZipPath('OEBPS/Text', 'OEBPS/images/foto.png')).toBe('../images/foto.png');
    expect(relativeZipPath('OEBPS', 'OEBPS/images/foto.png')).toBe('images/foto.png');
    expect(imageTypeForFile({ name: 'foto.PNG', type: '' })).toEqual({ extension: 'png', mediaType: 'image/png' });
    expect(imageTypeForFile({ name: 'foto.svg', type: 'image/svg+xml' })).toEqual({ extension: 'svg', mediaType: 'image/svg+xml' });
    expect(imageTypeForFile({ name: 'foto.bmp', type: 'image/bmp' })).toBeNull();
    const dir = imagesDirectoryFor({ opfDir: 'OEBPS', imagePaths: ['OEBPS/images/mapa.png'] });
    expect(dir).toBe('OEBPS/images');
    const path = planImagePath(dir, 'Mi Foto.JPG', 'jpg', ['OEBPS/images/pliego-mi-foto.jpg']);
    expect(path).toBe('OEBPS/images/pliego-mi-foto-2.jpg');
  });

  it('extrae el cuerpo de un XHTML', () => {
    expect(extractBodyHtml('<html><body><p>Hola</p></body></html>')).toBe('<p>Hola</p>');
  });
});

describe('Editor de EPUB · reconstrucción y validación', () => {
  it('sustituye solo el capítulo editado, añade la imagen al manifiesto y conserva el resto', async () => {
    const original = await sampleEpub();
    const originalZip = await JSZip.loadAsync(original);
    const before = await originalZip.file('OEBPS/chapter-002.xhtml')?.async('string');
    const cssBefore = await originalZip.file('OEBPS/styles/pliego.css')?.async('string');

    const rebuilt = await rebuildEditedEpub({
      original,
      editedChapters: [
        {
          path: 'OEBPS/chapter-001.xhtml',
          bodyHtml: '<p>Primera línea corregida.</p><figure class="pliego-figure"><img src="images/pliego-foto.png" alt="Foto del faro"/><figcaption>Atardecer</figcaption></figure>',
        },
      ],
      newImages: [{ path: 'OEBPS/images/pliego-foto.png', mediaType: 'image/png', data: new Uint8Array([137, 80, 78, 71, 1, 2, 3]) }],
      title: 'Cuaderno de faros (revisado)',
    });
    expect(rebuilt.changedChapters).toBe(1);
    expect(rebuilt.addedImages).toBe(1);

    const zip = await JSZip.loadAsync(rebuilt.data);
    const chapter1 = await zip.file('OEBPS/chapter-001.xhtml')?.async('string');
    const chapter2 = await zip.file('OEBPS/chapter-002.xhtml')?.async('string');
    expect(chapter1).toContain('Primera línea corregida.');
    expect(chapter1).toContain('<img src="images/pliego-foto.png" alt="Foto del faro"');
    expect(chapter1).toContain('<figcaption>Atardecer</figcaption>');
    expect(chapter1).not.toContain('Segunda línea.');
    // El capítulo no editado y el CSS quedan intactos.
    expect(chapter2).toBe(before);
    expect(await zip.file('OEBPS/styles/pliego.css')?.async('string')).toBe(cssBefore);
    // Imagen nueva y manifiesto actualizado.
    expect(zip.file('OEBPS/images/pliego-foto.png')).toBeTruthy();
    const opf = await zip.file('OEBPS/content.opf')?.async('string');
    expect(opf).toContain('href="images/pliego-foto.png"');
    expect(opf).toContain('media-type="image/png"');
    expect(opf).toContain('Cuaderno de faros (revisado)');
    expect(opf).not.toContain('properties="svg"');
    expect(opf).toContain('href="chapter-002.xhtml"');
    // Portada, contenedor y mimetype siguen.
    expect(zip.file('mimetype')).toBeTruthy();
    expect(zip.file('META-INF/container.xml')).toBeTruthy();
    expect(zip.file('OEBPS/nav.xhtml')).toBeTruthy();
    expect(zip.file('OEBPS/toc.ncx')).toBeTruthy();

    // El resultado se puede volver a abrir con el editor y valida.
    const reopened = await openEditableEpub(rebuilt.data);
    expect(reopened.title).toBe('Cuaderno de faros (revisado)');
    expect(reopened.chapters[0].bodyHtml).toContain('Primera línea corregida.');
    const validation = await validateEpub(rebuilt.data);
    expect(validation).toEqual({ ok: true, errors: [] });
  });

  it('marca properties="svg" solo para imágenes SVG', async () => {
    const rebuilt = await rebuildEditedEpub({
      original: await sampleEpub(),
      editedChapters: [],
      newImages: [{ path: 'OEBPS/images/pliego-dibujo.svg', mediaType: 'image/svg+xml', data: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>') }],
    });
    const zip = await JSZip.loadAsync(rebuilt.data);
    const opf = await zip.file('OEBPS/content.opf')?.async('string');
    expect(opf).toContain('href="images/pliego-dibujo.svg"');
    expect(opf).toMatch(/media-type="image\/svg\+xml"[^>]*properties="svg"|properties="svg"[^>]*media-type="image\/svg\+xml"/);
  });

  it('no cambia el archivo original que recibe', async () => {
    const original = await sampleEpub();
    const snapshot = Array.from(original);
    await rebuildEditedEpub({
      original,
      editedChapters: [{ path: 'OEBPS/chapter-001.xhtml', bodyHtml: '<p>Otro texto</p>' }],
    });
    expect(Array.from(original)).toEqual(snapshot);
  });

  it('falla y no devuelve nada si el capítulo editado no existe', async () => {
    await expect(
      rebuildEditedEpub({
        original: await sampleEpub(),
        editedChapters: [{ path: 'OEBPS/no-existe.xhtml', bodyHtml: '<p>x</p>' }],
      }),
    ).rejects.toBeInstanceOf(EpubEditError);
  });

  it('detecta manifiestos con recursos que faltan', async () => {
    const zip = await JSZip.loadAsync(await sampleEpub());
    const opf = await zip.file('OEBPS/content.opf')!.async('string');
    zip.file('OEBPS/content.opf', opf.replace('href="images/mapa.png"', 'href="images/no-esta.png"'));
    const broken = await zip.generateAsync({ type: 'uint8array' });
    const validation = await validateEpub(broken);
    expect(validation.ok).toBe(false);
    expect(validation.errors.join(' ')).toContain('images/no-esta.png');
  });

  it('detecta spines que apuntan a capítulos inexistentes', async () => {
    const zip = await JSZip.loadAsync(await sampleEpub());
    zip.remove('OEBPS/chapter-002.xhtml');
    const broken = await zip.generateAsync({ type: 'uint8array' });
    const validation = await validateEpub(broken);
    expect(validation.ok).toBe(false);
    expect(validation.errors.join(' ')).toContain('chapter-002.xhtml');
  });
});

describe('Editor de EPUB · guardar versión editada', () => {
  it('crea un libro nuevo con editedFromId, metadatos, serie y portada copiados, y deja el original intacto', async () => {
    const originalBook = sampleBook();
    await booksRepository.save(originalBook);
    const rebuilt = await rebuildEditedEpub({
      original: await sampleEpub(),
      editedChapters: [{ path: 'OEBPS/chapter-001.xhtml', bodyHtml: '<p>Texto corregido</p>' }],
    });
    const saved = await saveEditedVersion({ originalBook, data: rebuilt.data, title: 'Cuaderno corregido' });
    expect(saved.id).not.toBe(originalBook.id);
    expect(saved.editedFromId).toBe(originalBook.id);
    expect(saved.title).toBe('Cuaderno corregido');
    expect(saved.format).toBe('epub');
    expect(saved.coverRef).toBe(originalBook.coverRef);
    expect(saved.authorIds).toEqual(originalBook.authorIds);
    expect(saved.tagIds).toEqual(originalBook.tagIds);
    expect(saved.seriesId).toBe('series-1');
    expect(saved.seriesIndex).toBe(2);
    expect(saved.metadata).toEqual(originalBook.metadata);
    expect(saved.isbn).toBe(originalBook.isbn);
    expect(saved.publisher).toBe(originalBook.publisher);
    expect(saved.fileName).toBe('Cuaderno corregido (editado).epub');
    expect(saved.checksum).not.toBe(originalBook.checksum);
    expect(saved.fileRef).toBeTruthy();

    const file = await filesRepository.get(saved.fileRef!);
    expect(file?.size).toBe(rebuilt.data.byteLength);
    expect(file?.mimeType).toBe('application/epub+zip');
    expect(file?.name).toBe('Cuaderno corregido (editado).epub');
    expect(file?.blob).toBeTruthy();

    // El original sigue igual en la biblioteca.
    const storedOriginal = await booksRepository.get(originalBook.id);
    expect(storedOriginal).toEqual(originalBook);
    const originalFile = await filesRepository.get(originalBook.fileRef!);
    expect(originalFile).toBeUndefined();
  });

  it('el EPUB editado se reimporta con el importador existente', async () => {
    const rebuilt = await rebuildEditedEpub({
      original: await sampleEpub(),
      editedChapters: [{ path: 'OEBPS/chapter-001.xhtml', bodyHtml: '<p>Primera línea corregida.</p><figure class="pliego-figure"><img src="images/pliego-foto.png" alt="Foto"/><figcaption>Pie</figcaption></figure>' }],
      newImages: [{ path: 'OEBPS/images/pliego-foto.png', mediaType: 'image/png', data: new Uint8Array([137, 80, 78, 71, 9, 9, 9]) }],
      title: 'Cuaderno de faros (revisado)',
    });
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:pliego-test';
    URL.revokeObjectURL = () => {};
    try {
      const file = new File([new Uint8Array(rebuilt.data).buffer as ArrayBuffer], 'cuaderno-revisado.epub', { type: 'application/epub+zip' });
      const result = await importLocalFile(file, { existingBooks: [], existingAuthors: [] });
      expect(result.status).toBe('imported');
      expect(result.book?.title).toBe('Cuaderno de faros (revisado)');
      expect(result.book?.format).toBe('epub');
      expect(result.book?.fileSize).toBe(rebuilt.data.byteLength);
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it('conserva el título original si no se indica uno nuevo', async () => {
    const originalBook = sampleBook();
    const rebuilt = await rebuildEditedEpub({
      original: await sampleEpub(),
      editedChapters: [{ path: 'OEBPS/chapter-001.xhtml', bodyHtml: '<p>Cambio</p>' }],
    });
    const saved = await saveEditedVersion({ originalBook, data: rebuilt.data });
    expect(saved.title).toBe('Cuaderno de faros');
  });
});
