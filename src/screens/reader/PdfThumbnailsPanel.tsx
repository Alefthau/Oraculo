import { useEffect, useRef } from 'react';
import type { PdfEngine } from '@/reader/pdf/PdfEngine';
import { PdfThumbnail } from './PdfThumbnail';

export interface PdfThumbnailsPanelProps {
  engine: PdfEngine;
  pageCount: number;
  currentPage: number;
  onSelect: (page: number) => void;
}

/** Rejilla de miniaturas de todas las páginas; la actual se resalta y se trae a la vista. */
export function PdfThumbnailsPanel({ engine, pageCount, currentPage, onSelect }: PdfThumbnailsPanelProps) {
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = gridRef.current?.querySelector<HTMLElement>('.pdf-thumb.is-active');
    node?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [currentPage]);

  const pages = Array.from({ length: pageCount }, (_, index) => index + 1);

  return (
    <div ref={gridRef} className="pdf-thumbs" role="list" aria-label="Miniaturas de páginas">
      {pages.map((pageNumber) => (
        <div key={pageNumber} className="pdf-thumbs__item" role="listitem">
          <PdfThumbnail engine={engine} pageNumber={pageNumber} active={pageNumber === currentPage} onSelect={onSelect} />
        </div>
      ))}
    </div>
  );
}
