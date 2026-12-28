/**
 * Motor del lector PDF sobre PDF.js.
 *
 * Abre el binario original guardado en IndexedDB (sin copiarlo ni modificarlo),
 * expone las páginas para dibujarlas, los enlaces internos y externos, el
 * índice del documento y una búsqueda real página a página. La interfaz de
 * usuario no habla con PDF.js directamente: pasa por esta clase.
 */
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { PdfReaderError, toPdfReaderError } from './pdfErrors';
import { loadPdfjs, pdfResourceOptions, type Pdfjs } from './pdfjs';
import {
  buildPageText,
  countMeaningfulChars,
  searchPageText,
  type PdfRawDims,
  type PdfRect,
  type PdfSearchMatch,
  type PdfTextItemLike,
} from './pdfText';
import { flattenOutline, type PdfOutlineEntry } from './pdfOutline';

/** Medidas de una página en unidades del PDF (sin rotar). */
export interface PdfPageMetrics {
  /** Número de página, empezando en 1. */
  page: number;
  width: number;
  height: number;
  /** Rotación propia de la página (/Rotate), en grados. */
  rotation: number;
  userUnit: number;
  /** Origen del `viewBox` de la página (casi siempre 0, 0). */
  originX: number;
  originY: number;
}

export interface PdfLink {
  /** Zona pulsable, en coordenadas del PDF. */
  rect: PdfRect;
  /** Página de destino (1…) si es un enlace interno. */
  page?: number;
  /** URL externa si es un enlace web. */
  url?: string;
}

export interface PdfSearchProgress {
  /** Última página analizada (1…). */
  page: number;
  total: number;
  /** Coincidencias encontradas hasta el momento. */
  found: number;
}

export interface PdfSearchOptions {
  signal?: AbortSignal;
  limit?: number;
  onProgress?: (progress: PdfSearchProgress) => void;
}

export interface PdfSearchResponse {
  matches: PdfSearchMatch[];
  /** true si se alcanzó el límite y hay más páginas sin analizar. */
  truncated: boolean;
  pagesScanned: number;
}

export interface PdfOpenOptions {
  /** Contraseña del documento, si está protegido. */
  password?: string;
  /** Progreso al preparar las medidas de las páginas (0…total). */
  onProgress?: (ready: number, total: number) => void;
}

function rawDims(metrics: PdfPageMetrics): PdfRawDims {
  return { pageWidth: metrics.width, pageHeight: metrics.height, pageX: metrics.originX, pageY: metrics.originY };
}

function isTextItem(item: unknown): item is PdfTextItemLike {
  return Boolean(item && typeof item === 'object' && typeof (item as { str?: unknown }).str === 'string');
}

/** Se queda solo con los elementos con texto (descarta marcas de contenido). */
function extractTextItems(items: unknown[]): PdfTextItemLike[] {
  return items.filter(isTextItem);
}

function normalizeRect(raw: unknown): PdfRect | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const [a, b, c, d] = raw.map(Number);
  if (![a, b, c, d].every(Number.isFinite)) return null;
  const x0 = Math.min(a, c);
  const x1 = Math.max(a, c);
  const y0 = Math.min(b, d);
  const y1 = Math.max(b, d);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x0, y0, x1, y1 };
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const PAGE_BATCH = 24;
const SEARCH_YIELD_EVERY = 4;
const PROBE_PAGES = 6;
const PROBE_MIN_CHARS = 24;

export class PdfEngine {
  private destroyed = false;
  private readonly pageCleanupTimers = new Map<number, ReturnType<typeof setTimeout>>();

  private constructor(
    private readonly pdfjs: Pdfjs,
    private readonly loadingTask: PDFDocumentLoadingTask,
    readonly doc: PDFDocumentProxy,
    readonly metrics: PdfPageMetrics[],
  ) {}

  /** Número total de páginas. */
  get pageCount(): number {
    return this.metrics.length;
  }

