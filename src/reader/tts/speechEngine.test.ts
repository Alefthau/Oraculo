import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpeechEngine, detectSpeechEngineKind } from './speechEngine';

class FakeUtterance {
  text: string;
  lang = '';
  rate = 1;
  voice: unknown = null;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  constructor(text: string) {
    this.text = text;
  }
}

interface FakeVoice {
  voiceURI: string;
  name: string;
  lang: string;
}

function installWebSpeech(voices: FakeVoice[] = []) {
  const spoken: FakeUtterance[] = [];
  const listeners = new Set<() => void>();
  const synth = {
    speak: vi.fn((utterance: FakeUtterance) => {
      spoken.push(utterance);
    }),
    cancel: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    getVoices: vi.fn(() => voices),
    addEventListener: vi.fn((type: string, callback: () => void) => {
      if (type === 'voiceschanged') listeners.add(callback);
    }),
    removeEventListener: vi.fn((type: string, callback: () => void) => {
      if (type === 'voiceschanged') listeners.delete(callback);
    }),
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true });
  return {
    synth,
    spoken,
    emitVoicesChanged: () => {
      for (const listener of Array.from(listeners)) listener();
    },
  };
}

function stubAndroid(ttsSpeak: (text: string, lang: string, rate: number) => boolean) {
  const ttsStop = vi.fn();
  const speak = vi.fn(ttsSpeak);
  window.PliegoAndroid = { ttsSpeak: speak, ttsStop };
  return { speak, ttsStop };
}

function emitTtsEvent(event: unknown): void {
  const handler = (window as Window & { __pliegoTtsEvent?: (value: unknown) => void }).__pliegoTtsEvent;
  handler?.(event);
}

