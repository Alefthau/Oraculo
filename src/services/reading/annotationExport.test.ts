import { describe, expect, it } from 'vitest';
import type { Annotation } from '@/models';
import { annotationsFileName, buildAnnotationsMarkdown } from './annotationExport';

function make(partial: Partial<Annotation> & Pick<Annotation, 'id' | 'type'>): Annotation {
  return {
    bookId: 'book-1',
    locator: 'epubcfi(/6/2!/4/2)',
    createdAt: '2026-06-01T10:00:00.000Z',
    updatedAt: '2026-06-01T10:00:00.000Z',
    ...partial,
  };
}

const book = { title: 'Cuaderno de faros', subtitle: 'Relatos de la costa' };
const options = {
  exportedAt: new Date('2026-06-05T09:00:00.000Z'),
  authorLine: 'Marta Salas',
  formatLongDate: () => '5 de junio de 2026',
  formatShortDate: () => '1 jun 2026',
};

describe('exportación de anotaciones a Markdown', () => {
  it('incluye título, subtítulo, autoría, fecha y recuento', () => {
    const md = buildAnnotationsMarkdown(book, [], options);
    expect(md).toContain('# Notas y anotaciones — Cuaderno de faros');
    expect(md).toContain('*Relatos de la costa*');
    expect(md).toContain('**Autor:** Marta Salas');
    expect(md).toContain('**Exportado:** 5 de junio de 2026');
    expect(md).toContain('**Anotaciones:** 0');
    expect(md).toContain('Este libro todavía no tiene resaltados, subrayados ni notas.');
  });

  it('agrupa por capítulo o página y escribe cita, nota y fecha', () => {
    const md = buildAnnotationsMarkdown(
      book,
      [
        make({ id: 'a2', type: 'note', chapter: 'II. El mapa de corrientes', percentage: 34, quote: 'El mapa de corrientes', note: 'Comparar con el capítulo final', color: 'blue' }),
        make({ id: 'a1', type: 'highlight', chapter: 'I. La luz del norte', percentage: 12, quote: 'La costa amaneció cubierta\npor una niebla espesa', color: 'yellow' }),
        make({ id: 'a3', type: 'underline', page: 7, locator: 'page:7', chapter: 'Página 7 de 20', percentage: 35, quote: 'Figura 3', color: 'green' }),
      ],
      options,
    );
    const i1 = md.indexOf('## I. La luz del norte');
    const i2 = md.indexOf('## II. El mapa de corrientes');
    const i3 = md.indexOf('## Página 7');
    expect(i1).toBeGreaterThan(-1);
    expect(i2).toBeGreaterThan(i1);
    expect(i3).toBeGreaterThan(-1);
    expect(md).toContain('### Resaltado · Amarillo');
    expect(md).toContain('> La costa amaneció cubierta\n> por una niebla espesa');
    expect(md).toContain('### Nota · Azul');
    expect(md).toContain('**Nota:**');
    expect(md).toContain('Comparar con el capítulo final');
    expect(md).toContain('### Subrayado · Verde');
    expect(md).toContain('*Página 7 de 20 · Página 7 · 35 % · 1 jun 2026*');
    expect(md).toContain('*I. La luz del norte · 12 % · 1 jun 2026*');
    expect(md.endsWith('\n')).toBe(true);
  });

  it('separa párrafos de una cita larga en varias líneas de cita', () => {
    const md = buildAnnotationsMarkdown(
      book,
      [make({ id: 'a4', type: 'highlight', quote: 'Primer párrafo.\n\nSegundo párrafo.', color: 'yellow' })],
      options,
    );
    expect(md).toContain('> Primer párrafo.\n>\n> Segundo párrafo.');
  });

  it('no incluye marcadores de lectura', () => {
    const md = buildAnnotationsMarkdown(
      book,
      [make({ id: 'b1', type: 'bookmark', chapter: 'IV. El regreso', percentage: 80 })],
      options,
    );
    expect(md).toContain('**Anotaciones:** 0');
    expect(md).not.toContain('IV. El regreso');
  });

  it('genera un nombre de archivo seguro a partir del título', () => {
    expect(annotationsFileName({ title: 'Cuaderno de faros' })).toBe('notas-cuaderno-de-faros.md');
    expect(annotationsFileName({ title: '¿Árboles & raíces? (2.ª ed.)' })).toBe('notas-arboles-raices-2-ed.md');
    expect(annotationsFileName({ title: '   ' })).toBe('notas-libro.md');
    expect(annotationsFileName({ title: 'x'.repeat(120) })).toBe(`notas-${'x'.repeat(60)}.md`);
  });
});
