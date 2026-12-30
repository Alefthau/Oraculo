import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SpeechChunk } from '@/reader/tts/speechText';
import type { ReaderActions } from './useEpubReader';
import { useEpubTts } from './useEpubTts';
import { TTS_STORAGE_KEY } from './ttsPreference';

function chunk(text: string): SpeechChunk {
  return { text, element: document.createElement('p') };
}

function emit(event: Record<string, unknown>): void {
  const handler = (window as unknown as { __pliegoTtsEvent?: (value: unknown) => void }).__pliegoTtsEvent;
  handler?.(JSON.stringify(event));
}

interface FakeActions {
  actions: ReaderActions;
  speechChunks: ReturnType<typeof vi.fn>;
  speechStartIndex: ReturnType<typeof vi.fn>;
  revealSpeechChunk: ReturnType<typeof vi.fn>;
  clearSpeechHighlight: ReturnType<typeof vi.fn>;
  nextChapter: ReturnType<typeof vi.fn>;
}

function makeActions(initial: SpeechChunk[]): FakeActions {
  const speechChunks = vi.fn(() => initial);
  const speechStartIndex = vi.fn(() => 0);
  const revealSpeechChunk = vi.fn(async () => undefined);
  const clearSpeechHighlight = vi.fn();
  const nextChapter = vi.fn(async () => false);
  return {
    speechChunks,
    speechStartIndex,
    revealSpeechChunk,
    clearSpeechHighlight,
    nextChapter,
    actions: {
      speechChunks,
      speechStartIndex,
      revealSpeechChunk,
      clearSpeechHighlight,
      nextChapter,
    } as unknown as ReaderActions,
  };
}

function stubBridge(ttsSpeak = vi.fn(() => true)) {
  const ttsStop = vi.fn();
  window.PliegoAndroid = { ttsSpeak, ttsStop };
  return { ttsSpeak, ttsStop };
}

function setup(fake: FakeActions) {
  return renderHook(
    ({ sectionIndex = 0, ready = true }: { sectionIndex?: number; ready?: boolean }) =>
      useEpubTts(fake.actions, { sectionIndex, language: 'es', ready }),
    { initialProps: { sectionIndex: 0, ready: true } },
  );
}

afterEach(() => {
  delete window.PliegoAndroid;
  delete (window as unknown as Record<string, unknown>).__pliegoTtsEvent;
  window.localStorage.removeItem(TTS_STORAGE_KEY);
  vi.restoreAllMocks();
});