afterEach(() => {
  const raw = window as unknown as Record<string, unknown>;
  delete window.PliegoAndroid;
  delete raw.__pliegoTtsEvent;
  delete raw.speechSynthesis;
  delete raw.SpeechSynthesisUtterance;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('detección del motor de voz', () => {
  it('sin puente ni Web Speech API no hay motor', () => {
    expect(detectSpeechEngineKind()).toBeNull();
    expect(createSpeechEngine()).toBeNull();
  });

  it('con Web Speech API usa el motor web', () => {
    installWebSpeech();
    expect(detectSpeechEngineKind()).toBe('web');
    expect(createSpeechEngine()?.kind).toBe('web');
  });

  it('en Android prefiere el TextToSpeech nativo aunque el WebView tenga Web Speech API', () => {
    installWebSpeech();
    stubAndroid(() => true);
    expect(detectSpeechEngineKind()).toBe('android');
    const engine = createSpeechEngine();
    expect(engine?.kind).toBe('android');
    engine?.destroy();
  });

  it('un puente Android sin ttsSpeak no basta', () => {
    window.PliegoAndroid = { version: () => '0.15.0' };
    expect(detectSpeechEngineKind()).toBeNull();
  });
});

describe('motor web (speechSynthesis)', () => {
  it('habla el texto con el idioma, la velocidad y la voz elegidos', () => {
    const voices: FakeVoice[] = [
      { voiceURI: 'es-1', name: 'Voz española', lang: 'es-ES' },
      { voiceURI: 'en-1', name: 'English Voice', lang: 'en-US' },
    ];
    const { synth, spoken } = installWebSpeech(voices);
    const engine = createSpeechEngine();
    expect(engine?.kind).toBe('web');
    engine?.speak('  Hola mundo.  ', { lang: 'es', rate: 1.25 });
    expect(synth.cancel).toHaveBeenCalledTimes(1);
    expect(synth.speak).toHaveBeenCalledTimes(1);
    expect(spoken[0].text).toBe('Hola mundo.');
    expect(spoken[0].lang).toBe('es');
    expect(spoken[0].rate).toBe(1.25);
    engine?.speak('Hello', { lang: 'en', voiceId: 'en-1' });
    expect(spoken[1].voice).toEqual(voices[1]);
    expect(spoken[1].lang).toBe('en-US');
  });

  it('encuentra la voz guardada aunque aún no se haya pedido la lista', () => {
    const voices: FakeVoice[] = [{ voiceURI: 'es-1', name: 'Voz española', lang: 'es-ES' }];
    const { spoken } = installWebSpeech(voices);
    const engine = createSpeechEngine();
    engine?.speak('Hola', { voiceId: 'es-1' });
    expect(spoken[0].voice).toEqual(voices[0]);
    expect(spoken[0].lang).toBe('es-ES');
  });

  it('limita la velocidad entre 0,5 y 3 y usa el idioma del sistema si no hay uno válido', () => {
    const { spoken } = installWebSpeech();
    const engine = createSpeechEngine();
    engine?.speak('Uno', { lang: 'español de España', rate: 0.1 });
    engine?.speak('Dos', { rate: 12 });
    engine?.speak('Tres', { rate: Number.NaN });
    expect(spoken[0].rate).toBe(0.5);
    expect(spoken[1].rate).toBe(3);
    expect(spoken[2].rate).toBe(1);
    expect(spoken[0].lang).toBe(navigator.language);
    expect(spoken[1].lang).toBe(navigator.language);
  });

  it('avisa al empezar y al terminar cada fragmento', () => {
    const { spoken } = installWebSpeech();
    const onStart = vi.fn();
    const onEnd = vi.fn();
    const onError = vi.fn();
    const engine = createSpeechEngine({ onStart, onEnd, onError });
    engine?.speak('Primero');
    spoken[0].onstart?.();
    expect(onStart).toHaveBeenCalledTimes(1);
    spoken[0].onend?.();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it('ignora los finales del fragmento anterior al empezar uno nuevo', () => {
    const { spoken } = installWebSpeech();
    const onEnd = vi.fn();
    const engine = createSpeechEngine({ onEnd });
    engine?.speak('Uno');
    const first = spoken[0];
    engine?.speak('Dos');
    first.onend?.();
    first.onstart?.();
    first.onerror?.({ error: 'synthesis-failed' });
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('no trata como error las interrupciones normales', () => {
    const { spoken } = installWebSpeech();
    const onError = vi.fn();
    const engine = createSpeechEngine({ onError });
    engine?.speak('Uno');
    spoken[0].onerror?.({ error: 'interrupted' });
    engine?.speak('Dos');
    spoken[1].onerror?.({ error: 'canceled' });
    expect(onError).not.toHaveBeenCalled();
  });

  it('explica los errores reales del navegador', () => {
    const { spoken } = installWebSpeech();
    const onError = vi.fn();
    const engine = createSpeechEngine({ onError });
    engine?.speak('Uno');
    spoken[0].onerror?.({ error: 'not-allowed' });
    expect(onError).toHaveBeenLastCalledWith(expect.stringMatching(/sin interacción/));
    engine?.speak('Dos');
    spoken[1].onerror?.({ error: 'synthesis-failed' });
    expect(onError).toHaveBeenLastCalledWith(expect.stringMatching(/No se pudo reproducir/));
  });

  it('un texto vacío no llama al sintetizador y termina de inmediato', () => {
    const { synth } = installWebSpeech();
    const onEnd = vi.fn();
    const engine = createSpeechEngine({ onEnd });
    engine?.speak('   ');
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it('pausa, reanuda, cancela y se destruye con el sintetizador', () => {
    const { synth, spoken } = installWebSpeech();
    const onEnd = vi.fn();
    const engine = createSpeechEngine({ onEnd });
    engine?.speak('Uno');
    engine?.pause();
    engine?.resume();
    expect(synth.pause).toHaveBeenCalledTimes(1);
    expect(synth.resume).toHaveBeenCalledTimes(1);
    engine?.cancel();
    spoken[0].onend?.();
    expect(onEnd).not.toHaveBeenCalled();
    expect(synth.cancel).toHaveBeenCalledTimes(2);
    engine?.destroy();
    expect(synth.cancel).toHaveBeenCalledTimes(3);
    engine?.speak('Dos');
    expect(synth.speak).toHaveBeenCalledTimes(1);
  });

  it('devuelve las voces del sistema en cuanto están disponibles', async () => {
    installWebSpeech([{ voiceURI: 'es-1', name: 'Voz española', lang: 'es-ES' }]);
    const engine = createSpeechEngine();
    await expect(engine?.getVoices()).resolves.toEqual([{ id: 'es-1', name: 'Voz española', lang: 'es-ES' }]);
  });

  it('espera al evento voiceschanged si la lista aún está vacía', async () => {
    const { emitVoicesChanged } = installWebSpeech([]);
    const engine = createSpeechEngine();
    const pending = engine?.getVoices();
    emitVoicesChanged();
    await expect(pending).resolves.toEqual([]);
  });

  it('si nunca llegan voces, se rinde pasado el tiempo de espera', async () => {
    vi.useFakeTimers();
    installWebSpeech([]);
    const engine = createSpeechEngine();
    const pending = engine?.getVoices();
    await vi.advanceTimersByTimeAsync(1600);
    await expect(pending).resolves.toEqual([]);
  });
});

describe('motor Android (TextToSpeech nativo)', () => {
  it('pide al puente que lea con el idioma y la velocidad', () => {
    const { speak } = stubAndroid(() => true);
    const onError = vi.fn();
    const engine = createSpeechEngine({ onError });
    expect(engine?.kind).toBe('android');
    engine?.speak('  Capítulo primero.  ', { lang: 'es-ES', rate: 1.5 });
    expect(speak).toHaveBeenCalledWith('Capítulo primero.', 'es-ES', 1.5);
    engine?.speak('Otro', { lang: '??', rate: 9 });
    expect(speak).toHaveBeenLastCalledWith('Otro', navigator.language, 3);
    engine?.speak('Lento', { rate: 0.1 });
    expect(speak).toHaveBeenLastCalledWith('Lento', navigator.language, 0.5);
    expect(onError).not.toHaveBeenCalled();
    engine?.destroy();
  });

  it('las voces no se listan en Android: se usa la del sistema', async () => {
    stubAndroid(() => true);
    const engine = createSpeechEngine();
    await expect(engine?.getVoices()).resolves.toEqual([]);
    engine?.destroy();
  });

  it('recibe start, done y error desde MainActivity', () => {
    stubAndroid(() => true);
    const onStart = vi.fn();
    const onEnd = vi.fn();
    const onError = vi.fn();
    const engine = createSpeechEngine({ onStart, onEnd, onError });
    // Sin lectura en curso no se atienden eventos sueltos.
    emitTtsEvent(JSON.stringify({ type: 'start' }));
    expect(onStart).not.toHaveBeenCalled();
    engine?.speak('Hola');
    emitTtsEvent(JSON.stringify({ type: 'start' }));
    expect(onStart).toHaveBeenCalledTimes(1);
    emitTtsEvent(JSON.stringify({ type: 'done' }));
    expect(onEnd).toHaveBeenCalledTimes(1);
    // Tras terminar, los eventos tardíos ya no cuentan.
    emitTtsEvent(JSON.stringify({ type: 'done' }));
    expect(onEnd).toHaveBeenCalledTimes(1);
    engine?.speak('Adiós');
    emitTtsEvent({ type: 'error', message: 'Sin voz para este idioma' });
    expect(onError).toHaveBeenCalledWith('Sin voz para este idioma');
    engine?.speak('Otra vez');
    emitTtsEvent(JSON.stringify({ type: 'error' }));
    expect(onError).toHaveBeenLastCalledWith(expect.stringMatching(/no pudo leer el texto/));
    engine?.speak('Basura');
    expect(() => emitTtsEvent('no es json')).not.toThrow();
    expect(() => emitTtsEvent(null)).not.toThrow();
    engine?.destroy();
  });

  it('avisa si el puente rechaza la lectura o lanza un error', () => {
    const onError = vi.fn();
    stubAndroid(() => false);
    const engine = createSpeechEngine({ onError });
    engine?.speak('Hola');
    expect(onError).toHaveBeenLastCalledWith(expect.stringMatching(/No se pudo iniciar la voz/));
    emitTtsEvent(JSON.stringify({ type: 'done' }));
    expect(onError).toHaveBeenCalledTimes(1);
    window.PliegoAndroid = {
      ttsSpeak: () => {
        throw new Error('puente roto');
      },
      ttsStop: vi.fn(),
    };
    const second = createSpeechEngine({ onError });
    second?.speak('Hola');
    expect(onError).toHaveBeenCalledTimes(2);
    second?.destroy();
    engine?.destroy();
  });

  it('detener y pausar llaman a ttsStop y cortan los eventos pendientes', () => {
    const { ttsStop } = stubAndroid(() => true);
    const onEnd = vi.fn();
    const engine = createSpeechEngine({ onEnd });
    engine?.speak('Uno');
    engine?.pause();
    expect(ttsStop).toHaveBeenCalledTimes(1);
    emitTtsEvent(JSON.stringify({ type: 'done' }));
    expect(onEnd).not.toHaveBeenCalled();
    engine?.speak('Dos');
    engine?.resume();
    engine?.cancel();
    expect(ttsStop).toHaveBeenCalledTimes(2);
    emitTtsEvent(JSON.stringify({ type: 'done' }));
    expect(onEnd).not.toHaveBeenCalled();
    engine?.destroy();
  });

  it('un texto vacío termina sin llamar al puente', () => {
    const { speak } = stubAndroid(() => true);
    const onEnd = vi.fn();
    const engine = createSpeechEngine({ onEnd });
    engine?.speak('  ');
    expect(speak).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
    engine?.destroy();
  });

  it('al destruirse suelta el puente de eventos y detiene la voz', () => {
    const { ttsStop } = stubAndroid(() => true);
    const onStart = vi.fn();
    const engine = createSpeechEngine({ onStart });
    const handler = (window as Window & { __pliegoTtsEvent?: unknown }).__pliegoTtsEvent;
    expect(typeof handler).toBe('function');
    engine?.speak('Uno');
    engine?.destroy();
    expect(ttsStop).toHaveBeenCalledTimes(1);
    expect((window as Window & { __pliegoTtsEvent?: unknown }).__pliegoTtsEvent).toBeUndefined();
    engine?.speak('Dos');
    expect(onStart).not.toHaveBeenCalled();
  });
});
