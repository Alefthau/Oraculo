/** Tipos compartidos por todos los modelos de Pliego. */

/** Identificador único local (UUID v4). */
export type ID = string;

/** Marca de tiempo en formato ISO 8601 (UTC). */
export type ISODateString = string;

/** Estado de una operación asíncrona de la interfaz. */
export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

/** Código de idioma BCP 47, por ejemplo «es» o «en». */
export type LanguageCode = string;
