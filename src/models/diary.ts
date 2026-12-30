/**
 * Diario personal: una entrada por página escrita, con título aparte y el
 * texto enriquecido guardado como HTML ya saneado (lista blanca propia).
 */
export interface DiaryEntry {
  id: string;
  /** Perfil al que pertenece la entrada. */
  profileId?: string;
  /** Título de la entrada; vacío si aún no se ha puesto. */
  title: string;
  /** HTML saneado del cuerpo (solo etiquetas y atributos de la lista blanca). */
  html: string;
  /** Texto plano derivado del HTML (búsqueda, extractos y vista previa). */
  plainText: string;
  createdAt: string;
  updatedAt: string;
}
export const DIARY_TITLE_MAX = 120;
/** Longitud máxima del HTML guardado por entrada (caracteres). */
export const DIARY_HTML_MAX = 400_000;
