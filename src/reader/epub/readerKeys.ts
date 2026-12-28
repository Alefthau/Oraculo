/**
 * Teclado del lector: traduce una tecla a una acción. Vive aparte del motor
 * para que la interfaz pueda usar la misma tabla sin cargar EPUB.js al inicio.
 */
export type ReaderTapZone = 'left' | 'center' | 'right';
export type ReaderKeyAction = 'next' | 'prev' | 'start' | 'end' | 'escape';

/** Traduce una tecla a una acción del lector (misma tabla dentro y fuera del iframe). */
export function mapReaderKey(event: KeyboardEvent): ReaderKeyAction | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  const target = event.target as HTMLElement | null;
  if (target && typeof target.tagName === 'string') {
    const tag = target.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable) return null;
  }
  switch (event.key) {
    case 'ArrowRight':
    case 'PageDown':
    case ' ':
    case 'Spacebar':
      return 'next';
    case 'ArrowLeft':
    case 'PageUp':
      return 'prev';
    case 'Home':
      return 'start';
    case 'End':
      return 'end';
    case 'Escape':
    case 'Esc':
      return 'escape';
    default:
      return null;
  }
}
