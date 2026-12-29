/**
 * Cliente real de OpenRouter (Fase 10).
 *
 * - La clave BYOK se lee siempre de la bóveda cifrada (`secretVault`); nunca se
 *   incluye en el código, en variables de build ni en logs.
 * - La clave solo viaja como `Authorization: Bearer …` hacia
 *   https://openrouter.ai/api/v1 (listado de modelos y chat completions).
 * - Todos los fallos se traducen a `OpenRouterError` con un código tipado para
 *   que la interfaz distinga clave inválida (401), saldo insuficiente (402),
 *   límite alcanzado (429), modelo no disponible (400/404), fallo de red,
 *   tiempo agotado, respuesta vacía, etc.
 * - `chat()` y `translateText()` los usan la traducción breve (Fase 11) y la
 *   cola de libros completos (Fase 12).
 *
 * Este módulo no escribe nada en consola: ni la clave, ni el texto enviado, ni
 * las respuestas.
 */
import type { GlossaryEntry, Translation, TranslationWarning } from '@/models';
import { secretVault, SecretVaultError } from '@/services/security/secretVault';
import { findMissedGlossaryTerms } from './glossary';
import { buildTranslationPrompt, MAX_TRANSLATION_CHARS } from './translationPrompt';
import {
  cleanModelTranslation,
  cleanParagraphTranslations,
  normalizeParagraphs,
  stripMarkup,
  TranslationOutputError,
} from './translationFormat';

export const OPENROUTER_API_BASE = 'https://openrouter.ai/api/v1';
export const OPENROUTER_MODELS_ENDPOINT = `${OPENROUTER_API_BASE}/models`;
export const OPENROUTER_ENDPOINT = `${OPENROUTER_API_BASE}/chat/completions`;
/** Identificador del secreto dentro de la bóveda cifrada. */
export const OPENROUTER_SECRET_ID = 'openrouter.apiKey';
export const OPENROUTER_APP_TITLE = 'Pliego';
export const OPENROUTER_APP_URL = 'https://alefthau.github.io/Oraculo/';
/** Router gratuito de OpenRouter, si aparece en el catálogo consultado. */
export const OPENROUTER_FREE_ROUTER_ID = 'openrouter/free';
/** Mensaje fijo de la prueba de conexión: no contiene texto de ningún libro. */
export const OPENROUTER_TEST_PROMPT = 'Responde únicamente con la palabra: pong';

/** Fase en la que se configuró la conexión con OpenRouter. */
export const TRANSLATION_PHASE = 11;

const REQUEST_TIMEOUT_MS = 30_000;
const MODELS_TIMEOUT_MS = 20_000;
const MAX_PROVIDER_MESSAGE_LENGTH = 300;

export interface OpenRouterModel {
  id: string;
  name: string;
  contextLength?: number;
  /** Precio por token (USD) que informa OpenRouter; puede ser 0 en modelos gratuitos. */
  promptPricePerToken?: number;
  completionPricePerToken?: number;
  isFree: boolean;
  /** True para el router `openrouter/free`. */
  isFreeRouter: boolean;
}

export interface ChatUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  /** Permite cancelar la petición (Fases 11–12: pausa y cancelación de la cola). */
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ChatResult {
  content: string;
  /** Modelo que respondió de verdad (puede diferir si se usó un router). */
  model: string;
  usage?: ChatUsage;
  finishReason?: string;
}

export interface ChatConnectionResult {
  kind: 'chat';
  model: string;
  reply: string;
  latencyMs: number;
  usage?: ChatUsage;
}

export interface ModelsConnectionResult {
  kind: 'models';
  modelCount: number;
  freeModelCount: number;
  hasFreeRouter: boolean;
  latencyMs: number;
}

export type ConnectionTestResult = ChatConnectionResult | ModelsConnectionResult;

export type OpenRouterErrorCode =
  | 'no-key'
  | 'locked'
  | 'invalid-key'
  | 'insufficient-credit'
  | 'rate-limit'
  | 'model-unavailable'
  | 'bad-request'
  | 'server'
  | 'network'
  | 'timeout'
  | 'cancelled'
  | 'empty-response'
  | 'invalid-response'
  | 'unknown';

export interface OpenRouterErrorOptions {
  status?: number;
  providerMessage?: string;
  retryAfterSeconds?: number;
  cause?: unknown;
}

export class OpenRouterError extends Error {
  readonly code: OpenRouterErrorCode;
  readonly status?: number;
  /** Mensaje literal devuelto por OpenRouter (ya saneado), si lo hay. */
  readonly providerMessage?: string;
  readonly retryAfterSeconds?: number;

