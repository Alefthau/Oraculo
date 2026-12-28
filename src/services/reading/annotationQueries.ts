/**
 * Consultas puras sobre anotaciones: filtros, orden y agrupación por capítulo
 * (EPUB) o página (PDF). No tocan IndexedDB ni el DOM, así que se pueden probar
 * de forma aislada y reutilizar en el panel, la ficha y la exportación.
 */
import {
  ANNOTATION_COLORS,
  DEFAULT_ANNOTATION_COLOR,
  TEXT_ANNOTATION_TYPES,
  isAnnotationColor,
  type Annotation,
  type AnnotationColorKey,
  type TextAnnotationType,
} from '@/models';
import { normalizeText } from '@/utils/text';

export type AnnotationTypeFilter = 'all' | TextAnnotationType;
export type AnnotationColorFilter = 'all' | AnnotationColorKey;

export interface AnnotationFilters {
  type?: AnnotationTypeFilter;
  color?: AnnotationColorFilter;
  /** Texto libre: busca en la cita, la nota y el capítulo. */
  query?: string;
}

export interface AnnotationGroup {
  key: string;
  label: string;
  items: Annotation[];
}

/** Indica si la anotación se pinta sobre el texto (no es un marcador). */
export function isTextAnnotation(annotation: Annotation): annotation is Annotation & { type: TextAnnotationType } {
  return (TEXT_ANNOTATION_TYPES as readonly string[]).includes(annotation.type);
}

/** Devuelve una clave de color válida; si falta o no se reconoce, usa el amarillo. */
export function normalizeAnnotationColor(color?: string): AnnotationColorKey {
  return isAnnotationColor(color) ? color : DEFAULT_ANNOTATION_COLOR;
}

export function annotationColorLabel(color?: string): string {
  return ANNOTATION_COLORS[normalizeAnnotationColor(color)].label;
}

/** Solo las anotaciones de texto del libro indicado. */
export function bookTextAnnotations(
  annotations: Annotation[],
  bookId: string,
): Array<Annotation & { type: TextAnnotationType }> {
  return annotations.filter((annotation): annotation is Annotation & { type: TextAnnotationType } =>
    annotation.bookId === bookId && isTextAnnotation(annotation),
  );
}

/** Aplica los filtros del panel: tipo, color y búsqueda interna. */
export function filterAnnotations(annotations: Annotation[], filters: AnnotationFilters = {}): Annotation[] {
  const { type = 'all', color = 'all', query = '' } = filters;
  const needle = normalizeText(query.trim());
  return annotations.filter((annotation) => {
    if (!isTextAnnotation(annotation)) return false;
    if (type !== 'all' && annotation.type !== type) return false;
    if (color !== 'all' && normalizeAnnotationColor(annotation.color) !== color) return false;
    if (!needle) return true;
    const haystack = normalizeText(
      [annotation.quote ?? '', annotation.note ?? '', annotation.chapter ?? ''].join(' '),
    );
    return haystack.includes(needle);
  });
}

/** Ordena por posición en el libro (capítulo/página y porcentaje) y, si empatan, por fecha. */
export function sortAnnotations(annotations: Annotation[]): Annotation[] {
  return [...annotations].sort((a, b) => {
    const pageA = a.page ?? Number.MAX_SAFE_INTEGER;
    const pageB = b.page ?? Number.MAX_SAFE_INTEGER;
    if (pageA !== pageB) return pageA - pageB;
    const pctA = a.percentage ?? Number.MAX_SAFE_INTEGER;
    const pctB = b.percentage ?? Number.MAX_SAFE_INTEGER;
    if (pctA !== pctB) return pctA - pctB;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/**
 * Agrupa por capítulo (EPUB) o por página (PDF), conservando el orden de
 * lectura. Las anotaciones sin capítulo/página van al grupo final «Sin ubicar».
 */
export function groupAnnotationsByPosition(annotations: Annotation[]): AnnotationGroup[] {
  const groups = new Map<string, AnnotationGroup>();
  let unknown: AnnotationGroup | null = null;
  for (const annotation of sortAnnotations(annotations)) {
    let key: string;
    let label: string;
    if (annotation.page != null && annotation.page > 0) {
      key = `page:${annotation.page}`;
      label = `Página ${annotation.page}`;
    } else if (annotation.chapter?.trim()) {
      key = `chapter:${annotation.chapter.trim()}`;
      label = annotation.chapter.trim();
    } else {
      key = 'unknown';
      label = 'Sin ubicar';
    }
    if (key === 'unknown') {
      if (unknown) unknown.items.push(annotation);
      else unknown = { key, label, items: [annotation] };
      continue;
    }
    const existing = groups.get(key);
    if (existing) existing.items.push(annotation);
    else groups.set(key, { key, label, items: [annotation] });
  }
  return unknown ? [...groups.values(), unknown] : [...groups.values()];
}

/** Recorta la cita o la nota para usarla en etiquetas accesibles y títulos. */
export function annotationSnippet(annotation: Annotation, maxLength = 60): string {
  const base = annotation.quote?.trim() || annotation.note?.trim() || '';
  if (!base) return ANNOTATION_COLORS[normalizeAnnotationColor(annotation.color)].label;
  const clean = base.replace(/\s+/g, ' ');
  return clean.length > maxLength ? `${clean.slice(0, maxLength - 1).trimEnd()}…` : clean;
}
