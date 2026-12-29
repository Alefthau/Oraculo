import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseFb2 } from './fb2';
import { ImportError } from './epubImporter';

function fixture(name: string): string {
  return readFileSync(resolve(process.cwd(), 'tests/fixtures', name), 'utf8');
}

describe('FB2', () => {
  it('lee título, autores, sinopsis, portada y secciones', async () => {
    const document = await parseFb2(fixture('cuentos-de-la-ria.fb2'), 'cuentos-de-la-ria.fb2');
    expect(document.title).toBe('Cuentos de la ría');
    expect(document.authors).toEqual(['Ana Ruiz']);
    expect(document.description).toContain('Cinco relatos breves');
    expect(document.language).toBe('es');
    expect(document.publicationDate).toContain('2023');
    expect(document.chapters.map((chapter) => chapter.title)).toEqual(['La barca blanca', 'La marea de las cinco']);
    expect(document.images?.length ?? 0).toBeGreaterThan(0);
    expect(document.coverImage).toBeTruthy();
    expect(document.coverDataUrl).toMatch(/^data:image\/jpeg;base64,/);
  });

  it('convierte cursivas, negritas, epígrafes y poemas a HTML seguro', async () => {
    const document = await parseFb2(fixture('cuentos-de-la-ria.fb2'), 'cuentos-de-la-ria.fb2');
    const first = document.chapters[0].html;
    expect(first).toContain('<em>antes de que cantara el primer gallo</em>');
    expect(first).toContain('<strong>dos rebanadas de pan</strong>');
    expect(first).toContain('class="epigraph"');
    const second = document.chapters[1].html;
    expect(second).toContain('class="poem"');
    expect(second).toContain('Sube la marea, baja el corazón,');
  });

  it('escapa cualquier HTML o script que venga en el XML', async () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">
  <description><title-info><book-title>Prueba &lt;script&gt;</book-title></title-info></description>
  <body><section><title><p>Uno</p></title><p>Hola &lt;script&gt;alert(1)&lt;/script&gt; mundo.</p></section></body>
</FictionBook>`;
    const document = await parseFb2(xml, 'prueba.fb2');
    expect(document.title).toBe('Prueba <script>');
    const html = document.chapters[0].html;
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
  });

  it('rechaza un XML dañado con un error recuperable claro', async () => {
    await expect(parseFb2(fixture('roto.fb2'), 'roto.fb2')).rejects.toMatchObject({
      name: 'ImportError',
      code: 'corrupt',
    });
    await expect(parseFb2(fixture('roto.fb2'), 'roto.fb2')).rejects.toBeInstanceOf(ImportError);
  });

  it('rechaza un XML válido que no es FictionBook', async () => {
    await expect(parseFb2('<?xml version="1.0"?><otra><cosa/></otra>', 'otra.fb2')).rejects.toMatchObject({
      code: 'corrupt',
    });
  });

  it('falla si el FB2 no tiene texto legible', async () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">
  <description><title-info><book-title>Vacío</book-title></title-info></description>
  <body></body>
</FictionBook>`;
    await expect(parseFb2(xml, 'vacio.fb2')).rejects.toMatchObject({ code: 'no-content' });
  });
});
