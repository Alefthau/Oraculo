import { ArrowLeft, Bookmark, Headphones, Highlighter, List, Search, SlidersHorizontal } from 'lucide-react';
import { IconButton } from '@/components/ui/Button';
import { cn } from '@/utils/cn';
import type { ReaderPanelKind } from './panels';

export interface ReaderTopBarProps {
  visible: boolean;
  title: string;
  chapter: string | null;
  activePanel: ReaderPanelKind | null;
  onBack: () => void;
  onOpenPanel: (panel: ReaderPanelKind) => void;
}

/** Barra superior del lector: volver, título, índice, búsqueda, anotaciones, marcadores, escuchar y opciones. */
export function ReaderTopBar({ visible, title, chapter, activePanel, onBack, onOpenPanel }: ReaderTopBarProps) {
  return (
    <header className={cn('reader-top', !visible && 'is-hidden')} aria-hidden={!visible} inert={!visible ? true : undefined}>
      <div className="reader-top__start">
        <IconButton label="Volver a la ficha del libro" variant="ghost" onClick={onBack}>
          <ArrowLeft size={20} strokeWidth={1.9} />
        </IconButton>
        <div className="reader-top__titles">
          <h1 className="reader-top__title">{title}</h1>
          {chapter && <p className="reader-top__chapter">{chapter}</p>}
        </div>
      </div>
      <nav className="reader-top__actions" aria-label="Herramientas de lectura">
        <IconButton
          label="Índice"
          variant={activePanel === 'toc' ? 'soft' : 'ghost'}
          active={activePanel === 'toc'}
          onClick={() => onOpenPanel('toc')}
        >
          <List size={20} strokeWidth={1.9} />
        </IconButton>
        <IconButton
          label="Buscar en el libro"
          variant={activePanel === 'search' ? 'soft' : 'ghost'}
          active={activePanel === 'search'}
          onClick={() => onOpenPanel('search')}
        >
          <Search size={20} strokeWidth={1.9} />
        </IconButton>
        <IconButton
          label="Notas y anotaciones"
          variant={activePanel === 'annotations' ? 'soft' : 'ghost'}
          active={activePanel === 'annotations'}
          onClick={() => onOpenPanel('annotations')}
        >
          <Highlighter size={20} strokeWidth={1.9} />
        </IconButton>
        <IconButton
          label="Marcadores"
          variant={activePanel === 'bookmarks' ? 'soft' : 'ghost'}
          active={activePanel === 'bookmarks'}
          onClick={() => onOpenPanel('bookmarks')}
        >
          <Bookmark size={20} strokeWidth={1.9} />
        </IconButton>
        <IconButton
          label="Escuchar el libro"
          variant={activePanel === 'listen' ? 'soft' : 'ghost'}
          active={activePanel === 'listen'}
          onClick={() => onOpenPanel('listen')}
        >
          <Headphones size={20} strokeWidth={1.9} />
        </IconButton>
        <IconButton
          label="Opciones de lectura"
          variant={activePanel === 'settings' ? 'soft' : 'ghost'}
          active={activePanel === 'settings'}
          onClick={() => onOpenPanel('settings')}
        >
          <SlidersHorizontal size={20} strokeWidth={1.9} />
        </IconButton>
      </nav>
    </header>
  );
}
