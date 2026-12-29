import { useEffect, useRef } from 'react';
import type { ComicArchive } from '@/reader/comic/comicArchive';
import { ComicThumbnail } from './ComicThumbnail';

export interface ComicThumbnailsPanelProps {
  archive: ComicArchive;
  pageCount: number;
  currentPage: number;
  onSelect: (page: number) => void;
}

/** Rejilla de miniaturas de todas las páginas del cómic; la actual se resalta y se trae a la vista. */
export function ComicThumbnailsPanel({ archive, pageCount, currentPage, onSelect }: ComicThumbnailsPanelProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = gridRef.current?.querySelector<HTMLElement>('.comic-thumb.is-active');
    node?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [currentPage]);
  const pages = Array.from({ length: pageCount }, (_, index) => index);
  return (
    <div ref={gridRef} className="comic-thumbs" role="list" aria-label="Miniaturas de páginas">
      {pages.map((index) => (
        <div key={index} className="comic-thumbs__item" role="listitem">
          <ComicThumbnail archive={archive} index={index} active={index + 1 === currentPage} onSelect={onSelect} />
        </div>
      ))}
    </div>
  );
}
