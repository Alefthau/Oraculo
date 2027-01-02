import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { MIN_SEARCH_LENGTH, SEARCH_DEBOUNCE_MS, useSearchQuery } from './useSearchQuery';

function setup(initialEntry = '/search') {
  const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[initialEntry]}>{children}</MemoryRouter>;
  return renderHook(
    () => {
      const state = useSearchQuery();
      const location = useLocation();
      const navigate = useNavigate();
      const navigationType = useNavigationType();
      return { state, search: location.search, navigate, navigationType };
    },
    { wrapper },
  );
}

describe('useSearchQuery', () => {
  it('pide 4 letras y un retardo de 250–300 ms', () => {
    expect(MIN_SEARCH_LENGTH).toBe(4);
    expect(SEARCH_DEBOUNCE_MS).toBeGreaterThanOrEqual(250);
    expect(SEARCH_DEBOUNCE_MS).toBeLessThanOrEqual(300);
  });

  it('no busca con 1, 2 o 3 letras', async () => {
    const { result } = setup();
    act(() => result.current.state.setText('f'));
    act(() => result.current.state.setText('fa'));
    act(() => result.current.state.setText('far'));
    await waitFor(() => expect(result.current.state.query).toBe('far'));
    expect(result.current.state.canSearch).toBe(false);
    expect(result.current.state.text).toBe('far');
  });

  it('no lanza la búsqueda hasta que pasa el retardo desde la última tecla', async () => {
    const { result } = setup();
    act(() => result.current.state.setText('faro'));
    expect(result.current.state.query).toBe('');
    expect(result.current.state.canSearch).toBe(false);
    await waitFor(() => expect(result.current.state.canSearch).toBe(true), { timeout: 2000 });
    expect(result.current.state.query).toBe('faro');
  });

  it('con 4 letras busca y escribe ?q= en la URL', async () => {
    const { result } = setup();
    act(() => result.current.state.setText('faro'));
    await waitFor(() => expect(result.current.search).toBe('?q=faro'), { timeout: 2000 });
    expect(result.current.state.canSearch).toBe(true);
    expect(result.current.navigationType).toBe('REPLACE');
  });

  it('no toca la URL en cada tecla: solo cuando el texto se asienta', async () => {
    const { result } = setup();
    act(() => result.current.state.setText('f'));
    act(() => result.current.state.setText('fa'));
    act(() => result.current.state.setText('far'));
    expect(result.current.search).toBe('');
    await waitFor(() => expect(result.current.search).toBe('?q=far'), { timeout: 2000 });
    expect(result.current.search).toBe('?q=far');
  });

  it('al entrar con ?q= ya puesto busca directamente', () => {
    const { result } = setup('/search?q=quijote');
    expect(result.current.state.text).toBe('quijote');
    expect(result.current.state.query).toBe('quijote');
    expect(result.current.state.canSearch).toBe(true);
  });

  it('los espacios de los extremos no cuentan como letras', async () => {
    const { result } = setup();
    act(() => result.current.state.setText('   far   '));
    await waitFor(() => expect(result.current.state.query).toBe('far'));
    expect(result.current.state.canSearch).toBe(false);
    expect(result.current.search).toBe('?q=far');

    act(() => result.current.state.setText('   faro   '));
    await waitFor(() => expect(result.current.state.canSearch).toBe(true));
    expect(result.current.state.query).toBe('faro');
    expect(result.current.search).toBe('?q=faro');
  });

  it('al borrar por debajo de 4 letras deja de buscar', async () => {
    const { result } = setup('/search?q=faro');
    expect(result.current.state.canSearch).toBe(true);
    act(() => result.current.state.setText('far'));
    await waitFor(() => expect(result.current.state.canSearch).toBe(false));
    expect(result.current.state.query).toBe('far');
    expect(result.current.search).toBe('?q=far');
  });

  it('pegar un texto de menos de 4 letras no busca', async () => {
    const { result } = setup();
    act(() => result.current.state.setText('ab'));
    await waitFor(() => expect(result.current.state.query).toBe('ab'));
    expect(result.current.state.canSearch).toBe(false);
  });

  it('Enter aplica al momento, sin esperar al retardo, y deja una entrada en el historial', () => {
    const { result } = setup();
    act(() => result.current.state.setText('quijote'));
    act(() => result.current.state.submit());
    expect(result.current.state.query).toBe('quijote');
    expect(result.current.state.canSearch).toBe(true);
    expect(result.current.search).toBe('?q=quijote');
    expect(result.current.navigationType).toBe('PUSH');
  });

  it('una sugerencia se aplica al momento', () => {
    const { result } = setup();
    act(() => result.current.state.applyQuery('Clásico'));
    expect(result.current.state.text).toBe('Clásico');
    expect(result.current.state.query).toBe('Clásico');
    expect(result.current.state.canSearch).toBe(true);
    expect(result.current.search).toBe('?q=Cl%C3%A1sico');
  });

  it('limpiar vacía el campo y quita ?q= de la URL', () => {
    const { result } = setup('/search?q=faro');
    act(() => result.current.state.clear());
    expect(result.current.state.text).toBe('');
    expect(result.current.state.query).toBe('');
    expect(result.current.state.canSearch).toBe(false);
    expect(result.current.search).toBe('');
  });

  it('un enlace de fuera con ?q= actualiza el campo y busca', async () => {
    const { result } = setup('/search?q=faro');
    act(() => result.current.navigate('/search?q=quijote'));
    await waitFor(() => expect(result.current.state.text).toBe('quijote'));
    expect(result.current.state.query).toBe('quijote');
    expect(result.current.state.canSearch).toBe(true);
    expect(result.current.search).toBe('?q=quijote');
  });

  it('volver atrás recupera la búsqueda anterior a un Enter', async () => {
    const { result } = setup('/search');
    act(() => result.current.state.setText('faro'));
    await waitFor(() => expect(result.current.search).toBe('?q=faro'), { timeout: 2000 });
    act(() => result.current.state.setText('quijote'));
    act(() => result.current.state.submit());
    expect(result.current.search).toBe('?q=quijote');
    act(() => result.current.navigate(-1));
    await waitFor(() => expect(result.current.state.text).toBe('faro'));
    expect(result.current.state.query).toBe('faro');
    expect(result.current.search).toBe('?q=faro');
  });
});
