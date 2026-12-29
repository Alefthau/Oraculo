/**
 * Preferencia local de la vista bilingüe del lector EPUB. Se guarda en
 * localStorage (no en las preferencias sincronizadas) porque solo afecta a
 * cómo se muestra el libro en este dispositivo.
 */
export const BILINGUAL_STORAGE_KEY = 'folio.reader.bilingual';

export function readBilingualPreference(): boolean {
  try {
    return window.localStorage.getItem(BILINGUAL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeBilingualPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(BILINGUAL_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Sin almacenamiento la preferencia dura solo mientras el lector siga abierto.
  }
}
