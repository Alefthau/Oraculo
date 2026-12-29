/**
 * Utilidades puras para presentar los trabajos de traducción en la interfaz
 * (Fase 12): estado, progreso legible, tiempo restante aproximado y consumo.
 * No tocan IndexedDB ni la red, así que se pueden probar fácilmente.
 */
import type { Translation } from '@/models';
import type { TranslationSessionStats } from './queue';

export type JobTone = 'neutral' | 'accent' | 'brass' | 'success' | 'danger' | 'warning' | 'outline';

/** Un trabajo está en marcha si la cola lo está procesando (o esperando turno). */
export function jobIsActive(job: Translation): boolean {
  return job.status === 'running' || job.status === 'queued';
}

/** Un trabajo se puede reanudar si quedó en pausa, con error o cancelado a medias. */
export function jobIsResumable(job: Translation): boolean {
  return job.status === 'paused' || job.status === 'failed' || job.status === 'cancelled';
}

/** Tono del indicador de estado, coherente con los Badge de la app. */
export function jobStatusTone(job: Translation): JobTone {
  switch (job.status) {
    case 'running':
    case 'queued':
      return 'accent';
    case 'paused':
      return 'warning';
    case 'completed':
      return 'success';
    case 'failed':
      return 'danger';
    case 'cancelled':
      return 'neutral';
    default:
      return 'outline';
  }
}

/** Porcentaje real del trabajo: el guardado o, si falta, el calculado por bloques. */
export function jobProgressPercent(job: Translation): number {
  if (job.status === 'completed') return 100;
  if (typeof job.progress === 'number' && Number.isFinite(job.progress)) {
    return Math.max(0, Math.min(100, Math.round(job.progress)));
  }
  const total = job.totalBlocks ?? 0;
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round(((job.completedBlocks ?? 0) / total) * 100)));
}

/** Texto de progreso: «Capítulo 4 de 12 · 37 %». */
export function jobProgressText(job: Translation): string {
  const percent = jobProgressPercent(job);
  const total = job.totalChapters ?? 0;
  if (job.status === 'completed') {
    if (total > 0) return `${total} ${total === 1 ? 'capítulo' : 'capítulos'} · 100 %`;
    return 'Completada · 100 %';
  }
  if (total <= 0) return `${percent} %`;
  const current = Math.max(1, Math.min(job.currentChapter ?? 1, total));
  return `Capítulo ${current} de ${total} · ${percent} %`;
}

/** Bloques traducidos: «128 de 340 bloques». */
export function jobBlocksText(job: Translation): string {
  const total = job.totalBlocks ?? 0;
  const done = job.completedBlocks ?? 0;
  if (total <= 0) return '';
  return `${done} de ${total} ${total === 1 ? 'bloque' : 'bloques'}`;
}

/**
 * Tiempo restante aproximado (minutos) a partir del ritmo real de esta sesión.
 * Solo se calcula si el trabajo está en marcha y ya ha traducido algún bloque;
 * nunca se promete una hora exacta.
 */
export function jobEtaMinutes(job: Translation, session: TranslationSessionStats | null, now: number = Date.now()): number | null {
  if (job.status !== 'running' || !session || session.jobId !== job.id) return null;
  const total = job.totalBlocks ?? 0;
  const remaining = Math.max(0, total - (job.completedBlocks ?? 0));
  if (remaining === 0) return 0;
  if (session.blocksDone <= 0) return null;
  const elapsedSeconds = Math.max(1, (now - session.startedAt) / 1000);
  const secondsPerBlock = elapsedSeconds / session.blocksDone;
  return Math.max(1, Math.ceil((remaining * secondsPerBlock) / 60));
}

/** Consumo medido: peticiones siempre; tokens solo si la API los ha informado. */
export function jobUsageText(job: Translation): string {
  const usage = job.usage;
  if (!usage) return '';
  const requests = `${usage.requests} ${usage.requests === 1 ? 'petición' : 'peticiones'}`;
  if (usage.totalTokens > 0) {
    return `${requests} · ${usage.totalTokens.toLocaleString('es-ES')} tokens (según la API)`;
  }
  return `${requests} · la API no informó de tokens`;
}

/** Trabajos relacionados con un libro: los que lo traducen y los que lo produjeron. */
export function jobsForBook(jobs: Translation[], bookId: string): Translation[] {
  return jobs.filter((job) => job.originalBookId === bookId || job.outputBookId === bookId);
}

/** Trabajo en marcha (en cola o traduciendo) de un libro, si lo hay. */
export function activeJobForBook(jobs: Translation[], bookId: string): Translation | undefined {
  return jobs.find((job) => job.originalBookId === bookId && jobIsActive(job));
}

/** Trabajos que aún no han terminado ni se han descartado (para el aviso de la biblioteca). */
export function unfinishedJobs(jobs: Translation[]): Translation[] {
  return jobs.filter((job) => job.status === 'running' || job.status === 'queued' || job.status === 'paused');
}
