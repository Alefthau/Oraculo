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
/** Alcance de una traducción breve guardada desde el lector. */
export const TRANSLATION_SCOPES = ['selection', 'paragraph'] as const;
export type TranslationScope = (typeof TRANSLATION_SCOPES)[number];
export const TRANSLATION_SCOPE_LABELS: Record<TranslationScope, string> = {
  selection: 'Fragmento seleccionado',
  paragraph: 'Párrafo completo',
};
/** Avisos no bloqueantes sobre la respuesta del modelo. */
export const TRANSLATION_WARNINGS = [
  'preamble-removed',
  'code-fence-removed',
  'tags-lost',
  'quotes-removed',
  'commentary-removed',
] as const;
export type TranslationWarning = (typeof TRANSLATION_WARNINGS)[number];
export const TRANSLATION_WARNING_LABELS: Record<TranslationWarning, string> = {
  'preamble-removed': 'Se quitó el preámbulo que añadió el modelo.',
  'code-fence-removed': 'Se quitaron las marcas de bloque de código.',
  'tags-lost': 'Se perdieron algunas cursivas, negritas o enlaces del original.',
  'quotes-removed': 'Se quitaron las comillas que envolvía la respuesta.',
  'commentary-removed': 'Se quitó un comentario que añadió el modelo.',
};
/**
 * Traducción breve guardada en IndexedDB (Fase 11): un fragmento o un párrafo
 * de un libro, identificado por el hash del texto original y los idiomas.
 * El id es determinista para que la misma traducción se reutilice al instante.
 */
export interface TranslationSegment {
  id: ID;
  bookId: ID;
  scope: TranslationScope;
  /** Texto original con el marcado básico permitido (em, strong, a). */
  sourceText: string;
  /** Texto original en plano y con espacios normalizados (para la vista bilingüe). */
  sourcePlain: string;
  /** SHA-256 del texto original normalizado. */
  textHash: string;
  languageFrom: LanguageCode;
  languageTo: LanguageCode;
  /** Modelo que produjo la traducción. */
  model: string;
  /** Estilo pedido (faithful, natural, literary, simple). */
  style: string;
  /** Traducción con el mismo marcado básico permitido. */
  translation: string;
  /** Términos del glosario que aparecían en el original y el modelo no respetó. */
  glossaryMissed?: string[];
  warnings?: TranslationWarning[];
  /** Capítulo o página donde está el texto, si se conoce. */
  chapter?: string;
  /** CFI (EPUB) o localizador de página (PDF) para volver al punto. */
  location?: string;
  page?: number;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}
/** Entrada del glosario: término original y su traducción preferida. */
export interface GlossaryEntry {
  id: ID;
  source: string;
  target: string;
  note?: string;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}
