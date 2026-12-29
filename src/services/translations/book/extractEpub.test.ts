import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { hashTranslationSource } from '../translationFormat';
import { extractBlocksFromDocument, extractEpub, resolveZipPath } from './extractEpub';
import { TranslationSourceError } from './types';

interface FixtureChapter {
  id: string;
  href: string;
  title: string;
  body: string;
}

async function makeEpub(options: {
  chapters: FixtureChapter[];
  cover?: { name: string; mimeType: string; bytes: Uint8Array };
  language?: string;
  title?: string;
  author?: string;
  /** true → sin nav (usa NCX), false → con nav.xhtml */
  useNcx?: boolean;
}): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`,
  );
  const manifest: string[] = [];
  const spine: string[] = [];
  options.chapters.forEach((chapter) => {
    zip.file(`OEBPS/${chapter.href}`, `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>${chapter.title}</title></head><body>${chapter.body}</body></html>`);
    manifest.push(`<item id="${chapter.id}" href="${chapter.href}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="${chapter.id}"/>`);
  });
  if (options.cover) {
    zip.file(`OEBPS/${options.cover.name}`, options.cover.bytes, { binary: true });
    manifest.push(
      `<item id="cover-img" href="${options.cover.name}" media-type="${options.cover.mimeType}" properties="cover-image"/>`,
    );
  }
  if (!options.useNcx) {
    const links = options.chapters.map((chapter) => `<li><a href="${chapter.href}">${chapter.title}</a></li>`).join('');
    zip.file(
      'OEBPS/nav.xhtml',
      `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol>${links}</ol></nav></body></html>`,
    );
    manifest.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  } else {
    const points = options.chapters
      .map(
        (chapter, index) =>
          `<navPoint id="np-${index}" playOrder="${index + 1}"><navLabel><text>${chapter.title}</text></navLabel><content src="${chapter.href}"/></navPoint>`,
      )
      .join('');
    zip.file(
      'OEBPS/toc.ncx',
      `<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>${points}</navMap></ncx>`,
    );
    manifest.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
  }
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="id">urn:uuid:prueba-123</dc:identifier>
    <dc:title>${options.title ?? 'Cuaderno de faros'}</dc:title>
    <dc:creator>${options.author ?? 'Clara Vela'}</dc:creator>
    ${options.language ? `<dc:language>${options.language}</dc:language>` : ''}
  </metadata>
  <manifest>${manifest.join('')}</manifest>
  <spine${options.useNcx ? ' toc="ncx"' : ''}>${spine.join('')}</spine>
