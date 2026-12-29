import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAllData } from '@/storage/db';
import { secretVault, SecretVaultError } from '@/services/security/secretVault';
import {
  buildOpenRouterHeaders,
  chat,
  describeOpenRouterError,
  isOpenRouterConfigured,
  listModels,
  OPENROUTER_ENDPOINT,
  OPENROUTER_MODELS_ENDPOINT,
  OPENROUTER_SECRET_ID,
  OpenRouterError,
  parseModelsPayload,
  testConnection,
  translateText,
  TranslationNotAvailableError,
} from './openRouterService';

const API_KEY = 'sk-or-v1-clave-de-prueba-0123456789abcdef';
const MODEL = 'openrouter/free';

const MODELS_PAYLOAD = {
  data: [
    {
      id: 'openrouter/free',
      name: 'OpenRouter Free Router',
      context_length: 32768,
      pricing: { prompt: '0', completion: '0' },
    },
    {
      id: 'meta-llama/llama-3.1-8b-instruct:free',
      name: 'Llama 3.1 8B Instruct (free)',
      context_length: 131072,
      pricing: { prompt: '0', completion: '0' },
    },
    {
      id: 'anthropic/claude-sonnet-4',
      name: 'Claude Sonnet 4',
      context_length: 200000,
      pricing: { prompt: '0.000003', completion: '0.000015' },
    },
    { id: '', name: 'Inválido sin id' },
    null,
    { id: 'sin-nombre', pricing: { prompt: '0', completion: '0.000001' } },
  ],
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function mockFetch(handler: (url: string, init: RequestInit) => Promise<Response> | Response) {
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init ?? {})),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

function firstCall(fn: ReturnType<typeof mockFetch>): { url: string; init: RequestInit } {
  const call = fn.mock.calls[0]!;
  return { url: String(call[0]), init: (call[1] ?? {}) as RequestInit };
}

async function withKey(): Promise<void> {
  await secretVault.save(OPENROUTER_SECRET_ID, API_KEY, { remember: false });
}

