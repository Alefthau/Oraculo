import { useEffect, useRef, useState } from 'react';
import {
  createSpeechEngine,
  detectSpeechEngineKind,
  type SpeechEngine,
  type SpeechVoice,
} from '@/reader/tts/speechEngine';
import { splitSpeechText, type SpeechChunk } from '@/reader/tts/speechText';
import type { ReaderActions } from './useEpubReader';
import { readTtsPreference, TTS_RATES, writeTtsPreference } from './ttsPreference';

export type TtsStatus = 'idle' | 'playing' | 'paused';

export interface EpubTtsOptions {
  /** Capítulo visible (índice de sección); sirve para detectar saltos manuales. */
  sectionIndex: number | null;
  /** Idioma del libro, p. ej. «es» o «en». */
  language?: string;
  /** El libro está abierto y el capítulo visible. */
  ready: boolean;
}

export interface EpubTtsController {
  status: TtsStatus;
  /** Hay un motor de voz gratuito en este dispositivo. */
  supported: boolean;
  engineKind: 'web' | 'android' | null;
  voices: SpeechVoice[];
  voiceId: string;
  rate: number;
  /** Texto del bloque que se está escuchando. */
  currentText: string | null;
  error: string | null;
  start: () => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  setVoice: (voiceId: string) => void;
  setRate: (rate: number) => void;
  dismissError: () => void;
}

interface Player {
  token: number;
  running: boolean;
  paused: boolean;
  chunkIndex: number;
  partIndex: number;
  parts: string[];
  revealed: Element | null;
  /** Avances de capítulo pedidos por la propia voz (no son saltos del usuario). */
  pendingAdvances: number;
  /** Capítulos seguidos sin texto (portadas, imágenes) para no dar vueltas sin fin. */
  emptyHops: number;
}

/**
 * Lee el capítulo en voz alta con la voz gratuita del dispositivo: bloque a
 * bloque, resaltando el párrafo que suena y pasando de capítulo al terminar.
 * Pausar y reanudar funcionan también en Android, donde el TextToSpeech nativo
 * se detiene y vuelve a hablar el bloque actual.
 */
