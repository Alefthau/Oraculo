import type { ID, ISODateString, LanguageCode } from './common';
/**
 * Metadatos, series y portadas (Fase 3 completada en la 0.9.0).
 *
 * Todo lo que llega de un proveedor externo se guarda primero como datos
 * canónicos (works, editions, series) y solo después se aplica a la ficha del
 * libro. Cada campo aplicado deja constancia de su procedencia en
 * `fieldSources`, y los campos bloqueados por el usuario nunca se pisan.
 */
export const METADATA_STATUSES = ['pending', 'matched', 'review', 'not_found', 'error'] as const;
export type MetadataStatus = (typeof METADATA_STATUSES)[number];
export const METADATA_STATUS_LABELS: Record<MetadataStatus, string> = {
  pending: 'Sin metadatos',
  matched: 'Metadatos aplicados',
  review: 'Por revisar',
  not_found: 'Sin coincidencias',
  error: 'Con error',
};
/** Campos de la ficha que pueden venir de un proveedor, editarse a mano o bloquearse. */
export const METADATA_FIELDS = [
  'title',
  'subtitle',
  'authors',
  'publisher',
  'publicationDate',
  'language',
  'isbn',
  'description',
  'pageCount',
  'category',
  'cover',
  'series',
] as const;
export type MetadataField = (typeof METADATA_FIELDS)[number];
export const METADATA_FIELD_LABELS: Record<MetadataField, string> = {
  title: 'Título',
  subtitle: 'Subtítulo',
  authors: 'Autoría',
  publisher: 'Editorial',
  publicationDate: 'Año de publicación',
  language: 'Idioma',
  isbn: 'ISBN',
  description: 'Sinopsis',
  pageCount: 'Páginas',
  category: 'Categoría',
  cover: 'Portada',
  series: 'Serie y posición',
};
export type MetadataFieldSource = 'provider' | 'manual' | 'import' | 'pattern';
export const METADATA_SOURCE_LABELS: Record<MetadataFieldSource, string> = {
  provider: 'Open Library',
  manual: 'Manual',
  import: 'Archivo importado',
  pattern: 'Detectado en el título',
};
/** Consulta normalizada que entiende cualquier proveedor de metadatos. */
export interface ProviderQuery {
  isbn?: string;
  title?: string;
  subtitle?: string;
  author?: string;
  /** Nombre del archivo importado («Autor - Título (año).epub»), por si el título de la ficha es pobre. */
  fileName?: string;
  limit?: number;
}
/** Candidato canónico: lo que devuelve un proveedor, independiente de su formato original. */
export interface CanonicalCandidate {
  providerId: string;
  /** Identificador estable del proveedor (por ejemplo `/works/OL8479867W`). */
  providerKey: string;
  workKey?: string;
  editionKey?: string;
  title: string;
  subtitle?: string;
  authors: string[];
  publisher?: string;
  publishYear?: number;
  language?: LanguageCode;
  isbn?: string;
  pageCount?: number;
  description?: string;
  coverId?: number;
  coverUrl?: string;
  /** Categoría inferida de las materias del proveedor (vacía si no hay señal). */
  category?: string;
  seriesName?: string;
  seriesPosition?: number;
  seriesTotal?: number;
}
export interface ProviderSearchOptions {
  signal?: AbortSignal;
  /** Ignora la caché local (útil en «Reintentar»). */
  bypassCache?: boolean;
}
/**
 * Contrato de un proveedor de metadatos. Los proveedores son adaptadores
 * intercambiables: la aplicación solo habla con esta interfaz.
 */
export interface BookProvider {
  id: string;
  name: string;
  /** Texto de atribución que se muestra en la interfaz. */
  attribution: string;
  search(query: ProviderQuery, options?: ProviderSearchOptions): Promise<CanonicalCandidate[]>;
  lookupIsbn?(isbn: string, options?: ProviderSearchOptions): Promise<CanonicalCandidate | null>;
}
export type MatchDecision = 'apply' | 'review' | 'reject';
export interface MatchBreakdownItem {
  key: 'isbn' | 'title' | 'author' | 'language' | 'year' | 'publisher' | 'pages';
  label: string;
  points: number;
  max: number;
  detail?: string;
}
export interface MatchSignals {
  isbnExact: boolean;
  title: number;
  author: number;
  language: number;
  year: number;
  publisher: number;
  pages: number;
}
export interface MatchResult {
  /** Puntuación 0–100. */
  score: number;
  decision: MatchDecision;
  breakdown: MatchBreakdownItem[];
  signals: MatchSignals;
}
/** Umbrales de la hoja de ruta: ≥95 se aplica sola, 70–94 a revisión, <70 se descarta. */
export const MATCH_APPLY_THRESHOLD = 95;
export const MATCH_REVIEW_THRESHOLD = 70;
export interface Work {
  id: ID;
  providerId: string;
  providerKey: string;
  title: string;
  subtitle?: string;
  authors: string[];
  firstPublishYear?: number;
  description?: string;
  coverId?: number;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}