beforeEach(async () => {
  await clearAllData();
  await secretVault.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('cabeceras de OpenRouter', () => {
  it('envía la clave solo como Bearer y añade las cabeceras de la app', () => {
    const headers = buildOpenRouterHeaders(API_KEY);
    expect(headers.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['HTTP-Referer']).toBe('https://alefthau.github.io/Oraculo/');
    expect(headers['X-Title']).toBe('Pliego');
    const values = Object.entries(headers).filter(([name]) => name !== 'Authorization');
    expect(values.every(([, value]) => !value.includes(API_KEY))).toBe(true);
  });

  it('omite Content-Type en peticiones sin cuerpo', () => {
    const headers = buildOpenRouterHeaders(API_KEY, { json: false });
    expect(headers['Content-Type']).toBeUndefined();
    expect(headers.Authorization).toBe(`Bearer ${API_KEY}`);
  });
});

describe('parseModelsPayload', () => {
  it('detecta modelos gratuitos, de pago y el router gratuito', () => {
    const models = parseModelsPayload(MODELS_PAYLOAD);
    expect(models).toHaveLength(4);
    expect(models[0]).toMatchObject({
      id: 'openrouter/free',
      name: 'OpenRouter Free Router',
      isFree: true,
      isFreeRouter: true,
      contextLength: 32768,
    });
    expect(models[1]).toMatchObject({ id: 'meta-llama/llama-3.1-8b-instruct:free', isFree: true, isFreeRouter: false });
    expect(models[2]).toMatchObject({
      id: 'anthropic/claude-sonnet-4',
      isFree: false,
      isFreeRouter: false,
      promptPricePerToken: 0.000003,
      completionPricePerToken: 0.000015,
    });
    expect(models[3]).toMatchObject({ id: 'sin-nombre', name: 'sin-nombre', isFree: false });
  });

  it('lanza invalid-response si el catálogo no tiene la forma esperada', () => {
    expect(() => parseModelsPayload({ data: 'no' })).toThrow(OpenRouterError);
    expect(() => parseModelsPayload(null)).toThrow(OpenRouterError);
    try {
      parseModelsPayload({});
    } catch (error) {
      expect((error as OpenRouterError).code).toBe('invalid-response');
    }
  });
});

describe('listModels', () => {
  it('consulta el catálogo con GET y la clave de la bóveda', async () => {
    await withKey();
    const fetchMock = mockFetch(() => jsonResponse(MODELS_PAYLOAD));
    const models = await listModels();

    expect(models).toHaveLength(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { url, init } = firstCall(fetchMock);
    expect(url).toBe(OPENROUTER_MODELS_ENDPOINT);
    expect(url).toBe('https://openrouter.ai/api/v1/models');
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(headers['Content-Type']).toBeUndefined();
    expect(url).not.toContain(API_KEY);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('falla con no-key si no hay clave configurada', async () => {
    const fetchMock = mockFetch(() => jsonResponse(MODELS_PAYLOAD));
    await expect(listModels()).rejects.toMatchObject({ code: 'no-key' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falla con locked si la bóveda está bloqueada', async () => {
    vi.spyOn(secretVault, 'read').mockRejectedValue(new SecretVaultError('locked', 'Bloqueada'));
    const fetchMock = mockFetch(() => jsonResponse(MODELS_PAYLOAD));
    await expect(listModels()).rejects.toMatchObject({ code: 'locked' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('traduce 401, 429 con Retry-After, 500 y red a errores tipados', async () => {
    await withKey();

    mockFetch(() => jsonResponse({ error: { message: 'No auth credentials found' } }, 401));
    await expect(listModels()).rejects.toMatchObject({ code: 'invalid-key', status: 401 });

    mockFetch(() => jsonResponse({ error: { message: 'Rate limit exceeded: free-models-per-min' } }, 429, { 'Retry-After': '30' }));
    await expect(listModels()).rejects.toMatchObject({
      code: 'rate-limit',
      status: 429,
      retryAfterSeconds: 30,
      providerMessage: 'Rate limit exceeded: free-models-per-min',
    });

    mockFetch(() => jsonResponse({ error: { message: 'Internal' } }, 503));
    await expect(listModels()).rejects.toMatchObject({ code: 'server', status: 503 });

    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(listModels()).rejects.toMatchObject({ code: 'network' });

    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')));
    const controller = new AbortController();
    controller.abort();
    await expect(listModels({ signal: controller.signal })).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('lanza timeout si OpenRouter no responde a tiempo', async () => {
    await withKey();
    vi.useFakeTimers();
    try {
      mockFetch(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          }),
      );
      const pending = listModels();
      const assertion = expect(pending).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(20_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('chat', () => {
  const okPayload = {
    model: 'meta-llama/llama-3.1-8b-instruct:free',
    choices: [{ message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 12, completion_tokens: 1, total_tokens: 13 },
  };

  it('envía la petición a /chat/completions y devuelve el texto y el modelo real', async () => {
    await withKey();
    const fetchMock = mockFetch(() => jsonResponse(okPayload));

    const result = await chat({
      model: MODEL,
      messages: [{ role: 'user', content: 'Hola' }],
      temperature: 0,
      maxTokens: 64,
    });

    expect(result).toEqual({
      content: 'pong',
      model: 'meta-llama/llama-3.1-8b-instruct:free',
      usage: { promptTokens: 12, completionTokens: 1, totalTokens: 13 },
      finishReason: 'stop',
    });

    const { url, init } = firstCall(fetchMock);
    expect(url).toBe(OPENROUTER_ENDPOINT);
    expect(url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${API_KEY}`);
    expect(headers['Content-Type']).toBe('application/json');
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({
      model: MODEL,
      messages: [{ role: 'user', content: 'Hola' }],
      temperature: 0,
      stream: false,
      max_tokens: 64,
    });
    expect(String(init.body)).not.toContain(API_KEY);
    expect(url).not.toContain(API_KEY);
  });

  it('aplica valores por defecto de temperatura y omite max_tokens si no se indica', async () => {
    await withKey();
    const fetchMock = mockFetch(() => jsonResponse(okPayload));
    await chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] });
    const body = JSON.parse(String(firstCall(fetchMock).init.body));
    expect(body.temperature).toBe(0.2);
    expect(body.stream).toBe(false);
    expect('max_tokens' in body).toBe(false);
  });

  it('acepta contenido en partes (array) y recorta espacios', async () => {
    await withKey();
    mockFetch(() =>
      jsonResponse({
        choices: [{ message: { content: [{ type: 'text', text: '  po' }, { type: 'text', text: 'ng  ' }] } }],
      }),
    );
    const result = await chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] });
    expect(result.content).toBe('pong');
    expect(result.model).toBe(MODEL);
    expect(result.usage).toBeUndefined();
  });

  it('lanza empty-response si la respuesta no trae texto', async () => {
    await withKey();
    mockFetch(() => jsonResponse({ choices: [{ message: { content: '   ' } }] }));
    await expect(chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] })).rejects.toMatchObject({
      code: 'empty-response',
    });

    mockFetch(() => jsonResponse({ choices: [] }));
    await expect(chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] })).rejects.toMatchObject({
      code: 'empty-response',
    });
  });

  it('valida el modelo y los mensajes antes de llamar a la red', async () => {
    const fetchMock = mockFetch(() => jsonResponse(okPayload));
    await expect(chat({ model: '  ', messages: [{ role: 'user', content: 'Hola' }] })).rejects.toMatchObject({
      code: 'model-unavailable',
    });
    await expect(chat({ model: MODEL, messages: [] })).rejects.toMatchObject({ code: 'bad-request' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('distingue 401, 402, 429, 400 de modelo, 404 y 500 con el mensaje del proveedor', async () => {
    await withKey();

    mockFetch(() => jsonResponse({ error: { message: 'User not found.' } }, 401));
    await expect(chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] })).rejects.toMatchObject({
      code: 'invalid-key',
      status: 401,
      providerMessage: 'User not found.',
    });

    mockFetch(() => jsonResponse({ error: { message: 'Insufficient credits' } }, 402));
    await expect(chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] })).rejects.toMatchObject({
      code: 'insufficient-credit',
      status: 402,
      providerMessage: 'Insufficient credits',
    });

    mockFetch(() => jsonResponse({ error: { message: 'Rate limit exceeded' } }, 429, { 'Retry-After': '12' }));
    await expect(chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] })).rejects.toMatchObject({
      code: 'rate-limit',
      retryAfterSeconds: 12,
    });

    mockFetch(() => jsonResponse({ error: { message: 'No endpoints found for this model.' } }, 400));
    await expect(chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] })).rejects.toMatchObject({
      code: 'model-unavailable',
      status: 400,
    });

    mockFetch(() => jsonResponse({ error: { message: 'The requested model does not exist' } }, 404));
    await expect(chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] })).rejects.toMatchObject({
      code: 'model-unavailable',
      status: 404,
    });

    mockFetch(() => jsonResponse({ error: { message: 'Invalid messages' } }, 400));
    await expect(chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] })).rejects.toMatchObject({
      code: 'bad-request',
      status: 400,
    });

    mockFetch(() => jsonResponse({ error: { message: 'Server error' } }, 502));
    await expect(chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] })).rejects.toMatchObject({
      code: 'server',
      status: 502,
    });
  });

  it('lee respuestas de error en texto plano y sanea caracteres de control', async () => {
    await withKey();
    mockFetch(() => new Response('Unauthorized\u0000 token', { status: 401 }));
    try {
      await chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] });
      throw new Error('Debía fallar');
    } catch (error) {
      const typed = error as OpenRouterError;
      expect(typed.code).toBe('invalid-key');
      expect(typed.providerMessage).toBe('Unauthorized token');
    }
  });

  it('lanza invalid-response si el cuerpo 200 no es JSON', async () => {
    await withKey();
    mockFetch(() => new Response('<html>error</html>', { status: 200 }));
    await expect(chat({ model: MODEL, messages: [{ role: 'user', content: 'Hola' }] })).rejects.toMatchObject({
      code: 'invalid-response',
    });
  });
});

describe('testConnection', () => {
  it('con modelo hace una petición mínima real de chat', async () => {
    await withKey();
    const fetchMock = mockFetch(() =>
      jsonResponse({
        model: 'meta-llama/llama-3.1-8b-instruct:free',
        choices: [{ message: { content: 'pong' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 },
      }),
    );
    const result = await testConnection(MODEL);
    expect(result).toMatchObject({
      kind: 'chat',
      model: 'meta-llama/llama-3.1-8b-instruct:free',
      reply: 'pong',
      usage: { promptTokens: 10, completionTokens: 1, totalTokens: 11 },
    });
    if (result.kind === 'chat') expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    const body = JSON.parse(String(firstCall(fetchMock).init.body));
    expect(body.model).toBe(MODEL);
    expect(body.temperature).toBe(0);
    expect(body.max_tokens).toBe(64);
    expect(body.messages[0].content).toContain('pong');
  });

  it('sin modelo consulta el catálogo y resume los gratuitos', async () => {
    await withKey();
    const fetchMock = mockFetch(() => jsonResponse(MODELS_PAYLOAD));
    const result = await testConnection();
    expect(result).toMatchObject({ kind: 'models', modelCount: 4, freeModelCount: 2, hasFreeRouter: true });
    expect(fetchMock.mock.calls[0][0]).toBe(OPENROUTER_MODELS_ENDPOINT);
  });

  it('propaga los errores tipados de la prueba', async () => {
    await withKey();
    mockFetch(() => jsonResponse({ error: { message: 'Invalid API key' } }, 401));
    await expect(testConnection(MODEL)).rejects.toMatchObject({ code: 'invalid-key' });
  });
});

describe('describeOpenRouterError', () => {
  it('da títulos claros para cada código', () => {
    const cases: Array<[OpenRouterError, string]> = [
      [new OpenRouterError('invalid-key', 'x', { status: 401 }), 'Clave inválida (401)'],
      [new OpenRouterError('insufficient-credit', 'x', { status: 402 }), 'Saldo insuficiente (402)'],
      [new OpenRouterError('rate-limit', 'x', { status: 429 }), 'Límite alcanzado (429)'],
      [new OpenRouterError('model-unavailable', 'x'), 'Modelo no disponible'],
      [new OpenRouterError('network', 'x'), 'Fallo de red'],
      [new OpenRouterError('empty-response', 'x'), 'Respuesta vacía'],
      [new OpenRouterError('timeout', 'x'), 'Tiempo de espera agotado'],
      [new OpenRouterError('server', 'x', { status: 500 }), 'Error de OpenRouter'],
      [new OpenRouterError('no-key', 'x'), 'Sin clave de OpenRouter'],
      [new OpenRouterError('locked', 'x'), 'Clave bloqueada'],
    ];
    for (const [error, title] of cases) {
      expect(describeOpenRouterError(error).title).toBe(title);
    }
  });

  it('añade el mensaje del proveedor y los segundos de espera', () => {
    const described = describeOpenRouterError(
      new OpenRouterError('rate-limit', 'Has alcanzado el límite de uso de OpenRouter (429).', {
        status: 429,
        providerMessage: 'Rate limit exceeded',
        retryAfterSeconds: 20,
      }),
    );
    expect(described).toMatchObject({
      code: 'rate-limit',
      title: 'Límite alcanzado (429)',
      status: 429,
      providerMessage: 'Rate limit exceeded',
      retryAfterSeconds: 20,
    });
    expect(described.detail).toContain('Rate limit exceeded');
    expect(described.detail).toContain('20 s');
  });

  it('convierte errores desconocidos en un mensaje genérico', () => {
    expect(describeOpenRouterError(new Error('Algo raro'))).toMatchObject({
      code: 'unknown',
      title: 'Error inesperado',
      detail: 'Algo raro',
    });
    expect(describeOpenRouterError('texto')).toMatchObject({ code: 'unknown' });
  });
});

describe('traducción pendiente y configuración', () => {
  it('TranslationNotAvailableError señala la Fase 12 (libros completos)', async () => {
    const error = new TranslationNotAvailableError();
    expect(error).toBeInstanceOf(TranslationNotAvailableError);
    expect(error.phase).toBe(12);
    expect(error.message).toContain('Fase 12');
  });
  it('translateText exige modelo configurado antes de llamar a la API', async () => {
    await withKey();
    mockFetch(() => jsonResponse({}));
    await expect(translateText({ text: 'Hola', languageTo: 'en' })).rejects.toMatchObject({ code: 'model-unavailable' });
  });

  it('isOpenRouterConfigured refleja si hay clave utilizable en memoria', async () => {
    expect(isOpenRouterConfigured()).toBe(false);
    await withKey();
    expect(isOpenRouterConfigured()).toBe(true);
    await secretVault.remove(OPENROUTER_SECRET_ID);
    expect(isOpenRouterConfigured()).toBe(false);
  });

  it('translateText envía el prompt con idioma y glosario y limpia la respuesta', async () => {
    await withKey();
    const fetchMock = mockFetch(() =>
      jsonResponse({
        model: 'meta-llama/llama-3.1-8b-instruct:free',
        choices: [
          {
            message: {
              role: 'assistant',
              content: 'Aquí tienes la traducción:\nEl <em>faro</em> se alzaba entre la niebla.',
            },
          },
        ],
      }),
    );
    const result = await translateText({
      text: 'The <em>lighthouse</em> stood in the mist.',
      languageFrom: 'en',
      languageTo: 'es',
      model: MODEL,
      style: 'literary',
      glossary: [
        { id: 'g1', source: 'lighthouse', target: 'faro', createdAt: '', updatedAt: '' },
        { id: 'g2', source: 'tide', target: 'marea', createdAt: '', updatedAt: '' },
      ],
    });
    expect(result.text).toBe('El <em>faro</em> se alzaba entre la niebla.');
    expect(result.model).toBe('meta-llama/llama-3.1-8b-instruct:free');
    expect(result.warnings).toContain('preamble-removed');
    expect(result.glossaryMissed).toBeUndefined();
    const call = firstCall(fetchMock);
    expect(call.url).toBe(OPENROUTER_ENDPOINT);
    const body = JSON.parse(String(call.init.body)) as { messages: Array<{ role: string; content: string }> };
    expect(body.messages[0].content).toContain('del Inglés al Español');
    expect(body.messages[1].content).toContain('- «lighthouse» → «faro»');
    expect(body.messages[1].content).not.toContain('marea');
    expect(body.messages[1].content).toContain('<texto_a_traducir>The <em>lighthouse</em> stood in the mist.</texto_a_traducir>');
    expect(String(call.init.body)).not.toContain(API_KEY);
  });

  it('translateText señala el glosario que el modelo no respetó', async () => {
    await withKey();
    mockFetch(() =>
      jsonResponse({
        model: MODEL,
        choices: [{ message: { role: 'assistant', content: 'El faro se alzaba entre la bruma.' } }],
      }),
    );
    const result = await translateText({
      text: 'The lighthouse stood in the mist.',
      languageFrom: 'en',
      languageTo: 'es',
      model: MODEL,
      glossary: [
        { id: 'g1', source: 'lighthouse', target: 'faro', createdAt: '', updatedAt: '' },
        { id: 'g2', source: 'mist', target: 'niebla', createdAt: '', updatedAt: '' },
      ],
    });
    expect(result.glossaryMissed).toEqual(['mist']);
  });

  it('translateText distingue respuesta vacía de comentario del modelo', async () => {
    await withKey();
    mockFetch(() =>
      jsonResponse({ model: MODEL, choices: [{ message: { role: 'assistant', content: '   ' } }] }),
    );
    await expect(translateText({ text: 'La costa', languageTo: 'en', model: MODEL })).rejects.toMatchObject({
      code: 'empty-response',
    });
    mockFetch(() =>
      jsonResponse({
        model: MODEL,
        choices: [
          { message: { role: 'assistant', content: 'Lo siento, pero no puedo traducir este texto.' } },
        ],
      }),
    );
    await expect(translateText({ text: 'La costa', languageTo: 'en', model: MODEL })).rejects.toMatchObject({
      code: 'invalid-response',
    });
  });

  it('translateText valida idioma de destino y longitud antes de llamar a la red', async () => {
    const fetchMock = mockFetch(() => jsonResponse({}));
    await expect(translateText({ text: 'La costa', languageTo: '', model: MODEL })).rejects.toMatchObject({
      code: 'bad-request',
    });
    await expect(
      translateText({ text: 'x'.repeat(6001), languageTo: 'en', model: MODEL }),
    ).rejects.toMatchObject({ code: 'bad-request' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('no escribe nada en consola durante las peticiones', async () => {
    await withKey();
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => {}),
    );
    mockFetch(() => jsonResponse(MODELS_PAYLOAD));
    await listModels();
    mockFetch(() => jsonResponse({ choices: [{ message: { content: 'pong' } }], model: MODEL }));
    await chat({ model: MODEL, messages: [{ role: 'user', content: 'texto privado del libro' }] });
    mockFetch(() => jsonResponse({ error: { message: 'Invalid API key' } }, 401));
    await expect(chat({ model: MODEL, messages: [{ role: 'user', content: 'x' }] })).rejects.toBeInstanceOf(
      OpenRouterError,
    );
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
