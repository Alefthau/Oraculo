/**
 * Exportación de las notas y anotaciones de un libro a Markdown.
 * Funciones puras (salvo la descarga final con Blob), fáciles de probar.
 */
import {
  ANNOTATION_COLORS,
  ANNOTATION_TYPE_LABELS,
  type Annotation,
  type Book,
} from '@/models';
import { formatDate, formatShortDate } from '@/utils/format';
import { normalizeText } from '@/utils/text';
import {
  groupAnnotationsByPosition,
  isTextAnnotation,
  normalizeAnnotationColor,
  sortAnnotations,
} from './annotationQueries';

export interface AnnotationMarkdownOptions {
  /** Fecha que se muestra como «Exportado». */
  exportedAt?: Date;
  /** Línea de autoría ya formateada («Ana Pérez»). */
  authorLine?: string;
  /** Permite fijar el formato de fechas en pruebas. */
  formatLongDate?: (value: string | Date) => string;
  formatShortDate?: (value: string | Date) => string;
}

/** Convierte un texto en cita Markdown (`> …`) respetando sus saltos de línea. */
function toBlockquote(text: string): string {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((paragraph) =>
      paragraph
        .split('\n')
        .map((line) => `> ${line.trim()}`)
        .join('\n'),
    )
    .join('\n>\n');
}

function whereLabel(annotation: Annotation): string {
  const parts: string[] = [];
  if (annotation.chapter?.trim()) parts.push(annotation.chapter.trim());
  if (annotation.page != null) parts.push(`Página ${annotation.page}`);
  if (annotation.percentage != null && Number.isFinite(annotation.percentage)) {
    parts.push(`${Math.round(annotation.percentage)} %`);
  }
  return parts.join(' · ');
}

/** Construye el documento Markdown completo con todas las anotaciones del libro. */
export function buildAnnotationsMarkdown(
  book: Pick<Book, 'title' | 'subtitle'>,
  annotations: Annotation[],
  options: AnnotationMarkdownOptions = {},
): string {
  const {
    exportedAt = new Date(),
    authorLine,
    formatLongDate = formatDate,
    formatShortDate: formatShort = formatShortDate,
  } = options;
  // Los marcadores de lectura tienen su propio panel y no se exportan como notas.
  const ordered = sortAnnotations(annotations.filter(isTextAnnotation));
  const groups = groupAnnotationsByPosition(ordered);
  const lines: string[] = [];

  lines.push(`# Notas y anotaciones — ${book.title}`);
  lines.push('');
  if (book.subtitle?.trim()) {
    lines.push(`*${book.subtitle.trim()}*`);
    lines.push('');
  }
  if (authorLine?.trim()) {
    lines.push(`**Autor:** ${authorLine.trim()}`);
  }
  lines.push(`**Exportado:** ${formatLongDate(exportedAt)}`);
  lines.push(`**Anotaciones:** ${ordered.length}`);
  lines.push('');

  if (ordered.length === 0) {
    lines.push('Este libro todavía no tiene resaltados, subrayados ni notas.');
    lines.push('');
    return lines.join('\n');
  }

  for (const group of groups) {
    lines.push(`## ${group.label}`);
    lines.push('');
    for (const annotation of group.items) {
      const colorKey = normalizeAnnotationColor(annotation.color);
      const typeLabel = ANNOTATION_TYPE_LABELS[annotation.type];
      const colorLabel = ANNOTATION_COLORS[colorKey].label;
      lines.push(`### ${typeLabel} · ${colorLabel}`);
      lines.push('');
      if (annotation.quote?.trim()) {
        lines.push(toBlockquote(annotation.quote));
        lines.push('');
      }
      if (annotation.note?.trim()) {
        lines.push('**Nota:**');
        lines.push('');
        lines.push(annotation.note.trim());
        lines.push('');
      }
      const meta: string[] = [];
      const where = whereLabel(annotation);
      if (where) meta.push(where);
      meta.push(formatShort(annotation.createdAt));
      lines.push(`*${meta.join(' · ')}*`);
      lines.push('');
    }
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** Nombre de archivo seguro y legible: `notas-cuaderno-de-faros.md`. */
export function annotationsFileName(book: Pick<Book, 'title'>): string {
  const slug = normalizeText(book.title)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return `notas-${slug || 'libro'}.md`;
}

/** Descarga un texto como archivo en el navegador. */
export function downloadTextFile(filename: string, content: string, mimeType = 'text/markdown;charset=utf-8'): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
