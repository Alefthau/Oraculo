import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  buildChapterFileMap,
  buildTranslatedEpub,
  buildTranslatedText,
  chapterFileName,
  rewriteMarkupLinks,
  safeEpubFileName,
  type BuildTranslatedEpubInput,
} from './buildTranslatedEpub';

function input(overrides: Partial<BuildTranslatedEpubInput> = {}): BuildTranslatedEpubInput {
  return {
    title: 'Cuaderno de faros (Inglés)',
    originalTitle: 'Cuaderno de faros',
    author: 'Clara Vela',
    language: 'en',
    sourceLanguage: 'es',
    sourceIdentifier: 'urn:uuid:original-1',
    identifier: 'urn:uuid:nuevo-2',
    date: '2026-01-15T10:00:00.000Z',
    chapters: [
      {
        title: 'The Coast',
        sourceHref: 'OEBPS/text/cap1.xhtml',
        blocks: [
          { kind: 'title', translation: 'The Coast' },
          { kind: 'paragraph', translation: 'The <em>lighthouse</em> woke in <strong>mist</strong> and <a href="text/cap2.xhtml">tide</a>.' },
          { kind: 'list', translation: 'First item' },
          { kind: 'list', translation: 'Second item' },
          { kind: 'quote', translation: 'A sailor’s quote.' },
          { kind: 'footnote', translation: 'A note about mist.' },
        ],
      },
      {
        title: 'Chapter Two',
        sourceHref: 'OEBPS/text/cap2.xhtml',
        blocks: [{ kind: 'heading', translation: 'The Harbour' }, { kind: 'paragraph', translation: 'Harbour paragraph.' }],
      },
    ],
    cover: { data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), mimeType: 'image/png', fileName: 'portada.png' },
    model: 'openrouter/free',
    generator: 'Pliego 0.6.0',
    languageLabel: 'Inglés',
    sourceLanguageLabel: 'Español',
    ...overrides,
  };
}

/** Lee el nombre y el método de compresión del primer archivo del ZIP (cabecera local). */
function firstZipEntry(data: Uint8Array): { name: string; compression: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  expect(view.getUint32(0, true)).toBe(0x04034b50);
  const compression = view.getUint16(8, true);
  const nameLength = view.getUint16(26, true);
  const extraLength = view.getUint16(28, true);
  expect(extraLength).toBeGreaterThanOrEqual(0);
  const name = new TextDecoder().decode(data.slice(30, 30 + nameLength));
  return { name, compression };
}

