/**
 * Ajuste del entorno para EPUB.js.
 *
 * EPUB.js registra listeners de `unload` en `window` al montar sus vistas.
 * Chromium los bloquea con un error de consola («Permissions policy violation:
 * unload is not allowed») y además están obsoletos. Aquí se redirigen a
 * `pagehide`, que es el evento moderno equivalente y se dispara en los mismos
 * cierres de página. Debe importarse antes que EPUB.js.
 */
type AddListener = typeof window.addEventListener;

let installed = false;

export function installEpubShim(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const nativeAdd = window.addEventListener.bind(window) as AddListener;
  const patched = ((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
    if (type === 'unload') return nativeAdd('pagehide', listener, options);
    return nativeAdd(type, listener, options);
  }) as AddListener;
  window.addEventListener = patched;
}

installEpubShim();
