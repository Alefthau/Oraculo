import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { LibraryBig, Search, Sparkles, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { BookGrid, CoverStack } from '@/components/book/BookCard';
import { SectionHeader } from '@/components/layout/PageHeader';
import { useLibrary } from '@/library/LibraryContext';
import { buildSearchIndex, searchBooksIndexed, type LibraryLookup } from '@/library/selectors';
import { ROUTES } from '@/navigation/routes';
import { usePreferences } from '@/settings/PreferencesContext';
import { normalizeText } from '@/utils/text';
import { MIN_SEARCH_LENGTH, useSearchQuery } from './useSearchQuery';

/** Resultados que se pintan de entrada; el resto, con «Mostrar más». */
export const SEARCH_PAGE_SIZE = 60;

export function SearchScreen() {
  const inputRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const { books, collections, tags, authors, authorsById, tagsById, loadDemo } = useLibrary();
  const { preferences } = usePreferences();
  const { text, setText, query, canSearch, submit, applyQuery, clear } = useSearchQuery();

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const lookup = useMemo<LibraryLookup>(() => ({ authorsById, tagsById }), [authorsById, tagsById]);

  /**
   * Texto normalizado de cada libro, calculado una sola vez por biblioteca:
   * cada tecla solo compara la consulta contra este índice.
   */
  const index = useMemo(() => buildSearchIndex(books, lookup, collections), [books, lookup, collections]);

  const results = useMemo(() => (canSearch ? searchBooksIndexed(index, query) : []), [canSearch, index, query]);

  /** Colecciones con su texto normalizado, también una sola vez. */
  const collectionIndex = useMemo(
    () =>
      collections.map((collection) => ({
        collection,
        haystack: normalizeText(`${collection.name} ${collection.description ?? ''}`),
      })),
    [collections],
  );

  const collectionResults = useMemo(() => {
    if (!canSearch) return [];
    const tokens = normalizeText(query).split(' ').filter(Boolean);
    if (tokens.length === 0) return [];
    return collectionIndex
      .filter((entry) => tokens.every((token) => entry.haystack.includes(token)))
      .map((entry) => entry.collection);
  }, [canSearch, collectionIndex, query]);

  const booksById = useMemo(() => new Map(books.map((book) => [book.id, book])), [books]);

  /** Sugerencias para la pantalla vacía: etiquetas más usadas y, si no hay, autores. */
  const suggestions = useMemo(() => {
    if (books.length === 0) return [];
    const tagCounts = new Map<string, number>();
    const authorIdsInUse = new Set<string>();
    for (const book of books) {
      for (const tagId of book.tagIds) tagCounts.set(tagId, (tagCounts.get(tagId) ?? 0) + 1);
      for (const authorId of book.authorIds) authorIdsInUse.add(authorId);
    }
    const topTags = tags
      .map((tag) => ({ name: tag.name, count: tagCounts.get(tag.id) ?? 0 }))
      .filter((item) => item.count > 0)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es'))
      .slice(0, 4)
      .map((item) => item.name);
    if (topTags.length > 0) return topTags;
    return authors
      .filter((author) => authorIdsInUse.has(author.id))
      .slice(0, 4)
      .map((author) => author.name);
  }, [tags, authors, books]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    submit();
  };

  const handleDemo = async () => {
    try {
      await loadDemo();
      toast('Datos de demostración cargados.', { tone: 'success' });
    } catch {
      toast('No se pudo cargar la demostración.', { tone: 'error' });
    }
  };

  // Al cambiar de búsqueda se vuelve a pintar desde el primer resultado.
  const [paging, setPaging] = useState({ query: '', count: SEARCH_PAGE_SIZE });
  const visibleCount = paging.query === query ? paging.count : SEARCH_PAGE_SIZE;
  const visibleResults = useMemo(() => results.slice(0, visibleCount), [results, visibleCount]);

  const total = results.length + collectionResults.length;
  const showResults = canSearch;
  const tooShort = !canSearch && query.length > 0;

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
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {text && (
            <button type="button" className="search-form__clear" aria-label="Limpiar búsqueda" onClick={clear}>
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
        {showResults ? `${total} ${total === 1 ? 'resultado' : 'resultados'} para ${query}` : ''}
      </p>

      {tooShort && (
        <p className="search-hint" role="status" data-testid="search-min-length">
          Escribe al menos {MIN_SEARCH_LENGTH} letras para buscar en tu biblioteca
        </p>
      )}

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
                      applyQuery(suggestion);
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
          title={`Sin resultados para «${query}»`}
          text="Revisa cómo se escribe o prueba con una palabra más corta: el título, el apellido del autor, la editorial, el ISBN o una etiqueta."
          actions={
            <Button variant="secondary" icon={<X size={16} />} onClick={clear}>
              Limpiar búsqueda
            </Button>
          }
        />
      )}

      {showResults && total > 0 && (
        <div className="search-results">
          <p className="search-results__summary">
            {total} {total === 1 ? 'resultado' : 'resultados'} para <strong>«{query}»</strong>
          </p>

          {results.length > 0 && (
            <section aria-labelledby="search-books-title" className="shelf-section">
              <SectionHeader title="Libros" count={results.length} id="search-books-title" />
              <BookGrid books={visibleResults} showProgress={preferences.showProgress} />
              {visibleResults.length < results.length && (
                <div className="search-results__more">
                  <p className="search-results__more-count" data-testid="search-more-count">
                    Mostrando {visibleResults.length} de {results.length} libros
                  </p>
                  <Button
                    variant="secondary"
                    data-testid="search-more"
                    onClick={() => setPaging({ query, count: visibleCount + SEARCH_PAGE_SIZE })}
                  >
                    Mostrar más
                  </Button>
                </div>
              )}
            </section>
          )}

          {collectionResults.length > 0 && (
            <section aria-labelledby="search-collections-title" className="shelf-section">
              <SectionHeader title="Colecciones" count={collectionResults.length} id="search-collections-title" />
              <div className="collection-grid collection-grid--compact">
                {collectionResults.map((collection) => {
                  const collectionBooks = collection.bookIds
                    .map((id) => booksById.get(id))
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
