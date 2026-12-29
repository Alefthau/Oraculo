import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDocx } from './docx';

function fixtureBuffer(name: string): ArrayBuffer {
  const buffer = readFileSync(resolve(process.cwd(), 'tests/fixtures', name));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

describe('conversión de DOCX', () => {
  it('lee metadatos y capítulos a partir de los estilos de título', async () => {
    const document = await parseDocx(fixtureBuffer('manual-de-riego.docx'), 'manual-de-riego.docx');
    expect(document.title).toBe('Manual de riego para huertos pequeños');
    expect(document.authors).toEqual(['Tomás Ibáñez']);
    expect(document.language).toBe('es');
    expect(document.description).toContain('Huertos y riego');
    expect(document.chapters.map((chapter) => chapter.title)).toEqual([
      'Manual de riego para huertos pequeños',
      'Antes de plantar',
      'Riego de verano',
      'Señales de exceso de agua',
    ]);
  });

  it('conserva negritas, cursivas, listas e imágenes incrustadas', async () => {
    const document = await parseDocx(fixtureBuffer('manual-de-riego.docx'), 'manual-de-riego.docx');
    const all = document.chapters.map((chapter) => chapter.html).join('\n');
    expect(all).toContain('<strong>al menos seis horas de sol</strong>');
    expect(all).toContain('<em>no se estanque</em>');
    expect(all).toContain('<strong><em>hasta dos litros al día</em></strong>');
    expect(all).toContain('<ul>');
    expect(all).toContain('<li>Revisa el drenaje de las macetas.</li>');
    expect(all).toContain('<ol>');
    expect(all).toContain('<li>Riega las raíces, no las hojas.</li>');
    expect(all).toContain('<h2 class="chapter-title">Señales de exceso de agua</h2>');
    expect(document.images).toHaveLength(1);
    expect(document.images?.[0].fileName).toBe('docx-1.png');
    expect(document.images?.[0].mimeType).toBe('image/png');
    expect(document.images?.[0].data.length).toBeGreaterThan(100);
    expect(all).toContain('<img src="images/docx-1.png"');
  });

  it('rechaza un ZIP que no es DOCX con un error recuperable', async () => {
    const buffer = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01, 0x02, 0x03]).buffer;
    await expect(parseDocx(buffer, 'roto.docx')).rejects.toMatchObject({ name: 'ImportError', code: 'corrupt' });
  });

  it('rechaza un archivo que ni siquiera es ZIP', async () => {
    const buffer = new TextEncoder().encode('no soy un docx').buffer;
    await expect(parseDocx(buffer, 'texto.docx')).rejects.toMatchObject({ name: 'ImportError', code: 'corrupt' });
  });
});
