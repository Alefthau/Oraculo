import { findActiveOutlineIndex, type PdfOutlineEntry } from '@/reader/pdf/pdfOutline';
import { cn } from '@/utils/cn';

export interface PdfOutlinePanelProps {
  entries: PdfOutlineEntry[];
  currentPage: number;
  onSelect: (entry: PdfOutlineEntry) => void;
}

/** Índice interno (marcadores del propio PDF): apartados con su página y el actual resaltado. */
export function PdfOutlinePanel({ entries, currentPage, onSelect }: PdfOutlinePanelProps) {
  if (entries.length === 0) {
    return (
      <p className="reader-empty">
        Este PDF no tiene índice interno. Puedes moverte con las miniaturas o escribiendo el número de página.
      </p>
    );
  }
  const activeIndex = findActiveOutlineIndex(entries, currentPage);
  return (
    <div className="reader-toc-wrap">
      <ol className="reader-toc">
        {entries.map((entry, index) => {
          const active = index === activeIndex;
          const unavailable = entry.page == null;
          return (
            <li key={entry.id}>
              <button
                type="button"
                className={cn('reader-toc__item', active && 'is-active')}
                style={{ paddingLeft: `${12 + Math.min(entry.depth, 5) * 16}px` }}
                aria-current={active ? 'location' : undefined}
                disabled={unavailable}
                onClick={() => onSelect(entry)}
              >
                <span className="reader-toc__label">
                  <span className={cn(entry.bold && 'pdf-outline__bold', entry.italic && 'pdf-outline__italic')}>{entry.title}</span>
                  {entry.page != null && <span className="pdf-outline__page">pág. {entry.page}</span>}
                </span>
                {active && <span className="reader-toc__badge">Estás aquí</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
