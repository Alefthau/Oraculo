import { Link } from 'react-router-dom';
import { Heart, Languages, Star } from 'lucide-react';
import type { Book } from '@/models';
import { ROUTES } from '@/navigation/routes';
import { useLibrary } from '@/library/LibraryContext';
import { getAuthorLine, getBookProgressPercent, type LibraryLookup } from '@/library/selectors';
import { activeJobForBook, jobProgressPercent } from '@/services/translations/book/jobView';
import { useTranslationQueue } from '@/services/translations/book/useTranslationQueue';
import { ProgressBar } from '@/components/ui/Progress';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/utils/cn';
import { SeriesBadge } from '@/components/metadata/SeriesBadge';
import { BookCover } from './BookCover';

function useLookup(): LibraryLookup {
  const { authorsById, tagsById } = useLibrary();
  return { authorsById, tagsById };
}

interface BookCardProps {
  book: Book;
  showProgress?: boolean;
}

/** Tarjeta de libro para la cuadrícula de la biblioteca. */
export function BookCard({ book, showProgress = true }: BookCardProps) {
  const { progressByBookId, ratingsByBookId, toggleFavorite } = useLibrary();
  const queue = useTranslationQueue();
  const lookup = useLookup();
  const { toast } = useToast();
  const authorLine = getAuthorLine(book, lookup);
  const percent = getBookProgressPercent(book, progressByBookId);
  const rating = ratingsByBookId[book.id] ?? 0;
  const translating = activeJobForBook(queue.jobs, book.id);

  const handleFavorite = async () => {
    try {
      const favorite = await toggleFavorite(book.id);
      toast(favorite ? `«${book.title}» añadido a favoritos` : `«${book.title}» quitado de favoritos`, { tone: 'success' });
    } catch {
      toast('No se pudo actualizar favoritos.', { tone: 'error' });
    }
  };

  return (
    <article className="book-card">
      <Link to={ROUTES.book(book.id)} className="book-card__link">
        <div className="book-card__cover">
          <BookCover book={book} authorLine={authorLine} />
          {book.isDemo && <span className="book-card__demo">Demo</span>}
          {book.originalBookId && <span className="book-card__translated">Traducido</span>}
        </div>
        <div className="book-card__meta">
          <h3 className="book-card__title">{book.title}</h3>
          <p className="book-card__author">{authorLine}</p>
          <SeriesBadge book={book} linkToSeries={false} className="book-card__series" />
          {rating > 0 && (
            <span className="book-card__rating" data-testid="book-card-rating" aria-label={`Valoración: ${rating} de 5 estrellas`}>
              <Star size={13} aria-hidden="true" />
              {rating}
            </span>
          )}
          {translating && (
            <p className="book-card__translating" data-testid="book-translating">
              <Languages size={12} aria-hidden="true" />
              Traduciendo · {jobProgressPercent(translating)} %
            </p>
          )}
          {showProgress && percent > 0 && (
            <div className="book-card__progress">
              <ProgressBar value={percent} size="xs" />
              <span className="book-card__percent">{percent} %</span>
            </div>
          )}
        </div>
      </Link>
      <button
        type="button"
        className={cn('book-card__fav', book.favorite && 'is-active')}
        aria-label={book.favorite ? `Quitar «${book.title}» de favoritos` : `Añadir «${book.title}» a favoritos`}
        aria-pressed={book.favorite}
        onClick={() => void handleFavorite()}
      >
        <Heart size={15} fill={book.favorite ? 'currentColor' : 'none'} aria-hidden="true" />
      </button>
    </article>
  );
}