export function useEpubTts(actions: ReaderActions, options: EpubTtsOptions): EpubTtsController {
  const [initial] = useState(readTtsPreference);
  const [status, setStatus] = useState<TtsStatus>('idle');
  const [engineKind, setEngineKind] = useState<'web' | 'android' | null>(() => detectSpeechEngineKind());
  const [voices, setVoices] = useState<SpeechVoice[]>([]);
  const [voiceId, setVoiceIdState] = useState(initial.voiceId);
  const [rate, setRateState] = useState(initial.rate);
  const [currentText, setCurrentText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const voiceIdRef = useRef(voiceId);
  voiceIdRef.current = voiceId;
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const voicesRef = useRef(voices);
  voicesRef.current = voices;
  const engineRef = useRef<SpeechEngine | null>(null);
  const playerRef = useRef<Player | null>(null);
  const tokenRef = useRef(0);
  const sectionRef = useRef<number | null>(options.sectionIndex);
  const speakRef = useRef<(token: number) => void>(() => undefined);
  const advanceRef = useRef<(token: number) => void>(() => undefined);
  const stopRef = useRef<(message?: string) => void>(() => undefined);
  const restartRef = useRef<() => void>(() => undefined);
  const pauseRef = useRef<() => void>(() => undefined);

  // Motor de voz: se crea una vez y se destruye al salir del lector.
  useEffect(() => {
    const engine = createSpeechEngine({
      onStart: () => setStatus('playing'),
      onEnd: () => {
        const player = playerRef.current;
        if (!player || !player.running || player.paused) return;
        advanceRef.current(player.token);
      },
      onError: (message) => stopRef.current(message),
    });
    engineRef.current = engine;
    setEngineKind(engine?.kind ?? null);
    let cancelled = false;
    if (engine) {
      void engine.getVoices().then((list) => {
        if (cancelled) return;
        setVoices(list);
        const chosen = voiceIdRef.current;
        if (chosen && list.length > 0 && !list.some((voice) => voice.id === chosen)) {
          // La voz guardada ya no está en este dispositivo: se usa la automática.
          voiceIdRef.current = '';
          setVoiceIdState('');
          writeTtsPreference({ voiceId: '', rate: rateRef.current });
        }
      });
    }
    return () => {
      cancelled = true;
      engine?.destroy();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, []);

  const stopInternal = (message?: string) => {
    const player = playerRef.current;
    if (player) {
      player.running = false;
      player.paused = false;
    }
    playerRef.current = null;
    try {
      engineRef.current?.cancel();
    } catch {
      // El motor ya no está.
    }
    try {
      actionsRef.current.clearSpeechHighlight();
    } catch {
      // El libro se está cerrando.
    }
    setStatus('idle');
    setCurrentText(null);
    if (message !== undefined) setError(message);
  };
  stopRef.current = stopInternal;

  const languageFor = (): string => {
    const chosen = voiceIdRef.current;
    if (chosen) {
      const voice = voicesRef.current.find((item) => item.id === chosen);
      if (voice?.lang) return voice.lang;
    }
    return optionsRef.current.language ?? '';
  };

  const advanceChapter = async (token: number) => {
    const player = playerRef.current;
    if (!player || player.token !== token || !player.running || player.paused) return;
    player.pendingAdvances += 1;
    player.chunkIndex = 0;
    player.partIndex = 0;
    player.parts = [];
    player.revealed = null;
    let advanced = false;
    try {
      advanced = await actionsRef.current.nextChapter();
    } catch {
      advanced = false;
    }
    const current = playerRef.current;
    if (!current || current.token !== token || !current.running) return;
    if (!advanced) {
      current.pendingAdvances = Math.max(0, current.pendingAdvances - 1);
      stopInternal();
      return;
    }
    speakRef.current(token);
  };

  const speakCurrent = (token: number) => {
    const player = playerRef.current;
    const engine = engineRef.current;
    if (!player || !engine || !player.running || player.paused || player.token !== token) return;
    if (player.emptyHops > 6) {
      stopInternal();
      return;
    }
    const chunks: SpeechChunk[] = actionsRef.current.speechChunks();
    if (player.chunkIndex >= chunks.length) {
      player.emptyHops += 1;
      void advanceChapter(token);
      return;
    }
    player.emptyHops = 0;
    const chunk = chunks[player.chunkIndex];
    if (player.parts.length === 0) {
      player.parts = splitSpeechText(chunk.text);
      player.partIndex = 0;
    }
    if (player.parts.length === 0 || player.partIndex >= player.parts.length) {
      player.chunkIndex += 1;
      player.partIndex = 0;
      player.parts = [];
      speakCurrent(token);
      return;
    }
    if (player.revealed !== chunk.element) {
      player.revealed = chunk.element;
      void actionsRef.current.revealSpeechChunk(chunk.element);
    }
    setCurrentText(chunk.text);
    engine.speak(player.parts[player.partIndex], {
      lang: languageFor(),
      rate: rateRef.current,
      voiceId: voiceIdRef.current || undefined,
    });
  };
  speakRef.current = speakCurrent;

  advanceRef.current = (token: number) => {
    const player = playerRef.current;
    if (!player || player.token !== token) return;
    player.partIndex += 1;
    if (player.partIndex >= player.parts.length) {
      player.chunkIndex += 1;
      player.partIndex = 0;
      player.parts = [];
    }
    speakCurrent(token);
  };

  const restartCurrent = () => {
    const player = playerRef.current;
    const engine = engineRef.current;
    if (!player || !engine || !player.running || player.paused) return;
    try {
      engine.cancel();
    } catch {
      // Nada que cancelar.
    }
    speakCurrent(player.token);
  };
  restartRef.current = restartCurrent;

  // Cambio de capítulo: si lo pidió la voz, se sigue; si lo pidió el usuario, se para.
  useEffect(() => {
    const previous = sectionRef.current;
    sectionRef.current = options.sectionIndex;
    if (previous === options.sectionIndex) return;
    const player = playerRef.current;
    if (!player?.running) return;
    if (player.pendingAdvances > 0) {
      player.pendingAdvances -= 1;
      return;
    }
    stopRef.current();
  }, [options.sectionIndex]);

  // Si el libro deja de estar listo (recarga, error), se deja de leer.
  useEffect(() => {
    if (!options.ready) stopRef.current();
  }, [options.ready]);

  // Al ocultar la pestaña o minimizar la app se pausa: en Android el sistema
  // detiene el TextToSpeech al pasar a segundo plano y en web los navegadores
  // frenan la síntesis de voz en pestañas ocultas.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden') return;
      const player = playerRef.current;
      if (player?.running && !player.paused) pauseRef.current();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Al salir del lector se corta la voz y se quita el resaltado.
  useEffect(
    () => () => {
      stopRef.current();
    },
    [],
  );

  const start = () => {
    const engine = engineRef.current;
    if (!engine) {
      setError('Este dispositivo no ofrece ninguna voz gratuita para leer en voz alta.');
      return;
    }
    if (playerRef.current?.running) return;
    let startIndex = 0;
    try {
      startIndex = actionsRef.current.speechStartIndex();
    } catch {
      startIndex = 0;
    }
    tokenRef.current += 1;
    playerRef.current = {
      token: tokenRef.current,
      running: true,
      paused: false,
      chunkIndex: Math.max(0, startIndex),
      partIndex: 0,
      parts: [],
      revealed: null,
      pendingAdvances: 0,
      emptyHops: 0,
    };
    setError(null);
    setStatus('playing');
    speakRef.current(tokenRef.current);
  };

  const pause = () => {
    const player = playerRef.current;
    const engine = engineRef.current;
    if (!player?.running || player.paused || !engine) return;
    player.paused = true;
    if (engine.kind === 'web') engine.pause();
    else engine.cancel();
    setStatus('paused');
  };
  pauseRef.current = pause;

  const resume = () => {
    const player = playerRef.current;
    const engine = engineRef.current;
    if (!player?.running || !player.paused || !engine) return;
    player.paused = false;
    setStatus('playing');
    if (engine.kind === 'web') engine.resume();
    else speakRef.current(player.token);
  };

  const stop = () => stopInternal();

  const setVoice = (id: string) => {
    voiceIdRef.current = id;
    setVoiceIdState(id);
    writeTtsPreference({ voiceId: id, rate: rateRef.current });
    restartRef.current();
  };

  const setRate = (value: number) => {
    const next = (TTS_RATES as readonly number[]).includes(value) ? value : 1;
    rateRef.current = next;
    setRateState(next);
    writeTtsPreference({ voiceId: voiceIdRef.current, rate: next });
    restartRef.current();
  };

  return {
    status,
    supported: engineKind !== null,
    engineKind,
    voices,
    voiceId,
    rate,
    currentText,
    error,
    start,
    pause,
    resume,
    stop,
    setVoice,
    setRate,
    dismissError: () => setError(null),
  };
}