describe('buildTranslatedEpub', () => {
  it('pone mimetype primero y sin comprimir, con container.xml al paquete OPF', async () => {
    const built = await buildTranslatedEpub(input());
    expect(built.mimeType).toBe('application/epub+zip');
    expect(built.chapterCount).toBe(2);
    expect(built.fileName).toBe('Cuaderno de faros (Ingles).epub');
    expect(built.coverDataUrl?.startsWith('data:image/png;base64,')).toBe(true);
    const first = firstZipEntry(built.data);
    expect(first.name).toBe('mimetype');
    expect(first.compression).toBe(0); // STORE
    const zip = await JSZip.loadAsync(built.data);
    const mimetype = await zip.file('mimetype')?.async('string');
    expect(mimetype).toBe('application/epub+zip');
    const container = await zip.file('META-INF/container.xml')?.async('string');
    expect(container).toContain('full-path="OEBPS/content.opf"');
    expect(container).toContain('application/oebps-package+xml');
  });

  it('escribe un OPF 3 con metadatos, manifiesto y spine en orden', async () => {
    const built = await buildTranslatedEpub(input());
    const zip = await JSZip.loadAsync(built.data);
    const opf = (await zip.file('OEBPS/content.opf')?.async('string')) ?? '';
    expect(opf).toContain('version="3.0"');
    expect(opf).toContain('<dc:identifier id="pub-id">urn:uuid:nuevo-2</dc:identifier>');
    expect(opf).toContain('<dc:title id="title">Cuaderno de faros (Inglés)</dc:title>');
    expect(opf).toContain('<dc:creator id="creator">Clara Vela</dc:creator>');
    expect(opf).toContain('<dc:language>en</dc:language>');
    expect(opf).toContain('<dc:source>urn:uuid:original-1</dc:source>');
    expect(opf).toContain('<dc:date>2026-01-15T10:00:00.000Z</dc:date>');
    expect(opf).toContain('property="dcterms:modified"');
    expect(opf).toContain('content="Pliego 0.6.0"');
    expect(opf).toContain('id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"');
    expect(opf).toContain('id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"');
    expect(opf).toContain('properties="cover-image"');
    // Orden del spine: portada → capítulo 1 → capítulo 2 → colofón
    const spine = opf.slice(opf.indexOf('<spine'), opf.indexOf('</spine>'));
    expect(spine).toContain('toc="ncx"');
    const idrefs = [...spine.matchAll(/idref="([^"]+)"/g)].map((match) => match[1]);
    expect(idrefs).toEqual(['cover', 'chapter-1', 'chapter-2', 'colophon']);
  });

  it('genera capítulos en orden con su marcado, listas, citas, notas y enlaces remapeados', async () => {
    const built = await buildTranslatedEpub(input());
    const zip = await JSZip.loadAsync(built.data);
    const one = (await zip.file('OEBPS/chapter-001.xhtml')?.async('string')) ?? '';
    expect(one).toContain('<html xmlns="http://www.w3.org/1999/xhtml"');
    expect(one).toContain('xml:lang="en"');
    expect(one).toContain('<link rel="stylesheet" type="text/css" href="styles/pliego.css"/>');
    expect(one).toContain('<h2 id="ch-1">The Coast</h2>');
    expect(one).toContain(
      '<p>The <em>lighthouse</em> woke in <strong>mist</strong> and <a href="chapter-002.xhtml">tide</a>.</p>',
    );
    expect(one).toContain('<ul>\n<li>First item</li>\n<li>Second item</li>\n</ul>');
    expect(one).toContain('<blockquote>\n<p>A sailor’s quote.</p>\n</blockquote>');
    expect(one).toContain('<aside class="nota" epub:type="footnote"><p>A note about mist.</p></aside>');
    const two = (await zip.file('OEBPS/chapter-002.xhtml')?.async('string')) ?? '';
    expect(two).toContain('<h2 id="ch-2">Chapter Two</h2>');
    expect(two).toContain('<h3>The Harbour</h3>');
    expect(two).toContain('<p>Harbour paragraph.</p>');
    // El colofón es discreto e indica el modelo
    const colophon = (await zip.file('OEBPS/colophon.xhtml')?.async('string')) ?? '';
    expect(colophon).toContain('openrouter/free');
    expect(colophon).toContain('Pliego 0.6.0');
    expect(colophon).toContain('Cuaderno de faros');
    expect(colophon).toContain('epub:type="colophon"');
  });

  it('incluye nav.xhtml y toc.ncx con los capítulos en el mismo orden', async () => {
    const built = await buildTranslatedEpub(input());
    const zip = await JSZip.loadAsync(built.data);
    const nav = (await zip.file('OEBPS/nav.xhtml')?.async('string')) ?? '';
    expect(nav).toContain('epub:type="toc"');
    const navLinks = [...nav.matchAll(/<a href="(chapter-\d+\.xhtml)#ch-\d+">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]);
    expect(navLinks).toEqual([
      ['chapter-001.xhtml', 'The Coast'],
      ['chapter-002.xhtml', 'Chapter Two'],
    ]);
    expect(nav).toContain('href="cover.xhtml"');
    const ncx = (await zip.file('OEBPS/toc.ncx')?.async('string')) ?? '';
    expect(ncx).toContain('version="2005-1"');
    const points = [...ncx.matchAll(/<content src="(chapter-\d+\.xhtml)#ch-\d+"\/>/g)].map((m) => m[1]);
    expect(points).toEqual(['chapter-001.xhtml', 'chapter-002.xhtml']);
    expect(ncx).toContain('<text>The Coast</text>');
    expect(ncx).toContain('dtb:uid" content="urn:uuid:nuevo-2"');
  });

  it('reutiliza la portada original y la declara en el manifiesto', async () => {
    const built = await buildTranslatedEpub(input());
    const zip = await JSZip.loadAsync(built.data);
    const coverImage = await zip.file('OEBPS/images/cover.png')?.async('uint8array');
    expect(Array.from(coverImage ?? [])).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const coverPage = (await zip.file('OEBPS/cover.xhtml')?.async('string')) ?? '';
    expect(coverPage).toContain('<img src="images/cover.png"');
    expect(await zip.file('OEBPS/styles/pliego.css')?.async('string')).toContain('Georgia');
  });

  it('sin portada no la declara y sigue siendo válido', async () => {
    const built = await buildTranslatedEpub(input({ cover: undefined }));
    expect(built.coverDataUrl).toBeUndefined();
    const zip = await JSZip.loadAsync(built.data);
    expect(zip.file('OEBPS/cover.xhtml')).toBeNull();
    const opf = (await zip.file('OEBPS/content.opf')?.async('string')) ?? '';
    expect(opf).not.toContain('cover-image');
    expect(opf).not.toContain('idref="cover"');
  });

  it('usa el título original como dc:source si no hay identificador y omite capítulos vacíos', async () => {
    const built = await buildTranslatedEpub(
      input({
        sourceIdentifier: undefined,
        chapters: [
          { title: 'Vacío', blocks: [] },
          { title: 'Uno', blocks: [{ kind: 'paragraph', translation: 'Texto.' }] },
        ],
      }),
    );
    expect(built.chapterCount).toBe(1);
    const zip = await JSZip.loadAsync(built.data);
    const opf = (await zip.file('OEBPS/content.opf')?.async('string')) ?? '';
    expect(opf).toContain('<dc:source>Cuaderno de faros — Clara Vela</dc:source>');
    const one = (await zip.file('OEBPS/chapter-001.xhtml')?.async('string')) ?? '';
    expect(one).toContain('<h2 id="ch-1">Uno</h2>');
    expect(one).toContain('<p>Texto.</p>');
  });

  it('falla si no hay ningún capítulo con texto', async () => {
    await expect(buildTranslatedEpub(input({ chapters: [{ title: 'Vacío', blocks: [] }] }))).rejects.toThrow(
      /capítulos traducidos/,
    );
  });

  it('escapa el marcado de los metadatos y del texto', async () => {
    const built = await buildTranslatedEpub(
      input({
        title: 'Faros & <barcos> "del" norte',
        author: 'A. & B.',
        chapters: [{ title: 'Uno & dos', blocks: [{ kind: 'paragraph', translation: 'Texto <em>seguro</em> &amp; más.' }] }],
      }),
    );
    const zip = await JSZip.loadAsync(built.data);
    const opf = (await zip.file('OEBPS/content.opf')?.async('string')) ?? '';
    expect(opf).toContain('<dc:title id="title">Faros &amp; &lt;barcos&gt; &quot;del&quot; norte</dc:title>');
    expect(opf).toContain('<dc:creator id="creator">A. &amp; B.</dc:creator>');
    const one = (await zip.file('OEBPS/chapter-001.xhtml')?.async('string')) ?? '';
    expect(one).toContain('<p>Texto <em>seguro</em> &amp; más.</p>');
  });
});

