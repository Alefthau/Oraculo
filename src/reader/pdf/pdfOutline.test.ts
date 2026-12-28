import { describe, expect, it } from 'vitest';
import { findActiveOutlineIndex, findOutlineIndexForPage, flattenOutline, type PdfOutlineEntry } from './pdfOutline';

describe('índice interno del PDF', () => {
  it('aplana el árbol con profundidad y resuelve destinos a páginas', async () => {
    const entries = await flattenOutline(
      [
        { title: 'Capítulo 1', dest: 'c1' },
        {
          title: '  Capítulo   2  ',
          bold: true,
          dest: [null, { num: 12 }],
          items: [
            { title: 'Sección 2.1', dest: 's21', italic: true },
            { title: 'Sección 2.2', dest: 'roto' },
          ],
        },
        { title: 'Sitio web', url: 'https://example.com/libro' },
        { title: 'Enlace raro', url: 'javascript:alert(1)' },
      ],
      async (dest) => {
        if (dest === 'c1') return 1;
        if (dest === 's21') return 9;
        if (dest === 'roto') throw new Error('destino inválido');
        if (Array.isArray(dest)) return 5;
        return null;
      },
    );

    expect(entries.map((e) => e.title)).toEqual([
      'Capítulo 1',
      'Capítulo 2',
      'Sección 2.1',
      'Sección 2.2',
      'Sitio web',
      'Enlace raro',
    ]);
    expect(entries.map((e) => e.page)).toEqual([1, 5, 9, null, null, null]);
    expect(entries.map((e) => e.depth)).toEqual([0, 0, 1, 1, 0, 0]);
    expect(entries[1].bold).toBe(true);
    expect(entries[2].italic).toBe(true);
    expect(entries[4].url).toBe('https://example.com/libro');
    expect(entries[5].url).toBeUndefined();
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  });

  it('promueve los hijos cuando una entrada no tiene título', async () => {
    const entries = await flattenOutline(
      [{ title: '   ', items: [{ title: 'Hijo visible', dest: 'a' }] }],
      () => 3,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe('Hijo visible');
    expect(entries[0].depth).toBe(0);
    expect(entries[0].page).toBe(3);
  });

  it('tolera índices ausentes o vacíos', async () => {
    expect(await flattenOutline(null, () => 1)).toEqual([]);
    expect(await flattenOutline(undefined, () => 1)).toEqual([]);
    expect(await flattenOutline([], () => 1)).toEqual([]);
  });

  it('encuentra la entrada activa según la página actual', async () => {
    const entries = await flattenOutline(
      [
        { title: 'Uno', dest: 'a' },
        { title: 'Cinco', dest: 'b' },
        { title: 'Nueve', dest: 'c' },
      ],
      (dest) => (dest === 'a' ? 1 : dest === 'b' ? 5 : 9),
    );
    expect(findActiveOutlineIndex(entries, 1)).toBe(0);
    expect(findActiveOutlineIndex(entries, 4)).toBe(0);
    expect(findActiveOutlineIndex(entries, 5)).toBe(1);
    expect(findActiveOutlineIndex(entries, 8)).toBe(1);
    expect(findActiveOutlineIndex(entries, 9)).toBe(2);
    expect(findActiveOutlineIndex(entries, 50)).toBe(2);
    expect(findActiveOutlineIndex(entries, 0)).toBe(-1);
  });

  it('localiza la primera entrada que apunta exactamente a una página', async () => {
    const entries: PdfOutlineEntry[] = [
      { id: 'a', title: 'Uno', page: 1, depth: 0 },
      { id: 'b', title: 'Dos', page: 4, depth: 0 },
      { id: 'c', title: 'Dos bis', page: 4, depth: 1 },
    ];
    expect(findOutlineIndexForPage(entries, 4)).toBe(1);
    expect(findOutlineIndexForPage(entries, 2)).toBe(-1);
  });
});
