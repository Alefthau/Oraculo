/** Evento que avisa a la biblioteca de que un libro o una serie han cambiado. */
export const LIBRARY_CHANGED_EVENT = 'pliego:library-changed';
export function notifyLibraryChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
}