describe('utilidades del EPUB', () => {
  it('chapterFileName numera con tres cifras', () => {
    expect(chapterFileName(0)).toBe('chapter-001.xhtml');
    expect(chapterFileName(41)).toBe('chapter-042.xhtml');
  });

  it('rewriteMarkupLinks remapea enlaces internos y respeta externos y anclas', () => {
    const map = buildChapterFileMap([
      { title: 'Uno', sourceHref: 'OEBPS/text/cap1.xhtml', blocks: [] },
      { title: 'Dos', sourceHref: 'OEBPS/text/cap2.xhtml', blocks: [] },
    ]);
    expect(rewriteMarkupLinks('<a href="text/cap2.xhtml">allí</a>', map)).toBe('<a href="chapter-002.xhtml">allí</a>');
    expect(rewriteMarkupLinks('<a href="../text/cap2.xhtml#nota">allí</a>', map)).toBe(
      '<a href="chapter-002.xhtml#nota">allí</a>',
    );
    expect(rewriteMarkupLinks('<a href="cap2.xhtml">allí</a>', map)).toBe('<a href="chapter-002.xhtml">allí</a>');
    expect(rewriteMarkupLinks('<a href="https://example.org/x">fuera</a>', map)).toBe(
      '<a href="https://example.org/x">fuera</a>',
    );
    expect(rewriteMarkupLinks('<a href="#inicio">arriba</a>', map)).toBe('<a href="#inicio">arriba</a>');
    expect(rewriteMarkupLinks('<a href="otro.xhtml">ajeno</a>', map)).toBe('<a href="otro.xhtml">ajeno</a>');
  });

  it('safeEpubFileName quita acentos y caracteres prohibidos', () => {
    expect(safeEpubFileName('Cuaderno de faros', 'Español')).toBe('Cuaderno de faros (Espanol).epub');
    expect(safeEpubFileName('¿Qué? / Libro: "uno"', 'Inglés')).toBe('¿Que Libro uno (Ingles).epub');
    expect(safeEpubFileName('Cuaderno de faros (Inglés)', 'Inglés')).toBe('Cuaderno de faros (Ingles).epub');
  });

  it('buildTranslatedText arma texto plano por capítulos', () => {
    const text = buildTranslatedText({
      title: 'Manual (Inglés)',
      originalTitle: 'Manual de taller',
      languageLabel: 'Inglés',
      model: 'openrouter/free',
      date: '2026-01-15T10:00:00.000Z',
      chapters: [
        { title: 'Página 1', blocks: [{ translation: 'First <em>paragraph</em>.' }, { translation: 'Second.' }] },
        { title: 'Página 2', blocks: [{ translation: 'Third.' }] },
      ],
    });
    expect(text).toContain('Manual (Inglés)');
    expect(text).toContain('Traducción automática al Inglés · modelo openrouter/free');
    expect(text).toContain('Original: Manual de taller');
    expect(text).toContain('Fecha: 2026-01-15');
    expect(text).toContain('— Página 1 —');
    expect(text).toContain('First paragraph.');
    expect(text).not.toContain('<em>');
    expect(text.indexOf('— Página 1 —')).toBeLessThan(text.indexOf('— Página 2 —'));
    expect(text).toContain('— Fin del texto traducido —');
  });
});
