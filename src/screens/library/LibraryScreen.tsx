import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BookPlus, Cloud, Globe, LayoutGrid, List, Plus, Search, Share2, Sparkles, X } from 'lucide-react';
import { Badge, Chip } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Select, SegmentedControl } from '@/components/ui/Controls';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { BookCard, BookGrid, BookRow, ContinueCard, CoverStack } from '@/components/book/BookCard';
import { EmptyShelf } from '@/components/book/EmptyShelf';
import { AddBooksDialog } from '@/components/feedback/AddBooksDialog';
import { ActiveMetadataBanner, MetadataBatchDialog, needsMetadata } from '@/components/metadata/MetadataBatchDialog';
import { ActiveTranslationsBanner } from '@/components/translation/TranslationJobsPanel';
import { PageHeader, SectionHeader } from '@/components/layout/PageHeader';
import { HomeHero } from '@/components/home/HomeHero';
import { useLibrary } from '@/library/LibraryContext';
import {
  filterBooks,
  filterBooksByRating,
  getContinueReading,
  getFavorites,
  getLibraryStats,
  getRecentlyAdded,
  sortBooks,
} from '@/library/selectors';
import {
  LIBRARY_FILTERS,
  LIBRARY_FILTER_LABELS,
  LIBRARY_RATING_FILTERS,
  LIBRARY_RATING_FILTER_LABELS,
  LIBRARY_SORT_LABELS,
  LIBRARY_SORTS,
  type LibraryFilter,
  type LibraryRatingFilter,
  type LibrarySort,
  type LibraryView,
} from '@/models';
import { isComicFormat, type Book } from '@/models/book';
import { ROUTES } from '@/navigation/routes';
import { deriveSeriesLabel } from '@/services/metadata/series';
import { filterBooksByTag, sortTags, tagUsageCounts } from '@/services/library/tags';
import { usePreferences } from '@/settings/PreferencesContext';
import { copy } from '@/translations';

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
/** Filtro por formato de la biblioteca; los cómics agrupan CBZ y CBR. */
type FormatFilter = 'all' | 'epub' | 'pdf' | 'txt' | 'markdown' | 'fb2' | 'comic' | 'docx' | 'rtf';
const FORMAT_FILTER_OPTIONS: Array<{ value: FormatFilter; label: string }> = [
  { value: 'all', label: 'Todos los formatos' },
  { value: 'epub', label: 'EPUB' },
  { value: 'pdf', label: 'PDF' },
  { value: 'txt', label: 'TXT' },
  { value: 'markdown', label: 'Markdown' },
  { value: 'fb2', label: 'FB2' },
  { value: 'comic', label: 'Cómics (CBZ/CBR)' },
  { value: 'docx', label: 'DOCX' },
  { value: 'rtf', label: 'RTF' },
];
function matchesFormatFilter(book: Book, format: FormatFilter): boolean {
  if (format === 'all') return true;
  if (format === 'comic') return isComicFormat(book.format);
  return book.format === format;
}