  constructor(code: OpenRouterErrorCode, message: string, options: OpenRouterErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'OpenRouterError';
    this.code = code;
    this.status = options.status;
    this.providerMessage = options.providerMessage;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export function isOpenRouterError(error: unknown): error is OpenRouterError {
  return error instanceof OpenRouterError;
}

const ERROR_TITLES: Record<OpenRouterErrorCode, string> = {
  'no-key': 'Sin clave de OpenRouter',
  locked: 'Clave bloqueada',
  'invalid-key': 'Clave inválida (401)',
  'insufficient-credit': 'Saldo insuficiente (402)',
  'rate-limit': 'Límite alcanzado (429)',
  'model-unavailable': 'Modelo no disponible',
  'bad-request': 'Petición rechazada (400)',
  server: 'Error de OpenRouter',
  network: 'Fallo de red',
  timeout: 'Tiempo de espera agotado',
  cancelled: 'Petición cancelada',
  'empty-response': 'Respuesta vacía',
  'invalid-response': 'Respuesta no válida',
  unknown: 'Error inesperado',
};

const STATUS_MESSAGES: Partial<Record<OpenRouterErrorCode, string>> = {
  'invalid-key': 'Tu clave de OpenRouter no es válida (401).',
  'insufficient-credit': 'Saldo o crédito insuficiente en OpenRouter (402).',
  'rate-limit': 'Has alcanzado el límite de uso de OpenRouter (429).',
  'model-unavailable': 'El modelo no está disponible (400/404).',
  'bad-request': 'OpenRouter rechazó la petición (400).',
  server: 'OpenRouter tuvo un problema interno.',
};

/** Construye las cabeceras de OpenRouter. La clave solo viaja en `Authorization`. */
export function buildOpenRouterHeaders(apiKey: string, options: { json?: boolean } = {}): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'HTTP-Referer': OPENROUTER_APP_URL,
    'X-Title': OPENROUTER_APP_TITLE,
  };
  if (options.json !== false) headers['Content-Type'] = 'application/json';
  return headers;
}

async function requireApiKey(): Promise<string> {
  try {
    const key = await secretVault.read(OPENROUTER_SECRET_ID);
    if (!key) throw new OpenRouterError('no-key', 'No hay ninguna clave de OpenRouter configurada.');
    return key;
  } catch (error) {
    if (error instanceof OpenRouterError) throw error;
    if (error instanceof SecretVaultError && error.code === 'locked') {
      throw new OpenRouterError(
        'locked',
        'La clave de OpenRouter está cifrada y bloqueada. Desbloquéala en Ajustes › Traducción.',
        { cause: error },
      );
    }
    throw new OpenRouterError('no-key', 'No se pudo leer la clave de OpenRouter.', { cause: error });
  }
}

interface TimedSignal {
  signal: AbortSignal;
  cleanup: () => void;
  timedOut: () => boolean;
}

function createTimedSignal(timeoutMs: number, external?: AbortSignal): TimedSignal {
  const controller = new AbortController();
  let didTimeout = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const onAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener('abort', onAbort, { once: true });
  }
  timeoutId = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      if (timeoutId) clearTimeout(timeoutId);
      external?.removeEventListener('abort', onAbort);
    },
    timedOut: () => didTimeout,
  };
}

async function request(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const timed = createTimedSignal(timeoutMs, externalSignal);
  try {
    return await fetch(url, { ...init, signal: timed.signal });
  } catch (error) {
    if (timed.timedOut()) {
      throw new OpenRouterError('timeout', 'OpenRouter tardó demasiado en responder. Inténtalo de nuevo.', {
        cause: error,
      });
    }
    if (externalSignal?.aborted) {
      throw new OpenRouterError('cancelled', 'La petición se canceló.', { cause: error });
    }
    throw new OpenRouterError('network', 'No se pudo conectar con OpenRouter. Comprueba tu conexión a Internet.', {
      cause: error,
    });
  } finally {
    timed.cleanup();
  }
}

function sanitizeProviderMessage(message: string | undefined): string | undefined {
  if (!message) return undefined;
  const clean = message
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return undefined;
  return clean.length > MAX_PROVIDER_MESSAGE_LENGTH
    ? `${clean.slice(0, MAX_PROVIDER_MESSAGE_LENGTH - 1)}…`
    : clean;
}

