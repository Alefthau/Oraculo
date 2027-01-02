import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Book } from '@/models';
import { SearchScreen, SEARCH_PAGE_SIZE } from './SearchScreen';

const LIBRARY = (() => {
  const books: Book[] = [];
  for (let index = 0; index < 300; index += 1) {
    books.push({
      id: `faro-${index}`,
      title: `El faro de prueba ${index}`,
      format: 'epub',
      authorIds: ['a1'],
      tagIds: ['t1'],
      addedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      readingStatus: 'unread',
      favorite: false,
    });
  }
  for (let index = 0; index < 200; index += 1) {
    books.push({
      id: `otro-${index}`,
      title: `Otro libro ${index}`,
      format: 'epub',
      authorIds: ['a2'],
      tagIds: ['t2'],
      addedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      readingStatus: 'unread',
      favorite: false,
    });
  }
  return {
    status: 'ready',
    error: null,
    books,
    authors: [
      { id: 'a1', name: 'Autora de Faros' },
      { id: 'a2', name: 'Autor de Otros' },
    ],
    collections: [],
    tags: [
      { id: 't1', name: 'Faros' },
      { id: 't2', name: 'Otros' },
    ],
    authorsById: {
      a1: { id: 'a1', name: 'Autora de Faros' },
      a2: { id: 'a2', name: 'Autor de Otros' },
    },
    tagsById: {
      t1: { id: 't1', name: 'Faros' },
      t2: { id: 't2', name: 'Otros' },
    },
    loadDemo: vi.fn(async () => undefined),
  };
})();

vi.mock('@/library/LibraryContext', () => ({ useLibrary: () => LIBRARY }));
vi.mock('@/settings/PreferencesContext', () => ({ usePreferences: () => ({ preferences: { showProgress: true } }) }));
vi.mock('@/components/ui/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/components/book/BookCard', () => ({
  BookGrid: ({ books }: { books: Book[] }) => (
    <div data-testid="grid">
      {books.map((book) => (
        <span key={book.id} data-testid="result">
          {book.title}
        </span>
      ))}
    </div>
  ),
  CoverStack: () => null,
}));

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location">{`${location.pathname}${location.search}`}</span>;
}

function renderScreen(entry = '/search') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <SearchScreen />
      <LocationProbe />
    </MemoryRouter>,
  );
}

const input = () => screen.getByLabelText('Buscar en tu biblioteca') as HTMLInputElement;

describe('SearchScreen', () => {
  it('empieza con las sugerencias y sin mensaje de mínimo', () => {
    renderScreen();
    expect(screen.getByText('Prueba con una de estas búsquedas')).toBeInTheDocument();
    expect(screen.queryByTestId('search-min-length')).not.toBeInTheDocument();
    expect(screen.queryByTestId('grid')).not.toBeInTheDocument();
  });

  it('con 1, 2 o 3 letras no busca y pide al menos 4 letras', async () => {
    renderScreen();
    fireEvent.change(input(), { target: { value: 'far' } });
    expect(input().value).toBe('far');
    const hint = await screen.findByTestId('search-min-length');
    expect(hint.textContent).toBe('Escribe al menos 4 letras para buscar en tu biblioteca');
    expect(screen.queryByTestId('grid')).not.toBeInTheDocument();
    expect(screen.queryByText(/resultados para/)).not.toBeInTheDocument();
    // El campo muestra lo escrito al instante y la URL se actualiza con retardo.
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/search?q=far'));
    expect(screen.getByTestId('location').textContent).toBe('/search?q=far');
  });

  it('con 4 letras busca, limita a 60 resultados y permite mostrar más', async () => {
    renderScreen();
    fireEvent.change(input(), { target: { value: 'faro' } });
    const grid = await screen.findByTestId('grid', {}, { timeout: 2000 });
    expect(within(grid).getAllByTestId('result')).toHaveLength(SEARCH_PAGE_SIZE);
    expect(screen.getByText('300 resultados para')).toBeInTheDocument();
    expect(screen.getByTestId('search-more-count').textContent).toBe('Mostrando 60 de 300 libros');
    expect(screen.queryByTestId('search-min-length')).not.toBeInTheDocument();
    expect(screen.getByTestId('location').textContent).toBe('/search?q=faro');

    fireEvent.click(screen.getByTestId('search-more'));
    await waitFor(() => expect(within(screen.getByTestId('grid')).getAllByTestId('result')).toHaveLength(120));
    expect(screen.getByTestId('search-more-count').textContent).toBe('Mostrando 120 de 300 libros');

    fireEvent.click(screen.getByTestId('search-more'));
    await waitFor(() => expect(within(screen.getByTestId('grid')).getAllByTestId('result')).toHaveLength(180));
  });

  it('al alargar la búsqueda vuelve a mostrar solo los primeros 60', async () => {
    renderScreen();
    fireEvent.change(input(), { target: { value: 'faro' } });
    await screen.findByTestId('grid', {}, { timeout: 2000 });
    fireEvent.click(screen.getByTestId('search-more'));
    await waitFor(() => expect(screen.getAllByTestId('result')).toHaveLength(120));
    fireEvent.change(input(), { target: { value: 'faro de' } });
    await waitFor(() => expect(screen.getByTestId('search-more-count').textContent).toBe('Mostrando 60 de 300 libros'));
    expect(screen.getAllByTestId('result')).toHaveLength(60);
  });

  it('al entrar con ?q= de 4 letras o más muestra resultados sin pasar por el aviso', () => {
    renderScreen('/search?q=faro');
    expect(screen.getByTestId('grid')).toBeInTheDocument();
    expect(screen.queryByTestId('search-min-length')).not.toBeInTheDocument();
    expect(input().value).toBe('faro');
  });

  it('al entrar con ?q= de menos de 4 letras avisa y no busca', async () => {
    renderScreen('/search?q=far');
    expect(await screen.findByTestId('search-min-length')).toBeInTheDocument();
    expect(screen.queryByTestId('grid')).not.toBeInTheDocument();
  });

  it('una búsqueda sin resultados lo dice sin romper la pantalla', async () => {
    renderScreen('/search?q=zzzz');
    expect(await screen.findByText('Sin resultados para «zzzz»')).toBeInTheDocument();
    expect(screen.queryByTestId('grid')).not.toBeInTheDocument();
  });

  it('limpiar vuelve a las sugerencias y quita ?q= de la URL', async () => {
    renderScreen('/search?q=faro');
    expect(screen.getByTestId('grid')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar búsqueda' }));
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/search'));
    expect(input().value).toBe('');
    expect(screen.queryByTestId('grid')).not.toBeInTheDocument();
    expect(screen.getByText('Prueba con una de estas búsquedas')).toBeInTheDocument();
  });

  it('las sugerencias de la pantalla vacía se calculan sin recorrer la biblioteca por etiqueta', async () => {
    renderScreen();
    const chips = screen.getAllByRole('button').filter((button) => button.classList.contains('suggestion-chip'));
    expect(chips.map((chip) => chip.textContent)).toEqual(['Faros', 'Otros']);
    fireEvent.click(chips[0]);
    await waitFor(() => expect(screen.getByTestId('location').textContent).toBe('/search?q=Faros'));
    expect(await screen.findByTestId('grid')).toBeInTheDocument();
    expect(screen.getByTestId('search-more-count').textContent).toBe('Mostrando 60 de 300 libros');
  });
});