/** Tarjeta ancha de «Continuar leyendo» con capítulo y progreso. */
export function ContinueCard({
  book,
  percent,
  chapter,
}: {
  book: Book;
  percent: number;
  chapter?: string;
}) {
  const lookup = useLookup();
  const authorLine = getAuthorLine(book, lookup);
  return (
    <article className="continue-card">
      <Link to={ROUTES.book(book.id)} className="continue-card__link">
        <div className="continue-card__cover">
          <BookCover book={book} authorLine={authorLine} />
        </div>
        <div className="continue-card__body">
          <p className="continue-card__eyebrow">{chapter ?? 'En curso'}</p>
          <h3 className="continue-card__title">{book.title}</h3>
          <p className="continue-card__author">{authorLine}</p>
          <div className="continue-card__progress">
            <ProgressBar value={percent} size="sm" label={`Progreso de ${book.title}`} />
            <span className="continue-card__percent">{percent} %</span>
          </div>
        </div>
      </Link>
    </article>
  );
}

/** Fila compacta para la vista de lista. */
export function BookRow({ book, showProgress = true }: BookCardProps) {
  const { progressByBookId, ratingsByBookId, authorsById, tagsById } = useLibrary();
  const queue = useTranslationQueue();
  const lookup: LibraryLookup = { authorsById, tagsById };
  const authorLine = getAuthorLine(book, lookup);
  const percent = getBookProgressPercent(book, progressByBookId);
  const rating = ratingsByBookId[book.id] ?? 0;
  const translating = activeJobForBook(queue.jobs, book.id);
  return (
    <article className="book-row">
      <Link to={ROUTES.book(book.id)} className="book-row__link">
        <div className="book-row__cover">
          <BookCover book={book} authorLine={authorLine} />
        </div>
        <div className="book-row__main">
          <h3 className="book-row__title">{book.title}</h3>
          <p className="book-row__author">
            {authorLine}
            {book.isDemo && <span className="book-row__demo"> · Demo</span>}
          </p>
          <SeriesBadge book={book} linkToSeries={false} className="book-row__series" />
          {rating > 0 && (
            <span className="book-row__rating" data-testid="book-row-rating" aria-label={`Valoración: ${rating} de 5 estrellas`}>
              <Star size={14} aria-hidden="true" />
              {rating}
            </span>
          )}
        </div>
        <div className="book-row__status">
          <span className="book-row__status-text">
            {statusLabel(book)}
            {translating ? ` · Traduciendo ${jobProgressPercent(translating)} %` : ''}
            {book.originalBookId ? ' · Traducido' : ''}
          </span>
        </div>
        <div className="book-row__progress">
          {showProgress && (
            <>
              <ProgressBar value={percent} size="xs" />
              <span className="book-row__percent">{percent} %</span>
            </>
          )}
        </div>
        {book.favorite && (
          <span className="book-row__fav" aria-label="Favorito">
            <Heart size={15} fill="currentColor" aria-hidden="true" />
          </span>
        )}
      </Link>
    </article>
  );
}

function statusLabel(book: Book): string {
  switch (book.readingStatus) {
    case 'reading':
      return 'Leyendo';
    case 'finished':
      return 'Terminado';
    case 'paused':
      return 'En pausa';
    case 'abandoned':
      return 'Abandonado';
    default:
      return 'Sin leer';
  }
}

/** Hasta tres portadas ligeramente abiertas en abanico, para las colecciones. */
export function CoverStack({ books }: { books: Book[] }) {
  const shown = books.slice(0, 3);
  if (shown.length === 0) {
    return (
      <div className="cover-stack cover-stack--empty" aria-hidden="true">
        <span className="cover-stack__placeholder" />
      </div>
    );
  }
  return (
    <div className="cover-stack" aria-hidden="true">
      {shown.map((book, index) => (
        <span key={book.id} className={`cover-stack__item cover-stack__item--${index} cover-stack__item--total-${shown.length}`}>
          <BookCover book={book} authorLine=" " />
        </span>
      ))}
    </div>
  );
}

/** Cuadrícula responsive de portadas. */
export function BookGrid({ books, showProgress = true }: { books: Book[]; showProgress?: boolean }) {
  return (
    <div className="book-grid">
      {books.map((book) => (
        <BookCard key={book.id} book={book} showProgress={showProgress} />
      ))}
    </div>
  );
}
