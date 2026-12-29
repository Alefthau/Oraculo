/**
 * Servicio de traducción breve (Fase 11).
 *
 * Orquesta lo que necesita el lector para traducir una selección o un párrafo:
 * - Caché en IndexedDB: el id del segmento es determinista (libro, alcance,
 *   idiomas y hash del texto original). Si ya existe, se devuelve al instante
 *   sin llamar a OpenRouter, incluso sin clave ni conexión.
 * - Reintentos con espera exponencial para 429, 5xx, red y tiempo agotado,
 *   respetando la cabecera Retry-After cuando viene.
 * - Validación de la respuesta y comprobación del glosario (las hace
 *   `translateText`); aquí se guarda el resultado con modelo, estilo y fecha.
 *
 * No escribe nada en consola.
 */
import type { GlossaryEntry, TranslationSegment, TranslationScope } from '@/models';
import { translationSegmentsRepository } from '@/storage/repositories';
import { describeOpenRouterError, isOpenRouterError, OpenRouterError, translateText } from './openRouterService';
import type { TranslationResult } from './openRouterService';
import { hashTranslationSource, normalizeMarkup, normalizeWhitespace, stripMarkup } from './translationFormat';
import { MAX_TRANSLATION_CHARS } from './translationPrompt';

/** Espera base del primer reintento; se duplica en cada intento. */
export const RETRY_BASE_DELAY_MS = 700;
/** Espera máxima que se acepta de un Retry-After; por encima se avisa al usuario. */
export const RETRY_MAX_WAIT_MS = 20_000;
const RETRYABLE_CODES = ['rate-limit', 'server', 'network', 'timeout'] as const;

export interface TranslationInput {
  bookId: string;
  scope: TranslationScope;
  /** Texto original con el marcado básico permitido (em, strong, a). */
  sourceText: string;
  /** Texto original en plano; si falta se calcula a partir del marcado. */
  sourcePlain?: string;
  languageFrom: string;
  languageTo: string;
  model: string;
  style: string;
  contextBefore?: string;
  contextAfter?: string;
  glossary?: GlossaryEntry[];
  preserveTags?: boolean;
  /** Reintentos guardados en preferencias (0–5). */
  retries?: number;
  chapter?: string;
  location?: string;
  page?: number;
}

export interface TranslationRetryInfo {
  /** Número de reintento que empieza (1 = primer reintento). */
  attempt: number;
  retries: number;
  waitMs: number;
  error: OpenRouterError;
}

export interface TranslationDeps {
  /** Permite inyectar una implementación distinta en pruebas. */
  translate?: typeof translateText;
  /** Guardado del segmento (por defecto, el repositorio de IndexedDB). */
  save?: (segment: TranslationSegment) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => string;
  signal?: AbortSignal;
  /** Aviso antes de esperar y reintentar (para mostrar «Reintentando…»). */
  onRetry?: (info: TranslationRetryInfo) => void;
}

