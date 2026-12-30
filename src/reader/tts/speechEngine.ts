/**
 * Motores de voz gratuitos del dispositivo.
 *
 * - Web (navegador y app de Windows): Web Speech API (speechSynthesis), con las
 *   voces que ya trae el sistema. No usa claves ni servicios de pago.
 * - Android: el TextToSpeech nativo, a través del puente PliegoAndroid, porque
 *   el WebView no siempre ofrece speechSynthesis.
 */
import { androidBridge } from '@/utils/env';

export interface SpeechVoice {
  id: string;
  name: string;
  lang: string;
}

export interface SpeechEngineCallbacks {
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

export interface SpeakOptions {
  /** Idioma del texto (código BCP 47, p. ej. «es» o «es-ES»). */
  lang?: string;
  /** Velocidad entre 0,5 y 3. */
  rate?: number;
  /** Voz elegida por el usuario; vacío para la voz automática del idioma. */
  voiceId?: string;
}

export interface SpeechEngine {
  kind: 'web' | 'android';
  getVoices: () => Promise<SpeechVoice[]>;
  speak: (text: string, options?: SpeakOptions) => void;
  pause: () => void;
  resume: () => void;
  cancel: () => void;
  destroy: () => void;
}

type TtsEventWindow = Window & { __pliegoTtsEvent?: (event: unknown) => void };

interface AndroidTtsEvent {
  type?: string;
  message?: string;
}

const MIN_RATE = 0.5;
const MAX_RATE = 3;
const VOICES_TIMEOUT_MS = 1500;

function clampRate(rate: unknown): number {
  return typeof rate === 'number' && Number.isFinite(rate) ? Math.min(MAX_RATE, Math.max(MIN_RATE, rate)) : 1;
}

function speechLanguage(lang: string | undefined): string {
  const value = (lang ?? '').trim();
  if (/^[a-z]{2,3}(-[a-z0-9]{2,8})?$/i.test(value)) return value;
  if (typeof navigator !== 'undefined' && navigator.language) return navigator.language;
  return 'es-ES';
}

function webSpeechApi(): { synth: SpeechSynthesis; Utterance: typeof SpeechSynthesisUtterance } | null {
  if (typeof window === 'undefined') return null;
  const synth = window.speechSynthesis;
  const Utterance = (window as Window & { SpeechSynthesisUtterance?: typeof SpeechSynthesisUtterance })
    .SpeechSynthesisUtterance;
  if (!synth || typeof synth.speak !== 'function' || typeof Utterance !== 'function') return null;
  return { synth, Utterance };
}

function createWebEngine(callbacks: SpeechEngineCallbacks): SpeechEngine | null {
  const api = webSpeechApi();
  if (!api) return null;
  const { synth, Utterance } = api;
  let active: SpeechSynthesisUtterance | null = null;
  let voiceMap = new Map<string, SpeechSynthesisVoice>();
  let destroyed = false;

  const listVoices = (): SpeechSynthesisVoice[] => {
    try {
      return typeof synth.getVoices === 'function' ? synth.getVoices() ?? [] : [];
    } catch {
      return [];
    }
  };

  const refreshVoices = (): SpeechVoice[] => {
    voiceMap = new Map();
    return listVoices().map((voice) => {
      const id = voice.voiceURI || voice.name;
      voiceMap.set(id, voice);
      return { id, name: voice.name, lang: voice.lang };
    });
  };

  const getVoices = (): Promise<SpeechVoice[]> =>
    new Promise((resolve) => {
      const immediate = refreshVoices();
      if (immediate.length > 0) {
        resolve(immediate);
        return;
      }
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        try {
          synth.removeEventListener('voiceschanged', onVoicesChanged);
        } catch {
          // Algunos navegadores no implementan el evento.
        }
        resolve(refreshVoices());
      };
      const onVoicesChanged = () => finish();
      timer = setTimeout(finish, VOICES_TIMEOUT_MS);
      try {
        synth.addEventListener('voiceschanged', onVoicesChanged);
      } catch {
        // Sin evento: se resolverá con el tiempo de espera.
      }
    });