  /**
   * Abre un PDF a partir de sus bytes. Lanza PdfReaderError con código
   * `password` si el documento pide contraseña, `corrupt` si está dañado…
   */
  static async open(data: ArrayBuffer | Uint8Array, options: PdfOpenOptions = {}): Promise<PdfEngine> {
    let pdfjs: Pdfjs;
    try {
      pdfjs = await loadPdfjs();
    } catch (cause) {
      throw new PdfReaderError(
        'load-failed',
        'No se pudo cargar el motor de lectura PDF. Comprueba la conexión e inténtalo de nuevo.',
        { cause },
      );
    }

    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    let loadingTask: PDFDocumentLoadingTask;
    try {
      loadingTask = pdfjs.getDocument({
        data: bytes,
        ...pdfResourceOptions(),
        password: options.password,
        verbosity: 0,
      });
    } catch (cause) {
      throw toPdfReaderError(cause);
    }

    let doc: PDFDocumentProxy;
    try {
      doc = await loadingTask.promise;
    } catch (cause) {
      try {
        await loadingTask.destroy();
      } catch {
        // Nada que liberar.
      }
      throw toPdfReaderError(cause);
    }

    const pageCount = doc.numPages;
    if (!pageCount || pageCount < 1) {
      try {
        await loadingTask.destroy();
      } catch {
        // Nada que liberar.
      }
      throw new PdfReaderError('no-pages');
    }

    const metrics: PdfPageMetrics[] = new Array(pageCount);
    try {
      for (let start = 1; start <= pageCount; start += PAGE_BATCH) {
        const end = Math.min(pageCount, start + PAGE_BATCH - 1);
        await Promise.all(
          Array.from({ length: end - start + 1 }, async (_, offset) => {
            const pageNumber = start + offset;
            const page = await doc.getPage(pageNumber);
            const view = page.view;
            metrics[pageNumber - 1] = {
              page: pageNumber,
              width: Math.max(1, Math.abs(view[2] - view[0])),
              height: Math.max(1, Math.abs(view[3] - view[1])),
              rotation: ((page.rotate % 360) + 360) % 360,
              userUnit: page.userUnit > 0 ? page.userUnit : 1,
              originX: view[0],
              originY: view[1],
            };
          }),
        );
        options.onProgress?.(end, pageCount);
      }
    } catch (cause) {
      try {
        await loadingTask.destroy();
      } catch {
        // Nada que liberar.
      }
      throw new PdfReaderError('corrupt', undefined, { cause });
    }

    return new PdfEngine(pdfjs, loadingTask, doc, metrics);
  }

  /** Medidas de una página (síncrono: se calculan al abrir el documento). */
  getPageMetrics(pageNumber: number): PdfPageMetrics {
    const metrics = this.metrics[pageNumber - 1];
    if (!metrics) throw new PdfReaderError('load-failed', `La página ${pageNumber} no existe en este PDF.`);
    return metrics;
  }