</package>`,
  );
  return zip.generateAsync({ type: 'uint8array' });
}

const CHAPTER_A = `<h1>La costa</h1>
<p>El <em>faro</em> amaneció entre <strong>bruma</strong> y <a href="cap2.xhtml">marea</a>.</p>
<p>Segundo párrafo con <em>énfasis</em> y <strong>fuerza</strong>.</p>
<ul><li>Primer elemento</li><li>Segundo <em>elemento</em></li></ul>
<blockquote><p>Cita del marinero.</p></blockquote>
<img src="faro.jpg" alt="Un faro"/>
<aside epub:type="footnote" id="n1"><p>Nota al pie sobre la bruma.</p></aside>
<script>console.log('no debe salir')</script>
<table><tr><td>Celda omitida</td></tr></table>`;

const CHAPTER_B = `<h2>El puerto</h2>
<p>Párrafo del puerto con <a href="https://example.org/mapa">enlace externo</a>.</p>`;

describe('resolveZipPath', () => {
  it('resuelve rutas relativas, con .. y absolutas', () => {
    expect(resolveZipPath('OEBPS/text/cap1.xhtml', '../images/faro.jpg')).toBe('OEBPS/images/faro.jpg');
    expect(resolveZipPath('OEBPS/content.opf', 'text/cap1.xhtml')).toBe('OEBPS/text/cap1.xhtml');
    expect(resolveZipPath('OEBPS/nav.xhtml', '/OEBPS/text/cap1.xhtml#inicio')).toBe('OEBPS/text/cap1.xhtml');
    expect(resolveZipPath('OEBPS/nav.xhtml', '')).toBe('');
  });
});

describe('extractBlocksFromDocument', () => {
  it('extrae bloques con su tipo, marcado permitido y omite lo no textual', () => {
    const doc = new DOMParser().parseFromString(`<html><body>${CHAPTER_A}</body></html>`, 'text/html');
    const blocks = extractBlocksFromDocument(doc);
    expect(blocks.map((block) => block.kind)).toEqual([
      'title',
      'paragraph',
      'paragraph',
      'list',
      'list',
      'quote',
      'footnote',
    ]);
    expect(blocks[0].sourceText).toBe('La costa');
    expect(blocks[1].sourceText).toBe(
      'El <em>faro</em> amaneció entre <strong>bruma</strong> y <a href="cap2.xhtml">marea</a>.',
    );
    expect(blocks[1].sourcePlain).toBe('El faro amaneció entre bruma y marea.');
    expect(blocks[3].sourceText).toBe('Primer elemento');
    expect(blocks[4].sourceText).toBe('Segundo <em>elemento</em>');
    expect(blocks[5].sourceText).toBe('Cita del marinero.');
    expect(blocks[6].sourceText).toBe('Nota al pie sobre la bruma.');
    const plain = blocks.map((block) => block.sourcePlain).join(' ');
    expect(plain).not.toContain('no debe salir');
    expect(plain).not.toContain('Celda omitida');
    expect(plain).not.toContain('Un faro');
  });

  it('cada bloque lleva el hash SHA-256 de su texto normalizado', () => {
    const doc = new DOMParser().parseFromString(`<html><body>${CHAPTER_B}</body></html>`, 'text/html');
    const blocks = extractBlocksFromDocument(doc);
    expect(blocks).toHaveLength(2);
    for (const block of blocks) {
      expect(block.sourceHash).toBe(hashTranslationSource(block.sourceText));
      expect(block.sourceHash).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

describe('extractEpub', () => {
  it('respeta el orden del spine (no el del manifiesto) y usa los títulos del índice', async () => {
    // El manifiesto lista cap2 antes que cap1, pero el spine lee cap1 y luego cap2.
    const zip = new JSZip();
    const data = await makeEpub({
      chapters: [
        { id: 'c1', href: 'text/cap1.xhtml', title: 'Capítulo primero', body: CHAPTER_A },
        { id: 'c2', href: 'text/cap2.xhtml', title: 'Capítulo segundo', body: CHAPTER_B },
      ],
      cover: { name: 'images/portada.png', mimeType: 'image/png', bytes: new Uint8Array([137, 80, 78, 71, 1, 2, 3]) },
    });
    void zip;
    const book = await extractEpub(data);
    expect(book.format).toBe('epub');
    expect(book.title).toBe('Cuaderno de faros');
    expect(book.author).toBe('Clara Vela');
    expect(book.identifier).toBe('urn:uuid:prueba-123');
    expect(book.chapters.map((chapter) => chapter.title)).toEqual(['Capítulo primero', 'Capítulo segundo']);
    expect(book.chapters.map((chapter) => chapter.href)).toEqual(['OEBPS/text/cap1.xhtml', 'OEBPS/text/cap2.xhtml']);
    expect(book.chapters.map((chapter) => chapter.index)).toEqual([0, 1]);
    expect(book.chapters[0].blocks).toHaveLength(7);
    expect(book.chapters[1].blocks).toHaveLength(2);
    expect(book.cover?.mimeType).toBe('image/png');
    expect(book.cover?.data.length).toBe(7);
  });

  it('reordena según el spine aunque el manifiesto esté en otro orden', async () => {
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file(
      'META-INF/container.xml',
      `<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>`,
    );
    zip.file('a.xhtml', `<html><body><p>Texto de A.</p></body></html>`);
    zip.file('b.xhtml', `<html><body><p>Texto de B.</p></body></html>`);
    zip.file(
      'content.opf',
      `<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Orden</dc:title><dc:language>es</dc:language></metadata>
  <manifest>
    <item id="b" href="b.xhtml" media-type="application/xhtml+xml"/>
    <item id="a" href="a.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="a"/><itemref idref="b"/></spine>
</package>`,
    );
    const book = await extractEpub(await zip.generateAsync({ type: 'uint8array' }));
    expect(book.chapters.map((chapter) => chapter.blocks[0].sourcePlain)).toEqual(['Texto de A.', 'Texto de B.']);
    // Sin índice usa el primer encabezado o «Capítulo N».
    expect(book.chapters.map((chapter) => chapter.title)).toEqual(['Capítulo 1', 'Capítulo 2']);
    expect(book.language).toBe('es');
    expect(book.languageSource).toBe('metadata');
  });

  it('lee los títulos del NCX en EPUB 2 y detecta el idioma si falta en los metadatos', async () => {
    const data = await makeEpub({
      useNcx: true,
      chapters: [
        {
          id: 'c1',
          href: 'cap1.xhtml',
          title: 'Primer capítulo del cuaderno',
          body: `<p>El faro de la costa alumbraba cada noche a los barcos que volvían del mar con la marea llena de sal y de historias antiguas.</p>
<p>Los pescadores del puerto encendían sus lámparas y contaban lo que habían visto más allá del horizonte.</p>`,
        },
      ],
    });
    const book = await extractEpub(data);
    expect(book.chapters[0].title).toBe('Primer capítulo del cuaderno');
    expect(book.language).toBe('es');
    expect(book.languageSource).toBe('detected');
  });

  it('rechaza archivos dañados, sin container, sin spine o sin texto', async () => {
    await expect(extractEpub(new Uint8Array([1, 2, 3, 4]))).rejects.toMatchObject({ code: 'corrupt' });
    const noContainer = new JSZip();
    noContainer.file('mimetype', 'application/epub+zip');
    await expect(extractEpub(await noContainer.generateAsync({ type: 'uint8array' }))).rejects.toMatchObject({
      code: 'corrupt',
    });
    const empty = await makeEpub({
      chapters: [{ id: 'c1', href: 'cap1.xhtml', title: 'Solo imagen', body: '<img src="a.jpg" alt="x"/>' }],
    });
    await expect(extractEpub(empty)).rejects.toBeInstanceOf(TranslationSourceError);
    await expect(extractEpub(empty)).rejects.toMatchObject({ code: 'empty' });
  });
});