  const speak = (text: string, options: SpeakOptions = {}) => {
    if (destroyed) return;
    const clean = text.trim();
    if (!clean) {
      callbacks.onEnd?.();
      return;
    }
    try {
      synth.cancel();
    } catch {
      // Nada que cancelar.
    }
    const utterance = new Utterance(clean);
    utterance.lang = speechLanguage(options.lang);
    utterance.rate = clampRate(options.rate);
    if (options.voiceId) {
      const voice =
        voiceMap.get(options.voiceId) ??
        listVoices().find((item) => (item.voiceURI || item.name) === options.voiceId);
      if (voice) {
        utterance.voice = voice;
        if (voice.lang) utterance.lang = voice.lang;
      }
    }
    active = utterance;
    utterance.onstart = () => {
      if (active === utterance) callbacks.onStart?.();
    };
    utterance.onend = () => {
      if (active !== utterance) return;
      active = null;
      callbacks.onEnd?.();
    };
    utterance.onerror = (event) => {
      if (active !== utterance) return;
      active = null;
      const code = (event as SpeechSynthesisErrorEvent).error;
      // «interrupted» y «canceled» son el resultado normal de cambiar de bloque o de voz.
      if (code === 'interrupted' || code === 'canceled') return;
      callbacks.onError?.(
        code === 'not-allowed'
          ? 'El navegador no permite la voz sin interacción. Vuelve a pulsar «Escuchar».'
          : 'No se pudo reproducir la voz del dispositivo.',
      );
    };
    try {
      synth.speak(utterance);
    } catch {
      active = null;
      callbacks.onError?.('No se pudo reproducir la voz del dispositivo.');
    }
  };

  const cancel = () => {
    active = null;
    try {
      synth.cancel();
    } catch {
      // Nada que cancelar.
    }
  };

  return {
    kind: 'web',
    getVoices,
    speak,
    pause: () => {
      try {
        synth.pause();
      } catch {
        // El navegador no admite pausa: el controlador reanudará desde el bloque.
      }
    },
    resume: () => {
      try {
        synth.resume();
      } catch {
        // Igual que arriba.
      }
    },
    cancel,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      cancel();
    },
  };
}

function createAndroidEngine(callbacks: SpeechEngineCallbacks): SpeechEngine | null {
  const bridge = androidBridge();
  if (!bridge || typeof bridge.ttsSpeak !== 'function') return null;
  const ttsSpeak = bridge.ttsSpeak.bind(bridge);
  const ttsStop = typeof bridge.ttsStop === 'function' ? bridge.ttsStop.bind(bridge) : () => undefined;
  const win = window as TtsEventWindow;
  let active = false;
  let destroyed = false;

  const onEvent = (raw: unknown) => {
    if (destroyed || !active) return;
    let event: AndroidTtsEvent | null = null;
    try {
      event = typeof raw === 'string' ? (JSON.parse(raw) as AndroidTtsEvent) : (raw as AndroidTtsEvent);
    } catch {
      event = null;
    }
    if (!event || typeof event !== 'object') return;
    if (event.type === 'start') {
      callbacks.onStart?.();
      return;
    }
    if (event.type === 'done') {
      active = false;
      callbacks.onEnd?.();
      return;
    }
    if (event.type === 'error') {
      active = false;
      callbacks.onError?.(event.message || 'La voz del dispositivo no pudo leer el texto.');
    }
  };
  win.__pliegoTtsEvent = onEvent;

  const cancel = () => {
    active = false;
    try {
      ttsStop();
    } catch {
      // El puente ya no está disponible.
    }
  };

  return {
    kind: 'android',
    getVoices: async () => [],
    speak: (text, options = {}) => {
      if (destroyed) return;
      const clean = text.trim();
      if (!clean) {
        callbacks.onEnd?.();
        return;
      }
      let accepted = false;
      try {
        accepted = Boolean(ttsSpeak(clean, speechLanguage(options.lang), clampRate(options.rate)));
      } catch {
        accepted = false;
      }
      if (!accepted) {
        active = false;
        callbacks.onError?.('No se pudo iniciar la voz del dispositivo. Comprueba que hay una voz de texto a voz instalada.');
        return;
      }
      active = true;
    },
    // En Android, pausar detiene el motor y reanudar vuelve a hablar el bloque actual.
    pause: cancel,
    resume: () => undefined,
    cancel,
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      cancel();
      if (win.__pliegoTtsEvent === onEvent) delete win.__pliegoTtsEvent;
    },
  };
}

/** Tipo de motor de voz disponible en este entorno, sin crearlo todavía. */
export function detectSpeechEngineKind(): 'web' | 'android' | null {
  if (androidBridge()?.ttsSpeak) return 'android';
  return webSpeechApi() ? 'web' : null;
}

/**
 * Crea el mejor motor de voz gratuito disponible: el TextToSpeech de Android si
 * existe el puente nativo y, si no, la Web Speech API del navegador. Devuelve
 * null si el dispositivo no ofrece ninguna voz.
 */
export function createSpeechEngine(callbacks: SpeechEngineCallbacks = {}): SpeechEngine | null {
  return createAndroidEngine(callbacks) ?? createWebEngine(callbacks);
}
