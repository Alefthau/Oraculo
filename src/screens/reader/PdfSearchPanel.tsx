import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LoaderCircle, ScanText, Search as SearchIcon } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { PdfSearchProgress, PdfSearchResponse } from '@/reader/pdf/PdfEngine';
import type { PdfSearchMatch } from '@/reader/pdf/pdfText';
import { cn } from '@/utils/cn';

export interface PdfSearchPanelProps {
  /** false si el documento no tiene texto seleccionable (escaneo de imágenes). */
  hasText: boolean;
  activeIndex: number;
  onSearch: (query: string, options: { signal?: AbortSignal; onProgress?: (progress: PdfSearchProgress) => void }) => Promise<PdfSearchResponse>;
  onJump: (match: PdfSearchMatch, index: number) => void;
}

type SearchStatus = 'idle' | 'searching' | 'done' | 'error';

/** Busca una palabra o frase en todo el PDF y permite saltar a cada coincidencia. */
export function PdfSearchPanel({ hasText, activeIndex, onSearch, onJump }: PdfSearchPanelProps) {
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [results, setResults] = useState<PdfSearchMatch[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [progress, setProgress] = useState<PdfSearchProgress | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef(onSearch);
  searchRef.current = onSearch;

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    if (results.length === 0) return;
    const node = listRef.current?.querySelector<HTMLElement>('.reader-results__item.is-active');
    node?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, results.length]);

  const runSearch = async (raw: string) => {
    const clean = raw.trim().replace(/\s+/g, ' ');
    if (clean.length < 2) {
      setMessage('Escribe al menos dos letras para buscar.');
      setStatus('idle');
      setResults([]);
      return;
    }
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setMessage(null);
    setStatus('searching');
    setResults([]);
    setTruncated(false);
    setProgress(null);
    setSubmitted(clean);
    try {
      const response = await searchRef.current(clean, {
        signal: controller.signal,
        onProgress: (next) => {
          if (!controller.signal.aborted) setProgress(next);
        },
      });
      if (controller.signal.aborted) return;
      setResults(response.matches);
      setTruncated(response.truncated);
      setStatus('done');
    } catch {
      if (controller.signal.aborted) return;
      setStatus('error');
      setMessage('No se pudo completar la búsqueda. Inténtalo de nuevo.');
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!hasText) return;
    void runSearch(query);
  };

  return (
    <div className="reader-search">
      {!hasText && (
        <p className="reader-note pdf-scanned-note" role="note">
          <ScanText size={18} aria-hidden="true" />
          <span>
            Este PDF no tiene texto seleccionable: parece un documento escaneado, formado solo por imágenes. La búsqueda no
            encontrará resultados porque la app no hace OCR ni inventa coincidencias.
          </span>
        </p>
      )}
      <form className="reader-search__form" role="search" onSubmit={handleSubmit}>
        <label className="sr-only" htmlFor="pdf-search-input">
          Buscar en el PDF
        </label>
        <span className="reader-search__field">
          <SearchIcon size={17} aria-hidden="true" />
          <input
            id="pdf-search-input"
            type="search"
            value={query}
            placeholder={hasText ? 'Palabra o frase…' : 'Sin texto seleccionable'}
            autoComplete="off"
            enterKeyHint="search"
            disabled={!hasText}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </span>
        <Button type="submit" variant="primary" size="sm" disabled={!hasText || status === 'searching'}>
          Buscar
        </Button>
      </form>

      <div className="reader-search__status" aria-live="polite">
        {status === 'searching' && (
          <p className="reader-search__progress">
            <LoaderCircle size={16} className="spin" aria-hidden="true" />
            <span>
              Buscando…{' '}
              {progress
                ? `${Math.min(progress.page, progress.total)} de ${progress.total} páginas · ${progress.found} ${
                    progress.found === 1 ? 'coincidencia' : 'coincidencias'
                  }`
                : ''}
            </span>
          </p>
        )}
        {status === 'done' && (
          <p className="reader-search__count">
            {results.length === 0
              ? `Sin coincidencias para «${submitted}».`
              : `${results.length} ${results.length === 1 ? 'coincidencia' : 'coincidencias'} para «${submitted}»${
                  truncated ? ' (se muestran las primeras 200)' : ''
                }`}
          </p>
        )}
        {message && <p className="reader-search__message">{message}</p>}
      </div>

      {results.length > 0 && (
        <ul ref={listRef} className="reader-results">
          {results.map((result, index) => (
            <li key={`${result.page}-${result.start}-${index}`}>
              <button
                type="button"
                className={cn('reader-results__item', index === activeIndex && 'is-active')}
                aria-current={index === activeIndex ? 'true' : undefined}
                onClick={() => onJump(result, index)}
              >
                <span className="reader-results__chapter">Página {result.page}</span>
                <span className="reader-results__excerpt">
                  {result.before}
                  <mark>{result.match}</mark>
                  {result.after}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
