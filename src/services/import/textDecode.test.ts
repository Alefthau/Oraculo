import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeTextBuffer, detectTextEncoding, normalizeTextNewlines } from './textDecode';

function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(process.cwd(), 'tests/fixtures', name)));
}

describe('detección de codificación de texto', () => {
  it('reconoce el BOM de UTF-8', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x48, 0x6f, 0x6c, 0x61]);
    expect(detectTextEncoding(bytes)).toEqual({ encoding: 'utf-8', bomLength: 3, hadBom: true });
    const decoded = decodeTextBuffer(bytes);
    expect(decoded.text).toBe('Hola');
    expect(decoded.hadBom).toBe(true);
  });

  it('reconoce UTF-16 LE y BE con BOM', () => {
    const text = 'El faro de hierro';
    const le: number[] = [0xff, 0xfe];
    const be: number[] = [0xfe, 0xff];
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      le.push(code & 0xff, code >> 8);
      be.push(code >> 8, code & 0xff);
    }
    const leBytes = new Uint8Array(le);
    const beBytes = new Uint8Array(be);
    expect(detectTextEncoding(leBytes)).toEqual({ encoding: 'utf-16le', bomLength: 2, hadBom: true });
    expect(detectTextEncoding(beBytes)).toEqual({ encoding: 'utf-16be', bomLength: 2, hadBom: true });
    expect(decodeTextBuffer(leBytes).text).toBe(text);
    expect(decodeTextBuffer(beBytes).text).toBe(text);
  });

  it('detecta UTF-16 LE sin BOM por los bytes nulos', () => {
    const text = 'Carta de navegación sin marca';
    const bytes = new Uint8Array(text.length * 2);
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      bytes[index * 2] = code & 0xff;
      bytes[index * 2 + 1] = code >> 8;
    }
    const detected = detectTextEncoding(bytes);
    expect(detected.encoding).toBe('utf-16le');
    expect(detected.hadBom).toBe(false);
    expect(decodeTextBuffer(bytes).text).toBe(text);
  });

  it('usa Windows-1252 cuando el archivo no es UTF-8 válido', () => {
    const decoded = decodeTextBuffer(fixture('notas-de-taller.txt'));
    expect(decoded.encoding).toBe('windows-1252');
    expect(decoded.text).toContain('Don Óscar');
    expect(decoded.text).toContain('¿Por qué no probamos');
    expect(decoded.text).toContain('«una lección de humildad»');
  });

  it('lee los TXT UTF-8 y UTF-16 de los fixtures', () => {
    const utf8 = decodeTextBuffer(fixture('cartas-del-faro.txt'));
    expect(utf8.encoding).toBe('utf-8');
    expect(utf8.text).toContain('Título: Cartas del faro');
    expect(utf8.text).toContain('Capítulo III');

    const utf16 = decodeTextBuffer(fixture('carta-utf16.txt'));
    expect(utf16.encoding).toBe('utf-16le');
    expect(utf16.hadBom).toBe(true);
    expect(utf16.text).toContain('Bitácora de marea');
  });

  it('normaliza saltos de línea y quita el BOM y los nulos', () => {
    expect(normalizeTextNewlines('\uFEFFuna\r\ndos\rtres\u0000')).toBe('una\ndos\ntres');
  });
});