async function readErrorPayload(response: Response): Promise<{ message?: string; code?: string | number }> {
  let text = '';
  try {
    text = await response.text();
  } catch {
    return {};
  }
  if (!text) return {};
  const trimmed = text.trim();
  try {
    const parsed = JSON.parse(trimmed) as { error?: unknown; message?: unknown };
    const error = parsed.error;
    if (typeof error === 'string') return { message: error };
    if (error && typeof error === 'object') {
      const record = error as { message?: unknown; code?: unknown };
      return {
        message: typeof record.message === 'string' ? record.message : undefined,
        code: typeof record.code === 'string' || typeof record.code === 'number' ? record.code : undefined,
      };
    }
    if (typeof parsed.message === 'string') return { message: parsed.message };
    return {};
  } catch {
    return { message: trimmed };
  }
}

function codeForStatus(status: number, providerMessage?: string): OpenRouterErrorCode {
  if (status === 401) return 'invalid-key';
  if (status === 402) return 'insufficient-credit';
  if (status === 429) return 'rate-limit';
  if (status === 404) return 'model-unavailable';
  if (status === 400) {
    return /model|modelo|provider|routing/i.test(providerMessage ?? '') ? 'model-unavailable' : 'bad-request';
  }
  if (status >= 500) return 'server';
  return 'unknown';
}

async function errorFromResponse(response: Response): Promise<OpenRouterError> {
  const payload = await readErrorPayload(response);
  const providerMessage = sanitizeProviderMessage(payload.message);
  const code = codeForStatus(response.status, providerMessage);
  const message = STATUS_MESSAGES[code] ?? `OpenRouter respondió con un error (HTTP ${response.status}).`;
  const retryHeader = response.headers.get('retry-after');
  let retryAfterSeconds: number | undefined;
  if (retryHeader) {
    const parsed = Number(retryHeader);
    if (Number.isFinite(parsed) && parsed >= 0) retryAfterSeconds = Math.round(parsed);
  }
  return new OpenRouterError(code, message, {
    status: response.status,
    providerMessage,
    retryAfterSeconds,
  });
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/** Convierte la respuesta de `GET /models` en una lista tipada. */
export function parseModelsPayload(payload: unknown): OpenRouterModel[] {
  const data = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) {
    throw new OpenRouterError('invalid-response', 'OpenRouter devolvió una lista de modelos inesperada.');
  }
  const models: OpenRouterModel[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as {
      id?: unknown;
      name?: unknown;
      context_length?: unknown;
      pricing?: { prompt?: unknown; completion?: unknown } | null;
    };
    if (typeof raw.id !== 'string' || !raw.id) continue;
    const prompt = asNumber(raw.pricing?.prompt);
    const completion = asNumber(raw.pricing?.completion);
    const isFreeRouter = raw.id === OPENROUTER_FREE_ROUTER_ID;
    const isFree = isFreeRouter || raw.id.endsWith(':free') || (prompt === 0 && completion === 0);
    models.push({
      id: raw.id,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : raw.id,
      contextLength: asNumber(raw.context_length),
      promptPricePerToken: prompt,
      completionPricePerToken: completion,
      isFree,
      isFreeRouter,
    });
  }
  return models;
}

/** Consulta el catálogo de modelos de OpenRouter con la clave de la bóveda. */
export async function listModels(options: { signal?: AbortSignal } = {}): Promise<OpenRouterModel[]> {
  const apiKey = await requireApiKey();
  const response = await request(
    OPENROUTER_MODELS_ENDPOINT,
    {
      method: 'GET',
      headers: buildOpenRouterHeaders(apiKey, { json: false }),
      cache: 'no-store',
    },
    MODELS_TIMEOUT_MS,
    options.signal,
  );
  if (!response.ok) throw await errorFromResponse(response);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    throw new OpenRouterError('invalid-response', 'OpenRouter devolvió una respuesta que no se pudo leer.', {
      cause: error,
    });
  }
  return parseModelsPayload(payload);
}

function extractContent(message: unknown): string {
  if (!message || typeof message !== 'object') return '';
  const content = (message as { content?: unknown }).content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('');
  }
  return '';
}

/**
 * Petición de chat completions compatible con OpenAI. Reutilizable en las
 * Fases 11 y 12 para traducir fragmentos y libros.
 */
