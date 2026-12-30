import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, BookOpen, Globe, Layers, Sparkles } from 'lucide-react';
import type { Book, WorkSeries } from '@/models';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { BookCover } from '@/components/book/BookCover';
import { needsMetadata } from '@/components/metadata/MetadataBatchDialog';
import { useLibrary } from '@/library/LibraryContext';
import { getAuthorLine } from '@/library/selectors';
import { ROUTES } from '@/navigation/routes';
import { deriveSeriesLabel, formatPosition } from '@/services/metadata/series';
import { seriesGaps } from '@/services/metadata/seriesSelectors';
import { metadataQueue } from '@/services/metadata/queue';

interface SeriesEntry {
  link: WorkSeries;
  book?: Book;
}
type Row = { kind: 'entry'; entry: SeriesEntry } | { kind: 'gap'; position: number };

function positionText(link: WorkSeries): string {
  if (link.kind === 'omnibus') return 'Ómnibus';
  if (link.position == null) return 'Sin posición';
  if (link.position === 0 || link.position === 0.5) return 'Precuela';
  return `Libro ${formatPosition(link.position)}`;
}
function compareEntries(a: SeriesEntry, b: SeriesEntry): number {
  const pa = a.link.position;
  const pb = b.link.position;
  if (pa != null && pb != null && pa !== pb) return pa - pb;
  if (pa != null && pb == null) return -1;
  if (pa == null && pb != null) return 1;
  return (a.book?.title ?? '').localeCompare(b.book?.title ?? '', 'es');
}

