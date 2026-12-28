/**
 * Paleta de anotaciones por tema de lectura.
 *
 * En EPUB.js los resaltados y subrayados son marcas SVG que se pintan en el
 * documento padre (encima del iframe). El color de relleno se pasa como
 * atributo al grupo `<g>`, pero la línea del subrayado lleva un `stroke`
 * propio que hay que teñir por CSS: para eso cada marca recibe una única clase
 * `pliego-ann-<tipo>-<color>` (marks-pane añade la clase con `classList.add`).
 *
 * En PDF los rectángulos se pintan como capas HTML sobre la página blanca, así
 * que usan siempre la paleta clara.
 */
import {
  ANNOTATION_COLORS,
  type AnnotationColorKey,
  type TextAnnotationType,
  type ThemeName,
} from '@/models';
import { normalizeAnnotationColor } from '@/services/reading/annotationQueries';

export interface AnnotationSvgPalette {
  /** Relleno de resaltados y notas. */
  fill: string;
  /** Color de la línea de subrayado y del borde de las notas. */
  line: string;
  /** Opacidad del relleno (0–1). */
  fillOpacity: number;
  /** Opacidad de la línea de subrayado (0–1). */
  lineOpacity: number;
  /** Modo de fusión para que el color se integre con el papel. */
  blend: 'multiply' | 'screen';
}

export const ANNOTATION_SVG_PALETTES: Record<ThemeName, Record<AnnotationColorKey, AnnotationSvgPalette>> = {
  light: {
    yellow: { fill: '#f2c94c', line: '#c08a12', fillOpacity: 0.42, lineOpacity: 0.95, blend: 'multiply' },
    green: { fill: '#8fce8f', line: '#3f8a4a', fillOpacity: 0.4, lineOpacity: 0.95, blend: 'multiply' },
    blue: { fill: '#8fc4ee', line: '#2f6fa8', fillOpacity: 0.4, lineOpacity: 0.95, blend: 'multiply' },
    pink: { fill: '#f4a6c2', line: '#b84d7c', fillOpacity: 0.38, lineOpacity: 0.95, blend: 'multiply' },
  },
  sepia: {
    yellow: { fill: '#e9b949', line: '#a06c0c', fillOpacity: 0.4, lineOpacity: 0.95, blend: 'multiply' },
    green: { fill: '#9bbf7a', line: '#4c7134', fillOpacity: 0.38, lineOpacity: 0.95, blend: 'multiply' },
    blue: { fill: '#8bb6d6', line: '#356388', fillOpacity: 0.38, lineOpacity: 0.95, blend: 'multiply' },
    pink: { fill: '#e8a0b4', line: '#a24a65', fillOpacity: 0.36, lineOpacity: 0.95, blend: 'multiply' },
  },
  dark: {
    yellow: { fill: '#e8c05a', line: '#f0cf72', fillOpacity: 0.34, lineOpacity: 0.95, blend: 'screen' },
    green: { fill: '#8fd08a', line: '#a4e09e', fillOpacity: 0.3, lineOpacity: 0.95, blend: 'screen' },
    blue: { fill: '#84b9ea', line: '#9ccbf5', fillOpacity: 0.32, lineOpacity: 0.95, blend: 'screen' },
    pink: { fill: '#e59bb8', line: '#f0aec8', fillOpacity: 0.3, lineOpacity: 0.95, blend: 'screen' },
  },
};

/** Colores para pintar anotaciones PDF (la página siempre es blanca). */
export const PDF_ANNOTATION_COLORS: Record<AnnotationColorKey, { fill: string; line: string }> = {
  yellow: { fill: 'rgba(242, 201, 76, 0.46)', line: '#c08a12' },
  green: { fill: 'rgba(143, 206, 143, 0.46)', line: '#3f8a4a' },
  blue: { fill: 'rgba(143, 196, 238, 0.46)', line: '#2f6fa8' },
  pink: { fill: 'rgba(244, 166, 194, 0.44)', line: '#b84d7c' },
};

/** Clase única (un solo token, como exige `classList.add` de marks-pane). */
export function annotationMarkClass(type: TextAnnotationType, color?: string): string {
  const key = normalizeAnnotationColor(color);
  const prefix = type === 'underline' ? 'ul' : type === 'note' ? 'note' : 'hl';
  return `pliego-ann-${prefix}-${key}`;
}

/** Atributos SVG que se aplican al grupo de la marca. */
export function annotationSvgStyles(
  type: TextAnnotationType,
  color: string | undefined,
  theme: ThemeName,
): Record<string, string> {
  const key = normalizeAnnotationColor(color);
  const palette = ANNOTATION_SVG_PALETTES[theme][key];
  if (type === 'underline') {
    return {
      stroke: palette.line,
      'stroke-opacity': String(palette.lineOpacity),
      'mix-blend-mode': palette.blend,
    };
  }
  if (type === 'note') {
    return {
      fill: palette.fill,
      'fill-opacity': String(Math.max(0.16, palette.fillOpacity - 0.14)),
      stroke: palette.line,
      'stroke-width': '1.2',
      'stroke-opacity': '0.9',
      'stroke-dasharray': '4 3',
      'mix-blend-mode': palette.blend,
    };
  }
  return {
    fill: palette.fill,
    'fill-opacity': String(palette.fillOpacity),
    'mix-blend-mode': palette.blend,
  };
}

/** Color de muestra para la interfaz (siempre el mismo en cualquier tema). */
export function annotationSwatch(color?: string): string {
  return ANNOTATION_COLORS[normalizeAnnotationColor(color)].hex;
}
