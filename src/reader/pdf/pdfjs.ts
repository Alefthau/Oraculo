/**
 * Carga perezosa de PDF.js.
 *
 * El motor (unos 400 KB comprimidos) y su worker solo se descargan la primera
 * vez que se importa o se abre un PDF: la biblioteca y el lector EPUB no
 * dependen de ellos. El worker se sirve como archivo estático del propio sitio
 * (Vite lo copia con `?url`), y los recursos auxiliares (cmaps, fuentes
 * estándar, wasm e ICC) viven en `public/pdfjs/`, copiados en tiempo de
 * compilación por `scripts/copy-pdfjs-assets.mjs`.
 */
import type * as PdfjsModule from 'pdfjs-dist';

export type Pdfjs = typeof PdfjsModule;

let modulePromise: Promise<Pdfjs> | null = null;

function basePath(): string {
  const base = import.meta.env.BASE_URL || '/';
  return base.endsWith('/') ? base : `${base}/`;
}

/** URL absoluta (respetando el subpath de publicación) de un recurso de PDF.js. */
export function pdfAssetUrl(path: string): string {
  return `${basePath()}pdfjs/${path}`;
}

/** Opciones de recursos que se pasan a `getDocument`. */
export function pdfResourceOptions(): {
  cMapUrl: string;
  cMapPacked: boolean;
  standardFontDataUrl: string;
  wasmUrl: string;
  iccUrl: string;
} {
  return {
    cMapUrl: pdfAssetUrl('cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: pdfAssetUrl('standard_fonts/'),
    wasmUrl: pdfAssetUrl('wasm/'),
    iccUrl: pdfAssetUrl('iccs/'),
  };
}

/** Devuelve el módulo de PDF.js ya configurado con su worker. */
export function loadPdfjs(): Promise<Pdfjs> {
  if (!modulePromise) {
    modulePromise = (async () => {
      const [pdfjs, worker] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs as unknown as Pdfjs;
    })().catch((error: unknown) => {
      // Un fallo de red puntual no debe dejar el motor inservible para siempre.
      modulePromise = null;
      throw error;
    });
  }
  return modulePromise;
}