function LibrarySkeleton() {
  return (
    <div className="library-skeleton" aria-busy="true" aria-label="Cargando biblioteca">
      <div className="library-skeleton__head">
        <Skeleton width={220} height={44} radius={12} />
        <Skeleton width={320} height={18} radius={8} />
      </div>
      <div className="library-skeleton__row">
        {Array.from({ length: 4 }).map((_, index) => (
          <Skeleton key={index} width={318} height={148} radius={20} className="library-skeleton__continue" />
        ))}
      </div>
      <div className="library-skeleton__grid">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="library-skeleton__card">
            <Skeleton height={0} radius={10} className="library-skeleton__cover" />
            <Skeleton width="85%" height={15} radius={6} />
            <Skeleton width="55%" height={13} radius={6} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function LibraryScreen() {
  const library = useLibrary();
  const { status, error, books, collections, authorsById, tagsById, tags, progressByBookId, ratingsByBookId, reload, loadDemo, removeDemo } = library;
  const { series, workSeries } = library;
  const { preferences, updatePreferences } = usePreferences();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('all');
  const [addOpen, setAddOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [ratingFilter, setRatingFilter] = useState<LibraryRatingFilter>('all');
  const [busyDemo, setBusyDemo] = useState(false);

  const lookup = useMemo(() => ({ authorsById, tagsById }), [authorsById, tagsById]);
  const stats = useMemo(() => getLibraryStats(books, progressByBookId, collections), [books, progressByBookId, collections]);
  const continueReading = useMemo(() => getContinueReading(books, progressByBookId), [books, progressByBookId]);
  const recentlyAdded = useMemo(() => getRecentlyAdded(books, 8), [books]);
  const favorites = useMemo(() => getFavorites(books), [books]);
  const sorted = useMemo(
    () => sortBooks(books, preferences.librarySort, lookup, progressByBookId, ratingsByBookId),
    [books, preferences.librarySort, lookup, progressByBookId, ratingsByBookId],
  );
  const filterCounts = useMemo(() => {
    const counts: Record<LibraryFilter, number> = { all: 0, reading: 0, unread: 0, finished: 0, favorites: 0 };
    for (const key of LIBRARY_FILTERS) counts[key] = filterBooks(books, key, progressByBookId).length;
    return counts;
  }, [books, progressByBookId]);
  const tagOptions = useMemo(() => {
    const counts = tagUsageCounts(books);
    const options = sortTags(tags)
      .filter((tag) => (counts[tag.id] ?? 0) > 0)
      .map((tag) => ({ value: tag.id, label: `${tag.name} (${counts[tag.id]})` }));
    return [{ value: 'all', label: 'Todas las etiquetas' }, ...options];
  }, [tags, books]);
  const visibleBooks = useMemo(() => {
    const base = filterBooks(sorted, filter, progressByBookId)
      .filter((book) => matchesFormatFilter(book, formatFilter))
      .filter((book) => !onlyMissing || needsMetadata(book));
    const byRating = filterBooksByRating(base, ratingFilter, ratingsByBookId);
    return filterBooksByTag(byRating, tagFilter === 'all' ? null : tagFilter);
  }, [sorted, filter, progressByBookId, formatFilter, onlyMissing, ratingFilter, ratingsByBookId, tagFilter]);
  const missingCount = useMemo(() => books.filter(needsMetadata).length, [books]);
  const seriesCards = useMemo(() => {
    const cards: Array<{ id: string; name: string; authorName?: string; label: string; countText: string; books: Book[] }> = [];
    for (const item of series) {
      const links = workSeries.filter((link) => link.seriesId === item.id);
      if (links.length === 0) continue;
      const inSeries: Book[] = [];
      for (const link of links) {
        const book = books.find((candidate) => candidate.id === link.bookId || (Boolean(link.workId) && candidate.workId === link.workId));
        if (book && !inSeries.some((existing) => existing.id === book.id)) inSeries.push(book);
      }
      if (inSeries.length === 0) continue;
      const total = item.totalBooks ?? links.reduce<number | undefined>((max, link) => (link.totalBooks != null && (max == null || link.totalBooks > max) ? link.totalBooks : max), undefined);
      cards.push({
        id: item.id,
        name: item.name,
        authorName: item.authorName,
        label: deriveSeriesLabel({ position: null, total: total && total >= 2 ? total : undefined, isComplete: item.isComplete }),
        countText: total && total >= 2 ? `${inSeries.length} de ${total} libros` : plural(inSeries.length, 'libro', 'libros'),
        books: inSeries,
      });
    }
    return cards.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [series, workSeries, books]);

  const handleLoadDemo = async () => {
    setBusyDemo(true);
    try {
      await loadDemo();
      toast('Biblioteca de demostración cargada.', { tone: 'success' });
    } catch {
      toast('No se pudieron cargar los datos de demostración.', { tone: 'error' });
    } finally {
      setBusyDemo(false);
    }
  };

  const handleRemoveDemo = async () => {
    try {
      await removeDemo();
      toast('Datos de demostración retirados.', { tone: 'success' });
    } catch {
      toast('No se pudieron retirar los datos de demostración.', { tone: 'error' });
    }
  };

  if (status === 'loading') return <LibrarySkeleton />;

  if (status === 'error') {
    return (
      <ErrorState
        title="No se pudo abrir tu biblioteca"
        text={error ?? undefined}
        onRetry={() => void reload()}
      />
    );
  }

  // ---------- Biblioteca vacía ----------
  if (books.length === 0) {
    return (
      <>
        <PageHeader eyebrow={copy.meta.tagline} title={copy.library.title} subtitle="Todavía no hay libros en este dispositivo." />
        <HomeHero />
        <section className="library-empty" aria-labelledby="empty-title">
          <EmptyShelf className="library-empty__art" />
          <div className="library-empty__copy">
            <h2 id="empty-title" className="library-empty__title">
              {copy.library.emptyTitle}
            </h2>
            <p className="library-empty__text">{copy.library.emptyText}</p>
            <div className="library-empty__actions">
              <Button variant="primary" size="lg" icon={<Plus size={18} />} onClick={() => setAddOpen(true)}>
                Añadir libros
              </Button>
              <Button variant="secondary" size="lg" icon={<Sparkles size={17} />} onClick={() => void handleLoadDemo()} loading={busyDemo}>
                Cargar datos de demostración
              </Button>
              <Link to={ROUTES.sources} className="btn btn--ghost btn--lg">
                <Cloud size={18} aria-hidden="true" />
                <span className="btn__label">Explorar fuentes</span>
              </Link>
            </div>
            <p className="library-empty__hint">
              Los datos de demostración son obras de dominio público, se marcan como «Demo» y puedes retirarlos cuando quieras.
            </p>
          </div>
        </section>
        <AddBooksDialog open={addOpen} onClose={() => setAddOpen(false)} />
      </>
    );
  }

  // ---------- Biblioteca con libros ----------
  const subtitleParts = [
    plural(stats.total, 'libro', 'libros'),
    stats.reading > 0 ? `${stats.reading} en curso` : null,
    stats.finished > 0 ? `${stats.finished} ${stats.finished === 1 ? 'terminado' : 'terminados'}` : null,
  ].filter(Boolean);

  const viewOptions = [
    { value: 'grid' as LibraryView, label: 'Cuadrícula', icon: <LayoutGrid size={16} aria-hidden="true" />, iconOnly: true },
    { value: 'list' as LibraryView, label: 'Lista', icon: <List size={16} aria-hidden="true" />, iconOnly: true },
  ];

  return (
    <div className="library">
      <PageHeader
        eyebrow={copy.meta.tagline}
        title={copy.library.title}
        subtitle={subtitleParts.join(' · ')}
        actions={
          <>
            <Button variant="secondary" icon={<Globe size={17} />} onClick={() => setBatchOpen(true)}>
              Metadatos en lote
            </Button>
            <Button variant="secondary" icon={<Search size={17} />} onClick={() => navigate(ROUTES.search)}>
              Buscar
            </Button>
            <Button variant="secondary" icon={<Share2 size={17} />} onClick={() => navigate(ROUTES.sharedLibrary)}>
              Compartir biblioteca
            </Button>
          </>
        }
      />

      <HomeHero />

      <ActiveTranslationsBanner />
      <ActiveMetadataBanner onOpen={() => setBatchOpen(true)} />

      {stats.demo > 0 && (
        <div className="demo-banner" role="status">
          <span className="demo-banner__icon" aria-hidden="true">
            <Sparkles size={17} />
          </span>
          <p className="demo-banner__text">
            <strong>Datos de demostración.</strong> {plural(stats.demo, 'libro', 'libros')} de dominio público para probar la
            interfaz. No son tus libros.
          </p>
          <Button variant="ghost" size="sm" icon={<X size={15} />} onClick={() => void handleRemoveDemo()}>
            Quitar
          </Button>
        </div>
      )}

      {continueReading.length > 0 && (
        <section className="shelf-section" aria-labelledby="continue-title">
          <SectionHeader title={copy.library.continueReading} count={continueReading.length} id="continue-title" />
          <div className="shelf-row" role="list">
            {continueReading.map(({ book, percent, progress }) => (
              <div role="listitem" key={book.id}>
                <ContinueCard book={book} percent={percent} chapter={progress?.chapter} />
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="shelf-section" aria-labelledby="recent-title">
        <SectionHeader title={copy.library.recentlyAdded} count={recentlyAdded.length} id="recent-title" />
        <div className="shelf-row shelf-row--covers" role="list">
          {recentlyAdded.map((book) => (
            <div role="listitem" key={book.id} className="shelf-row__item">
              <BookCard book={book} showProgress={preferences.showProgress} />
            </div>
          ))}
        </div>
      </section>

      {favorites.length > 0 && (
        <section className="shelf-section" aria-labelledby="favorites-title">
          <SectionHeader title={copy.library.favorites} count={favorites.length} id="favorites-title" />
          <div className="shelf-row shelf-row--covers" role="list">
            {favorites.map((book) => (
              <div role="listitem" key={book.id} className="shelf-row__item">
                <BookCard book={book} showProgress={preferences.showProgress} />
              </div>
            ))}
          </div>
        </section>
      )}

      {seriesCards.length > 0 && (
        <section className="shelf-section" aria-labelledby="series-title" data-testid="library-series">
          <SectionHeader title="Tus series" count={seriesCards.length} id="series-title" />
          <div className="series-cards" role="list">
            {seriesCards.map((card) => (
              <Link key={card.id} to={ROUTES.series(card.id)} className="series-card" role="listitem" data-testid="series-card">
                <CoverStack books={card.books} />
                <span className="series-card__body">
                  <span className="series-card__name">{card.name}</span>
                  <span className="series-card__meta">
                    {card.label} · {card.countText}
                  </span>
                  {card.authorName && <span className="series-card__author">{card.authorName}</span>}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="shelf-section shelf-section--all" aria-labelledby="all-title">
        <SectionHeader
          title={copy.library.allBooks}
          count={stats.total}
          id="all-title"
          action={
            <Link to={ROUTES.collections} className="text-link">
              Ver colecciones
            </Link>
          }
        />

        <div className="library-toolbar">
          <div className="filter-row" role="group" aria-label="Filtrar la biblioteca">
            {LIBRARY_FILTERS.map((key) => (
              <Chip key={key} active={filter === key} count={filterCounts[key]} onClick={() => setFilter(key)}>
                {LIBRARY_FILTER_LABELS[key]}
              </Chip>
            ))}
            <Chip active={onlyMissing} count={missingCount} onClick={() => setOnlyMissing((value) => !value)}>
              Sin metadatos
            </Chip>
          </div>
          <div className="library-toolbar__controls">
            <Select
              ariaLabel="Filtrar por formato"
              size="sm"
              value={formatFilter}
              options={FORMAT_FILTER_OPTIONS}
              onChange={(value) => setFormatFilter(value as FormatFilter)}
            />
            <Select
              ariaLabel="Filtrar por etiqueta"
              size="sm"
              value={tagFilter}
              options={tagOptions}
              onChange={(value) => setTagFilter(value)}
            />
            <Select
              ariaLabel="Filtrar por valoración"
              size="sm"
              value={ratingFilter}
              options={LIBRARY_RATING_FILTERS.map((value) => ({ value, label: LIBRARY_RATING_FILTER_LABELS[value] }))}
              onChange={(value) => setRatingFilter(value as LibraryRatingFilter)}
            />
            <Select
              ariaLabel="Ordenar la biblioteca"
              size="sm"
              value={preferences.librarySort}
              options={LIBRARY_SORTS.map((value) => ({ value, label: LIBRARY_SORT_LABELS[value] }))}
              onChange={(value) => void updatePreferences({ librarySort: value as LibrarySort }).catch(() => toast('No se pudo guardar el orden.', { tone: 'error' }))}
            />
            <SegmentedControl<LibraryView>
              ariaLabel="Vista de la biblioteca"
              size="sm"
              options={viewOptions}
              value={preferences.libraryView}
              onChange={(value) => void updatePreferences({ libraryView: value }).catch(() => toast('No se pudo guardar la vista.', { tone: 'error' }))}
            />
          </div>
        </div>

        {visibleBooks.length === 0 ? (
          <EmptyState
            icon={<BookPlus size={24} />}
            title="Ningún libro con este filtro"
            text="Prueba con otro filtro o vuelve a mostrar toda la biblioteca."
            actions={
              <Button
                variant="secondary"
                onClick={() => {
                  setFilter('all');
                  setFormatFilter('all');
                  setOnlyMissing(false);
                  setTagFilter('all');
                  setRatingFilter('all');
                }}
              >
                Ver todos
              </Button>
            }
            className="empty--inline"
          />
        ) : preferences.libraryView === 'grid' ? (
          <BookGrid books={visibleBooks} showProgress={preferences.showProgress} />
        ) : (
          <div className="book-list">
            {visibleBooks.map((book) => (
              <BookRow key={book.id} book={book} showProgress={preferences.showProgress} />
            ))}
          </div>
        )}
      </section>

      <div className="library-foot">
        <Badge tone="outline">Todo en tu dispositivo</Badge>
        <span>
          Biblioteca local, lectura de EPUB y PDF, anotaciones, metadatos y portadas desde Open Library, series con vista propia,
          traducción completa de libros ya disponibles y biblioteca compartida como catálogo OPDS estático.
        </span>
      </div>

      <AddBooksDialog open={addOpen} onClose={() => setAddOpen(false)} />
      <MetadataBatchDialog
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        onReview={(bookId) => navigate(`${ROUTES.book(bookId)}?metadatos=revisar`)}
      />
    </div>
  );
}
