import { findEntryIndexForSection, type TocEntry } from '@/reader/epub/epubToc';
import { cn } from '@/utils/cn';

export interface ReaderTocPanelProps {
  entries: TocEntry[];
  sectionIndex: number | null;
  onSelect: (entry: TocEntry) => void;
}

/** Índice real del EPUB: capítulos y subapartados con el actual resaltado. */
export function ReaderTocPanel({ entries, sectionIndex, onSelect }: ReaderTocPanelProps) {
  if (entries.length === 0) {
    return <p className="reader-empty">Este libro no tiene secciones que mostrar en el índice.</p>;
  }
  const activeIndex = sectionIndex != null ? findEntryIndexForSection(entries, sectionIndex) : -1;
  const synthetic = entries.some((entry) => entry.synthetic);

  return (
    <div className="reader-toc-wrap">
      {synthetic && (
        <p className="reader-note">
          Este EPUB no incluye un índice propio. Se muestran sus secciones en el orden del libro.
        </p>
      )}
      <ol className="reader-toc">
        {entries.map((entry, index) => {
          const active = index === activeIndex;
          const unavailable = entry.sectionIndex < 0;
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
                <span className="reader-toc__label">{entry.label}</span>
                {active && <span className="reader-toc__badge">Estás aquí</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
