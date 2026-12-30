import { Link } from 'react-router-dom';
import { Layers } from 'lucide-react';
import type { Book } from '@/models';
import { useLibrary } from '@/library/LibraryContext';
import { bookSeriesBadge, linkForBook } from '@/services/metadata/seriesSelectors';
import { ROUTES } from '@/navigation/routes';
import { cn } from '@/utils/cn';

/**
 * Insignia de serie de un libro («Libro 2 de 3», «Trilogía», «Ómnibus»).
 * Solo aparece cuando el total es fiable o la serie está terminada; si no,
 * no se inventa nada. Enlaza a la vista de la serie.
 */
export function SeriesBadge({
  book,
  linkToSeries = true,
  className,
}: {
  book: Book;
  linkToSeries?: boolean;
  className?: string;
}) {
  const { series, workSeries } = useLibrary();
  const link = linkForBook(book, workSeries);
  if (!link) return null;
  const text = bookSeriesBadge(book, series, workSeries);
  if (!text) return null;
  const content = (
    <>
      <Layers size={12} aria-hidden="true" />
      <span>{text}</span>
    </>
  );
  if (!linkToSeries) {
    return (
      <span className={cn('series-badge', className)} data-testid="series-badge">
        {content}
      </span>
    );
  }
  return (
    <Link to={ROUTES.series(link.seriesId)} className={cn('series-badge series-badge--link', className)} data-testid="series-badge">
      {content}
    </Link>
  );
}
