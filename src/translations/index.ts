import { es, type Dictionary } from './es';

/** Idiomas de interfaz disponibles. De momento solo español. */
export const AVAILABLE_LOCALES = ['es'] as const;
export type Locale = (typeof AVAILABLE_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'es';

const dictionaries: Record<Locale, Dictionary> = { es };

/** Devuelve el diccionario de la interfaz para un idioma dado. */
export function getCopy(locale: Locale = DEFAULT_LOCALE): Dictionary {
  return dictionaries[locale];
}

/** Atajo para el diccionario por defecto. */
export const copy: Dictionary = es;

export * from './features';
export type { Dictionary };
