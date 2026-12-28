import { CheckCircle2, PlugZap, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { OPENROUTER_TEST_PROMPT } from '@/services/translations/openRouterService';
import type { OpenRouterTestState } from './useOpenRouterTest';

interface OpenRouterTestPanelProps {
  model: string;
  usable: boolean;
  state: OpenRouterTestState;
  busy: boolean;
  onRun: () => void;
}

/** Prueba real de conexión: petición mínima con el modelo elegido, sin simular nada. */
export function OpenRouterTestPanel({ model, usable, state, busy, onRun }: OpenRouterTestPanelProps) {
  const selected = model.trim();
  const canRun = usable && Boolean(selected);

  return (
    <div className="openrouter-test">
      <div className="openrouter-test__bar">
        <Button variant="primary" icon={<PlugZap size={16} />} loading={busy} disabled={!canRun} onClick={onRun}>
          Probar conexión
        </Button>
        {canRun ? (
          <p className="openrouter-test__target">
            Se enviará una petición mínima a <code className="code-inline">/chat/completions</code> con el modelo{' '}
            <code className="code-inline">{selected}</code>.
          </p>
        ) : (
          <p className="settings-hint">
            {usable
              ? 'Elige un modelo para probar la conversación. Para comprobar solo la clave, usa «Cargar modelos» en el bloque del modelo.'
              : 'Guarda o desbloquea tu clave de OpenRouter para poder probar la conexión.'}
          </p>
        )}
      </div>

      {busy && (
        <p className="settings-inline-status" role="status">
          Enviando la frase de prueba a OpenRouter…
        </p>
      )}

      {state.kind === 'success' && state.result.kind === 'chat' && (
        <div className="openrouter-result openrouter-result--success" role="status">
          <span className="openrouter-result__icon" aria-hidden="true">
            <CheckCircle2 size={20} />
          </span>
          <div className="openrouter-result__body">
            <p className="openrouter-result__title">Conexión correcta</p>
            <p className="openrouter-result__text">
              {state.result.model} respondió «{state.result.reply}» en {state.result.latencyMs} ms.
            </p>
            {state.result.model !== selected && (
              <p className="openrouter-result__text">
                Pediste <code className="code-inline">{selected}</code> y respondió <code className="code-inline">{state.result.model}</code>:
                es lo normal cuando el modelo es un router.
              </p>
            )}
            {state.result.usage?.totalTokens != null && (
              <p className="openrouter-result__meta">
                {state.result.usage.totalTokens} tokens ({state.result.usage.promptTokens ?? '?'} de entrada,{' '}
                {state.result.usage.completionTokens ?? '?'} de salida)
              </p>
            )}
            <p className="openrouter-result__privacy">
              Solo se envió la frase de prueba fija «{OPENROUTER_TEST_PROMPT}». Ningún texto de tus libros ha salido del dispositivo.
            </p>
          </div>
        </div>
      )}

      {state.kind === 'success' && state.result.kind === 'models' && (
        <div className="openrouter-result openrouter-result--success" role="status">
          <span className="openrouter-result__icon" aria-hidden="true">
            <CheckCircle2 size={20} />
          </span>
          <div className="openrouter-result__body">
            <p className="openrouter-result__title">Clave válida · catálogo recibido</p>
            <p className="openrouter-result__text">
              OpenRouter devolvió {state.result.modelCount} modelos ({state.result.freeModelCount} gratuitos) en {state.result.latencyMs} ms
              {state.result.hasFreeRouter ? ', con router gratuito disponible' : ''}.
            </p>
            <p className="openrouter-result__privacy">Solo se descargó el catálogo público; no se envió ningún texto.</p>
          </div>
        </div>
      )}

      {state.kind === 'error' && (
        <div className="openrouter-result openrouter-result--error" role="alert">
          <span className="openrouter-result__icon" aria-hidden="true">
            <TriangleAlert size={20} />
          </span>
          <div className="openrouter-result__body">
            <p className="openrouter-result__title">{state.error.title}</p>
            <p className="openrouter-result__text">{state.error.detail}</p>
            <p className="openrouter-result__meta">
              {state.error.code}
              {state.error.status != null ? ` · HTTP ${state.error.status}` : ''}
              {state.error.retryAfterSeconds != null ? ` · espera ${state.error.retryAfterSeconds} s` : ''}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
