import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GlossaryEntry, TranslationSegment } from '@/models';
import { clearAllData } from '@/storage/db';
import { translationSegmentsRepository } from '@/storage/repositories';
import { OpenRouterError } from './openRouterService';
import type { TranslationResult } from './openRouterService';
import {
  bilingualEntries,
  bookSegments,
  buildSegmentId,
  describeTranslationError,
  findCachedTranslation,
  removeBookTranslations,
  retryDelayMs,
  translateSegment,
  type TranslationInput,
} from './translationService';
import { hashTranslationSource } from './translationFormat';

const MODEL = 'openrouter/free';

function makeInput(overrides: Partial<TranslationInput> = {}): TranslationInput {
  return {
    bookId: 'book-1',
    scope: 'selection',
    sourceText: 'La <em>costa</em> amaneció',
    sourcePlain: 'La costa amaneció',
    languageFrom: 'es',
    languageTo: 'en',
    model: MODEL,
    style: 'natural',
    retries: 2,
    ...overrides,
  };
}

function okResult(text = 'The coast dawned'): TranslationResult {
  return { text, model: MODEL };
}

beforeEach(async () => {
  await clearAllData();
});

describe('translateSegment y caché', () => {
  it('guarda la traducción y la reutiliza sin volver a llamar a la API', async () => {
    const translate = vi.fn(async () => okResult());
    const first = await translateSegment(makeInput(), { translate });
    expect(first.cached).toBe(false);
    expect(first.segment.translation).toBe('The coast dawned');
    expect(first.segment.textHash).toBe(hashTranslationSource('La <em>costa</em> amaneció'));
    expect(first.segment.createdAt).toBeTruthy();
    expect(translate).toHaveBeenCalledTimes(1);

    const second = await translateSegment(makeInput(), { translate });
    expect(second.cached).toBe(true);
    expect(second.segment.id).toBe(first.segment.id);
    expect(translate).toHaveBeenCalledTimes(1);

    const cached = await findCachedTranslation(makeInput());
    expect(cached?.translation).toBe('The coast dawned');
  });

  it('buildSegmentId es determinista e incluye libro, alcance, idiomas y hash', () => {
    const hash = hashTranslationSource('La costa');
    expect(buildSegmentId('b1', 'selection', 'es', 'en', hash)).toBe(`tseg:b1:selection:es:en:${hash}`);
    expect(buildSegmentId('b1', 'paragraph', 'es', 'en', hash)).not.toBe(buildSegmentId('b1', 'selection', 'es', 'en', hash));
    expect(buildSegmentId('b1', 'selection', 'es', 'fr', hash)).not.toBe(buildSegmentId('b1', 'selection', 'es', 'en', hash));
  });

  it('no reutiliza la caché si cambia el idioma de destino', async () => {
    const translate = vi.fn(async () => okResult());
    await translateSegment(makeInput(), { translate });
    const french = await translateSegment(makeInput({ languageTo: 'fr' }), { translate });
    expect(french.cached).toBe(false);
    expect(translate).toHaveBeenCalledTimes(2);
  });

  it('pasa contexto, glosario y preserveTags a la API y guarda avisos', async () => {
    const glossary: GlossaryEntry[] = [
      { id: 'g1', source: 'lighthouse', target: 'faro', createdAt: '', updatedAt: '' },
    ];
    const translate = vi.fn(async () => ({
      text: 'El faro',
      model: 'meta/otro',
      warnings: ['preamble-removed'] as TranslationResult['warnings'],
      glossaryMissed: ['mist'],
    }));
    const result = await translateSegment(
      makeInput({
        sourceText: 'The lighthouse in the mist',
        sourcePlain: 'The lighthouse in the mist',
        languageFrom: 'en',
        contextBefore: 'Before.',
        contextAfter: 'After.',
        glossary,
        preserveTags: false,
      }),
      { translate },
    );
    expect(translate).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'The lighthouse in the mist',
        languageFrom: 'en',
        languageTo: 'en',
        model: MODEL,
        contextBefore: 'Before.',
        contextAfter: 'After.',
        glossary,
        preserveTags: false,
      }),
    );
    expect(result.segment.model).toBe('meta/otro');
    expect(result.segment.warnings).toEqual(['preamble-removed']);
    expect(result.segment.glossaryMissed).toEqual(['mist']);
  });

  it('rechaza texto vacío o demasiado largo antes de llamar a la API', async () => {
    const translate = vi.fn(async () => okResult());
    await expect(translateSegment(makeInput({ sourceText: '   ', sourcePlain: '' }), { translate })).rejects.toMatchObject({
      code: 'bad-request',
    });
    await expect(translateSegment(makeInput({ sourceText: 'x'.repeat(6001), sourcePlain: 'x'.repeat(6001) }), { translate })).rejects.toMatchObject({
      code: 'bad-request',
    });
    expect(translate).not.toHaveBeenCalled();
  });

  it('exige un modelo configurado si no hay caché', async () => {
    const translate = vi.fn(async () => okResult());
    await expect(translateSegment(makeInput({ model: '' }), { translate })).rejects.toMatchObject({
      code: 'model-unavailable',
    });
    expect(translate).not.toHaveBeenCalled();
  });

  it('sigue devolviendo la traducción si falla el guardado', async () => {
    const translate = vi.fn(async () => okResult());
    const save = vi.fn(async () => {
      throw new Error('cuota llena');
    });
    const result = await translateSegment(makeInput(), { translate, save });
    expect(result.cached).toBe(false);
    expect(result.segment.translation).toBe('The coast dawned');
  });
});

