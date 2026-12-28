import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { IconButton } from '@/components/ui/Button';
import type { ReaderPosition } from '@/reader/epub/EpubReaderEngine';
import { cn } from '@/utils/cn';

export interface ReaderBottomBarProps {
  visible: boolean;
  position: ReaderPosition | null;
  onPrev: () => void;
  onNext: () => void;
  onPrevChapter: () => void;
  onNextChapter: () => void;
  onOpenToc: () => void;
  onSeek: (percent: number) => void;
}

const SEEK_DELAY_MS = 220;

/** Barra inferior discreta: progreso, posición, capítulos y avance de página. */
export function ReaderBottomBar({
  visible,
  position,
  onPrev,
  onNext,
  onPrevChapter,
  onNextChapter,
  onOpenToc,
  onSeek,
}: ReaderBottomBarProps) {
  const [dragValue, setDragValue] = useState<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekRef = useRef(onSeek);
  seekRef.current = onSeek;

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const percent = position ? Math.round(position.percentage) : 0;
  const shown = dragValue ?? percent;

  const commit = (value: number) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    seekRef.current(value);
  };

  const handleChange = (value: number) => {
    setDragValue(value);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      seekRef.current(value);
    }, SEEK_DELAY_MS);
  };

  const paginated = position?.layout === 'paginated';
  const pageLabel = !position
    ? ''
    : paginated
      ? `Página ${position.page} de ${position.totalPages}`
      : 'Lectura vertical';
  const chapterLabel = position ? position.chapterLabel ?? `Capítulo ${position.chapterIndex + 1}` : '';

  return (
    <footer className={cn('reader-bottom', !visible && 'is-hidden')} aria-hidden={!visible} inert={!visible ? true : undefined}>
      <div className="reader-bottom__seek">
        <input
          type="range"
          className="reader-bottom__range"
          min={0}
          max={100}
          step={1}
          value={shown}
          disabled={!position}
          aria-label="Posición en el libro"
          aria-valuetext={`${shown} %`}
          onChange={(event) => handleChange(Number(event.currentTarget.value))}
          onPointerUp={() => dragValue != null && commit(dragValue)}
          onKeyUp={() => dragValue != null && commit(dragValue)}
          onBlur={() => dragValue != null && commit(dragValue)}
        />
        <span className="reader-bottom__percent" aria-live="off">
          {shown} %
        </span>
      </div>

      <div className="reader-bottom__controls">
        <IconButton
          label="Capítulo anterior"
          variant="ghost"
          disabled={!position || position.atStart}
          onClick={onPrevChapter}
        >
          <ChevronsLeft size={20} strokeWidth={1.9} />
        </IconButton>
        <IconButton label="Página anterior" variant="ghost" disabled={!position || position.atStart} onClick={onPrev}>
          <ChevronLeft size={21} strokeWidth={1.9} />
        </IconButton>

        <button
          type="button"
          className="reader-bottom__pos"
          onClick={onOpenToc}
          aria-label={`${chapterLabel}. ${pageLabel}. Abrir índice`}
        >
          <span className="reader-bottom__chapter">{chapterLabel}</span>
          <span className="reader-bottom__page">{pageLabel}</span>
        </button>

        <IconButton label="Página siguiente" variant="ghost" disabled={!position || position.atEnd} onClick={onNext}>
          <ChevronRight size={21} strokeWidth={1.9} />
        </IconButton>
        <IconButton
          label="Capítulo siguiente"
          variant="ghost"
          disabled={!position || position.atEnd}
          onClick={onNextChapter}
        >
          <ChevronsRight size={20} strokeWidth={1.9} />
        </IconButton>
      </div>
    </footer>
  );
}
