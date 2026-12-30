import { androidBridge, desktopBridge } from './env';

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('No se pudo leer el archivo.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Guarda un archivo en el dispositivo.
 *
 * - En la app de escritorio usa el puente `PliegoDesktop.saveFile`, que abre
 *   el diálogo nativo «Guardar como» y escribe el archivo elegido.
 * - En la app Android usa el puente nativo `PliegoAndroid.saveFile`, que lo
 *   deja en Descargas/Pliego (las descargas normales del WebView no funcionan
 *   con blobs).
 * - En el navegador descarga con un enlace temporal, como siempre.
 */
export function downloadBlob(filename: string, blob: Blob): void {
  const desktop = desktopBridge();
  if (desktop?.saveFile) {
    const saveFile = desktop.saveFile.bind(desktop);
    void blobToBase64(blob)
      .then((base64) => saveFile(filename, blob.type || 'application/octet-stream', base64))
      .catch((error: unknown) => {
        console.warn('[Pliego] No se pudo guardar el archivo con el diálogo del sistema.', error);
      });
    return;
  }
  const bridge = androidBridge();
  if (bridge?.saveFile) {
    const saveFile = bridge.saveFile.bind(bridge);
    void blobToBase64(blob)
      .then((base64) => {
        saveFile(filename, blob.type || 'application/octet-stream', base64);
      })
      .catch((error: unknown) => {
        console.warn('[Pliego] No se pudo guardar el archivo en Android.', error);
      });
    return;
  }
  if (typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/** Guarda un texto como archivo (exportaciones del cuaderno y del glosario). */
export function downloadText(filename: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  downloadBlob(filename, new Blob([content], { type: mimeType }));
}