describe('reintentos con espera', () => {
  it('reintenta un 429 respetando Retry-After y avisa con onRetry', async () => {
    const translate = vi
      .fn<typeof import('./openRouterService').translateText>()
      .mockRejectedValueOnce(new OpenRouterError('rate-limit', 'Demasiadas peticiones', { retryAfterSeconds: 1 }))
      .mockResolvedValueOnce(okResult());
    const sleep = vi.fn(async (_ms: number) => {});
    const onRetry = vi.fn();
    const result = await translateSegment(makeInput(), {
      translate,
      sleep,
      onRetry,
      now: () => '2026-07-01T10:00:00.000Z',
    });
    expect(result.cached).toBe(false);
    expect(translate).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(1000);
    expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ attempt: 1, retries: 2, waitMs: 1000 }));
  });

  it('no reintenta si Retry-After supera la espera máxima y conserva los segundos en el error', async () => {
    const error = new OpenRouterError('rate-limit', 'Demasiadas peticiones', { retryAfterSeconds: 30 });
    const translate = vi.fn(async () => {
      throw error;
    });
    const sleep = vi.fn(async (_ms: number) => {});
    await expect(translateSegment(makeInput(), { translate, sleep })).rejects.toBe(error);
    expect(translate).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    const info = describeTranslationError(error);
    expect(info.code).toBe('rate-limit');
    expect(info.waitSeconds).toBe(30);
    expect(info.hint).toContain('30 s');
    expect(info.canRetry).toBe(true);
  });

  it('usa espera exponencial para 5xx y errores de red', async () => {
    const translate = vi
      .fn()
      .mockRejectedValueOnce(new OpenRouterError('server', 'Error 500'))
      .mockRejectedValueOnce(new OpenRouterError('network', 'Sin conexión'))
      .mockResolvedValueOnce(okResult());
    const sleep = vi.fn(async (_ms: number) => {});
    const result = await translateSegment(makeInput({ retries: 3 }), { translate, sleep });
    expect(result.segment.translation).toBe('The coast dawned');
    expect(translate).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([700, 1400]);
  });

  it('deja de reintentar al agotar los reintentos configurados', async () => {
    const translate = vi.fn(async () => {
      throw new OpenRouterError('server', 'Error 500');
    });
    const sleep = vi.fn(async (_ms: number) => {});
    await expect(translateSegment(makeInput({ retries: 2 }), { translate, sleep })).rejects.toMatchObject({
      code: 'server',
    });
    expect(translate).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([700, 1400]);
  });

  it('con retries 0 hace un único intento', async () => {
    const translate = vi.fn(async () => {
      throw new OpenRouterError('rate-limit', 'Demasiadas peticiones');
    });
    const sleep = vi.fn(async (_ms: number) => {});
    await expect(translateSegment(makeInput({ retries: 0 }), { translate, sleep })).rejects.toMatchObject({
      code: 'rate-limit',
    });
    expect(translate).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('no reintenta errores que no se arreglan esperando (401, modelo, contenido)', async () => {
    for (const code of ['invalid-key', 'model-unavailable', 'bad-request', 'empty-response'] as const) {
      const translate = vi.fn(async () => {
        throw new OpenRouterError(code, 'Error');
      });
      const sleep = vi.fn(async (_ms: number) => {});
      await expect(translateSegment(makeInput({ retries: 5 }), { translate, sleep })).rejects.toMatchObject({ code });
      expect(translate).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    }
  });

  it('retryDelayMs calcula la espera con y sin Retry-After', () => {
    expect(retryDelayMs(new OpenRouterError('rate-limit', '', { retryAfterSeconds: 3 }), 0)).toBe(3000);
    expect(retryDelayMs(new OpenRouterError('rate-limit', '', { retryAfterSeconds: 60 }), 0)).toBeNull();
    expect(retryDelayMs(new OpenRouterError('server', ''), 0)).toBe(700);
    expect(retryDelayMs(new OpenRouterError('server', ''), 1)).toBe(1400);
    expect(retryDelayMs(new OpenRouterError('server', ''), 2)).toBe(2800);
  });
});

