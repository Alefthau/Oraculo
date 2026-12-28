/**
 * Registro del motor EPUB en el registro de adaptadores de lectura.
 * Se llama una sola vez al arrancar la app (src/main.tsx).
 */
import { registerReaderAdapter } from '../registry';
import { epubAdapter } from './epubAdapter';

let registered = false;

export function registerEpubReader(): void {
  if (registered) return;
  registered = true;
  registerReaderAdapter(epubAdapter);
}