export interface TranslateSegmentResult {
  segment: TranslationSegment;
  /** True si se reutilizó una traducción guardada sin llamar a la API. */
  cached: boolean;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Id determinista del segmento: misma traducción → mismo id → caché. */
export function buildSegmentId(
  bookId: string,
  scope: TranslationScope,
  languageFrom: string,
  languageTo: string,
  hash: string,
): string {
  return `tseg:${bookId}:${scope}:${languageFrom}:${languageTo}:${hash}`;
}

/** Texto original tal como se normaliza para el hash y el prompt. */
export function normalizeSourceText(sourceText: string, preserveTags = true): string {
  return preserveTags ? normalizeMarkup(sourceText) : stripMarkup(sourceText);
}

/** True si el error de OpenRouter merece un reintento automático. */
export function isRetryableError(error: unknown): error is OpenRouterError {
  return (
    isOpenRouterError(error) &&
    (RETRYABLE_CODES as readonly string[]).includes(error.code) &&
    error.code !== 'cancelled'
  );
}

/**
 * Espera antes del siguiente intento. Usa Retry-After si viene; si es
 * demasiado larga devuelve null para no bloquear la interfaz y mostrar el
 * error con el tiempo de espera. Sin cabecera, espera exponencial.
 */
export function retryDelayMs(error: OpenRouterError, attempt: number): number | null {
  if (error.retryAfterSeconds != null) {
    const ms = Math.max(0, error.retryAfterSeconds * 1000);
    return ms > RETRY_MAX_WAIT_MS ? null : ms;
  }
  return RETRY_BASE_DELAY_MS * 2 ** Math.max(0, attempt);
}

/** Busca una traducción guardada para la misma entrada, sin tocar la red. */
export async function findCachedTranslation(input: TranslationInput): Promise<TranslationSegment | null> {
  const preserveTags = input.preserveTags !== false;
  const sourceText = normalizeSourceText(input.sourceText, preserveTags);
  if (!sourceText) return null;
  const hash = hashTranslationSource(sourceText);
  const id = buildSegmentId(input.bookId, input.scope, input.languageFrom, input.languageTo, hash);
  try {
    return (await translationSegmentsRepository.get(id)) ?? null;
  } catch {
    return null;
  }
}

/**
 * Traduce un fragmento o párrafo. Devuelve la traducción guardada si ya
 * existía; si no, llama a OpenRouter (con reintentos) y la guarda.
 */
export async function translateSegment(
  input: TranslationInput,
  deps: TranslationDeps = {},
): Promise<TranslateSegmentResult> {
  const preserveTags = input.preserveTags !== false;
  const sourceText = normalizeSourceText(input.sourceText, preserveTags);
  if (!sourceText) throw new OpenRouterError('bad-request', 'No hay texto que traducir.');
  if (sourceText.length > MAX_TRANSLATION_CHARS) {
    throw new OpenRouterError(
      'bad-request',
      `El fragmento es demasiado largo para una traducción breve (máximo ${MAX_TRANSLATION_CHARS} caracteres).`,
    );
  }
  const hash = hashTranslationSource(sourceText);
  const id = buildSegmentId(input.bookId, input.scope, input.languageFrom, input.languageTo, hash);
  let cached: TranslationSegment | null = null;
  try {
    cached = (await translationSegmentsRepository.get(id)) ?? null;
  } catch {
    cached = null; // Sin almacenamiento disponible se traduce igualmente.
  }
  if (cached) return { segment: cached, cached: true };

  const model = input.model?.trim();
  if (!model) {
    throw new OpenRouterError('model-unavailable', 'No hay ningún modelo seleccionado en Ajustes › Traducción.');
  }
  const translate = deps.translate ?? translateText;
  const retries = Math.min(5, Math.max(0, Math.round(input.retries ?? 0)));
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? nowIso;
  let attempt = 0;
  let result: TranslationResult | null = null;
  let lastError: unknown = null;
  while (result === null) {
    try {
      result = await translate({
        text: sourceText,
        languageFrom: input.languageFrom,
        languageTo: input.languageTo,
        model,
        style: input.style,
        contextBefore: input.contextBefore,
        contextAfter: input.contextAfter,
        glossary: input.glossary,
        preserveTags,
        signal: deps.signal,
      });
    } catch (error) {
      lastError = error;
      if (!isRetryableError(error) || attempt >= retries) throw error;
      const waitMs = retryDelayMs(error, attempt);
      if (waitMs === null) throw error;
      attempt += 1;
      deps.onRetry?.({ attempt, retries, waitMs, error });
      if (waitMs > 0) await sleep(waitMs);
    }
  }
  if (!result) throw lastError ?? new OpenRouterError('unknown', 'No se pudo completar la traducción.');
  const timestamp = now();
  const segment: TranslationSegment = {
    id,
    bookId: input.bookId,
    scope: input.scope,
    sourceText,
    sourcePlain: normalizeWhitespace(input.sourcePlain ?? stripMarkup(sourceText)),
    textHash: hash,
    languageFrom: input.languageFrom,
    languageTo: input.languageTo,
    model: result.model || model,
    style: input.style,
    translation: result.text,
    glossaryMissed: result.glossaryMissed,
    warnings: result.warnings,
    chapter: input.chapter,
    location: input.location,
    page: input.page,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const save = deps.save ?? ((value: TranslationSegment) => translationSegmentsRepository.save(value));
  try {
    await save(segment);
  } catch {
    // Si no se puede guardar, la traducción recién obtenida sigue siendo válida.
  }
  return { segment, cached: false };
}

/** Elimina una traducción guardada. */
export async function removeTranslationSegment(segmentId: string): Promise<void> {
  await translationSegmentsRepository.remove(segmentId);
}

/** Elimina todas las traducciones guardadas de un libro. */
export async function removeBookTranslations(bookId: string): Promise<void> {
  const segments = await translationSegmentsRepository.getByBook(bookId);
  for (const segment of segments) {
    await translationSegmentsRepository.remove(segment.id);
  }
}

export interface BilingualEntry {
  /** Texto original plano y normalizado (coincide con el párrafo del libro). */
  plain: string;
  /** Traducción con el marcado básico permitido. */
  translation: string;
  languageTo: string;
}

/**
 * Entradas para la vista bilingüe: solo párrafos completos del libro y del
 * idioma de destino pedido; si hay varias versiones del mismo párrafo, gana la
 * más reciente.
 */
export function bilingualEntries(
  segments: TranslationSegment[],
  bookId: string,
  languageTo: string,
): BilingualEntry[] {
  const latest = new Map<string, TranslationSegment>();
  for (const segment of segments) {
    if (segment.bookId !== bookId) continue;
    if (segment.scope !== 'paragraph') continue;
    if (segment.languageTo !== languageTo) continue;
    const key = normalizeWhitespace(segment.sourcePlain);
    if (!key) continue;
    const previous = latest.get(key);
    if (!previous || previous.updatedAt < segment.updatedAt) latest.set(key, segment);
  }
  return Array.from(latest.values()).map((segment) => ({
    plain: normalizeWhitespace(segment.sourcePlain),
    translation: segment.translation,
    languageTo: segment.languageTo,
  }));
}

/** Traducciones guardadas de un libro, de la más reciente a la más antigua. */
export function bookSegments(segments: TranslationSegment[], bookId: string): TranslationSegment[] {
  return segments
    .filter((segment) => segment.bookId === bookId)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

export interface TranslationErrorInfo {
  title: string;
  detail: string;
  /** Guía concreta para resolverlo (p. ej. abrir Ajustes › Traducción). */
  hint?: string;
  /** True si conviene ofrecer el botón «Reintentar». */
  canRetry: boolean;
  /** True si el problema se arregla en Ajustes › Traducción (clave o modelo). */
  needsSettings: boolean;
  waitSeconds?: number;
  code: string;
}

/** Explica un fallo de traducción en lenguaje claro para la hoja del lector. */
export function describeTranslationError(error: unknown): TranslationErrorInfo {
  const described = describeOpenRouterError(error);
  const base: TranslationErrorInfo = {
    title: described.title,
    detail: described.detail,
    canRetry: true,
    needsSettings: false,
    waitSeconds: described.retryAfterSeconds,
    code: described.code,
  };
  switch (described.code) {
    case 'no-key':
      return {
        ...base,
        detail: 'Aún no has guardado tu clave de OpenRouter en este dispositivo.',
        hint: 'Abre Ajustes › Traducción, guarda tu clave y elige un modelo.',
        needsSettings: true,
        canRetry: false,
      };
    case 'locked':
      return {
        ...base,
        detail: 'Tu clave de OpenRouter está cifrada y bloqueada en esta sesión.',
        hint: 'Abre Ajustes › Traducción y desbloquéala con tu contraseña para traducir.',
        needsSettings: true,
        canRetry: false,
      };
    case 'invalid-key':
      return {
        ...base,
        hint: 'Revisa o sustituye tu clave en Ajustes › Traducción.',
        needsSettings: true,
        canRetry: false,
      };
    case 'insufficient-credit':
      return {
        ...base,
        hint: 'Usa un modelo gratuito o añade saldo en OpenRouter y vuelve a intentarlo.',
        needsSettings: true,
      };
    case 'model-unavailable':
      return {
        ...base,
        detail: described.detail || 'El modelo elegido no está disponible.',
        hint: 'Elige otro modelo en Ajustes › Traducción.',
        needsSettings: true,
      };
    case 'rate-limit':
      return {
        ...base,
        hint: described.retryAfterSeconds
          ? `OpenRouter pide esperar ${described.retryAfterSeconds} s antes de reintentar.`
          : 'Espera unos segundos y vuelve a intentarlo.',
      };
    case 'bad-request':
      return { ...base, canRetry: false };
    case 'network':
      return { ...base, hint: 'Comprueba tu conexión a Internet y vuelve a intentarlo.' };
    case 'timeout':
      return { ...base, hint: 'El modelo tardó demasiado. Prueba otra vez o elige un modelo más rápido.' };
    case 'cancelled':
      return { ...base, canRetry: false };
    case 'empty-response':
    case 'invalid-response':
      return {
        ...base,
        hint: 'Vuelve a intentarlo; si se repite, prueba con otro modelo en Ajustes › Traducción.',
      };
    default:
      return base;
  }
}
