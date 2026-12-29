import { useEffect, useRef, useState } from 'react';
import type { ComicArchive } from '@/reader/comic/comicArchive';

export interface ComicThumbnailProps {
  archive: ComicArchive;
  /** Índice 0-based de la página dentro del cómic. */
  index: number;
  active: boolean;
  onSelect: (page: number) => void;
}

/**
 * Miniatura de una página de cómic: solo se carga cuando entra en la vista del
 * panel y su URL temporal se revoca al salir, para no acumular imágenes de un
 * cómic largo en memoria.
 */
export function ComicThumbnail({ archive, index, active, onSelect }: ComicThumbnailProps) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const pageNumber = index + 1;

  useEffect(() => {
    const node = buttonRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        setVisible(Boolean(entries[0]?.isIntersecting));
      },
      { root: null, rootMargin: '240px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) {
      setUrl(null);
      setFailed(false);
      return undefined;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    const name = archive.pages[index];
    if (!name) return undefined;
    setFailed(false);
    archive
      .readPage(name)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setUrl(null);
    };
  }, [archive, index, visible]);

  return (
    <button
      ref={buttonRef}
      type="button"
      className={active ? 'comic-thumb is-active' : 'comic-thumb'}
      aria-label={`Ir a la página ${pageNumber}`}
      aria-current={active ? 'page' : undefined}
      onClick={() => onSelect(pageNumber)}
    >
      <span className="comic-thumb__frame">
        {url ? (
          <img className="comic-thumb__img" src={url} alt="" draggable={false} loading="lazy" />
        ) : (
          <span className="comic-thumb__placeholder" aria-hidden="true">
            {failed ? 'Sin vista' : pageNumber}
          </span>
        )}
      </span>
      <span className="comic-thumb__number">{pageNumber}</span>
    </button>
  );
}