export async function chat(input: ChatRequest): Promise<ChatResult> {
  const model = input.model?.trim();
  if (!model) throw new OpenRouterError('model-unavailable', 'No hay ningún modelo seleccionado.');
  if (!Array.isArray(input.messages) || input.messages.length === 0) {
    throw new OpenRouterError('bad-request', 'La petición no contiene mensajes.');
  }
  const apiKey = await requireApiKey();
  const body: Record<string, unknown> = {
    model,
    messages: input.messages,
    temperature: input.temperature ?? 0.2,
    stream: false,
  };
  if (typeof input.maxTokens === 'number') body.max_tokens = input.maxTokens;

  const response = await request(
    OPENROUTER_ENDPOINT,
    {
      method: 'POST',
      headers: buildOpenRouterHeaders(apiKey),
      body: JSON.stringify(body),
      cache: 'no-store',
    },
    input.timeoutMs ?? REQUEST_TIMEOUT_MS,
    input.signal,
  );
  if (!response.ok) throw await errorFromResponse(response);

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    throw new OpenRouterError('invalid-response', 'OpenRouter devolvió una respuesta que no se pudo leer.', {
      cause: error,
    });
  }
  const data = payload as {
    choices?: Array<{ message?: unknown; finish_reason?: unknown }>;
    model?: unknown;
    usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown };
  };
  const first = Array.isArray(data?.choices) ? data.choices[0] : undefined;
  const content = extractContent(first?.message);
  if (!content.trim()) {
    throw new OpenRouterError('empty-response', 'OpenRouter respondió sin texto.');
  }
  const usage: ChatUsage | undefined = data?.usage
    ? {
        promptTokens: asNumber(data.usage.prompt_tokens),
        completionTokens: asNumber(data.usage.completion_tokens),
        totalTokens: asNumber(data.usage.total_tokens),
      }
    : undefined;
  return {
    content: content.trim(),
    model: typeof data?.model === 'string' && data.model ? data.model : model,
    usage,
    finishReason: typeof first?.finish_reason === 'string' ? first.finish_reason : undefined,
  };
}

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
}

/**
 * Prueba real de conexión: con modelo, una petición mínima de chat; sin modelo,
 * una consulta del catálogo. Devuelve el resultado o lanza `OpenRouterError`.
 */
export async function testConnection(model?: string): Promise<ConnectionTestResult> {
  const selected = model?.trim();
  const started = now();
  if (selected) {
    const result = await chat({
      model: selected,
      messages: [{ role: 'user', content: OPENROUTER_TEST_PROMPT }],
      temperature: 0,
      maxTokens: 64,
    });
    return {
      kind: 'chat',
      model: result.model,
      reply: result.content,
      usage: result.usage,
      latencyMs: Math.round(now() - started),
    };
  }
  const models = await listModels();
  return {
    kind: 'models',
    modelCount: models.length,
    freeModelCount: models.filter((item) => item.isFree).length,
    hasFreeRouter: models.some((item) => item.isFreeRouter),
    latencyMs: Math.round(now() - started),
  };
}

export interface OpenRouterErrorDescription {
  code: OpenRouterErrorCode | 'unknown';
  title: string;
  detail: string;
  status?: number;
  providerMessage?: string;
  retryAfterSeconds?: number;
}

/** Traduce cualquier fallo a un título y un detalle claros para la interfaz. */
export function describeOpenRouterError(error: unknown): OpenRouterErrorDescription {
  if (error instanceof OpenRouterError) {
    let detail = error.message;
    if (error.providerMessage) detail += ` OpenRouter dice: «${error.providerMessage}».`;
    if (error.retryAfterSeconds != null) detail += ` Puedes reintentar en ${error.retryAfterSeconds} s.`;
    return {
      code: error.code,
      title: ERROR_TITLES[error.code],
      detail,
      status: error.status,
      providerMessage: error.providerMessage,
      retryAfterSeconds: error.retryAfterSeconds,
    };
  }
  if (error instanceof Error && error.message) {
    return { code: 'unknown', title: ERROR_TITLES.unknown, detail: error.message };
  }
  return { code: 'unknown', title: ERROR_TITLES.unknown, detail: 'No se pudo completar la petición.' };
}

export interface TranslationRequest {
  /** Texto original (con el marcado básico permitido). */
  text: string;
  languageFrom?: string;
  languageTo: string;
  /** Modelo de OpenRouter; si falta, se lanza «model-unavailable». */
  model?: string;
  /** Estilo guardado en preferencias: faithful, natural, literary o simple. */
  style?: string;
  /** Bloque anterior como contexto (no se traduce). */
  contextBefore?: string;
  /** Bloque siguiente como contexto (no se traduce). */
  contextAfter?: string;
  /** Glosario real: se envían al modelo los términos presentes en el texto. */
  glossary?: GlossaryEntry[];
  /** Conservar cursivas, negritas y enlaces (true por defecto). */
  preserveTags?: boolean;
  /**
   * Varios párrafos separados por una línea en blanco (tandas de la traducción
   * completa): se normaliza cada párrafo por separado y se limpia la respuesta
   * párrafo a párrafo para poder repartirla entre los bloques.
   */
  paragraphs?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}