  /** Página de PDF.js lista para dibujar o extraer texto. */
  async getPage(pageNumber: number): Promise<PDFPageProxy> {
    if (this.destroyed) throw new PdfReaderError('load-failed', 'El documento ya está cerrado.');
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > this.metrics.length) {
      throw new PdfReaderError('load-failed', `La página ${pageNumber} no existe en este PDF.`);
    }
    this.cancelPageCleanup(pageNumber);
    try {
      return await this.doc.getPage(pageNumber);
    } catch (cause) {
      throw new PdfReaderError('corrupt', `No se pudo cargar la página ${pageNumber} del PDF.`, { cause });
    }
  }

  /**
   * Marca que una página ya no se está mostrando. Si nadie vuelve a pedirla en
   * un momento, se liberan sus recursos (operadores, fuentes) para que un PDF
   * largo no acumule memoria.
   */
  releasePage(pageNumber: number): void {
    if (this.destroyed) return;
    this.cancelPageCleanup(pageNumber);
    const timer = setTimeout(() => {
      this.pageCleanupTimers.delete(pageNumber);
      if (this.destroyed) return;
      this.doc
        .getPage(pageNumber)
        .then((page) => {
          try {
            page.cleanup();
          } catch {
            // La página ya estaba liberada.
          }
        })
        .catch(() => undefined);
    }, 1500);
    this.pageCleanupTimers.set(pageNumber, timer);
  }

  private cancelPageCleanup(pageNumber: number): void {
    const timer = this.pageCleanupTimers.get(pageNumber);
    if (timer) {
      clearTimeout(timer);
      this.pageCleanupTimers.delete(pageNumber);
    }
  }

  /** Texto de una página ya procesado (para búsquedas o pruebas). */
  async getPageTextItems(pageNumber: number): Promise<PdfTextItemLike[]> {
    const page = await this.getPage(pageNumber);
    const content = await page.getTextContent();
    return extractTextItems(content.items);
  }

  /**
   * ¿Tiene el documento texto seleccionable? Muestrea varias páginas
   * repartidas: un PDF escaneado solo contiene imágenes y devuelve false.
   */
  async probeText(): Promise<boolean> {
    const total = this.metrics.length;
    const pages = new Set<number>();
    for (let i = 0; i < Math.min(PROBE_PAGES, total); i += 1) {
      pages.add(Math.min(total, 1 + Math.round((i * (total - 1)) / Math.max(1, Math.min(PROBE_PAGES, total) - 1))));
    }
    let chars = 0;
    for (const pageNumber of pages) {
      try {
        const page = await this.getPage(pageNumber);
        const content = await page.getTextContent();
        chars += countMeaningfulChars(extractTextItems(content.items));
      } catch {
        // Una página ilegible no invalida el resto.
      }
      if (chars >= PROBE_MIN_CHARS) return true;
    }
    return chars >= PROBE_MIN_CHARS;
  }

  /** Enlaces internos y externos de una página. */
  async getPageLinks(pageNumber: number): Promise<PdfLink[]> {
    const page = await this.getPage(pageNumber);
    let annotations: unknown[];
    try {
      annotations = await page.getAnnotations({ intent: 'display' });
    } catch {
      return [];
    }
    const links: PdfLink[] = [];
    for (const raw of annotations) {
      if (!raw || typeof raw !== 'object') continue;
      const annotation = raw as { subtype?: string; rect?: unknown; dest?: unknown; url?: unknown };
      if (annotation.subtype !== 'Link') continue;
      const rect = normalizeRect(annotation.rect);
      if (!rect) continue;
      if (annotation.dest != null) {
        const target = await this.resolveDestinationPage(annotation.dest as string | unknown[]);
        if (target != null) {
          links.push({ rect, page: target + 1 });
          continue;
        }
      }
      if (typeof annotation.url === 'string' && /^(https?:|mailto:)/i.test(annotation.url)) {
        links.push({ rect, url: annotation.url });
      }
    }
    return links;
  }

  /** Índice interno del PDF, aplanado y con la página de cada entrada. */
  async getOutline(): Promise<PdfOutlineEntry[]> {
    let raw: unknown;
    try {
      raw = await this.doc.getOutline();
    } catch {
      return [];
    }
    if (!Array.isArray(raw) || raw.length === 0) return [];
    // resolveDestinationPage devuelve un índice empezando en 0; el índice
    // visible y el resto del lector usan páginas empezando en 1.
    return flattenOutline(raw, async (dest) => {
      const index = await this.resolveDestinationPage(dest);
      return index == null ? null : index + 1;
    });
  }

  /**
   * Resuelve un destino interno (nombre o array explícito) a un índice de
   * página empezando en 0, o null si no se puede.
   */
  async resolveDestinationPage(dest: string | Array<unknown>): Promise<number | null> {
    let explicit: unknown = dest;
    if (typeof dest === 'string') {
      try {
        explicit = await this.doc.getDestination(dest);
      } catch {
        return null;
      }
    }
    if (!Array.isArray(explicit) || explicit.length === 0) return null;
    const first = explicit[0];
    if (first && typeof first === 'object') {
      try {
        const index = await this.doc.getPageIndex(first as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
        return Number.isInteger(index) && index >= 0 && index < this.metrics.length ? index : null;
      } catch {
        return null;
      }
    }
    if (typeof first === 'number' && Number.isFinite(first)) {
      const index = Math.floor(first);
      return index >= 0 && index < this.metrics.length ? index : null;
    }
    return null;
  }

  /**
   * Busca una palabra o frase en todas las páginas. Devuelve las coincidencias
   * con su página, un fragmento de contexto y los rectángulos que ocupan.
   */
  async search(query: string, options: PdfSearchOptions = {}): Promise<PdfSearchResponse> {
    const limit = options.limit ?? 200;
    const matches: PdfSearchMatch[] = [];
    let truncated = false;
    let pagesScanned = 0;
    const total = this.metrics.length;
    const signal = options.signal;

    for (let pageNumber = 1; pageNumber <= total; pageNumber += 1) {
      if (signal?.aborted) throw new PdfReaderError('load-failed', 'Búsqueda cancelada.');
      let items: PdfTextItemLike[];
      try {
        const page = await this.getPage(pageNumber);
        const content = await page.getTextContent();
        items = extractTextItems(content.items);
      } catch {
        items = [];
      }
      pagesScanned = pageNumber;
      const dims = rawDims(this.metrics[pageNumber - 1]);
      if (items.length > 0) {
        const built = buildPageText(items, dims);
        const found = searchPageText(built, dims, query, pageNumber, 0, limit - matches.length);
        matches.push(...found);
      }
      options.onProgress?.({ page: pageNumber, total, found: matches.length });
      if (matches.length >= limit) {
        truncated = pageNumber < total;
        break;
      }
      if (pageNumber % SEARCH_YIELD_EVERY === 0) await yieldToMain();
    }

    return { matches, truncated, pagesScanned };
  }

  /** Comprueba si un PDF.js expone el constructor de capas de texto (para pruebas). */
  get textLayerClass(): Pdfjs['TextLayer'] {
    return this.pdfjs.TextLayer;
  }

  /** Cierra el documento y libera el worker. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const timer of this.pageCleanupTimers.values()) clearTimeout(timer);
    this.pageCleanupTimers.clear();
    try {
      void this.loadingTask.destroy().catch(() => undefined);
    } catch {
      // Ya estaba cerrado.
    }
  }

  get isDestroyed(): boolean {
    return this.destroyed;
  }
}