describe('traducciones guardadas por libro', () => {
  async function save(segment: TranslationSegment): Promise<void> {
    await translationSegmentsRepository.save(segment);
  }

  function segment(overrides: Partial<TranslationSegment>): TranslationSegment {
    return {
      id: 'seg-1',
      bookId: 'book-1',
      scope: 'paragraph',
      sourceText: 'La costa amaneció',
      sourcePlain: 'La costa amaneció',
      textHash: 'h',
      languageFrom: 'es',
      languageTo: 'en',
      model: MODEL,
      style: 'natural',
      translation: 'The coast dawned',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      ...overrides,
    };
  }

  it('bilingualEntries solo usa párrafos del libro y del idioma pedido, con la versión más reciente', () => {
    const segments = [
      segment({ id: 'a', sourcePlain: 'Uno', translation: 'One', updatedAt: '2026-01-01T00:00:00.000Z' }),
      segment({ id: 'b', sourcePlain: 'Uno', translation: 'One (nuevo)', updatedAt: '2026-02-01T00:00:00.000Z' }),
      segment({ id: 'c', scope: 'selection', sourcePlain: 'Dos', translation: 'Two' }),
      segment({ id: 'd', bookId: 'book-2', sourcePlain: 'Tres', translation: 'Three' }),
      segment({ id: 'e', languageTo: 'fr', sourcePlain: 'Cuatro', translation: 'Quatre' }),
    ];
    const entries = bilingualEntries(segments, 'book-1', 'en');
    expect(entries).toEqual([{ plain: 'Uno', translation: 'One (nuevo)', languageTo: 'en' }]);
  });

  it('bookSegments filtra por libro y ordena de la más reciente a la más antigua', () => {
    const segments = [
      segment({ id: 'a', bookId: 'book-1', updatedAt: '2026-01-01T00:00:00.000Z' }),
      segment({ id: 'b', bookId: 'book-1', updatedAt: '2026-03-01T00:00:00.000Z' }),
      segment({ id: 'c', bookId: 'book-2', updatedAt: '2026-04-01T00:00:00.000Z' }),
    ];
    expect(bookSegments(segments, 'book-1').map((item) => item.id)).toEqual(['b', 'a']);
  });

  it('removeBookTranslations borra solo las traducciones del libro indicado', async () => {
    await save(segment({ id: 'a', bookId: 'book-1' }));
    await save(segment({ id: 'b', bookId: 'book-1' }));
    await save(segment({ id: 'c', bookId: 'book-2' }));
    await removeBookTranslations('book-1');
    expect(await translationSegmentsRepository.getAll()).toHaveLength(1);
    expect((await translationSegmentsRepository.getAll())[0].bookId).toBe('book-2');
  });
});

describe('describeTranslationError', () => {
  it('sin clave o con la bóveda bloqueada guía a Ajustes › Traducción sin ofrecer reintento', () => {
    const noKey = describeTranslationError(new OpenRouterError('no-key', ''));
    expect(noKey).toMatchObject({ code: 'no-key', needsSettings: true, canRetry: false });
    expect(noKey.hint).toContain('Ajustes › Traducción');
    const locked = describeTranslationError(new OpenRouterError('locked', ''));
    expect(locked).toMatchObject({ code: 'locked', needsSettings: true, canRetry: false });
    expect(locked.hint).toContain('contraseña');
  });

  it('explica red, tiempo agotado y contenido vacío con pistas concretas', () => {
    const network = describeTranslationError(new OpenRouterError('network', ''));
    expect(network.hint).toContain('conexión');
    expect(network.canRetry).toBe(true);
    const timeout = describeTranslationError(new OpenRouterError('timeout', ''));
    expect(timeout.hint).toContain('tardó demasiado');
    const empty = describeTranslationError(new OpenRouterError('empty-response', ''));
    expect(empty.canRetry).toBe(true);
    expect(empty.hint).toBeTruthy();
  });

  it('clave inválida o modelo no disponible abren Ajustes sin reintento', () => {
    const invalid = describeTranslationError(new OpenRouterError('invalid-key', ''));
    expect(invalid).toMatchObject({ needsSettings: true, canRetry: false });
    const model = describeTranslationError(new OpenRouterError('model-unavailable', ''));
    expect(model).toMatchObject({ needsSettings: true });
  });
});
