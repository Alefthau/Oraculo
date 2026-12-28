import { useCallback, useEffect, useState } from 'react';
import {
  describeOpenRouterError,
  testConnection,
  type ConnectionTestResult,
  type OpenRouterErrorDescription,
} from '@/services/translations/openRouterService';

export type OpenRouterTestState =
  | { kind: 'idle' }
  | { kind: 'success'; result: ConnectionTestResult }
  | { kind: 'error'; error: OpenRouterErrorDescription };

/**
 * Ejecuta la prueba real de conexión con el modelo elegido (petición mínima a
 * `/chat/completions`). Si no hay modelo, `testConnection` consulta el catálogo;
 * la interfaz solo habilita el botón cuando hay clave y modelo.
 */
export function useOpenRouterTest(model: string, usable: boolean) {
  const [state, setState] = useState<OpenRouterTestState>({ kind: 'idle' });
  const [busy, setBusy] = useState(false);
  const selected = model.trim();

  useEffect(() => {
    setState({ kind: 'idle' });
  }, [selected, usable]);

  const run = useCallback(async () => {
    if (!usable || !selected) return;
    setBusy(true);
    setState({ kind: 'idle' });
    try {
      const result = await testConnection(selected);
      setState({ kind: 'success', result });
    } catch (cause) {
      setState({ kind: 'error', error: describeOpenRouterError(cause) });
    } finally {
      setBusy(false);
    }
  }, [selected, usable]);

  return { state, busy, run };
}
