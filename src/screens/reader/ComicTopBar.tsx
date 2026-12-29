import { ArrowLeft, Bookmark, LayoutGrid, SlidersHorizontal } from 'lucide-react';
import { IconButton } from '@/components/ui/Button';
import { cn } from '@/utils/cn';
import type { ComicPanelKind } from './comicPanels';

export interface ComicTopBarProps {
  visible: boolean;
  title: string;
  /** Texto de posición, p. ej. «Página 4 de 120» o «Páginas 4–5 de 120». */
  position: string | null;
  activePanel: ComicPanelKind | null;
  onBack: () => void;
  onOpenPanel: (panel: ComicPanelKind) => void;
}

/**
 * Barra superior del lector de cómics: volver, título, miniaturas, marcadores y
 * ajustes. Sin búsqueda ni anotaciones de texto: un cómic son imágenes.
 */
export function ComicTopBar({ visible, title, position, activePanel, onBack, onOpenPanel }: ComicTopBarProps) {
  return (
    <header className={cn('reader-top comic-top', !visible && 'is-hidden')} aria-hidden={!visible} inert={!visible ? true : undefined}>
      <div className="reader-top__start">
        <IconButton label="Volver a la ficha del libro" variant="ghost" onClick={onBack}>
          <ArrowLeft size={20} strokeWidth={1.9} />
        </IconButton>
        <div className="reader-top__titles">
          <h1 className="reader-top__title">{title}</h1>
          {position && <p className="reader-top__chapter">{position}</p>}
        </div>
      </div>
      <nav className="reader-top__actions" aria-label="Herramientas de lectura">
        <IconButton
          label="Miniaturas de páginas"
          variant={activePanel === 'nav' ? 'soft' : 'ghost'}
          active={activePanel === 'nav'}
          onClick={() => onOpenPanel('nav')}
        >
          <LayoutGrid size={20} strokeWidth={1.9} />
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
          label="Ajustes de vista"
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
