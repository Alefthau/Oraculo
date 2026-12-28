import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { IconButton } from '@/components/ui/Button';

export interface PdfSearchBarProps {
  /** Número de la coincidencia activa (1…total). */
  current: number;
  total: number;
  /** Texto buscado, para el aria-label. */
  query: string;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
}

/** Píldora flotante con el contador de coincidencias y botones para recorrerlas. */
export function PdfSearchBar({ current, total, query, onPrev, onNext, onClose }: PdfSearchBarProps) {
  return (
    <div className="pdf-searchbar" role="status" aria-live="polite">
      <IconButton label="Coincidencia anterior" variant="ghost" size="sm" onClick={onPrev}>
        <ChevronLeft size={18} strokeWidth={2} />
      </IconButton>
      <span className="pdf-searchbar__count">
        {current} de {total} {total === 1 ? 'coincidencia' : 'coincidencias'}
        <span className="sr-only"> para «{query}»</span>
      </span>
      <IconButton label="Coincidencia siguiente" variant="ghost" size="sm" onClick={onNext}>
        <ChevronRight size={18} strokeWidth={2} />
      </IconButton>
      <IconButton label="Quitar resaltado de búsqueda" variant="ghost" size="sm" onClick={onClose}>
        <X size={17} strokeWidth={2} />
      </IconButton>
    </div>
  );
}
