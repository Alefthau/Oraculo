import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Búsqueda de la biblioteca: el campo escribe al instante, pero la consulta
 * que se lanza espera un poco y solo se ejecuta a partir de 4 letras.
 */

/** Letras (sin contar espacios en los extremos) necesarias para buscar. */
export const MIN_SEARCH_LENGTH = 4;
/** Espera desde la última tecla antes de lanzar la búsqueda y escribir la URL. */
export const SEARCH_DEBOUNCE_MS = 280;

export interface SearchQuery {
  /** Texto que muestra el campo: cambia al instante con cada tecla. */
  text: string;
  /** Cambia el texto del campo (no toca la URL ni busca todavía). */
  setText: (value: string) => void;
  /** Consulta retrasada y diferida, ya recortada, con la que se busca. */
  query: string;
  /** `query` tiene al menos `MIN_SEARCH_LENGTH` letras. */
  canSearch: boolean;
  /** Aplica el texto al momento y lo deja en la URL (Enter). */
  submit: () => void;
  /** Aplica al momento una búsqueda ya escrita (sugerencias) y la deja en la URL. */
  applyQuery: (value: string) => void;
  /** Vacía el campo y quita `?q=` de la URL. */
  clear: () => void;
}

/** Copia los parámetros de la URL cambiando solo `q`. */
function withQuery(params: URLSearchParams, value: string): URLSearchParams {
  const next = new URLSearchParams(params);
  if (value) next.set('q', value);
  else next.delete('q');
  return next;
}

export function useSearchQuery(): SearchQuery {
  const [params, setParams] = useSearchParams();
  const urlQuery = params.get('q') ?? '';

  const [text, setTextState] = useState(urlQuery);
  const [settled, setSettled] = useState(urlQuery.trim());
  const deferred = useDeferredValue(settled);

  // Valores frescos para los efectos, que no deben depender de la identidad de
  // `setParams` (cambia al navegar) ni provocar escrituras circulares.
  const urlQueryRef = useRef(urlQuery);
  urlQueryRef.current = urlQuery;
  const settledRef = useRef(settled);
  settledRef.current = settled;
  /** Última consulta que ya se ha reconciliado con la URL. */
  const syncedRef = useRef(settled);
  /** Último `?q=` visto en la URL, para distinguir cambios de fuera. */
  const lastUrlQueryRef = useRef(urlQuery);

  // 1) Retardo: el texto se ve al instante; la búsqueda espera a la última tecla.
  useEffect(() => {
    const trimmed = text.trim();
    if (trimmed === settled) return;
    const timer = window.setTimeout(() => setSettled(trimmed), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [text, settled]);

  // 2) Cambios de fuera en la URL (enlace con ?q=, atrás/adelante, otra pantalla).
  useEffect(() => {
    if (urlQuery === lastUrlQueryRef.current) return;
    lastUrlQueryRef.current = urlQuery;
    if (urlQuery === settledRef.current) return;
    setTextState(urlQuery);
    setSettled(urlQuery.trim());
  }, [urlQuery]);

  // 3) La consulta asentada se escribe en la URL con retardo, para poder
  //    compartir o recargar la búsqueda sin tocar la URL en cada tecla.
  useEffect(() => {
    if (settled === syncedRef.current) return;
    syncedRef.current = settled;
    if (urlQueryRef.current === settled) return;
    setParams((prev) => withQuery(prev, settled), { replace: true });
  }, [settled, setParams]);

  const applyQuery = (value: string, replace: boolean) => {
    const next = value.trim();
    setTextState(next);
    setSettled(next);
    // La URL se escribe aquí mismo: el efecto de sincronía no debe repetirla.
    syncedRef.current = next;
    if (urlQueryRef.current === next) return;
    setParams((prev) => withQuery(prev, next), { replace });
  };

  return {
    text,
    setText: setTextState,
    query: deferred,
    canSearch: deferred.length >= MIN_SEARCH_LENGTH,
    submit: () => applyQuery(text, false),
    applyQuery: (value: string) => applyQuery(value, false),
    clear: () => applyQuery('', true),
  };
}
