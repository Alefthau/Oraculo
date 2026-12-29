import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeTextBuffer } from './textDecode';
import { parseRtf, parseRtfText } from './rtf';

function fixture(name: string): string {
  return decodeTextBuffer(new Uint8Array(readFileSync(resolve(process.cwd(), 'tests/fixtures', name)))).text;
}

describe('conversión de RTF', () => {
  it('lee título y autor de \\info y separa capítulos por títulos', () => {
    const document = parseRtf(fixture('carta-de-navegacion.rtf'), 'carta-de-navegacion.rtf');
    expect(document.title).toBe('Carta de navegación');
    expect(document.authors).toEqual(['Clara Bermúdez']);
    expect(document.chapters.map((chapter) => chapter.title)).toEqual([
      'Carta de navegación',
      'Capítulo primero',
      'Capítulo segundo',
    ]);
  });

  it('conserva negritas, cursivas y caracteres acentuados', () => {
    const document = parseRtf(fixture('carta-de-navegacion.rtf'), 'carta-de-navegacion.rtf');
    const all = document.chapters.map((chapter) => chapter.html).join('\n');
    expect(all).toContain('<strong>carta</strong>');
    expect(all).toContain('<em>el cajón del timón</em>');
    expect(all).toContain('El bergantín salió del puerto');
    expect(all).toContain('tres cajas de libros sin catalogar');
    expect(all).toContain('“mañana seguiremos”');
    expect(all).toContain('Capítulo segundo');
  });

  it('interpreta escapes RTF básicos: \\par, \\tab, \\uN y llaves', () => {
    const result = parseRtfText('{\\rtf1\\ansi Primera\\par Segunda\\tab con \\u241? y {\\b negrita}}');
    expect(result.paragraphs.map((paragraph) => paragraph.runs.map((run) => run.text).join(''))).toEqual([
      'Primera',
      'Segunda con ñ y negrita',
    ]);
    const bold = result.paragraphs[1].runs.find((run) => run.text.includes('negrita'));
    expect(bold?.bold).toBe(true);
  });

  it('escapa el texto que parece HTML', () => {
    const document = parseRtf('{\\rtf1\\ansi Texto con <script>alert(1)</script> y \\b negrita\\b0.}', 'x.rtf');
    const html = document.chapters[0].html;
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('<strong>negrita</strong>');
  });

  it('rechaza archivos que no empiezan por {\\rtf', () => {
    expect(() => parseRtf('Esto no es RTF', 'falso.rtf')).toThrowError(/no es un archivo RTF válido/);
  });
});
