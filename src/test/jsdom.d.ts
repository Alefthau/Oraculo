/**
 * Declaración mínima de `jsdom` para las pruebas que ejecutan el script en
 * línea de la página `index.html` de la biblioteca compartida. El paquete
 * `jsdom` está instalado como dependencia de desarrollo de Vitest, sin tipos.
 */
declare module 'jsdom' {
  export interface JSDOMOptions {
    url?: string;
    runScripts?: 'dangerously' | 'outside-only';
    virtualConsole?: unknown;
  }
  export class JSDOM {
    constructor(html?: string, options?: JSDOMOptions);
    readonly window: Window & { close(): void };
  }
}
