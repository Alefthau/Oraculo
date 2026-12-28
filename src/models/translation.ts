import type { ID, ISODateString, LanguageCode } from './common';

export const TRANSLATION_STATUSES = [
  'draft',
  'queued',
  'running',
  'paused',
  'completed',
  'failed',
  'cancelled',
] as const;
export type TranslationStatus = (typeof TRANSLATION_STATUSES)[number];

export const TRANSLATION_STATUS_LABELS: Record<TranslationStatus, string> = {
  draft: 'Borrador',
  queued: 'En cola',
  running: 'Traduciendo',
  paused: 'En pausa',
  completed: 'Completada',
  failed: 'Con error',
  cancelled: 'Cancelada',
};

/**
 * Trabajo de traducción de un libro (o de un fragmento) mediante OpenRouter.
 * Se implementará en las fases 10–12; el modelo ya deja sitio a la cola,
 * el glosario y el libro traducido resultante.
 */
export interface Translation {
  id: ID;
  originalBookId: ID;
  languageFrom: LanguageCode;
  languageTo: LanguageCode;
  provider: 'openrouter';
  model?: string;
  status: TranslationStatus;
  /** Progreso de 0 a 100 cuando el trabajo está en marcha. */
  progress?: number;
  outputBookId?: ID;
  glossaryId?: ID;
  createdAt: ISODateString;
  updatedAt: ISODateString;
  errorSummary?: string;
}