export interface Edition {
  id: ID;
  workId: ID;
  providerId: string;
  providerKey: string;
  title: string;
  subtitle?: string;
  publisher?: string;
  publishYear?: number;
  language?: LanguageCode;
  isbn?: string;
  pageCount?: number;
  coverId?: number;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}
export interface Series {
  id: ID;
  name: string;
  /** Nombre normalizado (sin tildes, minúsculas, sin artículo inicial). */
  normalizedName: string;
  authorName?: string;
  authorId?: ID;
  aliases?: string[];
  /** Total de libros de la serie si el proveedor o el usuario lo conocen. */
  totalBooks?: number;
  /** Verdadero solo si la serie está terminada (para poder decir «Trilogía»). */
  isComplete?: boolean;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}
export const SERIES_KINDS = ['series', 'omnibus'] as const;
export type SeriesKind = (typeof SERIES_KINDS)[number];
export type SeriesSource = 'provider' | 'pattern' | 'manual';
/**
 * Relación obra ↔ serie. La clave primaria es compuesta (`workId` + `seriesId`).
 * `position` es un número real: admite 0 y 0,5 (precuelas y novelas cortas).
 */
export interface WorkSeries {
  workId: ID;
  seriesId: ID;
  bookId?: ID;
  position: number | null;
  positionLabel?: string;
  kind: SeriesKind;
  isPrimary: boolean;
  totalBooks?: number;
  isComplete?: boolean;
  confidence: number;
  source: SeriesSource;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}
/** Portada descargada y validada; el id es su sha256 para deduplicar. */
export interface CoverFile {
  id: string;
  sha256: string;
  width: number;
  height: number;
  /** URL de origen (solo portadas descargadas de Open Library). */
  sourceUrl?: string;
  mime: string;
  size: number;
  blob: Blob;
  /** Miniatura 300×450 (WebP o JPEG) para la estantería. */
  thumbBlob?: Blob;
  createdAt: ISODateString;
}
export type ExternalIdType = 'isbn' | 'work' | 'edition' | 'cover';
export interface ExternalId {
  id: ID;
  bookId: ID;
  workId?: ID;
  providerId: string;
  type: ExternalIdType;
  value: string;
  createdAt: ISODateString;
}
/** Procedencia de cada campo de la ficha (tabla campo → valor → fuente). */
export interface FieldSource {
  id: ID;
  bookId: ID;
  field: MetadataField;
  value?: string;
  source: MetadataFieldSource;
  providerId?: string;
  confidence?: number;
  appliedAt: ISODateString;
  updatedAt: ISODateString;
}
export const METADATA_JOB_STATUSES = ['queued', 'running', 'done', 'review', 'failed', 'cancelled'] as const;
export type MetadataJobStatus = (typeof METADATA_JOB_STATUSES)[number];
export type MetadataJobOutcome = 'applied' | 'review' | 'not_found';
export interface MetadataJob {
  id: ID;
  bookId: ID;
  status: MetadataJobStatus;
  outcome?: MetadataJobOutcome;
  attempts: number;
  /** Mejor candidato encontrado (para aplicar o revisar sin volver a buscar). */
  candidate?: CanonicalCandidate;
  score?: number;
  error?: string;
  errorCode?: string;
  createdAt: ISODateString;
  updatedAt: ISODateString;
  startedAt?: ISODateString;
  finishedAt?: ISODateString;
}
/** Respuesta JSON bruta de un proveedor, cacheada 30 días. */
export interface ProviderCacheEntry {
  id: ID;
  providerId: string;
  url: string;
  data: unknown;
  fetchedAt: ISODateString;
  expiresAt: ISODateString;
}
export const PROVIDER_CACHE_TTL_DAYS = 30;
/** Etiqueta legible de una serie («Trilogía», «Libro 2 de 3», «Saga»…). */
export interface SeriesSummary {
  series: Series;
  link: WorkSeries;
  label: string;
}
