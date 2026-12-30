import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_TTS_RATE,
  readTtsPreference,
  TTS_RATES,
  TTS_STORAGE_KEY,
  writeTtsPreference,
} from './ttsPreference';

afterEach(() => {
  window.localStorage.removeItem(TTS_STORAGE_KEY);
});

describe('preferencias de lectura en voz alta', () => {
  it('sin nada guardado usa voz automática y velocidad 1×', () => {
    expect(readTtsPreference()).toEqual({ voiceId: '', rate: DEFAULT_TTS_RATE });
    expect(DEFAULT_TTS_RATE).toBe(1);
  });

  it('guarda y recupera la voz y la velocidad elegidas', () => {
    writeTtsPreference({ voiceId: 'es-ES-voz', rate: 1.25 });
    expect(readTtsPreference()).toEqual({ voiceId: 'es-ES-voz', rate: 1.25 });
    expect(JSON.parse(window.localStorage.getItem(TTS_STORAGE_KEY) ?? '{}')).toEqual({
      voiceId: 'es-ES-voz',
      rate: 1.25,
    });
  });

  it('solo admite las velocidades ofrecidas', () => {
    expect(TTS_RATES).toEqual([0.8, 1, 1.25, 1.5]);
    writeTtsPreference({ voiceId: 'v', rate: 9 });
    expect(readTtsPreference().rate).toBe(1);
    window.localStorage.setItem(TTS_STORAGE_KEY, JSON.stringify({ voiceId: 'v', rate: 2.5 }));
    expect(readTtsPreference()).toEqual({ voiceId: 'v', rate: 1 });
  });

  it('tolera datos corruptos o incompletos', () => {
    window.localStorage.setItem(TTS_STORAGE_KEY, 'no es json');
    expect(readTtsPreference()).toEqual({ voiceId: '', rate: 1 });
    window.localStorage.setItem(TTS_STORAGE_KEY, 'null');
    expect(readTtsPreference()).toEqual({ voiceId: '', rate: 1 });
    window.localStorage.setItem(TTS_STORAGE_KEY, JSON.stringify({ rate: 0.8 }));
    expect(readTtsPreference()).toEqual({ voiceId: '', rate: 0.8 });
    window.localStorage.setItem(TTS_STORAGE_KEY, JSON.stringify({ voiceId: 42, rate: '1,5' }));
    expect(readTtsPreference()).toEqual({ voiceId: '', rate: 1 });
  });
});