/** Vista de una serie: sus libros en orden de posición, con los huecos visibles. */
export function SeriesScreen() {
  const { seriesId = '' } = useParams();
  const { status, error, books, authorsById, tagsById, series: seriesList, workSeries, reload } = useLibrary();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const lookup = useMemo(() => ({ authorsById, tagsById }), [authorsById, tagsById]);

  const series = useMemo(() => seriesList.find((item) => item.id === seriesId), [seriesList, seriesId]);
  const entries = useMemo<SeriesEntry[]>(() => {
    const links = workSeries.filter((link) => link.seriesId === seriesId);
    const seen = new Set<string>();
    const result: SeriesEntry[] = [];
    for (const link of links) {
      const book = books.find((item) => item.id === link.bookId || (Boolean(link.workId) && item.workId === link.workId));
      if (book && seen.has(book.id)) continue;
      if (book) seen.add(book.id);
      result.push({ link, book });
    }
    return result.sort(compareEntries);
  }, [workSeries, books, seriesId]);

  const total = useMemo(() => {
    const known = series?.totalBooks ?? entries.reduce<number | undefined>((max, entry) => {
      const value = entry.link.totalBooks;
      return value != null && (max == null || value > max) ? value : max;
    }, undefined);
    return known && known >= 2 ? known : undefined;
  }, [series, entries]);

  const gaps = useMemo(() => seriesGaps(entries.map((entry) => entry.link), total), [entries, total]);
  const rows = useMemo<Row[]>(() => {
    if (!total) return entries.map((entry) => ({ kind: 'entry', entry }));
    const extra = entries.filter((entry) => entry.link.kind === 'omnibus' || entry.link.position == null || entry.link.position < 1 || !Number.isInteger(entry.link.position));
    const inRange = new Map<number, SeriesEntry>();
    const beyond: SeriesEntry[] = [];
    for (const entry of entries) {
      const position = entry.link.position;
      if (entry.link.kind === 'omnibus' || position == null || position < 1 || !Number.isInteger(position)) continue;
      if (position <= total) inRange.set(position, entry);
      else beyond.push(entry);
    }
    const result: Row[] = extra.map((entry) => ({ kind: 'entry', entry }));
    for (let position = 1; position <= total; position += 1) {
      const entry = inRange.get(position);
      result.push(entry ? { kind: 'entry', entry } : { kind: 'gap', position });
    }
    for (const entry of beyond) result.push({ kind: 'entry', entry });
    return result;
  }, [entries, total]);

  const label = series
    ? deriveSeriesLabel({ position: null, total, isComplete: series.isComplete })
    : '';
  const libraryCount = entries.filter((entry) => entry.book).length;
  const missingMetadata = entries.filter((entry) => entry.book && !entry.book.isDemo && needsMetadata(entry.book)).map((entry) => entry.book!.id);

  const handleSearchSeries = async () => {
    if (missingMetadata.length === 0) {
      toast('Todos los libros de esta serie ya tienen metadatos o búsqueda hecha.');
      return;
    }
    setBusy(true);
    try {
      const created = await metadataQueue.enqueue(missingMetadata);
      toast(
        created.length > 0
          ? `Búsqueda iniciada para ${created.length} ${created.length === 1 ? 'libro' : 'libros'} de la serie.`
          : 'Los libros de la serie ya tienen una búsqueda en curso.',
        { tone: 'success' },
      );
    } catch {
      toast('No se pudo iniciar la búsqueda de la serie.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  if (status === 'loading') {
    return (
      <div aria-busy="true" aria-label="Cargando serie">
        <div className="skeleton-head">
          <Skeleton width={120} height={16} radius={6} />
          <Skeleton width={320} height={42} radius={10} />
          <Skeleton width={420} height={18} radius={8} />
        </div>
        <div className="series-view">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} height={112} radius={18} />
          ))}
        </div>
      </div>
    );
  }
  if (status === 'error') {
    return <ErrorState title="No se pudo abrir la serie" text={error ?? undefined} onRetry={() => void reload()} />;
  }
  if (!series) {
    return (
      <EmptyState
        icon={<Layers size={24} />}
        title="Serie no encontrada"
        text="Puede que se haya quitado de la biblioteca o que el enlace ya no sea válido."
        actions={
          <Link to={ROUTES.library} className="btn btn--secondary">
            <ArrowLeft size={16} aria-hidden="true" />
            <span className="btn__label">Volver a la biblioteca</span>
          </Link>
        }
      />
    );
  }

  const progressText =
    total != null
      ? `${libraryCount} de ${total} ${total === 1 ? 'libro' : 'libros'} en tu biblioteca`
      : `${libraryCount} ${libraryCount === 1 ? 'libro' : 'libros'} en tu biblioteca`;

  return (
    <div className="series-view-page" data-testid="series-view">
      <Link to={ROUTES.library} className="text-link series-view__back">
        <ArrowLeft size={15} aria-hidden="true" />
        Biblioteca
      </Link>

      <header className="page-head">
        <div className="page-head__text">
          <p className="page-head__eyebrow">Serie</p>
          <h1 className="page-head__title">{series.name}</h1>
          <p className="page-head__subtitle">
            {series.authorName ? `${series.authorName} · ` : ''}
            {progressText}
          </p>
          <div className="series-view__badges">
            <Badge tone={series.isComplete ? 'success' : 'brass'} icon={<Layers size={13} aria-hidden="true" />}>
              {label}
            </Badge>
            {gaps.length > 0 && (
              <Badge tone="warning">
                {gaps.length === 1 ? 'Falta 1 libro' : `Faltan ${gaps.length} libros`}
              </Badge>
            )}
          </div>
        </div>
        <div className="page-head__actions">
          <Button variant="primary" icon={<Globe size={16} />} loading={busy} onClick={() => void handleSearchSeries()} disabled={missingMetadata.length === 0}>
            Buscar metadatos de la serie
          </Button>
        </div>
      </header>

      <ol className="series-view" aria-label={`Libros de ${series.name}`}>
        {rows.map((row) =>
          row.kind === 'gap' ? (
            <li key={`gap-${row.position}`} className="series-gap" data-testid="series-gap">
              <span className="series-gap__mark" aria-hidden="true">
                <BookOpen size={18} />
              </span>
              <span className="series-gap__text">
                <strong>Te falta el {row.position}</strong>
                <span>Añádelo a tu biblioteca para completar la serie.</span>
              </span>
            </li>
          ) : (
            <SeriesRow key={row.entry.link.workId + row.entry.link.seriesId} entry={row.entry} lookup={lookup} />
          ),
        )}
      </ol>

      {entries.length === 0 && (
        <p className="series-view__empty">Todavía no hay libros de esta serie en tu biblioteca.</p>
      )}

      <p className="metadata-attribution">Datos: Open Library</p>
    </div>
  );
}

function SeriesRow({ entry, lookup }: { entry: SeriesEntry; lookup: Parameters<typeof getAuthorLine>[1] }) {
  const { link, book } = entry;
  if (!book) {
    return (
      <li className="series-entry series-entry--missing" data-testid="series-entry">
        <span className="series-entry__position">{positionText(link)}</span>
        <span className="series-entry__text">
          <span className="series-entry__title">Libro fuera de tu biblioteca</span>
        </span>
      </li>
    );
  }
  const authorLine = getAuthorLine(book, lookup);
  return (
    <li className="series-entry" data-testid="series-entry" data-position={link.position ?? ''}>
      <span className="series-entry__position">{positionText(link)}</span>
      <Link to={ROUTES.book(book.id)} className="series-entry__link">
        <span className="series-entry__cover">
          <BookCover book={book} authorLine={authorLine} />
        </span>
        <span className="series-entry__text">
          <span className="series-entry__title">{book.title}</span>
          <span className="series-entry__author">{authorLine}</span>
          {book.metadataStatus === 'matched' && (
            <span className="series-entry__flag">
              <Sparkles size={12} aria-hidden="true" /> Metadatos aplicados
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}
