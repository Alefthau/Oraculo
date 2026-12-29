import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, BookOpenCheck, Languages, Lock, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { Book } from '@/models';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Controls';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/Toast';
import { ROUTES } from '@/navigation/routes';
import { usePreferences } from '@/settings/PreferencesContext';
import { TRANSLATION_LANGUAGES } from '@/settings/preferences';
import { extractBookFromFile, translationQueue } from '@/services/translations/book/queue';
import { buildTranslationPlan, SECONDS_PER_REQUEST } from '@/services/translations/book/plan';
import { TranslationSourceError, type ExtractedBook } from '@/services/translations/book/types';
import { languageName } from '@/services/translations/translationPrompt';
import { useOpenRouterVault, isVaultUsable } from '@/screens/settings/openrouter/useOpenRouterVault';
import { formatLanguage } from '@/utils/format';

interface TranslateBookDialogProps {
  open: boolean;
  book: Book | null;
  onClose: () => void;
}

type Phase = 'checking' | 'ready' | 'error';

interface DialogError {
  title: string;
  message: string;
}

function describeSourceError(error: unknown): DialogError {
  if (error instanceof TranslationSourceError) {
    switch (error.code) {
      case 'scanned':
        return {
          title: 'Este PDF no tiene texto que traducir',
          message:
            'Es un PDF escaneado: sus páginas son imágenes y no tienen una capa de texto que Pliego pueda leer. Hace falta un OCR, que Pliego todavía no incluye. Si tienes otra edición del libro con texto seleccionable, impórtala y vuelve a intentarlo.',
        };
      case 'empty':
        return {
          title: 'No se encontró texto en el libro',
          message:
            'El archivo no contiene capítulos con texto que se pueda traducir (puede ser solo imágenes, una portada o un índice vacío).',
        };
      case 'unsupported':
        return {
          title: 'Formato no admitido',
          message: 'Por ahora la traducción completa funciona con libros en EPUB o PDF con capa de texto.',
        };
      case 'corrupt':
        return {
          title: 'El archivo está dañado o no es válido',
          message: 'No se pudo leer la estructura del libro. Vuelve a importarlo desde «Añadir libros» e inténtalo de nuevo.',
        };
      case 'password':
        return {
          title: 'El libro está protegido con contraseña',
          message: 'Pliego no puede abrir archivos protegidos. Quita la protección o usa otra copia del libro.',
        };
      case 'no-file':
      case 'unreadable':
      default:
        return {
          title: 'No se pudo leer el archivo del libro',
          message: error.message || 'No se encontró el archivo guardado en este dispositivo. Vuelve a importarlo.',
        };
    }
  }
  return {
    title: 'No se pudo preparar la traducción',
    message: error instanceof Error && error.message ? error.message : 'Ocurrió un problema al leer el libro.',
  };
}

/**
 * Diálogo «Traducir libro…» (Fase 12): extrae el texto del EPUB o PDF, calcula
 * una estimación honesta (capítulos, bloques, peticiones y tiempo aproximado),
 * avisa de los límites gratuitos y de lo que se envía a OpenRouter, y solo
 * empieza cuando el usuario lo confirma expresamente.
 */
