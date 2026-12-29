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

/** Qué genera la cola al terminar un trabajo (Fase 12). */
export const TRANSLATION_OUTPUT_FORMATS = ['epub', 'text'] as const;
export type TranslationOutputFormat = (typeof TRANSLATION_OUTPUT_FORMATS)[number];
export const TRANSLATION_OUTPUT_FORMAT_LABELS: Record<TranslationOutputFormat, string> = {
  epub: 'EPUB traducido (reflowable)',
  text: 'Texto traducido por páginas',
};

/** Consumo medido de un trabajo. Los tokens solo se suman si la API los dio. */
export interface TranslationUsage {
  requests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/** Parámetros congelados al crear el trabajo. */
export interface TranslationJobOptions {
  model: string;
  style: string;
  blockSize: number;
  contextBefore: boolean;
  contextAfter: boolean;
  preserveTags: boolean;
  retries: number;
  /** Huella del glosario enviado (para reutilizar la caché solo con el mismo). */
  glossaryHash?: string;
  outputFormat: TranslationOutputFormat;
}

/** Capítulo tal como lo ve la cola: índice, título y número de bloques. */
export interface TranslationJobChapter {
  index: number;
  title: string;
  href?: string;
  blockCount: number;
}

/**
 * Trabajo de traducción de un libro mediante OpenRouter (Fases 10–12).
 * En la Fase 12 el trabajo describe la cola persistente: capítulos y bloques
 * totales, progreso, consumo medido, motivo de pausa y libro traducido.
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
  // --- Fase 12: trabajo de libro completo (cola persistente) ---
  /** Título del libro original en el momento de crear el trabajo. */
  titleSnapshot?: string;
  /** Autor principal del original, si lo tiene. */
  authorName?: string;
  /** Formato del libro de origen. */
  sourceFormat?: 'epub' | 'pdf';
  /** Qué se genera al terminar: EPUB reflowable o texto por páginas (PDF). */
  outputFormat?: TranslationOutputFormat;
  /** Capítulos detectados en el original. */
  chapters?: TranslationJobChapter[];
  totalChapters?: number;
  totalBlocks?: number;
  completedBlocks?: number;
  failedBlocks?: number;
  /** Capítulo (1-based) del último bloque traducido. */
  currentChapter?: number;
  currentChapterTitle?: string;
  /** Parámetros con los que se creó el trabajo (no cambian a mitad). */
  options?: TranslationJobOptions;
  /** Consumo medido en este trabajo: peticiones y tokens que devolvió la API. */
  usage?: TranslationUsage;
  /** Por qué está en pausa (usuario, cierre de la app, límite, crédito…). */
  pauseReason?: TranslationPauseReason;
  /** Último error resumido, si lo hubo. */
  lastError?: string;
  startedAt?: ISODateString;
  completedAt?: ISODateString;
}

export const TRANSLATION_PAUSE_REASONS = [
  'user',
  'closed',
  'rate-limit',
  'credit',
  'auth',
  'network',
  'not-configured',
] as const;
export type TranslationPauseReason = (typeof TRANSLATION_PAUSE_REASONS)[number];
export const TRANSLATION_PAUSE_REASON_LABELS: Record<TranslationPauseReason, string> = {
  user: 'En pausa. Puedes reanudarla cuando quieras.',
  closed: 'Se pausó al cerrar la aplicación. Reanúdala para continuar donde se quedó.',
  'rate-limit':
    'OpenRouter ha limitado las peticiones (429). Se pausó para no insistir; espera unos minutos y reanuda.',
  credit: 'OpenRouter responde que no queda crédito o cupo (402). Revisa tu cuenta o cambia de modelo y reanuda.',
  auth: 'OpenRouter ha rechazado la clave (401). Revísala en Ajustes › Traducción y reanuda.',
  network: 'Se perdió la conexión con OpenRouter. Comprueba la red y reanuda; lo traducido se conserva.',
  'not-configured': 'Falta la clave de OpenRouter o la bóveda está bloqueada. Desbloquéala en Ajustes › Traducción y reanuda.',
};

/** Alcance de una traducción guardada: selección, párrafo o bloque de libro. */
export const TRANSLATION_SCOPES = ['selection', 'paragraph', 'block'] as const;
export type TranslationScope = (typeof TRANSLATION_SCOPES)[number];
export const TRANSLATION_SCOPE_LABELS: Record<TranslationScope, string> = {
  selection: 'Fragmento seleccionado',
  paragraph: 'Párrafo completo',
  block: 'Bloque de libro',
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
 * En la Fase 12 también guarda los bloques del libro (scope 'block') para
 * reutilizarlos si el mismo texto ya estaba traducido con ese idioma, modelo,
 * estilo y glosario.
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
  /** Huella del glosario con el que se tradujo (solo bloques de la Fase 12). */
  glossaryHash?: string;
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

/** Estado de un bloque dentro de un trabajo de libro completo. */
export const TRANSLATION_BLOCK_STATUSES = ['pending', 'done', 'failed'] as const;
export type TranslationBlockStatus = (typeof TRANSLATION_BLOCK_STATUSES)[number];
export const TRANSLATION_BLOCK_STATUS_LABELS: Record<TranslationBlockStatus, string> = {
  pending: 'Pendiente',
  done: 'Traducido',
  failed: 'Con error',
};
/** Tipo de bloque textual extraído del libro. */
export const TRANSLATION_BLOCK_KINDS = ['title', 'heading', 'paragraph', 'list', 'quote', 'footnote'] as const;
export type TranslationBlockKind = (typeof TRANSLATION_BLOCK_KINDS)[number];
export const TRANSLATION_BLOCK_KIND_LABELS: Record<TranslationBlockKind, string> = {
  title: 'Título',
  heading: 'Encabezado',
  paragraph: 'Párrafo',
  list: 'Elemento de lista',
  quote: 'Cita',
  footnote: 'Nota al pie',
};
/**
 * Bloque de un trabajo de libro completo (Fase 12). Se guarda en su propia
 * tabla para que la cola sobreviva a recargas: cada bloque conserva su texto
 * original, el hash (checksum) de ese original, la traducción y el estado.
 */
export interface TranslationBlock {
  id: ID;
  jobId: ID;
  /** Orden del bloque dentro del libro (0-based). */
  index: number;
  /** Índice del capítulo (0-based) y su título. */
  chapterIndex: number;
  chapterTitle: string;
  kind: TranslationBlockKind;
  /** Texto original con el marcado básico permitido (em, strong, a). */
  sourceText: string;
  /** Texto original en plano y con espacios normalizados. */
  sourcePlain: string;
  /** SHA-256 del texto original normalizado. */
  sourceHash: string;
  status: TranslationBlockStatus;
  /** Traducción con el mismo marcado básico permitido. */
  translation?: string;
  /** Intentos consumidos en este bloque (incluye reintentos). */
  attempts: number;
  warnings?: TranslationWarning[];
  glossaryMissed?: string[];
  /** Error resumido del último intento fallido. */
  error?: string;
  /** Código del error (rate-limit, network, invalid-response…). */
  errorCode?: string;
  translatedAt?: ISODateString;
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
