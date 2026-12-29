import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Copy, Languages, RotateCcw, Settings2, TriangleAlert, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SegmentedControl, Switch } from '@/components/ui/Controls';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import {
  TRANSLATION_SCOPE_LABELS,
  TRANSLATION_WARNING_LABELS,
  type TranslationScope,
  type TranslationSegment,
} from '@/models';
import { ROUTES } from '@/navigation/routes';
import { usePreferences } from '@/settings/PreferencesContext';
import { TRANSLATION_STYLE_OPTIONS } from '@/settings/preferences';
import { glossaryKey } from '@/services/translations/glossary';
import {
  OPENROUTER_SECRET_ID,
  OpenRouterError,
  isOpenRouterConfigured,
} from '@/services/translations/openRouterService';
import { secretVault } from '@/services/security/secretVault';
import {
  describeTranslationError,
  findCachedTranslation,
  translateSegment,
  type TranslateSegmentResult,
  type TranslationErrorInfo,
  type TranslationInput,
  type TranslationRetryInfo,
} from '@/services/translations/translationService';
import { stripMarkup, sanitizeMarkup } from '@/services/translations/translationFormat';
import { languageName } from '@/services/translations/translationPrompt';
import { copyTextToClipboard } from '@/utils/clipboard';
import { ReaderSheet } from './ReaderSheet';

/** Clave de sessionStorage con el consentimiento de privacidad de la sesión. */
export const TRANSLATION_CONSENT_KEY = 'folio.translation.consent';
let sessionConsent = false;

/** True si en esta sesión ya se aceptó enviar fragmentos a OpenRouter. */
export function hasTranslationConsent(): boolean {
  if (sessionConsent) return true;
  try {
    return window.sessionStorage.getItem(TRANSLATION_CONSENT_KEY) === '1';
  } catch {
    return false;
  }
}

/** Guarda el consentimiento para el resto de la sesión (si se pidió recordarlo). */
export function grantTranslationConsent(remember: boolean): void {
  if (!remember) return;
  sessionConsent = true;
  try {
    window.sessionStorage.setItem(TRANSLATION_CONSENT_KEY, '1');
  } catch {
    // Sin sessionStorage el consentimiento vale solo para esta pantalla.
  }
}

/** Solo para pruebas: olvida el consentimiento en memoria y en la sesión. */
export function resetTranslationConsent(): void {
  sessionConsent = false;
  try {
    window.sessionStorage.removeItem(TRANSLATION_CONSENT_KEY);
  } catch {
    // Nada que borrar.
  }
}

/** Texto que se va a traducir: la selección o el párrafo que la contiene. */
export interface ReaderTranslationSource {
  /** Selección con marcado básico permitido (em, strong, a). */
  selectionText: string;
  /** Selección en texto plano normalizado. */
  selectionPlain: string;
  /** Párrafo completo que contiene la selección, si se pudo extraer. */
  paragraph: { text: string; plain: string; contextBefore?: string; contextAfter?: string } | null;
  chapter?: string | null;
  page?: number | null;
  /** CFI (EPUB) o localizador de página (PDF) donde está el fragmento. */
  location?: string | null;
}

export interface ReaderTranslationPanelProps {
  open: boolean;
  bookId: string;
  bookTitle?: string;
  source: ReaderTranslationSource | null;
  /** Idioma del libro (código ISO; «auto» si se desconoce). */
  languageFrom: string;
  onClose: () => void;
  /** Solo en EPUB: activa la vista bilingüe bajo el párrafo. */
  bilingual?: { enabled: boolean; onToggle: (enabled: boolean) => void } | null;
}

type Phase = 'idle' | 'loading' | 'consent' | 'done' | 'error';

async function checkReady(input: TranslationInput): Promise<TranslationErrorInfo | null> {
  if (!input.model?.trim()) {
    return describeTranslationError(
      new OpenRouterError('model-unavailable', 'No hay ningún modelo seleccionado en Ajustes › Traducción.'),
    );
  }
  if (!isOpenRouterConfigured()) {
    let status: Awaited<ReturnType<typeof secretVault.status>> = 'none';
    try {
      status = await secretVault.status(OPENROUTER_SECRET_ID);
    } catch {
      status = 'none';
    }
    if (status === 'locked') return describeTranslationError(new OpenRouterError('locked', ''));
    return describeTranslationError(new OpenRouterError('no-key', ''));
  }
  return null;
}

