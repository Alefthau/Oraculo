/**
 * Registro del motor PDF en el registro de adaptadores de lectura.
 * Se llama una sola vez al arrancar la app (src/main.tsx). No carga PDF.js:
 * el motor se descarga con `import()` dinámico al abrir un PDF.
 */
import { registerReaderAdapter } from '../registry';
import { pdfAdapter } from './pdfAdapter';

let registered = false;

export function registerPdfReader(): void {
  if (registered) return;
  registered = true;
  registerReaderAdapter(pdfAdapter);
}
