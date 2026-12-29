import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeTextBuffer } from './textDecode';
import { MAX_PART_CHARS, isChapterHeading, parsePlainText, plainTextToDocument } from './chapters';

function fixtureText(name: string): string {
  return decodeTextBuffer(new Uint8Array(readFileSync(resolve(process.cwd(), 'tests/fixtures', name)))).text;
}

describe('capítulos de TXT', () => {
  it('reconoce encabezados habituales y rechaza frases normales', () => {
    expect(isChapterHeading('Capítulo I')).toBe(true);
    expect(isChapterHeading('CAPÍTULO 12. La tormenta')).toBe(true);
    expect(isChapterHeading('Parte II')).toBe(true);
    expect(isChapterHeading('Chapter 4')).toBe(true);
    expect(isChapterHeading('III')).toBe(true);
    expect(isChapterHeading('LA CASA DE LOS ESPEJOS')).toBe(true);
    expect(isChapterHeading('Caminaba despacio por el muelle.')).toBe(false);
    expect(isChapterHeading('Capítulo de aquella noche')).toBe(false);
  });

  it('lee título, autor y tres capítulos del fixture UTF-8', () => {
    const result = parsePlainText(fixtureText('cartas-del-faro.txt'), 'cartas-del-faro.txt');
    expect(result.title).toBe('Cartas del faro');
    expect(result.author).toBe('Elena Marín');
    expect(result.chapters.map((chapter) => chapter.title)).toEqual(['Capítulo I', 'Capítulo II', 'Capítulo III']);
    expect(result.chapters[0].paragraphs[0]).toContain('La torre llevaba cuarenta años apagada');
    expect(result.wordCount).toBeGreaterThan(100);
  });

  it('lee el fixture UTF-16 y usa el título explícito', () => {
    const result = parsePlainText(fixtureText('carta-utf16.txt'), 'carta-utf16.txt');
    expect(result.title).toBe('Bitácora de marea');
    expect(result.author).toBeUndefined();
    expect(result.chapters.map((chapter) => chapter.title)).toEqual(['Capítulo primero', 'Capítulo segundo']);
  });

  it('sin capítulos reconocibles usa el título implícito y un único bloque', () => {
    const result = parsePlainText(fixtureText('notas-de-taller.txt'), 'notas-de-taller.txt');
    expect(result.title).toBe('Notas de taller');
    expect(result.chapters).toHaveLength(1);
    expect(result.chapters[0].title).toBe('Notas de taller');
    expect(result.chapters[0].paragraphs.join(' ')).toContain('¿Por qué no probamos con el depósito de lluvia?');
  });

  it('reparte en partes de longitud razonable un texto largo sin encabezados', () => {
    const paragraph = 'El agua bajaba por la acequia despacio, como si conociera el camino. '.repeat(8).trim();
    const paragraphs: string[] = [];
    for (let index = 0; index < 200; index += 1) paragraphs.push(`${paragraph} Párrafo ${index + 1}.`);
    const raw = paragraphs.join('\n\n');
    expect(raw.length).toBeGreaterThan(MAX_PART_CHARS * 2);
    const result = parsePlainText(raw, 'texto-largo.txt');
    expect(result.chapters.length).toBeGreaterThanOrEqual(3);
    expect(result.chapters[0].title).toBe('Parte 1');
    expect(result.chapters[1].title).toBe('Parte 2');
    for (const chapter of result.chapters) {
      expect(chapter.paragraphs.join('').length).toBeLessThanOrEqual(MAX_PART_CHARS + 200);
      expect(chapter.paragraphs.every((text) => text.trim().length > 0)).toBe(true);
    }
    expect(result.chapters.map((chapter) => chapter.paragraphs.length).reduce((a, b) => a + b, 0)).toBe(200);
  });

  it('convierte el resultado en documento para el EPUB interno', () => {
    const result = parsePlainText(fixtureText('cartas-del-faro.txt'), 'cartas-del-faro.txt');
    const document = plainTextToDocument(result, 'cartas-del-faro.txt');
    expect(document.title).toBe('Cartas del faro');
    expect(document.authors).toEqual(['Elena Marín']);
    expect(document.chapters).toHaveLength(3);
    expect(document.chapters[0].html).toContain('<p>La torre llevaba cuarenta años apagada');
    expect(document.chapters[0].html).not.toContain('<script');
  });

  it('escapa el texto que parece HTML', () => {
    const result = parsePlainText('Un párrafo con <script>alert(1)</script> dentro.', 'x.txt');
    const document = plainTextToDocument(result, 'x.txt');
    expect(document.chapters[0].html).toContain('&lt;script&gt;');
    expect(document.chapters[0].html).not.toContain('<script>');
  });
});
