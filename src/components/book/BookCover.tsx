import type { ReactNode } from 'react';
import type { Book } from '@/models';
import { cn } from '@/utils/cn';
import { hashPick } from '@/utils/hash';
import { useCoverUrl } from './useCoverUrl';

/**
 * Portada de un libro.
 *
 * - Si el libro tiene una portada real (`coverRef`), se muestra la imagen.
 * - Si no, Pliego compone una portada tipográfica propia, estable para cada
 *   libro (paleta y motivo derivados de su id), con el título y el autor.
 *   Así la estantería se ve completa incluso con libros sin ilustración.
 */
export const COVER_PALETTES = ['pine', 'wine', 'ink', 'ochre', 'terra', 'sage', 'plum', 'denim'] as const;
export const COVER_MOTIFS = ['arch', 'sun', 'lines', 'leaf', 'moon', 'dots', 'wave', 'diamond'] as const;

export type CoverPalette = (typeof COVER_PALETTES)[number];
export type CoverMotif = (typeof COVER_MOTIFS)[number];

export function getCoverDesign(book: Pick<Book, 'id' | 'title'>): { palette: CoverPalette; motif: CoverMotif } {
  return {
    palette: COVER_PALETTES[hashPick(book.id, COVER_PALETTES.length, 'palette')],
    motif: COVER_MOTIFS[hashPick(book.id, COVER_MOTIFS.length, 'motif')],
  };
}

function titleLengthClass(title: string): 'title-short' | 'title-medium' | 'title-long' | 'title-xlong' {
  if (title.length <= 16) return 'title-short';
  if (title.length <= 34) return 'title-medium';
  if (title.length <= 60) return 'title-long';
  return 'title-xlong';
}

function Motif({ motif }: { motif: CoverMotif }) {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  let content: ReactNode;
  switch (motif) {
    case 'arch':
      content = (
        <>
          <path d="M22 92V50a28 28 0 0 1 56 0v42" {...common} />
          <path d="M36 92V52a14 14 0 0 1 28 0v40" {...common} />
          <path d="M10 92h80" {...common} />
        </>
      );
      break;
    case 'sun':
      content = (
        <>
          <circle cx="50" cy="46" r="20" {...common} />
          <path d="M10 70h80M20 81h60M32 92h36" {...common} />
        </>
      );
      break;
    case 'lines':
      content = (
        <>
          <path d="M24 26v66M40 14v78M56 32v60M72 22v70M86 40v52" {...common} />
          <path d="M10 92h80" {...common} />
        </>
      );
      break;
    case 'leaf':
      content = (
        <>
          <path d="M50 94C50 62 60 30 86 12c2 40-12 68-36 82Z" {...common} />
          <path d="M50 94c6-28 16-50 32-70" {...common} />
        </>
      );
      break;
    case 'moon':
      content = (
        <>
          <path d="M62 14a38 38 0 1 0 24 56 30 30 0 1 1-24-56Z" {...common} />
          <circle cx="76" cy="26" r="2.4" fill="currentColor" stroke="none" />
          <circle cx="86" cy="42" r="1.6" fill="currentColor" stroke="none" />
        </>
      );
      break;
    case 'dots':
      content = (
        <g fill="currentColor" stroke="none">
          {[22, 41, 60, 79].map((x) =>
            [22, 41, 60, 79].map((y) => (
              <circle key={`${x}-${y}`} cx={x} cy={y} r={(x + y) % 3 === 0 ? 3.4 : 2.1} />
            )),
          )}
        </g>
      );
      break;
    case 'wave':
      content = (
        <>
          <path d="M10 40c15-16 25 16 40 0s25-16 40 0" {...common} />
          <path d="M10 60c15-16 25 16 40 0s25-16 40 0" {...common} />
          <path d="M10 80c15-16 25 16 40 0s25-16 40 0" {...common} />
        </>
      );
      break;
    case 'diamond':
    default:
      content = (
        <>
          <path d="M50 12 86 50 50 88 14 50Z" {...common} />
          <path d="M50 32 68 50 50 68 32 50Z" {...common} />
        </>
      );
      break;
  }
  return (
    <svg viewBox="0 0 100 100" className="cover__motif" aria-hidden="true" focusable="false">
      {content}
    </svg>
  );
}

export interface BookCoverProps {
  book: Pick<Book, 'id' | 'title' | 'coverRef'>;
  /** Línea de autoría que se imprime en la portada generada. */
  authorLine?: string;
  className?: string;
}

export function BookCover({ book, authorLine, className }: BookCoverProps) {
  const coverUrl = useCoverUrl(book.coverRef);
  if (coverUrl) {
    return (
      <span className={cn('cover cover--image', className)} aria-hidden="true">
        <img src={coverUrl} alt="" className="cover__img" loading="lazy" decoding="async" />
      </span>
    );
  }

  const { palette, motif } = getCoverDesign(book);
  return (
    <span
      className={cn('cover', `cover--${palette}`, `cover--motif-${motif}`, titleLengthClass(book.title), className)}
      aria-hidden="true"
      data-cover="generated"
    >
      <span className="cover__art">
        <Motif motif={motif} />
        <span className="cover__frame" />
        <span className="cover__text">
          <span className="cover__title">{book.title}</span>
          <span className="cover__rule" />
          {authorLine && <span className="cover__author">{authorLine}</span>}
        </span>
        <span className="cover__grain" />
      </span>
    </span>
  );
}