/**
 * Hoja de traducción breve del lector (EPUB y PDF): cita el original, muestra
 * la traducción debajo, avisa antes de enviar texto a OpenRouter, reutiliza
 * las traducciones guardadas sin llamar a la API, explica los errores con
 * claridad y permite copiar, reintentar o abrir Ajustes › Traducción.
 */
export function ReaderTranslationPanel({
  open,
  bookId,
  bookTitle,
  source,
  languageFrom,
  onClose,
  bilingual,
}: ReaderTranslationPanelProps) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { glossary, saveTranslationSegment } = useLibrary();
  const { preferences } = usePreferences();
  const translation = preferences.translation;
  const languageTo = translation.targetLanguage;

  const [scope, setScope] = useState<TranslationScope>('selection');
  const [phase, setPhase] = useState<Phase>('idle');
  const [result, setResult] = useState<TranslateSegmentResult | null>(null);
  const [errorInfo, setErrorInfo] = useState<TranslationErrorInfo | null>(null);
  const [retryInfo, setRetryInfo] = useState<TranslationRetryInfo | null>(null);
  const [remember, setRemember] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const tokenRef = useRef(0);
  const saveRef = useRef(saveTranslationSegment);
  saveRef.current = saveTranslationSegment;

  // Cada selección nueva empieza traduciendo solo lo seleccionado.
  const sourceKey = `${source?.selectionPlain ?? ''}|${source?.location ?? ''}|${source?.page ?? ''}`;
  useEffect(() => {
    if (open) setScope('selection');
  }, [open, sourceKey]);

  // Al cerrar se cancela cualquier petición en curso.
  useEffect(() => {
    if (open) return undefined;
    tokenRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    return undefined;
  }, [open]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const hasParagraph = Boolean(source?.paragraph && source.paragraph.plain !== source.selectionPlain);

  const buildInput = useCallback(
    (nextScope: TranslationScope): TranslationInput | null => {
      if (!source) return null;
      const useParagraph = nextScope === 'paragraph' && hasParagraph && source.paragraph;
      const paragraph = useParagraph ? source.paragraph : null;
      const sourceText = paragraph ? paragraph.text : source.selectionText;
      const sourcePlain = paragraph ? paragraph.plain : source.selectionPlain;
      if (!sourcePlain.trim()) return null;
      return {
        bookId,
        scope: paragraph ? 'paragraph' : 'selection',
        sourceText: sourceText || sourcePlain,
        sourcePlain,
        languageFrom,
        languageTo: translation.targetLanguage,
        model: translation.model,
        style: translation.style,
        contextBefore: translation.contextBefore ? (source.paragraph?.contextBefore ?? undefined) : undefined,
        contextAfter: translation.contextAfter ? (source.paragraph?.contextAfter ?? undefined) : undefined,
        glossary,
        preserveTags: translation.preserveTags,
        retries: translation.retries,
        chapter: source.chapter ?? undefined,
        page: source.page ?? undefined,
        location: source.location ?? undefined,
      };
    },
    [bookId, glossary, hasParagraph, languageFrom, source, translation],
  );

  const run = useCallback(async (input: TranslationInput) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const token = tokenRef.current + 1;
    tokenRef.current = token;
    setPhase('loading');
    setErrorInfo(null);
    setRetryInfo(null);
    try {
      const response = await translateSegment(input, {
        signal: controller.signal,
        onRetry: (info) => {
          if (tokenRef.current === token) setRetryInfo(info);
        },
        save: async (segment) => {
          await saveRef.current(segment);
        },
      });
      if (tokenRef.current !== token) return;
      setResult(response);
      setPhase('done');
    } catch (error) {
      if (tokenRef.current !== token) return;
      const described = describeTranslationError(error);
      if (described.code === 'cancelled') return;
      setErrorInfo(described);
      setPhase('error');
    }
  }, []);

  // Al abrir o cambiar de fragmento/párrafo: caché primero, luego aviso y envío.
  useEffect(() => {
    if (!open || !source) {
      setPhase('idle');
      return undefined;
    }
    const input = buildInput(scope);
    if (!input) {
      setPhase('idle');
      return undefined;
    }
    let cancelled = false;
    setResult(null);
    setErrorInfo(null);
    setRetryInfo(null);
    setPhase('loading');
    const prepare = async () => {
      const cached = await findCachedTranslation(input).catch(() => null);
      if (cancelled) return;
      if (cached) {
        setResult({ segment: cached, cached: true });
        setPhase('done');
        return;
      }
      const problem = await checkReady(input);
      if (cancelled) return;
      if (problem) {
        setErrorInfo(problem);
        setPhase('error');
        return;
      }
      if (!hasTranslationConsent()) {
        setPhase('consent');
        return;
      }
      await run(input);
    };
    void prepare();
    return () => {
      cancelled = true;
    };
  }, [open, source, scope, buildInput, run]);

  const handleClose = useCallback(() => {
    tokenRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    onClose();
  }, [onClose]);

  const acceptConsent = useCallback(() => {
    grantTranslationConsent(remember);
    const input = buildInput(scope);
    if (input) void run(input);
  }, [buildInput, remember, run, scope]);

  const retry = useCallback(() => {
    const input = buildInput(scope);
    if (input) void run(input);
  }, [buildInput, run, scope]);

  const handleCopy = useCallback(async () => {
    if (!result) return;
    const ok = await copyTextToClipboard(stripMarkup(result.segment.translation));
    toast(ok ? 'Traducción copiada.' : 'No se pudo copiar la traducción.', { tone: ok ? 'success' : 'error' });
  }, [result, toast]);

  const openSettings = useCallback(() => {
    handleClose();
    navigate(ROUTES.settingsSection('traduccion'));
  }, [handleClose, navigate]);

  const originPlain = useMemo(() => {
    if (!source) return '';
    if (scope === 'paragraph' && source.paragraph) return source.paragraph.plain;
    return source.selectionPlain;
  }, [scope, source]);

  const styleLabel = TRANSLATION_STYLE_OPTIONS.find((option) => option.value === translation.style)?.label ?? '';
  const segment: TranslationSegment | null = result?.segment ?? null;
  const missedTerms = useMemo(() => {
    const terms = segment?.glossaryMissed ?? [];
    return terms.map((term) => {
      const entry = glossary.find((item) => glossaryKey(item.source) === glossaryKey(term));
      return entry ? `${entry.source} → ${entry.target}` : term;
    });
  }, [glossary, segment]);
  const warnings = segment?.warnings ?? [];

  return (
    <ReaderSheet
      open={open && Boolean(source)}
      title="Traducir"
      subtitle={bookTitle ? `«${bookTitle}»` : undefined}
      icon={<Languages size={18} />}
      onClose={handleClose}
      className="reader-sheet--translation"
    >
      {source && (
        <div className="reader-tr">
          <div className="reader-tr__meta">
            <span className="reader-tr__pair" lang={languageTo}>
              {languageName(languageFrom)} → {languageName(languageTo)}
            </span>
            {styleLabel && <span className="reader-tr__chip">{styleLabel}</span>}
          </div>

          {hasParagraph && (
            <SegmentedControl
              ariaLabel="Qué traducir"
              value={scope}
              options={[
                { value: 'selection', label: 'Fragmento' },
                { value: 'paragraph', label: 'Párrafo' },
              ]}
              onChange={(value) => setScope(value as TranslationScope)}
            />
          )}

          <section className="reader-tr__origin" aria-label="Texto original">
            <span className="reader-tr__label">Original</span>
            <p className="reader-tr__quote">{originPlain}</p>
          </section>

          {phase === 'loading' && (
            <div className="reader-tr__loading" role="status" aria-live="polite">
              <span className="reader-tr__spinner" aria-hidden="true" />
              <div>
                <p className="reader-tr__loading-title">
                  {retryInfo ? `Reintentando (${retryInfo.attempt}/${retryInfo.retries})…` : 'Traduciendo…'}
                </p>
                <p className="reader-tr__loading-text">
                  {retryInfo
                    ? `OpenRouter pidió esperar ${Math.round(retryInfo.waitMs / 1000)} s. Se volverá a intentar automáticamente.`
                    : `Enviando ${scope === 'paragraph' ? 'el párrafo' : 'el fragmento'} a OpenRouter.`}
                </p>
              </div>
            </div>
          )}

          {phase === 'consent' && (
            <section className="reader-tr__consent" aria-label="Aviso de privacidad">
              <h3 className="reader-tr__consent-title">Antes de enviar texto</h3>
              <p className="reader-tr__consent-text">
                Para traducir, {scope === 'paragraph' ? 'el párrafo seleccionado' : 'el fragmento seleccionado'} se
                enviará a OpenRouter y al proveedor del modelo que tengas configurado. Solo se envía este texto, nunca el
                libro completo. La traducción se guardará en este dispositivo para no volver a pedirla.
              </p>
              <label className="reader-tr__remember">
                <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
                <span>No volver a preguntar en esta sesión</span>
              </label>
              <div className="reader-tr__actions">
                <Button variant="primary" icon={<Languages size={16} />} onClick={acceptConsent}>
                  Enviar y traducir
                </Button>
                <Button variant="ghost" onClick={handleClose}>
                  Cancelar
                </Button>
              </div>
            </section>
          )}

          {phase === 'error' && errorInfo && (
            <section className="reader-tr__error" role="alert">
              <span className="reader-tr__error-icon" aria-hidden="true">
                <TriangleAlert size={18} />
              </span>
              <div className="reader-tr__error-body">
                <h3 className="reader-tr__error-title">{errorInfo.title}</h3>
                {errorInfo.detail && <p className="reader-tr__error-detail">{errorInfo.detail}</p>}
                {errorInfo.hint && <p className="reader-tr__error-hint">{errorInfo.hint}</p>}
                <div className="reader-tr__actions">
                  {errorInfo.canRetry && (
                    <Button variant="primary" size="sm" icon={<RotateCcw size={15} />} onClick={retry}>
                      Reintentar
                    </Button>
                  )}
                  {errorInfo.needsSettings && (
                    <Button variant="secondary" size="sm" icon={<Settings2 size={15} />} onClick={openSettings}>
                      Abrir Ajustes › Traducción
                    </Button>
                  )}
                </div>
              </div>
            </section>
          )}

          {phase === 'done' && result && segment && (
            <>
              <section className="reader-tr__result" aria-label="Traducción">
                <div className="reader-tr__result-head">
                  <span className="reader-tr__label">Traducción</span>
                  {result.cached && (
                    <span className="reader-tr__chip reader-tr__chip--saved">
                      <Check size={12} aria-hidden="true" /> Guardada
                    </span>
                  )}
                </div>
                <div
                  className="reader-tr__translation"
                  lang={segment.languageTo}
                  dangerouslySetInnerHTML={{ __html: sanitizeMarkup(segment.translation) }}
                />
                <p className="reader-tr__footnote">
                  {TRANSLATION_SCOPE_LABELS[segment.scope]} · {segment.model || 'modelo de OpenRouter'} ·{' '}
                  {segment.languageFrom.toUpperCase()} → {segment.languageTo.toUpperCase()}
                </p>
              </section>

              {warnings.length > 0 && (
                <ul className="reader-tr__notice reader-tr__notice--warn" aria-label="Avisos de formato">
                  {warnings.map((warning) => (
                    <li key={warning}>{TRANSLATION_WARNING_LABELS[warning] ?? warning}</li>
                  ))}
                </ul>
              )}

              {missedTerms.length > 0 && (
                <div className="reader-tr__notice reader-tr__notice--glossary" role="status">
                  <strong>El modelo no respetó el glosario:</strong>
                  <ul>
                    {missedTerms.map((term) => (
                      <li key={term}>{term}</li>
                    ))}
                  </ul>
                </div>
              )}

              {bilingual && segment.scope === 'paragraph' && (
                <section className="reader-tr__bilingual">
                  <Switch
                    checked={bilingual.enabled}
                    onChange={bilingual.onToggle}
                    label="Traducción bilingüe"
                    description="Muestra las traducciones guardadas bajo su párrafo original mientras lees."
                  />
                </section>
              )}

              <div className="reader-tr__actions">
                <Button variant="primary" icon={<Copy size={16} />} onClick={() => void handleCopy()}>
                  Copiar traducción
                </Button>
                <Button variant="ghost" icon={<X size={16} />} onClick={handleClose}>
                  Cerrar
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </ReaderSheet>
  );
}
