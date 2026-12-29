import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Download, Languages, Pause, Play, RotateCcw, Trash2, X } from 'lucide-react';
import {
  TRANSLATION_PAUSE_REASON_LABELS,
  TRANSLATION_STATUS_LABELS,
  type Translation,
} from '@/models';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/Progress';
import { useToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { ROUTES } from '@/navigation/routes';
import { translationBlocksRepository } from '@/storage/repositories';
import { downloadTextFile } from '@/services/reading/annotationExport';
import { isOpenRouterConfigured } from '@/services/translations/openRouterService';
import { buildTranslatedText, safeEpubFileName } from '@/services/translations/book/buildTranslatedEpub';
import {
  jobBlocksText,
  jobEtaMinutes,
  jobIsActive,
  jobProgressPercent,
  jobProgressText,
  jobStatusTone,
  jobUsageText,
  jobsForBook,
  unfinishedJobs,
} from '@/services/translations/book/jobView';
import { translationQueue } from '@/services/translations/book/queue';
import { useTranslationQueue } from '@/services/translations/book/useTranslationQueue';
import { languageName } from '@/services/translations/translationPrompt';
import { formatLanguage, formatRelativeDate } from '@/utils/format';

interface ConfirmState {
  kind: 'cancel' | 'discard';
  job: Translation;
}

/** Descarga el texto traducido de un trabajo (útil sobre todo con PDF). */
async function downloadJobText(job: Translation): Promise<void> {
  const blocks = (await translationBlocksRepository.getByJob(job.id)).sort((a, b) => a.index - b.index);
  const chapters = (job.chapters ?? [])
    .map((chapter) => ({
      title: chapter.title,
      blocks: blocks
        .filter((block) => block.chapterIndex === chapter.index && block.status === 'done' && block.translation?.trim())
        .sort((a, b) => a.index - b.index)
        .map((block) => ({ translation: block.translation ?? '' })),
    }))
    .filter((chapter) => chapter.blocks.length > 0);
  if (chapters.length === 0) throw new Error('No hay texto traducido que descargar.');
  const title = job.titleSnapshot || 'Libro';
  const text = buildTranslatedText({
    title: `${title} (${languageName(job.languageTo)})`,
    originalTitle: title,
    languageLabel: languageName(job.languageTo),
    model: job.model ?? job.options?.model ?? 'modelo de OpenRouter',
    chapters,
    date: job.completedAt ?? job.updatedAt,
  });
  const base = safeEpubFileName(title, languageName(job.languageTo)).replace(/\.epub$/i, '');
  downloadTextFile(`${base}.txt`, text, 'text/plain;charset=utf-8');
}

interface JobCardProps {
  job: Translation;
  onAskConfirm: (state: ConfirmState) => void;
  onDownload: (job: Translation) => void;
}

function JobCard({ job, onAskConfirm, onDownload }: JobCardProps) {
  const snapshot = useTranslationQueue();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const active = jobIsActive(job);
  const percent = jobProgressPercent(job);
  const title = job.titleSnapshot || 'Traducción';
  const session = snapshot.activeJobId === job.id ? snapshot.session : null;
  const eta = jobEtaMinutes(job, session);
  const blocksText = jobBlocksText(job);
  const usageText = jobUsageText(job);
  const failedBlocks = job.failedBlocks ?? 0;
  const canResume = job.status === 'paused' || job.status === 'cancelled' || job.status === 'failed';

  const run = async (key: string, action: () => Promise<void>, successMessage?: string) => {
    setBusy(key);
    try {
      await action();
      if (successMessage) toast(successMessage);
    } catch (cause) {
      toast(cause instanceof Error && cause.message ? cause.message : 'No se pudo completar la acción.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const handleResume = () => {
    if (!isOpenRouterConfigured()) {
      toast('Falta la clave de OpenRouter o la bóveda está bloqueada. Desbloquéala en Ajustes › Traducción y vuelve a reanudar.', {
        tone: 'error',
      });
      return;
    }
    void run('resume', () => translationQueue.resumeJob(job.id), 'Traducción reanudada.');
  };

  return (
    <article
      className={`job-card${active ? ' is-active' : ''}`}
      data-testid="job-card"
      data-job-id={job.id}
      data-job-status={job.status}
      aria-label={`Trabajo de traducción: ${title}`}
    >
      <header className="job-card__head">
        <div className="job-card__titles">
          <h3 className="job-card__title">{title}</h3>
          <p className="job-card__meta">
            {formatLanguage(job.languageFrom)} → {formatLanguage(job.languageTo)} ·{' '}
            <code className="code-inline">{job.model || job.options?.model || 'modelo sin indicar'}</code>
            {job.sourceFormat ? ` · ${job.sourceFormat.toUpperCase()}` : ''}
          </p>
        </div>
        <div className="job-card__badges">
          <Badge tone={jobStatusTone(job)}>{TRANSLATION_STATUS_LABELS[job.status]}</Badge>
          {job.outputFormat === 'epub' && job.sourceFormat === 'pdf' && <Badge tone="outline">EPUB reflowable</Badge>}
        </div>
      </header>

      <div className="job-card__progress">
        <ProgressBar value={percent} size="sm" label={`Progreso de la traducción de ${title}: ${percent} %`} />
        <p className="job-card__progress-text">
          <span className="job-card__chapter" data-testid="job-progress">
            {jobProgressText(job)}
          </span>
          {blocksText && <span className="job-card__blocks">{blocksText}</span>}
          {eta != null && (
            <span className="job-card__eta" data-testid="job-eta">
              {eta <= 1 ? 'Queda ~1 min aprox.' : `Quedan ~${eta} min aprox.`}
            </span>
          )}
        </p>
      </div>

      {job.status === 'paused' && job.pauseReason && (
        <p className="job-card__reason" role="status" data-testid="job-pause-reason">
          {TRANSLATION_PAUSE_REASON_LABELS[job.pauseReason]}
        </p>
      )}
      {job.status === 'failed' && job.errorSummary && (
        <p className="job-card__error" role="alert">
          {job.errorSummary}
        </p>
      )}
      {job.status === 'paused' && job.lastError && job.pauseReason !== 'user' && job.pauseReason !== 'closed' && (
        <p className="job-card__error">Último error: {job.lastError}</p>
      )}
      {job.status === 'cancelled' && (
        <p className="job-card__reason">Se canceló; lo ya traducido se conserva y puedes reanudarla cuando quieras.</p>
      )}
      {job.status === 'completed' && (
        <p className="job-card__done">
          Terminada {formatRelativeDate(job.completedAt ?? job.updatedAt)}. El EPUB traducido está en tu biblioteca como un libro nuevo
          enlazado al original.
        </p>
      )}

      {usageText && (
        <p className="job-card__usage" data-testid="job-usage">
          {usageText}
        </p>
      )}

      <div className="job-card__actions">
        {active && (
          <Button
            variant="secondary"
            size="sm"
            icon={<Pause size={15} />}
            loading={busy === 'pause'}
            onClick={() => void run('pause', () => translationQueue.pauseJob(job.id), 'Traducción en pausa.')}
          >
            Pausar
          </Button>
        )}
        {failedBlocks > 0 && (job.status === 'failed' || job.status === 'paused') && (
          <Button
            variant="primary"
            size="sm"
            icon={<RotateCcw size={15} />}
            loading={busy === 'retry'}
            onClick={() => {
              if (!isOpenRouterConfigured()) {
                toast('Falta la clave de OpenRouter o la bóveda está bloqueada. Desbloquéala en Ajustes › Traducción y vuelve a intentarlo.', {
                  tone: 'error',
                });
                return;
              }
              void run('retry', () => translationQueue.retryFailed(job.id), 'Reintentando los bloques fallidos.');
            }}
          >
            Reintentar fallidos
          </Button>
        )}
        {canResume && failedBlocks === 0 && job.status !== 'failed' && (
          <Button
            variant="primary"
            size="sm"
            icon={<Play size={15} />}
            loading={busy === 'resume'}
            onClick={handleResume}
          >
            Reanudar
          </Button>
        )}
        {job.status === 'completed' && job.outputBookId && (
          <Link to={ROUTES.book(job.outputBookId)} className="btn btn--primary btn--sm" data-testid="job-open-book">
            <BookOpen size={15} aria-hidden="true" />
            <span className="btn__label">Abrir libro traducido</span>
          </Link>
        )}
        {job.status === 'completed' && (
          <Button
            variant="secondary"
            size="sm"
            icon={<Download size={15} />}
            loading={busy === 'download'}
            onClick={() => onDownload(job)}
          >
            Descargar texto
          </Button>
        )}
        {active && (
          <Button variant="ghost" size="sm" icon={<X size={15} />} onClick={() => onAskConfirm({ kind: 'cancel', job })}>
            Cancelar
          </Button>
        )}
        {!active && (
          <Button variant="ghost" size="sm" icon={<Trash2 size={15} />} onClick={() => onAskConfirm({ kind: 'discard', job })}>
            Eliminar trabajo
          </Button>
        )}
      </div>
    </article>
  );
}

interface TranslationJobsPanelProps {
  /** Si se indica, solo se muestran los trabajos de ese libro. */
  bookId?: string;
  /** Texto cuando no hay trabajos que mostrar. */
  emptyText?: string;
  /** Muestra la cabecera con el número de trabajos. */
  showHeading?: boolean;
  className?: string;
}

/**
 * Lista de trabajos de traducción de libro completo (Fase 12), con progreso,
 * consumo real de la sesión y acciones: pausar, reanudar, reintentar fallidos,
 * cancelar, abrir el EPUB traducido, descargar el texto o eliminar el trabajo.
 */
export function TranslationJobsPanel({ bookId, emptyText, showHeading = false, className }: TranslationJobsPanelProps) {
  const snapshot = useTranslationQueue();
  const { toast } = useToast();
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const jobs = bookId ? jobsForBook(snapshot.jobs, bookId) : snapshot.jobs;

  const handleConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      if (confirm.kind === 'cancel') {
        await translationQueue.cancelJob(confirm.job.id);
        toast('Traducción cancelada. Lo ya traducido se conserva.');
      } else {
        await translationQueue.discardJob(confirm.job.id);
        toast('Trabajo de traducción eliminado.');
      }
      setConfirm(null);
    } catch (cause) {
      toast(cause instanceof Error && cause.message ? cause.message : 'No se pudo completar la acción.', { tone: 'error' });
    } finally {
      setConfirmBusy(false);
    }
  };

  const handleDownload = async (job: Translation) => {
    try {
      await downloadJobText(job);
      toast('Texto traducido descargado.', { tone: 'success' });
    } catch (cause) {
      toast(cause instanceof Error && cause.message ? cause.message : 'No se pudo descargar el texto.', { tone: 'error' });
    }
  };

  return (
    <div className={`jobs${className ? ` ${className}` : ''}`}>
      {showHeading && (
        <div className="jobs__head">
          <h2 className="jobs__title">Trabajos de traducción</h2>
          <span className="jobs__count">{jobs.length}</span>
        </div>
      )}
      {jobs.length === 0 ? (
        <p className="jobs__empty">
          {emptyText ??
            'Todavía no hay traducciones de libros completos. Abre la ficha de un EPUB o un PDF con texto y pulsa «Traducir libro…».'}
        </p>
      ) : (
        <div className="jobs__list">
          {jobs.map((job) => (
            <JobCard key={job.id} job={job} onAskConfirm={setConfirm} onDownload={(item) => void handleDownload(item)} />
          ))}
        </div>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.kind === 'cancel' ? '¿Cancelar la traducción?' : '¿Eliminar este trabajo de traducción?'}
        description={
          confirm?.kind === 'cancel' ? (
            <p>Lo que ya se ha traducido se conserva. Podrás reanudar el trabajo más tarde desde este mismo panel.</p>
          ) : confirm?.job.outputBookId ? (
            <p>
              Se eliminará el trabajo y también el libro traducido guardado en tu biblioteca. El libro original y sus traducciones
              breves no se tocan.
            </p>
          ) : (
            <p>Se eliminarán el trabajo y los bloques de texto guardados para él. El libro original no se toca.</p>
          )
        }
        confirmLabel={confirm?.kind === 'cancel' ? 'Cancelar traducción' : 'Eliminar trabajo'}
        busy={confirmBusy}
        onConfirm={() => void handleConfirm()}
        onClose={() => setConfirm(null)}
      />
    </div>
  );
}

/** Aviso discreto para la biblioteca cuando hay traducciones en marcha o en pausa. */
export function ActiveTranslationsBanner() {
  const snapshot = useTranslationQueue();
  const pending = unfinishedJobs(snapshot.jobs);
  if (pending.length === 0) return null;
  const running = pending.find((job) => jobIsActive(job));
  const shown = running ?? pending[0];
  const title = shown.titleSnapshot || 'tu libro';
  return (
    <div className="translate-banner" role="status" data-testid="translations-banner">
      <span className="translate-banner__icon" aria-hidden="true">
        <Languages size={17} />
      </span>
      <div className="translate-banner__body">
        <p className="translate-banner__text">
          {running ? (
            <>
              <strong>Traduciendo «{title}».</strong> {jobProgressText(shown)}
            </>
          ) : (
            <>
              <strong>Traducción en pausa:</strong> «{title}» · {jobProgressText(shown)}
            </>
          )}
          {pending.length > 1 ? ` · y ${pending.length - 1} más` : ''}
        </p>
        {running && <ProgressBar value={jobProgressPercent(shown)} size="xs" />}
      </div>
      <Link to={ROUTES.translations} className="btn btn--secondary btn--sm">
        <span className="btn__label">Ver traducciones</span>
      </Link>
    </div>
  );
}
