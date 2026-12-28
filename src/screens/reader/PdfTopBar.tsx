import { ArrowLeft, Bookmark, Highlighter, LayoutGrid, Search, SlidersHorizontal } from 'lucide-react';
import { IconButton } from '@/components/ui/Button';
import { cn } from '@/utils/cn';
import type { PdfPanelKind } from './pdfPanels';

export interface PdfTopBarProps {
  visible: boolean;
  title: string;
  /** Texto de posición, p. ej. «Página 4 de 120». */
  position: string | null;
  activePanel: PdfPanelKind | null;
  onBack: () => void;
  onOpenPanel: (panel: PdfPanelKind) => void;
}

/** Barra superior del lector PDF: volver, título, navegación, búsqueda, marcadores y ajustes. */
export function PdfTopBar({ visible, title, position, activePanel, onBack, onOpenPanel }: PdfTopBarProps) {
  return (
    <header className={cn('reader-top pdf-top', !visible && 'is-hidden')} aria-hidden={!visible} inert={!visible ? true : undefined}>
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
          label="Índice y miniaturas"
          variant={activePanel === 'nav' ? 'soft' : 'ghost'}
          active={activePanel === 'nav'}
          onClick={() => onOpenPanel('nav')}
        >
          <LayoutGrid size={20} strokeWidth={1.9} />
        </IconButton>
        <IconButton
          label="Buscar en el PDF"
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
