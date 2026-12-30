import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, CircleAlert, LoaderCircle, NotebookPen } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { DiaryEditor } from '@/components/diary/DiaryEditor';
import { DIARY_TITLE_MAX } from '@/models';
import {
  createDiaryEntry,
  getDiaryEntry,
  isDiaryEntryEmpty,
  saveDiaryEntry,
} from '@/services/diary/diaryService';
import { ROUTES } from '@/navigation/routes';

type Phase = 'loading' | 'ready' | 'missing' | 'error';
type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

const AUTOSAVE_DELAY_MS = 800;

const SAVE_LABEL: Record<SaveState, string> = {
  idle: 'Sin cambios',
  dirty: 'Cambios sin guardar',
  saving: 'Guardando…',
  saved: 'Guardado',
  error: 'No se pudo guardar',
};

/**
 * Entrada del diario: título aparte y texto enriquecido con autoguardado.
 * La ruta «/diario/nueva» crea una entrada al primer guardado con contenido.
 */
export function DiaryEntryScreen() {
  const { entryId } = useParams<{ entryId: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();
  const initialId = entryId && entryId !== 'nueva' ? entryId : null;

  const [phase, setPhase] = useState<Phase>(initialId ? 'loading' : 'ready');
  const [title, setTitle] = useState('');
  const [initialHtml, setInitialHtml] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('idle');

  const idRef = useRef<string | null>(initialId);
  const titleRef = useRef('');
  const htmlRef = useRef('');
  const dirtyRef = useRef(false);
  const versionRef = useRef(0);
  const savingRef = useRef(false);
  const saveAgainRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Carga inicial de una entrada existente (no recarga tras crear la propia).
  useEffect(() => {
    if (!initialId) {
      setPhase('ready');
      return;
    }
    if (idRef.current !== initialId) return;
    let active = true;
    void (async () => {
      try {
        const entry = await getDiaryEntry(initialId);
        if (!active) return;
        if (!entry) {
          setPhase('missing');
          return;
        }
        idRef.current = entry.id;
        titleRef.current = entry.title;
        htmlRef.current = entry.html;
        setTitle(entry.title);
        setInitialHtml(entry.html);
        setPhase('ready');
      } catch {
        if (active) setPhase('error');
      }
    })();
    return () => {
      active = false;
    };
  }, [initialId]);

  const flush = useCallback(
    async (options?: { navigateAfterCreate?: boolean }): Promise<void> => {
      const navigateAfterCreate = options?.navigateAfterCreate ?? true;
      if (timerRef.current != null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (!dirtyRef.current) return;
      if (savingRef.current) {
        saveAgainRef.current = true;
        return;
      }
      const payload = { title: titleRef.current, html: htmlRef.current };
      if (idRef.current == null && isDiaryEntryEmpty(payload)) {
        dirtyRef.current = false;
        if (mountedRef.current) setSaveState('idle');
        return;
      }
      const version = versionRef.current;
      savingRef.current = true;
      if (mountedRef.current) setSaveState('saving');
      try {
        if (idRef.current == null) {
          const created = await createDiaryEntry(payload);
          idRef.current = created.id;
          if (versionRef.current === version) {
            dirtyRef.current = false;
            if (mountedRef.current) setSaveState('saved');
          } else {
            saveAgainRef.current = true;
          }
          if (navigateAfterCreate && mountedRef.current) {
            // La dirección pasa a la de la entrada sin navegar por el router:
            // así el editor no se remonta ni se pierde lo que se está escribiendo.
            try {
              window.history.replaceState(window.history.state, '', `#${ROUTES.diaryEntry(created.id)}`);
            } catch {
              // Si el historial no admite el cambio, la entrada queda guardada igualmente.
            }
          }
        } else {
          const saved = await saveDiaryEntry(idRef.current, payload);
          if (!saved) {
            if (mountedRef.current) {
              setSaveState('error');
              toast('Esta entrada ya no existe: puede que se haya eliminado en otra pestaña.', { tone: 'error' });
            }
          } else if (versionRef.current === version) {
            dirtyRef.current = false;
            if (mountedRef.current) setSaveState('saved');
          } else {
            saveAgainRef.current = true;
          }
        }
      } catch (err) {
        if (mountedRef.current) {
          setSaveState('error');
          toast(err instanceof Error ? err.message : 'No se pudo guardar la entrada.', { tone: 'error' });
        }
      } finally {
        savingRef.current = false;
        if (saveAgainRef.current) {
          saveAgainRef.current = false;
          if (dirtyRef.current) void flush(options);
        }
      }
    },
    [navigate, toast],
  );

  const scheduleSave = useCallback(() => {
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void flush();
    }, AUTOSAVE_DELAY_MS);
  }, [flush]);

  const markDirty = useCallback(() => {
    versionRef.current += 1;
    dirtyRef.current = true;
    setSaveState('dirty');
    scheduleSave();
  }, [scheduleSave]);

  const handleTitleChange = useCallback(
    (value: string) => {
      titleRef.current = value;
      setTitle(value);
      markDirty();
    },
    [markDirty],
  );

  const handleHtmlChange = useCallback(
    (html: string) => {
      htmlRef.current = html;
      markDirty();
    },
    [markDirty],
  );

  // Guarda al ocultar la pestaña, al cerrar y al salir de la pantalla.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    const onBeforeUnload = () => {
      void flush({ navigateAfterCreate: false });
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [flush]);

  useEffect(
    () => () => {
      // Al desmontar no se navega: el guardado pendiente se escribe igualmente.
      void flush({ navigateAfterCreate: false });
    },
    [flush],
  );

  if (phase === 'loading') {
    return (
      <div className="diary-entry" aria-busy="true" aria-label="Abriendo la entrada">
        <div className="skeleton-head">
          <div className="skeleton" style={{ width: 140, height: 18, borderRadius: 6 }} />
          <div className="skeleton" style={{ width: '70%', height: 40, borderRadius: 10 }} />
        </div>
      </div>
    );
  }

  if (phase === 'missing') {
    return (
      <EmptyState
        icon={<NotebookPen size={28} />}
        title="Esta entrada ya no existe"
        text="Puede que la hayas eliminado desde el listado del diario."
        actions={
          <Button variant="primary" onClick={() => navigate(ROUTES.diary)}>
            Volver al diario
          </Button>
        }
      />
    );
  }

  if (phase === 'error') {
    return (
      <ErrorState
        title="No se pudo abrir la entrada"
        text="Revisa que el almacenamiento del dispositivo esté disponible."
        onRetry={() => window.location.reload()}
      />
    );
  }

  return (
    <div className="diary-entry">
      <div className="diary-entry__bar">
        <Link to={ROUTES.diary} className="diary-entry__back" data-testid="diary-back">
          <ArrowLeft size={17} aria-hidden="true" />
          <span>Volver al diario</span>
        </Link>
        <p
          className="diary-entry__status"
          data-testid="diary-save-status"
          data-state={saveState}
          role="status"
          aria-live="polite"
        >
          {saveState === 'saving' && <LoaderCircle size={15} className="diary-entry__spin" aria-hidden="true" />}
          {saveState === 'saved' && <Check size={15} aria-hidden="true" />}
          {saveState === 'error' && <CircleAlert size={15} aria-hidden="true" />}
          <span>{SAVE_LABEL[saveState]}</span>
        </p>
      </div>

      <input
        className="diary-title-input"
        type="text"
        value={title}
        onChange={(event) => handleTitleChange(event.target.value)}
        onBlur={() => void flush()}
        placeholder="Título de la entrada"
        aria-label="Título de la entrada"
        maxLength={DIARY_TITLE_MAX}
        data-testid="diary-title"
      />

      <DiaryEditor initialHtml={initialHtml} onChange={handleHtmlChange} onBlur={() => void flush()} />
    </div>
  );
}
