import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, RefreshCw, Search, TriangleAlert, X } from 'lucide-react';
import { Badge, Chip } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/utils/cn';
import {
  describeOpenRouterError,
  listModels,
  OPENROUTER_FREE_ROUTER_ID,
  type OpenRouterErrorDescription,
  type OpenRouterModel,
} from '@/services/translations/openRouterService';

const PAGE_SIZE = 40;

function formatContext(length: number): string {
  if (length >= 1_000_000) {
    const millions = length / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)} M de contexto`;
  }
  if (length >= 1000) return `${Math.round(length / 1000)} k de contexto`;
  return `${length} de contexto`;
}

function formatPricePerMillion(perToken: number): string {
  const perMillion = perToken * 1_000_000;
  if (perMillion >= 1) return `$${perMillion.toFixed(2)}`;
  return `$${perMillion.toFixed(perMillion >= 0.1 ? 2 : 3)}`;
}

function priceLabel(model: OpenRouterModel): string | null {
  if (model.isFree) return null;
  const { promptPricePerToken, completionPricePerToken } = model;
  if (promptPricePerToken == null && completionPricePerToken == null) return null;
  const prompt = promptPricePerToken != null ? formatPricePerMillion(promptPricePerToken) : '?';
  const completion = completionPricePerToken != null ? formatPricePerMillion(completionPricePerToken) : '?';
  return `${prompt} / ${completion} por millón de tokens`;
}

interface OpenRouterModelPanelProps {
  /** ID del modelo guardado en preferencias (vacío si no hay). */
  model: string;
  onSelect: (modelId: string) => void;
  /** True si hay clave utilizable (desbloqueada o en memoria). */
  canUseKey: boolean;
}

/**
 * Elección del modelo: ID manual o catálogo real de OpenRouter con búsqueda y
 * filtro de gratuitos. No fija nada de forma permanente: el modelo es solo un
 * ajuste que se puede cambiar cuando el catálogo de OpenRouter cambie.
 */
export function OpenRouterModelPanel({ model, onSelect, canUseKey }: OpenRouterModelPanelProps) {
  const { toast } = useToast();
  const [manualId, setManualId] = useState(model);
  const [models, setModels] = useState<OpenRouterModel[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<OpenRouterErrorDescription | null>(null);
  const [query, setQuery] = useState('');
  const [onlyFree, setOnlyFree] = useState(false);
  const [visible, setVisible] = useState(PAGE_SIZE);

  useEffect(() => {
    setManualId(model);
  }, [model]);

  const freeCount = useMemo(() => (models ?? []).filter((item) => item.isFree).length, [models]);

  const filtered = useMemo(() => {
    const list = models ?? [];
    const q = query.trim().toLowerCase();
    return list.filter((item) => {
      if (onlyFree && !item.isFree) return false;
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || item.id.toLowerCase().includes(q);
    });
  }, [models, onlyFree, query]);

  const freeRouter = filtered.find((item) => item.isFreeRouter) ?? null;
  const rest = filtered.filter((item) => !item.isFreeRouter);
  const shown = rest.slice(0, visible);
  const hasRouterInCatalog = (models ?? []).some((item) => item.isFreeRouter);
  const savedMissing = Boolean(models && models.length > 0 && model && !models.some((item) => item.id === model));
  const trimmedManual = manualId.trim();

  const handleLoad = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listModels();
      setModels(list);
      setVisible(PAGE_SIZE);
      const free = list.filter((item) => item.isFree).length;
      toast(`Catálogo de OpenRouter: ${list.length} modelos (${free} gratuitos).`, { tone: 'success' });
    } catch (cause) {
      setModels(null);
      setError(describeOpenRouterError(cause));
    } finally {
      setLoading(false);
    }
  };

  const choose = (id: string, message: string) => {
    onSelect(id);
    setManualId(id);
    toast(message, { tone: 'success', duration: 2600 });
  };

  const renderRow = (item: OpenRouterModel, highlight = false) => {
    const selected = item.id === model;
    const price = priceLabel(item);
    return (
      <li key={item.id}>
        <button
          type="button"
          className={cn('openrouter-model', highlight && 'openrouter-model--router', selected && 'is-active')}
          aria-pressed={selected}
          data-model-id={item.id}
          onClick={() => choose(item.id, `Modelo elegido: ${item.name}`)}
        >
          <span className="openrouter-model__main">
            <span className="openrouter-model__name">
              {item.name}
              {highlight && <Badge tone="accent">Router gratuito</Badge>}
            </span>
            <span className="openrouter-model__id">{item.id}</span>
          </span>
          <span className="openrouter-model__meta">
            {item.isFree && <Badge tone="success">Gratis</Badge>}
            {selected && <Badge tone="accent">Elegido</Badge>}
            {item.contextLength != null && <span className="openrouter-model__detail">{formatContext(item.contextLength)}</span>}
            {price && <span className="openrouter-model__detail">{price}</span>}
          </span>
        </button>
      </li>
    );
  };

  return (
    <div className="openrouter-model-panel">
      <div className="openrouter-model__current">
        <div>
          <p className="openrouter-model__current-label">Modelo elegido</p>
          {model ? (
            <code className="code-inline openrouter-model__current-id">{model}</code>
          ) : (
            <p className="openrouter-model__current-none">Sin seleccionar</p>
          )}
        </div>
        {model && (
          <Button variant="ghost" size="sm" icon={<X size={15} />} onClick={() => choose('', 'Modelo quitado. Elige otro cuando quieras.')}>
            Quitar
          </Button>
        )}
      </div>

      <div className="openrouter-model__manual">
        <div className="field openrouter-model__manual-field">
          <label className="field__label" htmlFor="openrouter-model-id">
            ID del modelo
          </label>
          <input
            id="openrouter-model-id"
            className="input"
            type="text"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={manualId}
            placeholder="p. ej. meta-llama/llama-3.1-8b-instruct:free"
            onChange={(event) => setManualId(event.target.value)}
          />
        </div>
        <Button
          variant="secondary"
          disabled={!trimmedManual || trimmedManual === model}
          onClick={() => choose(trimmedManual, `Modelo elegido: ${trimmedManual}`)}
        >
          Usar este ID
        </Button>
      </div>
      <p className="settings-hint">
        Puedes escribir el ID exacto que ves en <span className="code-inline">openrouter.ai/models</span> o consultar el catálogo real desde
        aquí. OpenRouter cambia su catálogo a menudo: si un modelo desaparece, elige otro sin perder tus ajustes.
      </p>

      <div className="openrouter-model__browser">
        <div className="openrouter-model__toolbar">
          <Button
            variant="secondary"
            icon={models ? <RefreshCw size={16} /> : <Download size={16} />}
            loading={loading}
            disabled={!canUseKey}
            title={canUseKey ? undefined : 'Guarda o desbloquea tu clave para consultar el catálogo'}
            onClick={() => void handleLoad()}
          >
            {models ? 'Actualizar catálogo' : 'Cargar modelos'}
          </Button>
          {!canUseKey && (
            <p className="settings-hint">
              El catálogo se consulta con tu clave: guárdala o desbloquéala para ver los modelos disponibles.
            </p>
          )}
          {canUseKey && models && (
            <p className="openrouter-model__count" role="status">
              {models.length} modelos · {freeCount} gratuitos
            </p>
          )}
        </div>

        {error && (
          <div className="openrouter-alert openrouter-alert--error" role="alert">
            <TriangleAlert size={17} aria-hidden="true" />
            <div>
              <p className="openrouter-alert__title">{error.title}</p>
              <p className="openrouter-alert__text">{error.detail}</p>
            </div>
          </div>
        )}

        {models && (
          <>
            {models.length === 0 ? (
              <p className="settings-inline-status">OpenRouter no ha devuelto ningún modelo en este momento.</p>
            ) : (
              <>
                <div className="openrouter-model__filters">
                  <div className="openrouter-model__search">
                    <Search size={16} aria-hidden="true" />
                    <input
                      id="openrouter-model-search"
                      className="input"
                      type="search"
                      aria-label="Buscar modelos por nombre o ID"
                      placeholder="Buscar por nombre o ID…"
                      value={query}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        setVisible(PAGE_SIZE);
                      }}
                    />
                  </div>
                  <Chip
                    active={onlyFree}
                    count={freeCount}
                    onClick={() => {
                      setOnlyFree((current) => !current);
                      setVisible(PAGE_SIZE);
                    }}
                  >
                    Solo gratuitos
                  </Chip>
                </div>

                {hasRouterInCatalog && (
                  <div className="openrouter-model__router">
                    <div className="openrouter-model__router-head">
                      <CheckCircle2 size={16} aria-hidden="true" />
                      <p>
                        <strong>Opción gratuita del router:</strong> <code className="code-inline">{OPENROUTER_FREE_ROUTER_ID}</code> reparte
                        cada petición entre los modelos gratuitos que estén disponibles en ese momento. Es la opción más estable si no
                        quieres depender de un modelo concreto que pueda desaparecer.
                      </p>
                    </div>
                    <ul className="openrouter-model__list">{freeRouter && renderRow(freeRouter, true)}</ul>
                  </div>
                )}

                {savedMissing && (
                  <p className="settings-hint">
                    El modelo elegido no aparece en el catálogo consultado. Puede haber cambiado de nombre o haber desaparecido; elige otro o
                    vuelve a cargar la lista.
                  </p>
                )}

                {shown.length === 0 && !freeRouter ? (
                  <p className="settings-inline-status">Ningún modelo coincide con el filtro.</p>
                ) : (
                  <ul className="openrouter-model__list">
                    {shown.map((item) => renderRow(item))}
                  </ul>
                )}

                {rest.length > visible && (
                  <div className="settings-actions">
                    <Button variant="ghost" onClick={() => setVisible((current) => current + PAGE_SIZE)}>
                      Mostrar más modelos ({rest.length - visible} restantes)
                    </Button>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {!models && !loading && !error && canUseKey && (
          <p className="settings-hint">
            Pulsa «Cargar modelos» para consultar <code className="code-inline">GET https://openrouter.ai/api/v1/models</code> con tu clave.
            Solo se descarga el catálogo público; no se envía ningún texto.
          </p>
        )}
      </div>
    </div>
  );
}
