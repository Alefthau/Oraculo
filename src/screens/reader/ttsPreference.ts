/**
 * Preferencias locales de la lectura en voz alta (voz y velocidad). Se guardan
 * en localStorage porque dependen de las voces de este dispositivo.
 */
export const TTS_STORAGE_KEY = 'folio.reader.tts';

export const TTS_RATES = [0.8, 1, 1.25, 1.5] as const;
export const DEFAULT_TTS_RATE = 1;

export interface TtsPreference {
  voiceId: string;
  rate: number;
}

export function readTtsPreference(): TtsPreference {
  const fallback: TtsPreference = { voiceId: '', rate: DEFAULT_TTS_RATE };
  try {
    const raw = window.localStorage.getItem(TTS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<TtsPreference> | null;
    if (!parsed || typeof parsed !== 'object') return fallback;
    const rate = (TTS_RATES as readonly number[]).includes(Number(parsed.rate)) ? Number(parsed.rate) : DEFAULT_TTS_RATE;
    return {
      voiceId: typeof parsed.voiceId === 'string' ? parsed.voiceId : '',
      rate,
    };
  } catch {
    return fallback;
  }
}

export function writeTtsPreference(preference: TtsPreference): void {
  try {
    window.localStorage.setItem(
      TTS_STORAGE_KEY,
      JSON.stringify({
        voiceId: preference.voiceId,
        rate: (TTS_RATES as readonly number[]).includes(preference.rate) ? preference.rate : DEFAULT_TTS_RATE,
      }),
    );
  } catch {
    // Sin almacenamiento, la voz y la velocidad duran lo que dure la sesión.
  }
}
