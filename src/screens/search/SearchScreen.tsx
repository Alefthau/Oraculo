import { useEffect, useMemo, useRef, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { LibraryBig, Search, Sparkles, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { BookGrid, CoverStack } from '@/components/book/BookCard';
import { SectionHeader } from '@/components/layout/PageHeader';
import { useLibrary } from '@/library/LibraryContext';
import { searchBooks, type LibraryLookup } from '@/library/selectors';
import { ROUTES } from '@/navigation/routes';
import { usePreferences } from '@/settings/PreferencesContext';
import { normalizeText } from '@/utils/text';

export function SearchScreen() {
  const [params, setParams] = useSearchParams();
  const inputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const { books, collections, tags, authors, authorsById, tagsById, loadDemo } = useLibrary();
  const { preferences } = usePreferences();

  const query = params.get('q') ?? '';
  const trimmed = query.trim();

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const lookup = useMemo<LibraryLookup>(() => ({ authorsById, tagsById }), [authorsById, tagsById]);

  const results = useMemo(
    () => (trimmed ? searchBooks(books, trimmed, lookup, collections) : []),
    [books, trimmed, lookup, collections],
  );

  const collectionResults = useMemo(() => {
    const tokens = normalizeText(trimmed).split(' ').filter(Boolean);
    if (tokens.length === 0) return [];
    return collections.filter((collection) => {
      const haystack = normalizeText(`${collection.name} ${collection.description ?? ''}`);
      return tokens.every((token) => haystack.includes(token));
    });
  }, [collections, trimmed]);

  /** Sugerencias para la pantalla vacía: etiquetas más usadas y, si no hay, autores. */
  const suggestions = useMemo(() => {
    const counts = new Map<string, { name: string; count: number }>();
    for (const tag of tags) {
      const used = books.filter((book) => book.tagIds.includes(tag.id)).length;
      if (used > 0) counts.set(tag.id, { name: tag.name, count: used });
    }
    const topTags = [...counts.values()]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es'))
      .slice(0, 4)
      .map((item) => item.name);
    if (topTags.length > 0) return topTags;
    const withBooks = authors.filter((author) => books.some((book) => book.authorIds.includes(author.id)));
    return withBooks.slice(0, 4).map((author) => author.name);
  }, [tags, authors, books]);

  const updateQuery = (value: string, replace = true) => {
    const next = new URLSearchParams(params);
    if (value) next.set('q', value);
    else next.delete('q');
    setParams(next, { replace });
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const next = new URLSearchParams(params);
    if (trimmed) next.set('q', trimmed);
    else next.delete('q');
    setParams(next, { replace: false });
  };

  const handleDemo = async () => {
    try {
      await loadDemo();
      toast('Datos de demostración cargados.', { tone: 'success' });
    } catch {
      toast('No se pudo cargar la demostración.', { tone: 'error' });
    }
  };

  const total = results.length + collectionResults.length;
  const showResults = trimmed.length > 0;

  return (
    <div className="search-page">
      <header className="search-hero">
        <p className="page-head__eyebrow">Búsqueda global</p>
        <h1 className="page-head__title">Buscar</h1>
        <form className="search-form" role="search" onSubmit={handleSubmit}>
          <span className="search-form__icon" aria-hidden="true">
            <Search size={20} />
          </span>
          <input
            ref={inputRef}
            className="search-form__input"
            type="search"
            inputMode="search"
            enterKeyHint="search"
            placeholder="Título, autor, editorial, ISBN, etiqueta o colección…"
            aria-label="Buscar en tu biblioteca"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => updateQuery(event.target.value)}
          />
          {query && (
            <button type="button" className="search-form__clear" aria-label="Limpiar búsqueda" onClick={() => updateQuery('')}>
              <X size={17} aria-hidden="true" />
            </button>
          )}
          <Button type="submit" variant="primary" className="search-form__submit">
            Buscar
          </Button>
        </form>
        <p className="search-hero__hint">
          No distingue mayúsculas ni tildes. Cada palabra debe aparecer en el título, el autor, la editorial, el ISBN, las etiquetas o
          las colecciones.
        </p>
      </header>

      <p className="sr-only" role="status" aria-live="polite">
        {showResults ? `${total} ${total === 1 ? 'resultado' : 'resultados'} para ${trimmed}` : ''}
      </p>

      {!showResults && (
        <>
          {books.length === 0 ? (
            <EmptyState
              icon={<LibraryBig size={26} />}
              title="Tu biblioteca está vacía"
              text="Cuando añadas libros podrás buscarlos aquí por título, autor, editorial, ISBN, etiqueta o colección."
              actions={
                <>
                  <Button variant="primary" icon={<Sparkles size={16} />} onClick={() => void handleDemo()}>
                    Cargar datos de demostración
                  </Button>
                  <Link to={ROUTES.library} className="btn btn--secondary btn--md">
                    <span className="btn__label">Ir a la biblioteca</span>
                  </Link>
                </>
              }
            />
          ) : (
            <div className="search-suggestions">
              <p className="search-suggestions__title">Prueba con una de estas búsquedas</p>
              <div className="search-suggestions__chips">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    className="suggestion-chip"
                    onClick={() => {
                      updateQuery(suggestion, false);
                      inputRef.current?.focus({ preventScroll: true });
                    }}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
              <p className="search-suggestions__meta">
                {books.length} {books.length === 1 ? 'libro' : 'libros'} · {collections.length}{' '}
                {collections.length === 1 ? 'colección' : 'colecciones'} · {authors.length} {authors.length === 1 ? 'autor' : 'autores'}
              </p>
            </div>
          )}
        </>
      )}

      {showResults && total === 0 && (
        <EmptyState
          icon={<Search size={26} />}
          title={`Sin resultados para «${trimmed}»`}
          text="Revisa cómo se escribe o prueba con una palabra más corta: el título, el apellido del autor, la editorial, el ISBN o una etiqueta."
          actions={
            <Button variant="secondary" icon={<X size={16} />} onClick={() => updateQuery('')}>
              Limpiar búsqueda
            </Button>
          }
        />
      )}

      {showResults && total > 0 && (
        <div className="search-results">
          <p className="search-results__summary">
            {total} {total === 1 ? 'resultado' : 'resultados'} para <strong>«{trimmed}»</strong>
          </p>

          {results.length > 0 && (
            <section aria-labelledby="search-books-title" className="shelf-section">
              <SectionHeader title="Libros" count={results.length} id="search-books-title" />
              <BookGrid books={results} showProgress={preferences.showProgress} />
            </section>
          )}

          {collectionResults.length > 0 && (
            <section aria-labelledby="search-collections-title" className="shelf-section">
              <SectionHeader title="Colecciones" count={collectionResults.length} id="search-collections-title" />
              <div className="collection-grid collection-grid--compact">
                {collectionResults.map((collection) => {
                  const collectionBooks = collection.bookIds
                    .map((id) => books.find((book) => book.id === id))
                    .filter((book): book is NonNullable<typeof book> => Boolean(book));
                  return (
                    <Link key={collection.id} to={ROUTES.collection(collection.id)} className="collection-card collection-card--compact">
                      <div className="collection-card__art collection-card__art--sm">
                        <CoverStack books={collectionBooks} />
                      </div>
                      <div className="collection-card__body">
                        <div className="collection-card__title-row">
                          <h2 className="collection-card__title">{collection.name}</h2>
                          {collection.isDemo && <Badge tone="brass">Demostración</Badge>}
                        </div>
                        {collection.description && <p className="collection-card__desc">{collection.description}</p>}
                        <p className="collection-card__meta">
                          {collectionBooks.length} {collectionBooks.length === 1 ? 'libro' : 'libros'}
                        </p>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
