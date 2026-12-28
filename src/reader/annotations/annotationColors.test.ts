import { describe, expect, it } from 'vitest';
import { ANNOTATION_COLOR_KEYS, ANNOTATION_COLORS } from '@/models';
import {
  ANNOTATION_SVG_PALETTES,
  PDF_ANNOTATION_COLORS,
  annotationMarkClass,
  annotationSvgStyles,
  annotationSwatch,
} from './annotationColors';

describe('colores de anotaciones', () => {
  it('genera una única clase por tipo y color', () => {
    expect(annotationMarkClass('highlight', 'yellow')).toBe('pliego-ann-hl-yellow');
    expect(annotationMarkClass('underline', 'green')).toBe('pliego-ann-ul-green');
    expect(annotationMarkClass('note', 'blue')).toBe('pliego-ann-note-blue');
    expect(annotationMarkClass('highlight', 'rosa')).toBe('pliego-ann-hl-yellow');
    expect(annotationMarkClass('note', undefined)).toBe('pliego-ann-note-yellow');
    for (const type of ['highlight', 'underline', 'note'] as const) {
      for (const color of ANNOTATION_COLOR_KEYS) {
        expect(annotationMarkClass(type, color)).toMatch(/^pliego-ann-(hl|ul|note)-(yellow|green|blue|pink)$/);
      }
    }
  });

  it('define una paleta completa para cada tema y color', () => {
    for (const theme of ['light', 'sepia', 'dark'] as const) {
      for (const color of ANNOTATION_COLOR_KEYS) {
        const palette = ANNOTATION_SVG_PALETTES[theme][color];
        expect(palette.fill).toMatch(/^#/);
        expect(palette.line).toMatch(/^#/);
        expect(palette.fillOpacity).toBeGreaterThan(0);
        expect(palette.fillOpacity).toBeLessThan(1);
        expect(['multiply', 'screen']).toContain(palette.blend);
      }
    }
    expect(ANNOTATION_SVG_PALETTES.light.yellow.blend).toBe('multiply');
    expect(ANNOTATION_SVG_PALETTES.dark.yellow.blend).toBe('screen');
  });

  it('aplica estilos de relleno al resaltado y de línea al subrayado', () => {
    const highlight = annotationSvgStyles('highlight', 'green', 'light');
    expect(highlight.fill).toBe(ANNOTATION_SVG_PALETTES.light.green.fill);
    expect(highlight['fill-opacity']).toBe(String(ANNOTATION_SVG_PALETTES.light.green.fillOpacity));
    expect(highlight['mix-blend-mode']).toBe('multiply');
    expect(highlight.stroke).toBeUndefined();

    const underline = annotationSvgStyles('underline', 'blue', 'dark');
    expect(underline.stroke).toBe(ANNOTATION_SVG_PALETTES.dark.blue.line);
    expect(underline['mix-blend-mode']).toBe('screen');
    expect(underline.fill).toBeUndefined();

    const note = annotationSvgStyles('note', 'pink', 'sepia');
    expect(note.fill).toBe(ANNOTATION_SVG_PALETTES.sepia.pink.fill);
    expect(note['stroke-dasharray']).toBe('4 3');
    expect(Number(note['fill-opacity'])).toBeLessThan(ANNOTATION_SVG_PALETTES.sepia.pink.fillOpacity);
  });

  it('usa la paleta clara de PDF y el mismo color de muestra en cualquier tema', () => {
    expect(PDF_ANNOTATION_COLORS.yellow.fill).toContain('rgba(242, 201, 76');
    expect(PDF_ANNOTATION_COLORS.pink.line).toBe('#b84d7c');
    for (const color of ANNOTATION_COLOR_KEYS) {
      expect(annotationSwatch(color)).toBe(ANNOTATION_COLORS[color].hex);
    }
    expect(annotationSwatch('desconocido')).toBe(ANNOTATION_COLORS.yellow.hex);
  });
});
