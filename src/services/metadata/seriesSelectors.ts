/**
 * Selectores puros de series para la interfaz: qué serie corresponde a un
 * libro y qué insignia se puede mostrar con datos fiables.
 */
import type { Book, Series, SeriesSummary, WorkSeries } from '@/models';
import { deriveSeriesLabel, formatPosition, seriesBadgeText } from './series';

/** Vínculo del libro con una serie: por `bookId` o por la obra (`workId`). */
export function linksForBook(book: Book, workSeries: WorkSeries[]): WorkSeries[] {
  return workSeries.filter((link) => link.bookId === book.id || (Boolean(book.workId) && link.workId === book.workId));
}
/** Vínculo principal del libro (preferentemente el de su serie asignada). */
export function linkForBook(book: Book, workSeries: WorkSeries[]): WorkSeries | undefined {
  const links = linksForBook(book, workSeries);
  if (links.length === 0) return undefined;
  return (
    links.find((link) => link.seriesId === book.seriesId) ??
    links.find((link) => link.isPrimary) ??
    links[0]
  );
}
/** Serie del libro con su etiqueta derivada («Libro 2 de 3», «Trilogía»…). */
export function seriesSummaryForBook(book: Book, seriesList: Series[], workSeries: WorkSeries[]): SeriesSummary | undefined {
  const link = linkForBook(book, workSeries);
  if (!link) return undefined;
  const series = seriesList.find((item) => item.id === link.seriesId);
  if (!series) return undefined;
  const label = deriveSeriesLabel({
    position: link.position,
    total: link.totalBooks ?? series.totalBooks,
    isComplete: link.isComplete ?? series.isComplete,
    isOmnibus: link.kind === 'omnibus',
  });
  return { series, link, label };
}
/**
 * Insignia de serie para la estantería: solo cuando el total es fiable
 * («Libro 2 de 3»), cuando la serie está terminada («Trilogía»…) o cuando es
 * un ómnibus. Si solo se conoce la posición, no se inventa el total.
 */
export function reliableSeriesBadge(series: Series | undefined, link: WorkSeries | undefined): string | undefined {
  if (!link) return undefined;
  if (link.kind === 'omnibus') return 'Ómnibus';
  const total = link.totalBooks ?? series?.totalBooks;
  const isComplete = link.isComplete ?? series?.isComplete;
  if (total && total >= 1) {
    if (total === 1) return 'Libro único';
    if (isComplete) return deriveSeriesLabel({ position: link.position, total, isComplete: true });
    if (link.position != null) return `Libro ${formatPosition(link.position)} de ${total}`;
    return `${total} publicados`;
  }
  return undefined;
}
/** Insignia de serie de un libro (o undefined si no tiene serie o no es fiable). */
export function bookSeriesBadge(book: Book, seriesList: Series[], workSeries: WorkSeries[]): string | undefined {
  const link = linkForBook(book, workSeries);
  if (!link) return undefined;
  return reliableSeriesBadge(seriesList.find((item) => item.id === link.seriesId), link);
}
/** Texto largo de la serie para la ficha: «Harry Potter · Libro 2 de 3». */
export function fullSeriesText(summary: SeriesSummary): string {
  return seriesBadgeText(summary.series, summary.link);
}
/** Huecos de una serie: posiciones enteras que faltan entre 1 y el total conocido. */
export function seriesGaps(links: WorkSeries[], total: number | undefined): number[] {
  if (!total || total < 2) return [];
  const present = new Set<number>();
  for (const link of links) {
    if (link.kind === 'omnibus' || link.position == null) continue;
    if (Number.isInteger(link.position) && link.position >= 1 && link.position <= total) present.add(link.position);
  }
  const gaps: number[] = [];
  for (let position = 1; position <= total; position += 1) {
    if (!present.has(position)) gaps.push(position);
  }
  return gaps;
}