export interface TranslationResult {
  text: string;
  model: string;
  usage?: { promptTokens?: number; completionTokens?: number };
  /** Avisos no bloqueantes sobre la respuesta (preámbulo, etiquetas perdidas…). */
  warnings?: TranslationWarning[];
  /** Términos del glosario que aparecían en el original y no se respetaron. */
  glossaryMissed?: string[];
}
/** Error histórico de la Fase 11: hoy la traducción completa ya está disponible. */
export class TranslationNotAvailableError extends Error {
  readonly phase = 12;
  constructor(message = 'La traducción de libros completos llegará en la Fase 12.') {
    super(message);
    this.name = 'TranslationNotAvailableError';
  }
}
/** True cuando hay una clave utilizable en memoria (desbloqueada o solo en memoria). */
export function isOpenRouterConfigured(): boolean {
  return secretVault.isUnlocked() || secretVault.hasInMemory(OPENROUTER_SECRET_ID);
}
/**
 * Traduce un fragmento breve (Fase 11): construye el prompt con idioma, estilo,
 * contexto y glosario, llama a chat completions, valida la respuesta (vacía,
 * comentarios del modelo, pérdida de etiquetas) y comprueba el glosario.
 * No guarda nada en IndexedDB ni en consola; de eso se encarga translationService.
 */
export async function translateText(request: TranslationRequest): Promise<TranslationResult> {
  const preserveTags = request.preserveTags !== false;
  const rawText = request.text ?? '';
  const text = request.paragraphs ? normalizeParagraphs(rawText, preserveTags) : rawText;
  if (!text.trim()) throw new OpenRouterError('bad-request', 'No hay texto que traducir.');
  if (text.length > MAX_TRANSLATION_CHARS) {
    throw new OpenRouterError(
      'bad-request',
      `El fragmento es demasiado largo para una traducción breve (máximo ${MAX_TRANSLATION_CHARS} caracteres).`,
    );
  }
  if (!request.languageTo) throw new OpenRouterError('bad-request', 'Falta el idioma de destino.');
  const model = request.model?.trim();
  if (!model) throw new OpenRouterError('model-unavailable', 'No hay ningún modelo seleccionado en Ajustes › Traducción.');
  const prompt = buildTranslationPrompt({
    text,
    languageFrom: request.languageFrom,
    languageTo: request.languageTo,
    style: request.style,
    contextBefore: request.contextBefore,
    contextAfter: request.contextAfter,
    glossary: request.glossary,
    preserveTags,
    paragraphs: request.paragraphs,
  });
  const maxTokens = Math.min(4096, Math.max(512, Math.ceil(prompt.sourceSent.length * 2.5)));
  const result = await chat({
    model,
    messages: prompt.messages,
    temperature: 0.2,
    maxTokens,
    signal: request.signal,
    timeoutMs: request.timeoutMs,
  });
  let cleaned: ReturnType<typeof cleanModelTranslation>;
  try {
    cleaned = request.paragraphs
      ? cleanParagraphTranslations(result.content, text, { preserveTags })
      : cleanModelTranslation(result.content, text, { preserveTags });
  } catch (error) {
    if (error instanceof TranslationOutputError) {
      throw new OpenRouterError(
        error.code === 'empty' ? 'empty-response' : 'invalid-response',
        error.message,
        { cause: error },
      );
    }
    throw error;
  }
  const sourcePlain = stripMarkup(text);
  const translatedPlain = stripMarkup(cleaned.text);
  const glossaryMissed = findMissedGlossaryTerms(prompt.glossaryIncluded, sourcePlain, translatedPlain);
  return {
    text: cleaned.text,
    model: result.model,
    usage: result.usage ? { promptTokens: result.usage.promptTokens, completionTokens: result.usage.completionTokens } : undefined,
    warnings: cleaned.warnings.length > 0 ? cleaned.warnings : undefined,
    glossaryMissed: glossaryMissed.length > 0 ? glossaryMissed : undefined,
  };
}
/** Fila de la cola de traducción de libros completos (Fase 12). */
export type TranslationJob = Translation;
