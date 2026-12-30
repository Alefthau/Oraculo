import { useEffect, useMemo, useState } from 'react';
import {
  CircleCheck,
  CircleDashed,
  Clock,
  Globe,
  ListChecks,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  TriangleAlert,
  XCircle,
} from 'lucide-react';
import type { Book, MetadataJob } from '@/models';
import { METADATA_STATUS_LABELS } from '@/models';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import { getAuthorLine } from '@/library/selectors';
import { metadataQueue } from '@/services/metadata/queue';
import { useMetadataQueue } from '@/services/metadata/useMetadataQueue';

/** ¿Le falta buscar metadatos a este libro? (sin estado, pendiente, sin coincidencias o con error) */
export function needsMetadata(book: Book): boolean {
  const status = book.metadataStatus;
  return !status || status === 'pending' || status === 'not_found' || status === 'error';
}
interface JobView {
  label: string;
  tone: BadgeTone;
  icon: React.ReactNode;
  action?: 'cancel' | 'retry' | 'review';
}
function jobView(job: MetadataJob): JobView {
  switch (job.status) {
    case 'queued':
      return { label: 'En cola', tone: 'outline', icon: <Clock size={12} aria-hidden="true" />, action: 'cancel' };
    case 'running':
      return { label: 'Buscando…', tone: 'accent', icon: <LoaderCircle size={12} className="spin" aria-hidden="true" />, action: 'cancel' };
    case 'review':
      return { label: `Por revisar${job.score != null ? ` · ${job.score} %` : ''}`, tone: 'warning', icon: <TriangleAlert size={12} aria-hidden="true" />, action: 'review' };
    case 'failed':
      return { label: 'Falló', tone: 'danger', icon: <XCircle size={12} aria-hidden="true" />, action: 'retry' };
    case 'cancelled':
      return { label: 'Cancelado', tone: 'neutral', icon: <CircleDashed size={12} aria-hidden="true" />, action: 'retry' };
    case 'done':
    default:
      return job.outcome === 'not_found'
        ? { label: 'Sin coincidencias', tone: 'outline', icon: <CircleDashed size={12} aria-hidden="true" />, action: 'retry' }
        : { label: 'Aplicado', tone: 'success', icon: <CircleCheck size={12} aria-hidden="true" /> };
  }
}

export interface MetadataBatchDialogProps {
  open: boolean;
  onClose: () => void;
  /** Abre la ficha del libro con el candidato guardado para revisar. */
  onReview: (bookId: string) => void;
}
/**
 * Panel de búsqueda de metadatos en lote: elegir libros (o «todos los que no
 * tienen metadatos»), encolarlos en Open Library, ver contadores en vivo y
 * pausar, reanudar, cancelar, reintentar o revisar cada trabajo.
 */