describe('useEpubTts en Android (TextToSpeech nativo)', () => {
  it('empieza en reposo, reconoce el motor y anuncia soporte', () => {
    stubBridge();
    const fake = makeActions([chunk('Hola.')]);
    const { result, unmount } = setup(fake);
    expect(result.current.status).toBe('idle');
    expect(result.current.supported).toBe(true);
    expect(result.current.engineKind).toBe('android');
    expect(result.current.error).toBeNull();
    unmount();
  });

  it('lee bloque a bloque, resalta el párrafo y termina al acabar el libro', async () => {
    const { ttsSpeak, ttsStop } = stubBridge();
    const fake = makeActions([chunk('Primer párrafo.'), chunk('Segundo párrafo.')]);
    const { result, unmount } = setup(fake);

    act(() => result.current.start());
    expect(result.current.status).toBe('playing');
    expect(ttsSpeak).toHaveBeenCalledWith('Primer párrafo.', 'es', 1);
    expect(fake.speechStartIndex).toHaveBeenCalled();
    expect(fake.revealSpeechChunk).toHaveBeenCalledWith(fake.speechChunks.mock.results[0].value[0].element);
    expect(result.current.currentText).toBe('Primer párrafo.');

    await act(async () => {
      emit({ type: 'done' });
      await Promise.resolve();
    });
    expect(ttsSpeak).toHaveBeenLastCalledWith('Segundo párrafo.', 'es', 1);
    expect(fake.revealSpeechChunk).toHaveBeenCalledTimes(2);
    expect(result.current.currentText).toBe('Segundo párrafo.');

    await act(async () => {
      emit({ type: 'done' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fake.nextChapter).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('idle');
    expect(result.current.currentText).toBeNull();
    expect(fake.clearSpeechHighlight).toHaveBeenCalled();
    expect(ttsStop).toHaveBeenCalled();
    unmount();
  });

  it('pausa deteniendo la voz y reanuda repitiendo el bloque actual', async () => {
    const { ttsSpeak, ttsStop } = stubBridge();
    const fake = makeActions([chunk('Primero.'), chunk('Segundo.')]);
    const { result, unmount } = setup(fake);
    act(() => result.current.start());
    expect(ttsSpeak).toHaveBeenCalledTimes(1);

    act(() => result.current.pause());
    expect(result.current.status).toBe('paused');
    expect(ttsStop).toHaveBeenCalledTimes(1);
    // Mientras está en pausa, un final tardío del motor no avanza nada.
    await act(async () => {
      emit({ type: 'done' });
      await Promise.resolve();
    });
    expect(ttsSpeak).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('paused');

    act(() => result.current.resume());
    expect(result.current.status).toBe('playing');
    expect(ttsSpeak).toHaveBeenCalledTimes(2);
    expect(ttsSpeak).toHaveBeenLastCalledWith('Primero.', 'es', 1);
    unmount();
  });

  it('detener corta la voz, quita el resaltado y vuelve a reposo', () => {
    const { ttsStop } = stubBridge();
    const fake = makeActions([chunk('Texto.')]);
    const { result, unmount } = setup(fake);
    act(() => result.current.start());
    act(() => result.current.stop());
    expect(result.current.status).toBe('idle');
    expect(result.current.currentText).toBeNull();
    expect(ttsStop).toHaveBeenCalled();
    expect(fake.clearSpeechHighlight).toHaveBeenCalled();
    unmount();
  });

  it('al terminar un capítulo pide el siguiente y sigue leyendo', async () => {
    const { ttsSpeak } = stubBridge();
    const first = [chunk('Final del capítulo uno.')];
    const second = [chunk('Principio del capítulo dos.')];
    const fake = makeActions(first);
    let advances = 0;
    fake.nextChapter.mockImplementation(async () => {
      advances += 1;
      if (advances > 1) return false;
      fake.speechChunks.mockReturnValue(second);
      fake.speechStartIndex.mockReturnValue(0);
      return true;
    });
    const { result, rerender, unmount } = setup(fake);
    act(() => result.current.start());
    expect(ttsSpeak).toHaveBeenLastCalledWith('Final del capítulo uno.', 'es', 1);

    await act(async () => {
      emit({ type: 'done' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fake.nextChapter).toHaveBeenCalledTimes(1);
    expect(ttsSpeak).toHaveBeenLastCalledWith('Principio del capítulo dos.', 'es', 1);

    // El lector avisa del nuevo capítulo: la voz sigue porque lo pidió ella.
    rerender({ sectionIndex: 1, ready: true });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.status).toBe('playing');

    await act(async () => {
      emit({ type: 'done' });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.status).toBe('idle');
    expect(fake.nextChapter).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('se detiene si el usuario cambia de capítulo a mano', async () => {
    stubBridge();
    const fake = makeActions([chunk('Uno.'), chunk('Dos.')]);
    const { result, rerender, unmount } = setup(fake);
    act(() => result.current.start());
    rerender({ sectionIndex: 3, ready: true });
    expect(result.current.status).toBe('idle');
    expect(fake.clearSpeechHighlight).toHaveBeenCalled();
    unmount();
  });

  it('se detiene si el libro deja de estar listo', () => {
    stubBridge();
    const fake = makeActions([chunk('Uno.')]);
    const { result, rerender, unmount } = setup(fake);
    act(() => result.current.start());
    rerender({ sectionIndex: 0, ready: false });
    expect(result.current.status).toBe('idle');
    unmount();
  });

  it('muestra el error del motor y deja de leer si la voz falla', () => {
    stubBridge(vi.fn(() => false));
    const fake = makeActions([chunk('Uno.')]);
    const { result, unmount } = setup(fake);
    act(() => result.current.start());
    expect(result.current.status).toBe('idle');
    expect(result.current.error).toMatch(/No se pudo iniciar la voz/);
    act(() => result.current.dismissError());
    expect(result.current.error).toBeNull();
    unmount();
  });

  it('recoge el error que llega desde MainActivity', async () => {
    stubBridge();
    const fake = makeActions([chunk('Uno.')]);
    const { result, unmount } = setup(fake);
    act(() => result.current.start());
    await act(async () => {
      emit({ type: 'error', message: 'Sin voz instalada' });
      await Promise.resolve();
    });
    expect(result.current.status).toBe('idle');
    expect(result.current.error).toBe('Sin voz instalada');
    unmount();
  });

  it('cambiar la velocidad la guarda, reinicia el bloque y la aplica', () => {
    const { ttsSpeak, ttsStop } = stubBridge();
    const fake = makeActions([chunk('Uno.')]);
    const { result, unmount } = setup(fake);
    act(() => result.current.start());
    act(() => result.current.setRate(1.5));
    expect(result.current.rate).toBe(1.5);
    expect(JSON.parse(window.localStorage.getItem(TTS_STORAGE_KEY) ?? '{}')).toEqual({ voiceId: '', rate: 1.5 });
    expect(ttsStop).toHaveBeenCalled();
    expect(ttsSpeak).toHaveBeenLastCalledWith('Uno.', 'es', 1.5);
    act(() => result.current.setRate(99));
    expect(result.current.rate).toBe(1);
    unmount();
  });

  it('al desmontar el lector corta la voz y suelta el puente de eventos', () => {
    const { ttsStop } = stubBridge();
    const fake = makeActions([chunk('Uno.')]);
    const { result, unmount } = setup(fake);
    act(() => result.current.start());
    unmount();
    expect(ttsStop).toHaveBeenCalled();
    expect((window as unknown as Record<string, unknown>).__pliegoTtsEvent).toBeUndefined();
  });
});

describe('useEpubTts sin motor de voz', () => {
  it('avisa de que el dispositivo no ofrece voz', () => {
    const fake = makeActions([chunk('Uno.')]);
    const { result, unmount } = setup(fake);
    expect(result.current.supported).toBe(false);
    expect(result.current.engineKind).toBeNull();
    act(() => result.current.start());
    expect(result.current.status).toBe('idle');
    expect(result.current.error).toMatch(/no ofrece ninguna voz gratuita/);
    unmount();
  });
});
