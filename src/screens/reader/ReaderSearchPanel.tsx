import { useEffect, useRef, useState, type FormEvent } from 'react';
import { LoaderCircle, Search as SearchIcon } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { ReaderSearchOptions, ReaderSearchProgress, ReaderSearchResult } from '@/reader/epub/EpubReaderEngine';

export interface ReaderSearchPanelProps {
  onSearch: (query: string, options: ReaderSearchOptions) => Promise<ReaderSearchResult[]>;
  onJump: (result: ReaderSearchResult) => void;
}

type SearchStatus = 'idle' | 'searching' | 'done' | 'error';

/** Busca una palabra o frase en todo el libro y permite saltar a cada coincidencia. */
export function ReaderSearchPanel({ onSearch, onJump }: ReaderSearchPanelProps) {
  const [query, setQuery] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [results, setResults] = useState<ReaderSearchResult[]>([]);
  const [progress, setProgress] = useState<ReaderSearchProgress | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const searchRef = useRef(onSearch);
  searchRef.current = onSearch;

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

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
    setProgress(null);
    setSubmitted(clean);
    try {
      const found = await searchRef.current(clean, {
        limit: 200,
        signal: controller.signal,
        onProgress: (next) => {
          if (!controller.signal.aborted) setProgress(next);
        },
      });
      if (controller.signal.aborted) return;
      setResults(found);
      setStatus('done');
    } catch {
      if (controller.signal.aborted) return;
      setStatus('error');
      setMessage('No se pudo completar la búsqueda. Inténtalo de nuevo.');
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runSearch(query);
  };

  return (
    <div className="reader-search">
      <form className="reader-search__form" role="search" onSubmit={handleSubmit}>
        <label className="sr-only" htmlFor="reader-search-input">
          Buscar en el libro
        </label>
        <span className="reader-search__field">
          <SearchIcon size={17} aria-hidden="true" />
          <input
            id="reader-search-input"
            type="search"
            value={query}
            placeholder="Palabra o frase…"
            autoComplete="off"
            enterKeyHint="search"
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </span>
        <Button type="submit" variant="primary" size="sm" disabled={status === 'searching'}>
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
                ? `${Math.min(progress.sectionIndex + 1, progress.sectionCount)} de ${progress.sectionCount} secciones · ${progress.found} ${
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
              : `${results.length} ${results.length === 1 ? 'coincidencia' : 'coincidencias'} para «${submitted}»${results.length >= 200 ? ' (se muestran las primeras 200)' : ''}`}
          </p>
        )}
        {message && <p className="reader-search__message">{message}</p>}
      </div>

      {results.length > 0 && (
        <ul className="reader-results">
          {results.map((result, index) => (
            <li key={`${result.cfi}-${index}`}>
              <button type="button" className="reader-results__item" onClick={() => onJump(result)}>
                {result.chapterLabel && <span className="reader-results__chapter">{result.chapterLabel}</span>}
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
