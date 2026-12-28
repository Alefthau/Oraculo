import type { Translation } from '@/models';

/**
 * Servicio de traducción con OpenRouter (Fases 10–12).
 *
 * Puntos de integración previstos:
 *  - Clave BYOK guardada cifrada en el dispositivo (Web Crypto) y nunca en el código.
 *  - Endpoint compatible con OpenAI: https://openrouter.ai/api/v1/chat/completions
 *  - Catálogo de modelos consultado a OpenRouter; el usuario elige el modelo.
 *  - Cola de tareas por capítulo/bloque con pausa, reanudación y reintentos.
 *
 * De momento no se llama a la red ni se simulan traducciones.
 */
export const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

export const TRANSLATION_PHASE = 10;

export interface TranslationRequest {
  text: string;
  languageFrom?: string;
  languageTo: string;
  model?: string;
}

export interface TranslationResult {
  text: string;
  model: string;
  usage?: { promptTokens?: number; completionTokens?: number };
}

export class TranslationNotAvailableError extends Error {
  readonly phase = TRANSLATION_PHASE;

  constructor(message = 'La traducción con OpenRouter se activará en la Fase 10.') {
    super(message);
    this.name = 'TranslationNotAvailableError';
  }
}

/** True cuando existe una clave configurada; en la Fase 1 siempre es false. */
export function isOpenRouterConfigured(): boolean {
  return false;
}

export async function translateText(_request: TranslationRequest): Promise<TranslationResult> {
  throw new TranslationNotAvailableError();
}

/** Fila de la cola de traducción (se usará en la Fase 12). */
export type TranslationJob = Translation;