export function TranslateBookDialog({ open, book, onClose }: TranslateBookDialogProps) {
  const { preferences } = usePreferences();
  const { toast } = useToast();
  const vault = useOpenRouterVault();
  const usable = isVaultUsable(vault.status);
  const translation = preferences.translation;

  const [phase, setPhase] = useState<Phase>('checking');
  const [extracted, setExtracted] = useState<ExtractedBook | null>(null);
  const [error, setError] = useState<DialogError | null>(null);
  const [languageTo, setLanguageTo] = useState(translation.targetLanguage);
  const [model, setModel] = useState(translation.model || 'openrouter/free');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !book) return;
    let cancelled = false;
    setPhase('checking');
    setExtracted(null);
    setError(null);
    setConfirmed(false);
    setBusy(false);
    setLanguageTo(translation.targetLanguage);
    setModel(translation.model || 'openrouter/free');
    (async () => {
      try {
        if (book.isDemo) {
          throw new TranslationSourceError('no-file', 'Los libros de demostración no tienen archivo que traducir.');
        }
        if (book.format !== 'epub' && book.format !== 'pdf') {
          throw new TranslationSourceError('unsupported', 'Por ahora solo se pueden traducir libros en EPUB o PDF.');
        }
        const result = await extractBookFromFile(book);
        if (cancelled) return;
        if (result.chapters.every((chapter) => chapter.blocks.length === 0)) {
          throw new TranslationSourceError('empty', 'El libro no tiene bloques de texto que traducir.');
        }
        setExtracted(result);
        setPhase('ready');
      } catch (cause) {
        if (cancelled) return;
        setError(describeSourceError(cause));
        setPhase('error');
      }
    })();
    return () => {
      cancelled = true;
    };
    // Solo se reextrae al abrir el diálogo o cambiar de libro.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, book?.id]);

  const plan = useMemo(
    () => (extracted ? buildTranslationPlan(extracted, translation.blockSize) : null),
    [extracted, translation.blockSize],
  );

  const languageFrom = extracted?.language;
  const sameLanguage = Boolean(languageFrom && languageFrom !== 'und' && languageFrom === languageTo);
  const modelName = model.trim();
  const canStart = phase === 'ready' && usable && confirmed && Boolean(modelName) && Boolean(plan && plan.totalBlocks > 0) && !busy;

  const handleStart = async () => {
    if (!book || !extracted || !plan || !canStart) return;
    setBusy(true);
    try {
      await translationQueue.createJob({
        book,
        extracted,
        languageFrom: extracted.language ?? 'und',
        languageTo,
        options: {
          model: modelName,
          style: translation.style,
          blockSize: translation.blockSize,
          contextBefore: translation.contextBefore,
          contextAfter: translation.contextAfter,
          preserveTags: translation.preserveTags,
          retries: translation.retries,
          outputFormat: 'epub',
        },
        plan: {
          blocks: plan.blocks,
          chapters: plan.chapters,
          totalBlocks: plan.totalBlocks,
          totalChapters: plan.totalChapters,
        },
      });
      toast(`«${book.title}» añadido a la cola de traducción.`, { tone: 'success' });
      onClose();
    } catch (cause) {
      toast(cause instanceof Error && cause.message ? cause.message : 'No se pudo crear el trabajo de traducción.', {
        tone: 'error',
      });
      setBusy(false);
    }
  };

  const sourceLabel = extracted?.language
    ? `${formatLanguage(extracted.language)} · ${
        extracted.languageSource === 'metadata'
          ? 'según los metadatos del archivo'
          : extracted.languageSource === 'detected'
            ? 'detectado por el texto'
            : 'idioma sin identificar'
      }`
    : 'Sin identificar';

  return (
    <Dialog
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="Traducir libro completo"
      description={book ? `«${book.title}» · ${formatLanguage(languageFrom)} → ${languageName(languageTo)}` : undefined}
      icon={<Languages size={20} />}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            icon={<BookOpenCheck size={17} />}
            disabled={!canStart}
            loading={busy}
            onClick={() => void handleStart()}
          >
            Empezar traducción
          </Button>
        </>
      }
    >
      {phase === 'checking' && (
        <div className="translate-dialog__checking" role="status" aria-live="polite">
          <span className="translate-dialog__spinner" aria-hidden="true" />
          <p>Leyendo el texto del libro en este dispositivo…</p>
          <p className="settings-hint">No se envía nada a OpenRouter hasta que lo confirmes.</p>
        </div>
      )}

      {phase === 'error' && error && (
        <div className="translate-dialog__error" role="alert">
          <span className="translate-dialog__error-icon" aria-hidden="true">
            <AlertTriangle size={20} />
          </span>
          <div>
            <h3>{error.title}</h3>
            <p>{error.message}</p>
          </div>
        </div>
      )}

      {phase === 'ready' && extracted && plan && (
        <div className="translate-dialog">
          <div className="translate-dialog__summary">
            <div className="translate-dialog__summary-head">
              <Badge tone="outline">{extracted.format === 'epub' ? 'EPUB' : 'PDF'}</Badge>
              <Badge tone="brass">{extracted.author || 'Autor sin identificar'}</Badge>
              {extracted.languageSource === 'detected' && <Badge tone="neutral">Idioma detectado</Badge>}
            </div>
            <dl className="translate-dialog__facts">
              <div>
                <dt>Idioma original</dt>
                <dd>{sourceLabel}</dd>
              </div>
              <div>
                <dt>Capítulos</dt>
                <dd>{plan.totalChapters}</dd>
              </div>
              <div>
                <dt>Bloques de texto</dt>
                <dd>{plan.totalBlocks}</dd>
              </div>
              <div>
                <dt>Caracteres</dt>
                <dd>{plan.characters.toLocaleString('es-ES')}</dd>
              </div>
              <div>
                <dt>Peticiones estimadas</dt>
                <dd>{plan.estimatedRequests}</dd>
              </div>
              <div>
                <dt>Tiempo aproximado</dt>
                <dd>{plan.estimatedMinutes} min</dd>
              </div>
            </dl>
            <p className="settings-hint">
              Estimación aproximada: ~{SECONDS_PER_REQUEST} s por petición y tandas de ~{translation.blockSize} caracteres, sin cortar
              frases. El tiempo real depende del modelo, de tu conexión y de los límites de OpenRouter. Pliego no inventa cifras de
              tokens: el consumo de la sesión mostrará las peticiones reales y los tokens solo si la API los informa.
            </p>
          </div>

          <div className="translate-dialog__fields">
            <div className="field">
              <label className="field__label" htmlFor="translate-language">
                Idioma de destino
              </label>
              <Select
                id="translate-language"
                ariaLabel="Idioma de destino de la traducción completa"
                value={languageTo}
                options={TRANSLATION_LANGUAGES.map((language) => ({ value: language.code, label: language.label }))}
                onChange={(value) => setLanguageTo(value)}
              />
            </div>
            <div className="field">
              <label className="field__label" htmlFor="translate-model">
                Modelo de OpenRouter
              </label>
              <input
                id="translate-model"
                className="input"
                type="text"
                spellCheck={false}
                autoComplete="off"
                maxLength={200}
                value={model}
                onChange={(event) => setModel(event.target.value)}
              />
              <p className="settings-hint">
                Por defecto se usa el modelo de Ajustes › Traducción. Puedes cambiarlo aquí solo para este trabajo.
              </p>
            </div>
          </div>

          {sameLanguage && (
            <p className="translate-dialog__warning" role="status">
              <TriangleAlert size={16} aria-hidden="true" />
              El libro ya parece estar en {languageName(languageTo)}. Puedes seguir, pero la traducción puede no aportar nada.
            </p>
          )}

          {extracted.format === 'pdf' && (
            <div className="translate-dialog__note">
              <strong>PDF: texto, no maquetación.</strong> Pliego extrae la capa de texto con PDF.js y trata cada página como un
              capítulo. Al terminar guardará un EPUB reflowable traducido (sin reconstruir la maquetación exacta del PDF) y también
              podrás descargar el texto traducido por páginas desde el panel de Traducciones.
            </div>
          )}

          <div className="translate-dialog__note translate-dialog__limits">
            <strong>Límites gratuitos de OpenRouter (orientativos y variables).</strong> Los modelos gratuitos suelen permitir ~20
            peticiones por minuto y ~50 peticiones al día, según el modelo y tu cuenta. No hay gratuidad ilimitada: la cola espacia
            las peticiones por sí sola y, si OpenRouter responde 429, espera lo que indique o pausa el trabajo sin perder lo ya
            traducido para que lo reanudes más tarde.
          </div>

          {!usable && (
            <div className="translate-dialog__warning" role="status">
              <Lock size={16} aria-hidden="true" />
              <span>
                {vault.status === 'locked'
                  ? 'La bóveda está bloqueada. Desbloquea tu clave en Ajustes › Traducción para empezar.'
                  : 'Aún no hay una clave de OpenRouter utilizable en esta sesión. Configúrala en Ajustes › Traducción.'}{' '}
                <Link className="text-link" to={ROUTES.settingsSection('traduccion')} onClick={onClose}>
                  Ir a Ajustes › Traducción
                </Link>
              </span>
            </div>
          )}

          {(plan.exceedsFreeMinute || plan.exceedsFreeDay) && (
            <div className="translate-dialog__warning translate-dialog__warning--limit" role="status">
              <TriangleAlert size={16} aria-hidden="true" />
              <span>
                {plan.exceedsFreeDay ? (
                  <>
                    La estimación ({plan.estimatedRequests} peticiones) supera el cupo diario orientativo de los modelos gratuitos de
                    OpenRouter (~50 peticiones al día, variable según el modelo y tu cuenta). No hay gratuidad ilimitada: si OpenRouter
                    responde 429, el trabajo se pausará solo y podrás reanudarlo más tarde, sin perder lo ya traducido.
                  </>
                ) : (
                  <>
                    La estimación ({plan.estimatedRequests} peticiones) supera el límite orientativo por minuto (~20). La cola espacia
                    las peticiones automáticamente y, si aun así llega un 429, espera lo que indique OpenRouter y pausa si es demasiado.
                  </>
                )}
              </span>
            </div>
          )}

          <div className="privacy-note translate-dialog__privacy">
            <span className="privacy-note__icon" aria-hidden="true">
              <ShieldCheck size={18} />
            </span>
            <div>
              <p className="privacy-note__title">Qué se envía y adónde</p>
              <p className="privacy-note__text">
                Al empezar, Pliego enviará los fragmentos de este libro (unos {plan.estimatedRequests} envíos aproximados) a OpenRouter
                y al proveedor del modelo <code className="code-inline">{modelName || 'elegido'}</code>. No hay ningún servidor de
                Pliego de por medio y tu clave nunca aparece en la interfaz, en los registros ni en el texto enviado. Lo que ya esté
                traducido con el mismo idioma, modelo, estilo y glosario se reutiliza sin volver a pedirlo.
              </p>
            </div>
          </div>

          <label className="translate-dialog__confirm">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            <span>
              Entiendo que el texto de «{book?.title}» se enviará a OpenRouter y al proveedor del modelo para traducirlo, y que la cola
              solo avanza mientras la app está abierta.
            </span>
          </label>
        </div>
      )}
    </Dialog>
  );
}