export function MetadataBatchDialog({ open, onClose, onReview }: MetadataBatchDialogProps) {
  const { books, authorsById, tagsById } = useLibrary();
  const queue = useMetadataQueue();
  const { toast } = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const lookup = useMemo(() => ({ authorsById, tagsById }), [authorsById, tagsById]);
  const candidates = useMemo(() => books.filter((book) => !book.isDemo), [books]);
  const missing = useMemo(() => candidates.filter(needsMetadata), [candidates]);
  const jobsByBook = useMemo(() => {
    const map = new Map<string, MetadataJob>();
    for (const job of queue.jobs) map.set(job.bookId, job);
    return map;
  }, [queue.jobs]);
  const counters = queue.counters;

  useEffect(() => {
    setSelected((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set([...prev].filter((id) => candidates.some((book) => book.id === id)));
      return valid.size === prev.size ? prev : valid;
    });
  }, [candidates]);

  const toggle = (bookId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  };
  const selectMissing = () => setSelected(new Set(missing.map((book) => book.id)));
  const selectAll = () => setSelected(new Set(candidates.map((book) => book.id)));
  const clearSelection = () => setSelected(new Set());

  const handleStart = async () => {
    if (selected.size === 0) {
      toast('Elige al menos un libro para buscar sus metadatos.', { tone: 'error' });
      return;
    }
    setBusy(true);
    try {
      const created = await metadataQueue.enqueue([...selected]);
      if (created.length === 0) toast('Los libros elegidos ya tienen una búsqueda en curso.');
      else toast(`Búsqueda iniciada para ${created.length} ${created.length === 1 ? 'libro' : 'libros'}.`, { tone: 'success' });
      setSelected(new Set());
    } catch {
      toast('No se pudo iniciar la búsqueda en lote.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRetryAll = async () => {
    const count = await metadataQueue.retryFailed();
    toast(count > 0 ? `Reintentando ${count} ${count === 1 ? 'libro' : 'libros'}.` : 'No hay trabajos que reintentar.');
  };
  const handleClearFinished = async () => {
    const count = await metadataQueue.clearFinished();
    toast(count > 0 ? `${count} ${count === 1 ? 'trabajo terminado' : 'trabajos terminados'} retirados del panel.` : 'No hay trabajos terminados.');
  };
  const handleReview = (bookId: string) => {
    onReview(bookId);
    onClose();
  };
  const [accepting, setAccepting] = useState(false);
  const handleAcceptAll = async () => {
    if (accepting) return;
    setAccepting(true);
    try {
      const count = await metadataQueue.acceptAllReview();
      toast(
        count > 0
          ? `Se ${count === 1 ? 'aplicó 1 libro' : `aplicaron ${count} libros`} con su candidato. Los campos bloqueados no se han tocado.`
          : 'No hay candidatos por revisar que aplicar.',
        { tone: count > 0 ? 'success' : 'info' },
      );
    } catch {
      toast('No se pudieron aplicar los candidatos por revisar.', { tone: 'error' });
    } finally {
      setAccepting(false);
    }
  };
  const handleAcceptOne = async (jobId: string) => {
    const done = await metadataQueue.acceptJob(jobId);
    toast(done ? 'Candidato aplicado. Los campos bloqueados no se han tocado.' : 'No se pudo aplicar ese candidato.', {
      tone: done ? 'success' : 'error',
    });
  };

  const hasActive = counters.queued + counters.running > 0;
  const hasFinished = counters.applied + counters.notFound + counters.failed + counters.cancelled > 0;
  const retryable = counters.failed + counters.cancelled + counters.notFound;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      icon={<ListChecks size={20} />}
      title="Metadatos en lote"
      description="Busca en Open Library los libros que elijas. Con un 95 % o más de coincidencia se aplican solos; el resto quedan para revisar y puedes aceptarlos con cualquier porcentaje: solo cambian los campos que no tengas bloqueados."
      footer={
        <div className="batch-foot">
          <span className="batch-foot__attribution">Datos: Open Library</span>
          <div className="batch-foot__actions">
            <Button
              variant="secondary"
              size="sm"
              icon={<CircleCheck size={15} />}
              loading={accepting}
              disabled={counters.review === 0}
              onClick={() => void handleAcceptAll()}
              data-testid="batch-accept-all"
            >
              Aceptar todos los de revisar ({counters.review})
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={queue.paused ? <Play size={15} /> : <Pause size={15} />}
              disabled={!hasActive}
              onClick={() => (queue.paused ? metadataQueue.resume() : metadataQueue.pause())}
            >
              {queue.paused ? 'Reanudar' : 'Pausar'}
            </Button>
            <Button variant="ghost" size="sm" icon={<RotateCcw size={15} />} disabled={retryable === 0} onClick={() => void handleRetryAll()}>
              Reintentar fallidos
            </Button>
            <Button variant="ghost" size="sm" icon={<Trash2 size={15} />} disabled={!hasFinished} onClick={() => void handleClearFinished()}>
              Limpiar finalizados
            </Button>
            <Button variant="secondary" size="sm" onClick={onClose}>
              Cerrar
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<Sparkles size={15} />}
              loading={busy}
              disabled={selected.size === 0}
              onClick={() => void handleStart()}
            >
              Iniciar búsqueda
            </Button>
          </div>
        </div>
      }
    >
      <div className="batch" data-testid="metadata-batch">
        <div className="batch-counters" role="status" aria-live="polite" data-testid="batch-counters">
          <span className="batch-counter">
            <Clock size={14} aria-hidden="true" />
            En cola <strong data-counter="queued">{counters.queued}</strong>
          </span>
          <span className="batch-counter">
            <LoaderCircle size={14} aria-hidden="true" />
            En curso <strong data-counter="running">{counters.running}</strong>
          </span>
          <span className="batch-counter batch-counter--ok">
            <CircleCheck size={14} aria-hidden="true" />
            Aplicados <strong data-counter="applied">{counters.applied}</strong>
          </span>
          <span className="batch-counter batch-counter--warn">
            <TriangleAlert size={14} aria-hidden="true" />
            Por revisar <strong data-counter="review">{counters.review}</strong>
          </span>
          <span className="batch-counter">
            <CircleDashed size={14} aria-hidden="true" />
            Sin coincidencias <strong data-counter="notFound">{counters.notFound}</strong>
          </span>
          <span className="batch-counter batch-counter--bad">
            <XCircle size={14} aria-hidden="true" />
            Fallidos <strong data-counter="failed">{counters.failed}</strong>
          </span>
          {queue.paused && <Badge tone="brass">En pausa</Badge>}
        </div>

        <div className="batch-toolbar">
          <div className="batch-toolbar__select">
            <Button variant="soft" size="sm" icon={<Sparkles size={14} />} onClick={selectMissing} disabled={missing.length === 0}>
              Todos los que no tienen metadatos ({missing.length})
            </Button>
            <Button variant="ghost" size="sm" onClick={selectAll}>
              Todos
            </Button>
            <Button variant="ghost" size="sm" onClick={clearSelection} disabled={selected.size === 0}>
              Ninguno
            </Button>
          </div>
          <span className="batch-toolbar__count" data-testid="batch-selected-count">
            {selected.size} {selected.size === 1 ? 'seleccionado' : 'seleccionados'}
          </span>
        </div>

        {candidates.length === 0 ? (
          <p className="batch__empty">No hay libros en tu biblioteca para buscar metadatos (los datos de demostración no se consultan).</p>
        ) : (
          <ul className="batch-list">
            {candidates.map((book) => {
              const job = jobsByBook.get(book.id);
              const view = job ? jobView(job) : undefined;
              const authorLine = getAuthorLine(book, lookup);
              return (
                <li key={book.id} className="batch-row" data-testid="batch-row" data-book-id={book.id}>
                  <label className="batch-row__check">
                    <input
                      type="checkbox"
                      checked={selected.has(book.id)}
                      aria-label={`Seleccionar ${book.title}`}
                      onChange={() => toggle(book.id)}
                    />
                    <span className="batch-row__text">
                      <span className="batch-row__title">{book.title}</span>
                      <span className="batch-row__author">{authorLine}</span>
                    </span>
                  </label>
                  <span className="batch-row__status">
                    {view ? (
                      <>
                        <Badge tone={view.tone} icon={view.icon}>
                          {view.label}
                        </Badge>
                        {view.action === 'cancel' && job && (
                          <Button variant="ghost" size="sm" onClick={() => void metadataQueue.cancelJob(job.id)}>
                            Cancelar
                          </Button>
                        )}
                        {view.action === 'retry' && job && (
                          <Button variant="ghost" size="sm" icon={<RotateCcw size={13} />} onClick={() => void metadataQueue.retryJob(job.id)}>
                            Reintentar
                          </Button>
                        )}
                        {view.action === 'review' && (
                          <>
                            <Button variant="secondary" size="sm" onClick={() => handleReview(book.id)}>
                              Revisar
                            </Button>
                            {job && (
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={<CircleCheck size={13} />}
                                onClick={() => void handleAcceptOne(job.id)}
                                data-testid="batch-accept-job"
                              >
                                Aceptar
                              </Button>
                            )}
                          </>
                        )}
                      </>
                    ) : book.metadataStatus ? (
                      <Badge tone={book.metadataStatus === 'matched' ? 'success' : 'outline'}>
                        {METADATA_STATUS_LABELS[book.metadataStatus]}
                      </Badge>
                    ) : (
                      <span className="batch-row__muted">Sin metadatos</span>
                    )}
                  </span>
                  {job?.status === 'done' && job.outcome === 'not_found' && job.candidate && (
                    <span className="batch-row__status">
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<CircleCheck size={13} />}
                        onClick={() => void handleAcceptOne(job.id)}
                        data-testid="batch-accept-job"
                      >
                        Aplicar de todos modos{job.score != null ? ` (${job.score} %)` : ''}
                      </Button>
                    </span>
                  )}
                  {job?.status === 'failed' && job.error && (
                    <span className="batch-row__error" role="note">
                      {job.error}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

/** Aviso en la biblioteca mientras la cola de metadatos tiene trabajo pendiente. */
export function ActiveMetadataBanner({ onOpen }: { onOpen: () => void }) {
  const queue = useMetadataQueue();
  const active = queue.counters.queued + queue.counters.running;
  if (active === 0) return null;
  return (
    <div className="demo-banner metadata-banner" role="status" data-testid="metadata-banner">
      <span className="demo-banner__icon" aria-hidden="true">
        <Globe size={17} />
      </span>
      <p className="demo-banner__text">
        <strong>Metadatos en lote.</strong> {queue.counters.running > 0 ? `${queue.counters.running} en curso` : ''}
        {queue.counters.running > 0 && queue.counters.queued > 0 ? ' · ' : ''}
        {queue.counters.queued > 0 ? `${queue.counters.queued} en cola` : ''}
        {queue.paused ? ' · En pausa' : ''}
      </p>
      <Button variant="ghost" size="sm" icon={<RefreshCw size={14} />} onClick={onOpen}>
        Ver lote
      </Button>
    </div>
  );
}
