/**
 * Motor del lector EPUB.
 *
 * Envuelve EPUB.js (0.3.93, BSD-2-Clause) y concentra todo lo que necesita la
 * interfaz: abrir el binario real en memoria, renderizar el capítulo en un
 * iframe aislado, aplicar tipografía y tema, navegar (página, capítulo,
 * porcentaje, índice), buscar texto, resaltar una coincidencia y calcular la
 * posición actual (CFI, capítulo, página y porcentaje).
 *
 * La pantalla del lector no habla con EPUB.js directamente: solo con esta
 * clase. Así el resto de la app no depende del motor y se puede probar sin
 * navegador real.
 */
import './epubShim';
import ePub from 'epubjs';
import type { Contents, NavItem } from 'epubjs';
import type { ReadingPreferences, TextAnnotationType, ThemeName } from '@/models';
import { annotationMarkClass, annotationSvgStyles } from '@/reader/annotations/annotationColors';
import { ReaderError, toReaderError } from './epubErrors';
import { findTextMatches, normalizeQuery } from './epubSearch';
import { buildReaderCss, readerFontBaseUrl } from './epubTheme';
import { mapReaderKey, type ReaderKeyAction, type ReaderTapZone } from './readerKeys';
import { extractSpeechChunks, type SpeechChunk } from '@/reader/tts/speechText';
import {
  extractEpubParagraph,
  extractSelectionMarkup,
  type EpubParagraphInfo,
} from './epubSelectionMarkup';
import {
  escapeHtmlText,
  markupToFragment,
  normalizeWhitespace,
} from '@/services/translations/translationFormat';
import {
  chapterLabelForSection,
  findEntryIndexForSection,
  findNextEntry,
  findPreviousEntry,
  flattenToc,
  synthesizeToc,
  type RawNavItem,
  type TocEntry,
} from './epubToc';

type EpubBook = ReturnType<typeof ePub>;
type EpubRendition = ReturnType<EpubBook['renderTo']>;

/** Sección del spine tal como la usa el motor (EPUB.js no lo tipa completo). */
interface EpubSection {
  index: number;
  href: string;
  cfiBase: string;
  linear?: boolean;
  document?: Document;
  contents?: Element;
  load(request?: unknown): Promise<Element>;
  unload(): void;
  cfiFromRange(range: Range): string;
}

interface EpubSpine {
  length: number;
  spineItems: Array<{ href: string; index: number; linear?: boolean }>;
  get(target?: string | number): EpubSection | null;
}

interface EpubRelocatedLocation {
  start: {
    index: number;
    href: string;
    cfi: string;
    displayed?: { page: number; total: number };
    percentage?: number;
    location?: number;
  };
  end?: {
    index: number;
    href: string;
    cfi: string;
    displayed?: { page: number; total: number };
  };
  atStart?: boolean;
  atEnd?: boolean;
}

export { mapReaderKey, type ReaderKeyAction, type ReaderTapZone } from './readerKeys';

/** Posición de lectura lista para pintar en la interfaz. */
export interface ReaderPosition {
  /** CFI de EPUB.js: identifica el punto exacto dentro del libro. */
  cfi: string;
  sectionIndex: number;
  sectionHref: string;
  chapterLabel: string | null;
  /** Índice de la entrada del índice activa (-1 si no hay índice). */
  chapterIndex: number;
  chapterCount: number;
  page: number;
  totalPages: number;
  /** Porcentaje del libro (0–100, un decimal). */
  percentage: number;
  atStart: boolean;
  atEnd: boolean;
  layout: ReadingPreferences['layout'];
}

export interface ReaderSearchResult {
  /** CFI de rango (inicio y fin de la coincidencia). */
  cfi: string;
  sectionIndex: number;
  chapterLabel: string | null;
  before: string;
  match: string;
  after: string;
  /** Texto completo del extracto: antes + coincidencia + después. */
  excerpt: string;
}

export interface ReaderSearchProgress {
  sectionIndex: number;
  sectionCount: number;
  found: number;
}

export interface ReaderSearchOptions {
  limit?: number;
  onProgress?: (progress: ReaderSearchProgress) => void;
  signal?: AbortSignal;
}

/** Texto seleccionado dentro del capítulo, con su CFI exacto y su posición en pantalla. */
export interface EpubSelectionInfo {
  /** CFI de rango que EPUB.js asigna a la selección. */
  cfi: string;
  text: string;
  sectionIndex: number;
  chapterLabel: string | null;
  percentage: number;
  /** Rectángulo (coordenadas de la ventana del lector) donde anclar el menú flotante. */
  rect: { left: number; top: number; right: number; bottom: number };
  /** Marcado mínimo de la selección (texto con em, strong y a). */
  markup: string;
  /** Párrafo completo que contiene la selección (para «traducir párrafo»). */
  paragraph: EpubParagraphInfo | null;
}
/** Traducción guardada de un párrafo para la vista bilingüe dentro del libro. */
export interface EpubBilingualEntry {
  /** Texto original plano y normalizado (debe coincidir con el párrafo del EPUB). */
  plain: string;
  /** Traducción con el marcado básico permitido. */
  translation: string;
  /** Código del idioma de destino (p. ej. «es»). */
  languageTo: string;
}

/** Anotación de texto que el motor pinta sobre el capítulo (sin tocar el EPUB). */
export interface EpubAnnotationMark {
  id: string;
  cfi: string;
  type: TextAnnotationType;
  color?: string;
}

export interface EpubAnnotationClick {
  id: string;
  /** Rectángulo de la marca en coordenadas de la ventana del lector. */
  rect: { left: number; top: number; right: number; bottom: number } | null;
}

export interface EpubReaderEngineOptions {
  /** Elemento donde EPUB.js crea su contenedor y el iframe del capítulo. */
  container: HTMLElement;
  /** Contenido binario del EPUB. */
  buffer: ArrayBuffer;
  reading: ReadingPreferences;
  theme: ThemeName;
  /** CFI desde el que reanudar (si falta o no es válido, se abre por el inicio). */
  initialLocator?: string | null;
  onRelocated?: (position: ReaderPosition) => void;
  onError?: (error: ReaderError) => void;
  onTapZone?: (zone: ReaderTapZone) => void;
  onKey?: (action: ReaderKeyAction, event: KeyboardEvent) => void;
  /** Selección de texto terminada (null al limpiarla). */
  onSelection?: (selection: EpubSelectionInfo | null) => void;
  /** Clic o toque sobre una anotación pintada. */
  onAnnotationClick?: (click: EpubAnnotationClick) => void;
}

const CSS_KEY = 'pliego-reader';
/** A partir de este ancho, el modo paginado muestra dos páginas a la vez. */
const SPREAD_MIN_WIDTH = 1100;
/** Caracteres por «localización» al calcular el porcentaje del libro. */
const LOCATION_CHARS = 1500;
const DEFAULT_SEARCH_LIMIT = 200;
const READY_TIMEOUT_MS = 25000;
const DISPLAY_TIMEOUT_MS = 25000;

function flowFor(layout: ReadingPreferences['layout']): string {
  return layout === 'scrolled' ? 'scrolled-doc' : 'paginated';
}

function spreadFor(layout: ReadingPreferences['layout']): string {
  return layout === 'scrolled' ? 'none' : 'auto';
}

function roundPercentage(value: number): number {
  const clamped = Math.min(100, Math.max(0, value));
  return Math.round(clamped * 10) / 10;
}

function contentRoot(doc: Document): Node {
  return doc.body ?? doc.getElementsByTagName('body')[0] ?? doc.documentElement;
}

function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(onTimeout());
    }, ms);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export class EpubReaderEngine {
  private readonly book: EpubBook;
  private readonly spine: EpubSpine;
  private readonly rendition: EpubRendition;
  private readonly container: HTMLElement;
  private readonly options: EpubReaderEngineOptions;
  private readonly spineHrefs: string[];
  private readonly toc: TocEntry[];

  private reading: ReadingPreferences;
  private theme: ThemeName;
  private css = '';
  private cssSignature = '';
  private lastCfi: string | null = null;
  private lastLocation: EpubRelocatedLocation | null = null;
  private position: ReaderPosition | null = null;
  private destroyed = false;
  private searchHighlightCfi: string | null = null;
  private annotationList: EpubAnnotationMark[] = [];
  private bilingualEnabled = false;
  private bilingualEntries: EpubBilingualEntry[] = [];
  private speechHighlight: Element | null = null;
  private readonly annotationMarks = new Map<string, { cfi: string; type: 'highlight' | 'underline' }>();
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimer: number | null = null;
  private readonly cleanups: Array<() => void> = [];
  private locationsGeneration: Promise<void> | null = null;

  private readonly onRelocatedEvent = (location: EpubRelocatedLocation): void => {
    this.handleRelocated(location);
  };

  private readonly onDisplayErrorEvent = (error: unknown): void => {
    this.handleDisplayError(error);
  };

  private readonly onSelectedEvent = (cfiRange: string, contents: Contents): void => {
    this.handleSelection(cfiRange, contents);
  };

  private constructor(book: EpubBook, options: EpubReaderEngineOptions) {
    this.book = book;
    this.container = options.container;
    this.options = options;
    this.reading = options.reading;
    this.theme = options.theme;
    this.spine = book.spine as unknown as EpubSpine;
    this.spineHrefs = this.spine.spineItems.map((item) => item.href);
    this.toc = this.buildToc();
    this.rendition = this.createRendition();
  }

  /** Abre un EPUB en memoria y deja el primer capítulo (o el punto guardado) en pantalla. */
  static async open(options: EpubReaderEngineOptions): Promise<EpubReaderEngine> {
    let book: EpubBook;
    try {
      book = ePub(options.buffer);
    } catch (error) {
      throw toReaderError(error, 'corrupt');
    }
    try {
      await withTimeout(Promise.resolve(book.ready), READY_TIMEOUT_MS, () => new ReaderError('corrupt'));
    } catch (error) {
      try {
        book.destroy();
      } catch {
        // El libro ya estaba a medio abrir; no hay nada más que liberar.
      }
      throw toReaderError(error, 'corrupt');
    }
    const spine = book.spine as unknown as EpubSpine | undefined;
    if (!spine || !Array.isArray(spine.spineItems) || spine.spineItems.length === 0) {
      try {
        book.destroy();
      } catch {
        // Nada que liberar.
      }
      throw new ReaderError('no-content');
    }
    const engine = new EpubReaderEngine(book, options);
    try {
      await engine.start();
    } catch (error) {
      engine.destroy();
      throw error instanceof ReaderError ? error : toReaderError(error, 'load-failed');
    }
    return engine;
  }

  // ---------------------------------------------------------------- arranque

  private buildToc(): TocEntry[] {
    const navigation = this.book.navigation as { toc?: NavItem[] } | undefined;
    const raw = (navigation?.toc ?? []) as RawNavItem[];
    const navPath = this.book.packaging?.navPath || this.book.packaging?.ncxPath || '';
    const entries = flattenToc(raw, { navPath, spineHrefs: this.spineHrefs });
    const resolved = entries.some((entry) => entry.sectionIndex >= 0);
    if (!resolved) {
      // El EPUB no trae índice utilizable: se numera el spine, sin inventar títulos.
      return synthesizeToc(this.spineHrefs);
    }
    return entries;
  }

  private createRendition(): EpubRendition {
    return this.book.renderTo(this.container, {
      width: '100%',
      height: '100%',
      flow: flowFor(this.reading.layout),
      spread: spreadFor(this.reading.layout),
      minSpreadWidth: SPREAD_MIN_WIDTH,
      allowScriptedContent: false,
    });
  }

  private async start(): Promise<void> {
    this.css = this.buildCss();
    this.rendition.hooks.content.register((contents: Contents) => {
      this.onContentReady(contents);
    });
    this.rendition.on('relocated', this.onRelocatedEvent);
    this.rendition.on('displayError', this.onDisplayErrorEvent);
    this.rendition.on('selected', this.onSelectedEvent);
    this.container.addEventListener('click', this.handleContainerClick);
    this.cleanups.push(() => this.container.removeEventListener('click', this.handleContainerClick));

    await this.initialDisplay(this.options.initialLocator ?? null);
    await this.reportNow();
    this.observeResize();
    void this.generateLocations();
  }

  private buildCss(): string {
    return buildReaderCss({ reading: this.reading, theme: this.theme, fontBaseUrl: readerFontBaseUrl() });
  }

  private cssSignatureOf(reading: ReadingPreferences, theme: ThemeName): string {
    return [
      reading.font,
      reading.fontSize,
      reading.lineHeight,
      reading.margin,
      reading.justify,
      reading.paragraphSpacing,
      reading.layout,
      theme,
    ].join('|');
  }

  private async initialDisplay(locator: string | null): Promise<void> {
    const targets: Array<string | undefined> = [];
    if (locator) targets.push(locator);
    targets.push(undefined);
    let lastError: unknown = null;
    for (const target of targets) {
      if (this.destroyed) return;
      try {
        const displaying = target === undefined ? this.rendition.display() : this.rendition.display(target);
        await withTimeout(Promise.resolve(displaying), DISPLAY_TIMEOUT_MS, () => new Error('Tiempo de espera agotado al mostrar el capítulo'));
        return;
      } catch (error) {
        lastError = error;
        // CFI guardado inválido o sección no encontrada: se intenta el inicio del libro.
      }
    }
    throw toReaderError(lastError, 'load-failed');
  }

  /** Lee la posición actual del motor y la comunica (por si el evento tardara en llegar). */
  private async reportNow(): Promise<void> {
    if (this.destroyed) return;
    try {
      const raw = this.rendition.currentLocation() as unknown as EpubRelocatedLocation | Promise<EpubRelocatedLocation | undefined> | undefined;
      const location = await Promise.resolve(raw);
      if (location && location.start) this.handleRelocated(location);
    } catch {
      // Sin posición todavía; el evento «relocated» lo hará cuando pueda.
    }
  }

  // ------------------------------------------------------------------ eventos

  private handleRelocated(location: EpubRelocatedLocation): void {
    if (this.destroyed || !location || !location.start) return;
    const position = this.buildPosition(location);
    if (!position) return;
    this.lastLocation = location;
    this.lastCfi = position.cfi;
    this.position = position;
    this.options.onRelocated?.(position);
  }

  private handleDisplayError(error: unknown): void {
    if (this.destroyed) return;
    const message = error instanceof Error ? error.message : String(error ?? '');
    // Un enlace interno roto no debe tumbar la lectura: solo se ignora.
    if (/no section found/i.test(message)) return;
    this.options.onError?.(toReaderError(error, 'load-failed'));
  }

  private buildPosition(location: EpubRelocatedLocation): ReaderPosition | null {
    const start = location.start;
    if (!start || typeof start.index !== 'number' || typeof start.cfi !== 'string' || !start.cfi) return null;
    const sectionIndex = start.index;
    const entryIndex = findEntryIndexForSection(this.toc, sectionIndex);
    const entry = entryIndex >= 0 ? this.toc[entryIndex] : undefined;
    const page = Math.max(1, start.displayed?.page ?? 1);
    const totalPages = Math.max(page, start.displayed?.total ?? page);

    let percentage: number | null = null;
    try {
      if (this.book.locations.length() > 0) {
        const fromLocations = this.book.locations.percentageFromCfi(start.cfi);
        if (typeof fromLocations === 'number' && Number.isFinite(fromLocations)) percentage = fromLocations * 100;
      }
    } catch {
      percentage = null;
    }
    if (percentage == null) {
      const total = Math.max(1, this.spineHrefs.length);
      const within = totalPages > 1 ? (page - 1) / totalPages : 0;
      percentage = ((sectionIndex + within) / total) * 100;
    }

    const lastIndex = Math.max(0, this.spineHrefs.length - 1);
    return {
      cfi: start.cfi,
      sectionIndex,
      sectionHref: start.href || this.spineHrefs[sectionIndex] || '',
      chapterLabel: entry?.label ?? chapterLabelForSection(this.toc, sectionIndex),
      chapterIndex: entryIndex,
      chapterCount: this.toc.length,
      page,
      totalPages,
      percentage: roundPercentage(percentage),
      atStart: Boolean(location.atStart) || (sectionIndex === 0 && page <= 1),
      atEnd: Boolean(location.atEnd) || (sectionIndex >= lastIndex && page >= totalPages),
      layout: this.reading.layout,
    };
  }

  // -------------------------------------------------------- contenido (iframe)

  private onContentReady(contents: Contents): void {
    if (this.destroyed) return;
    try {
      if (this.css) void contents.addStylesheetCss(this.css, CSS_KEY);
    } catch {
      // Un documento sin <head> no admite estilos propios; el libro sigue siendo legible.
    }
    const doc = contents.document;
    if (!doc) return;
    const onClick = (event: MouseEvent) => this.handleContentClick(event, contents);
    const onKeyDown = (event: KeyboardEvent) => this.handleContentKeyDown(event);
    doc.addEventListener('click', onClick);
    doc.addEventListener('keydown', onKeyDown);
    this.cleanups.push(() => {
      try {
        doc.removeEventListener('click', onClick);
        doc.removeEventListener('keydown', onKeyDown);
      } catch {
        // El iframe ya no existe.
      }
    });
    // Un capítulo recién cargado recibe las traducciones guardadas si la vista
    // bilingüe está activa.
    this.applyBilingualToContents(contents);
  }
  /**
   * Activa o desactiva la vista bilingüe del libro: inserta la traducción
   * guardada debajo de cada párrafo original, solo en el iframe (el archivo del
   * EPUB no se modifica). Devuelve true si hubo cambios en el documento.
   */
  setBilingual(enabled: boolean, entries: EpubBilingualEntry[] = []): void {
    if (this.destroyed) return;
    this.bilingualEnabled = enabled;
    this.bilingualEntries = entries;
    let changed = false;
    for (const contents of this.contentsList()) {
      if (this.applyBilingualToContents(contents)) changed = true;
    }
    // Al insertar o quitar nodos cambia la paginación: se vuelve a mostrar la
    // posición actual para que EPUB.js repagine sin perder el punto de lectura.
    if (changed && this.lastCfi) {
      void this.rendition
        .display(this.lastCfi)
        .then(() => this.reportNow())
        .catch(() => undefined);
    }
  }
  /** Pinta (o retira) las traducciones bilingües dentro de un documento del libro. */
  private applyBilingualToContents(contents: Contents): boolean {
    const doc = contents.document;
    if (!doc) return false;
    const body = doc.body ?? doc.documentElement;
    if (!body) return false;
    const previous = Array.from(body.querySelectorAll('.pliego-bilingual-translation'));
    for (const node of previous) node.remove();
    let changed = previous.length > 0;
    if (!this.bilingualEnabled || this.bilingualEntries.length === 0) return changed;
    const byPlain = new Map<string, EpubBilingualEntry>();
    for (const entry of this.bilingualEntries) {
      const key = normalizeWhitespace(entry.plain);
      if (key) byPlain.set(key, entry);
    }
    if (byPlain.size === 0) return changed;
    const blocks = Array.from(body.querySelectorAll('p, li, blockquote, dd, dt, figcaption, h1, h2, h3, h4, h5, h6'));
    for (const block of blocks) {
      if (block.closest('.pliego-bilingual-translation')) continue;
      // Un elemento de lista con párrafos internos ya se traduce en su párrafo.
      if (block.tagName === 'LI' && block.querySelector('p, div')) continue;
      const plain = normalizeWhitespace(block.textContent ?? '');
      const entry = byPlain.get(plain);
      if (!entry) continue;
      const wrapper = doc.createElement('div');
      wrapper.className = 'pliego-bilingual-translation';
      wrapper.setAttribute('lang', entry.languageTo);
      wrapper.setAttribute('data-lang-label', entry.languageTo.toUpperCase());
      wrapper.appendChild(markupToFragment(entry.translation, doc));
      if (block.tagName === 'LI') block.appendChild(wrapper);
      else block.insertAdjacentElement('afterend', wrapper);
      changed = true;
    }
    return changed;
  }

  private contentsList(): Contents[] {
    const raw = this.rendition.getContents() as unknown as Contents | Contents[] | undefined;
    if (!raw) return [];
    return Array.isArray(raw) ? raw : [raw];
  }

  private handleContainerClick = (event: MouseEvent): void => {
    if (this.destroyed) return;
    const target = event.target as Element | null;
    if (
      target &&
      typeof target.closest === 'function' &&
      target.closest('a,button,input,select,textarea,label,[data-no-tap],.pliego-annotation,[ref^="pliego-ann-"]')
    ) {
      return;
    }
    const rect = this.container.getBoundingClientRect();
    this.emitTapRatio((event.clientX - rect.left) / Math.max(1, rect.width));
  };

  private handleContentClick(event: MouseEvent, contents: Contents): void {
    if (this.destroyed) return;
    if (event.detail > 1) return; // doble clic: selección de palabra
    const target = event.target as Element | null;
    if (target && typeof target.closest === 'function' && target.closest('a,button,input,select,textarea,label')) {
      return;
    }
    try {
      const selection = contents.window?.getSelection();
      if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) return;
    } catch {
      // Sin acceso a la selección: se sigue con la detección normal.
    }
    // El iframe puede ser más ancho que la pantalla (EPUB.js coloca columnas de
    // página contiguas y las desplaza), así que la zona se calcula sobre el área
    // visible del contenedor, no sobre el ancho interno del capítulo.
    const frame = contents.window?.frameElement as HTMLElement | null | undefined;
    if (frame && this.container.contains(frame)) {
      const frameRect = frame.getBoundingClientRect();
      if (this.findAnnotationAtClientPoint(frameRect.left + event.clientX, frameRect.top + event.clientY)) {
        return; // El clic abre el editor de la anotación, no pasa de página.
      }
      const rect = this.container.getBoundingClientRect();
      this.emitTapRatio((frameRect.left + event.clientX - rect.left) / Math.max(1, rect.width));
      return;
    }
    const width = contents.window?.innerWidth || contents.document?.documentElement?.clientWidth || 1;
    this.emitTapZone(event.clientX, width);
  }

  private emitTapZone(clientX: number, width: number): void {
    this.emitTapRatio(clientX / Math.max(1, width));
  }

  private emitTapRatio(ratio: number): void {
    if (!this.options.onTapZone) return;
    const zone: ReaderTapZone = ratio < 0.28 ? 'left' : ratio > 0.72 ? 'right' : 'center';
    this.options.onTapZone(zone);
  }

  private handleContentKeyDown(event: KeyboardEvent): void {
    if (this.destroyed) return;
    const action = mapReaderKey(event);
    if (!action) return;
    event.preventDefault();
    this.options.onKey?.(action, event);
  }

  // ------------------------------------------------------------- anotaciones

  /** Marca o elemento de anotación bajo un punto de la ventana (coordenadas del padre). */
  private findAnnotationAtClientPoint(clientX: number, clientY: number): Element | null {
    const marks = this.container.querySelectorAll<SVGGElement>('.pliego-annotation, [ref^="pliego-ann-"]');
    for (const mark of Array.from(marks)) {
      const rects = mark.querySelectorAll('rect');
      for (const rect of Array.from(rects)) {
        const bounds = rect.getBoundingClientRect();
        if (
          bounds.width > 0 &&
          bounds.height > 0 &&
          clientX >= bounds.left &&
          clientX <= bounds.right &&
          clientY >= bounds.top &&
          clientY <= bounds.bottom
        ) {
          return mark;
        }
      }
    }
    return null;
  }

  private handleSelection(cfiRange: string, contents: Contents): void {
    if (this.destroyed || !cfiRange) return;
    try {
      const selection = contents.window?.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return;
      const text = selection.toString().replace(/\s+/g, ' ').trim();
      if (!text) return;
      const range = selection.getRangeAt(0);
      const clientRects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0.5 && rect.height > 0.5);
      const anchor = clientRects.length > 0 ? clientRects[clientRects.length - 1] : range.getBoundingClientRect();
      const frame = contents.window?.frameElement as HTMLElement | null | undefined;
      const frameRect = frame?.getBoundingClientRect();
      const offsetLeft = frameRect?.left ?? 0;
      const offsetTop = frameRect?.top ?? 0;
      const rect = {
        left: anchor.left + offsetLeft,
        top: anchor.top + offsetTop,
        right: anchor.right + offsetLeft,
        bottom: anchor.bottom + offsetTop,
      };
      const sectionIndex =
        typeof contents.sectionIndex === 'number' ? contents.sectionIndex : (this.position?.sectionIndex ?? 0);
      let percentage = this.position?.percentage ?? 0;
      try {
        if (this.book.locations.length() > 0) {
          const fromLocations = this.book.locations.percentageFromCfi(cfiRange);
          if (typeof fromLocations === 'number' && Number.isFinite(fromLocations)) {
            percentage = roundPercentage(fromLocations * 100);
          }
        }
      } catch {
        // Sin localizaciones exactas se usa el porcentaje de la página actual.
      }
      const markup = extractSelectionMarkup(range) || escapeHtmlText(text);
      let paragraph: EpubParagraphInfo | null = null;
      try {
        paragraph = extractEpubParagraph(range);
      } catch {
        paragraph = null;
      }
      this.options.onSelection?.({
        cfi: cfiRange,
        text,
        sectionIndex,
        chapterLabel: chapterLabelForSection(this.toc, sectionIndex),
        percentage,
        rect,
        markup,
        paragraph,
      });
    } catch {
      // La selección ya no está disponible (el usuario hizo clic en otra parte).
    }
  }

  private annotationEventRect(event: Event): { left: number; top: number; right: number; bottom: number } | null {
    const target = (event.currentTarget ?? event.target) as Element | null;
    if (!target || typeof target.getBoundingClientRect !== 'function') return null;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) return null;
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  }

  /** Sustituye las marcas pintadas por la lista de anotaciones del libro. */
  setAnnotations(marks: EpubAnnotationMark[]): void {
    if (this.destroyed) return;
    this.annotationList = marks.map((mark) => ({ ...mark }));
    this.clearAnnotationMarks();
    for (const mark of this.annotationList) {
      if (!mark.cfi || !mark.id) continue;
      const kind = mark.type === 'underline' ? 'underline' : 'highlight';
      const key = `${kind}:${mark.cfi}`;
      if (this.annotationMarks.has(key)) continue;
      try {
        const className = annotationMarkClass(mark.type, mark.color);
        const styles = annotationSvgStyles(mark.type, mark.color, this.theme);
        const annotationId = mark.id;
        const callback = (event: Event) => {
          event.preventDefault();
          event.stopPropagation();
          this.options.onAnnotationClick?.({ id: annotationId, rect: this.annotationEventRect(event) });
        };
        const added =
          kind === 'underline'
            ? this.rendition.annotations.underline(
                mark.cfi,
                { source: 'annotation', id: annotationId },
                callback,
                className,
                styles,
              )
            : this.rendition.annotations.highlight(
                mark.cfi,
                { source: 'annotation', id: annotationId },
                callback,
                className,
                styles,
              );
        const element = (added as unknown as { mark?: { element?: Element } } | undefined)?.mark?.element;
        if (element) element.classList.add('pliego-annotation');
        this.annotationMarks.set(key, { cfi: mark.cfi, type: kind });
      } catch (error) {
        console.warn('[Pliego] No se pudo pintar una anotación', error);
      }
    }
  }

  private clearAnnotationMarks(): void {
    for (const item of this.annotationMarks.values()) {
      try {
        this.rendition.annotations.remove(item.cfi, item.type);
      } catch {
        // La vista ya se había descargado.
      }
    }
    this.annotationMarks.clear();
  }

  /** Quita la selección de texto activa y avisa a la interfaz. */
  clearSelection(): void {
    if (this.destroyed) return;
    for (const contents of this.contentsList()) {
      try {
        contents.window?.getSelection()?.removeAllRanges();
      } catch {
        // Selección ya perdida.
      }
    }
    this.options.onSelection?.(null);
  }

  // ------------------------------------------------------------------ lectura

  private getScroller(): HTMLElement {
    return this.container.querySelector<HTMLElement>('.epub-container') ?? this.container;
  }

  /** Avanza una página (paginado) o un pantallazo (vertical, saltando de capítulo al final). */
  async next(): Promise<void> {
    if (this.destroyed) return;
    try {
      if (this.reading.layout === 'scrolled') {
        const scroller = this.getScroller();
        const remaining = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
        if (remaining > 8) {
          scroller.scrollBy({ top: Math.max(120, scroller.clientHeight * 0.9), behavior: 'smooth' });
          return;
        }
      }
      await this.rendition.next();
      if (this.reading.layout === 'scrolled') this.getScroller().scrollTop = 0;
    } catch (error) {
      this.handleDisplayError(error);
    }
  }

  /** Retrocede una página o un pantallazo. */
  async prev(): Promise<void> {
    if (this.destroyed) return;
    try {
      if (this.reading.layout === 'scrolled') {
        const scroller = this.getScroller();
        if (scroller.scrollTop > 8) {
          scroller.scrollBy({ top: -Math.max(120, scroller.clientHeight * 0.9), behavior: 'smooth' });
          return;
        }
      }
      await this.rendition.prev();
      if (this.reading.layout === 'scrolled') this.getScroller().scrollTop = 0;
    } catch (error) {
      this.handleDisplayError(error);
    }
  }

  private async safeDisplay(target: string | undefined): Promise<boolean> {
    if (this.destroyed) return false;
    try {
      if (target === undefined) await this.rendition.display();
      else await this.rendition.display(target);
      await this.reportNow();
      return true;
    } catch (error) {
      console.warn('[Pliego] No se pudo ir a la posición indicada', error);
      return false;
    }
  }

  /** Va a un CFI concreto (marcador, resultado de búsqueda…). */
  async goToCfi(cfi: string): Promise<boolean> {
    if (!cfi) return false;
    return this.safeDisplay(cfi);
  }

  /** Va a una entrada del índice. */
  async goToEntry(entry: TocEntry): Promise<boolean> {
    if (entry.sectionIndex >= 0) {
      const href = this.spineHrefs[entry.sectionIndex];
      if (!href) return false;
      const target = entry.fragment ? `${href}#${entry.fragment}` : href;
      return this.safeDisplay(target);
    }
    return entry.href ? this.safeDisplay(entry.href) : false;
  }

  /** Va a una sección del spine por su índice. */
  async goToSection(index: number): Promise<boolean> {
    const href = this.spineHrefs[index];
    if (!href) return false;
    return this.safeDisplay(href);
  }

  /** Va a un porcentaje del libro (0–100). */
  async goToPercentage(percent: number): Promise<boolean> {
    if (this.destroyed) return false;
    const value = Math.min(100, Math.max(0, percent));
    try {
      if (this.book.locations.length() > 0) {
        const cfi = this.book.locations.cfiFromPercentage(Math.min(1, value / 100));
        if (cfi) return this.safeDisplay(cfi);
      }
    } catch {
      // Sin localizaciones válidas: se estima por secciones.
    }
    const total = this.spineHrefs.length;
    if (total === 0) return false;
    const index = Math.min(total - 1, Math.max(0, Math.floor((value / 100) * total)));
    return this.goToSection(index);
  }

  /** Capítulo siguiente según el índice; devuelve false si ya es el último. */
  async nextChapter(): Promise<boolean> {
    const current = this.position?.sectionIndex ?? 0;
    const entry = findNextEntry(this.toc, current);
    if (!entry) return false;
    return this.goToEntry(entry);
  }

  /** Capítulo anterior según el índice; devuelve false si ya es el primero. */
  async previousChapter(): Promise<boolean> {
    const current = this.position?.sectionIndex ?? 0;
    const entry = findPreviousEntry(this.toc, current);
    if (!entry) return false;
    return this.goToEntry(entry);
  }

  /** Ir al principio o al final del libro. */
  async goToStart(): Promise<boolean> {
    return this.goToPercentage(0);
  }

  async goToEnd(): Promise<boolean> {
    return this.goToPercentage(100);
  }

  // ------------------------------------------------------------------ ajustes

  /**
   * Aplica preferencias de lectura y tema. Si solo cambian los colores basta
   * con reescribir el CSS inyectado; si cambia la tipografía, el tamaño, el
   * interlineado, el espaciado o la disposición, se vuelve a maquetar el
   * capítulo en la misma posición para recalcular páginas y columnas.
   */
  async applyPreferences(reading: ReadingPreferences, theme: ThemeName): Promise<void> {
    if (this.destroyed) return;
    const signature = this.cssSignatureOf(reading, theme);
    if (signature === this.cssSignature) return;
    const previous = this.reading;
    const previousTheme = this.theme;
    this.reading = reading;
    this.theme = theme;
    this.cssSignature = signature;
    this.css = this.buildCss();

    for (const contents of this.contentsList()) {
      try {
        void contents.addStylesheetCss(this.css, CSS_KEY);
      } catch {
        // Contenido ya descargado por el motor.
      }
    }

    const layoutChanged = previous.layout !== reading.layout;
    const reflowNeeded =
      layoutChanged ||
      previous.font !== reading.font ||
      previous.fontSize !== reading.fontSize ||
      previous.lineHeight !== reading.lineHeight ||
      previous.justify !== reading.justify ||
      previous.paragraphSpacing !== reading.paragraphSpacing ||
      previous.margin !== reading.margin;

    if (layoutChanged) {
      this.rendition.flow(flowFor(reading.layout));
      this.rendition.spread(spreadFor(reading.layout), SPREAD_MIN_WIDTH);
    }

    if (reflowNeeded && this.lastCfi) {
      try {
        await this.rendition.display(this.lastCfi);
        await this.reportNow();
      } catch (error) {
        this.handleDisplayError(error);
      }
    }

    if (previousTheme !== theme && this.annotationList.length > 0) {
      // El color de las marcas depende del tema (multiply sobre papel claro,
      // screen sobre fondo oscuro): se vuelven a pintar con la nueva paleta.
      this.setAnnotations(this.annotationList);
    }
  }

  /** Recalcula el tamaño del área de lectura tras un cambio de ventana. */
  resize(): void {
    if (this.destroyed) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width < 40 || height < 40) return;
    try {
      this.rendition.resize(width, height);
    } catch (error) {
      this.handleDisplayError(error);
    }
  }

  private observeResize(): void {
    if (typeof ResizeObserver === 'undefined') return;
    this.resizeObserver = new ResizeObserver(() => {
      if (this.destroyed) return;
      if (this.resizeTimer != null) window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        this.resizeTimer = null;
        this.resize();
      }, 150);
    });
    this.resizeObserver.observe(this.container);
  }

  // ------------------------------------------------------------------ búsqueda

  private async loadSectionDocument(section: EpubSection): Promise<Document | null> {
    const request = this.book.load.bind(this.book);
    const loaded = await section.load(request);
    const doc = section.document ?? loaded?.ownerDocument ?? null;
    return doc ?? null;
  }

  /**
   * Busca una palabra o frase en todo el libro. Devuelve las coincidencias con
   * su CFI y un extracto de contexto, sin modificar el contenido del EPUB.
   */
  async search(query: string, searchOptions: ReaderSearchOptions = {}): Promise<ReaderSearchResult[]> {
    const needle = normalizeQuery(query);
    if (!needle || this.destroyed) return [];
    const limit = searchOptions.limit ?? DEFAULT_SEARCH_LIMIT;
    const results: ReaderSearchResult[] = [];
    const total = this.spineHrefs.length;
    const currentIndex = this.position?.sectionIndex ?? -1;
    const { signal, onProgress } = searchOptions;

    for (let index = 0; index < total; index += 1) {
      if (this.destroyed || signal?.aborted || results.length >= limit) break;
      const section = this.spine.get(index);
      if (!section) continue;
      const sectionIndex = typeof section.index === 'number' ? section.index : index;
      const isCurrent = sectionIndex === currentIndex;
      let doc: Document | null = null;
      let loadedHere = false;

      if (isCurrent) {
        const rendered = this.contentsList().find((contents) => contents.sectionIndex === sectionIndex);
        if (rendered?.document) doc = rendered.document;
      }
      if (!doc) {
        try {
          doc = await this.loadSectionDocument(section);
          loadedHere = !isCurrent;
        } catch {
          doc = null;
        }
      }

      if (doc) {
        try {
          const matches = findTextMatches(contentRoot(doc), needle, { limit: limit - results.length });
          for (const match of matches) {
            let cfi: string | null = null;
            try {
              cfi = section.cfiFromRange(match.range);
            } catch {
              cfi = null;
            }
            if (!cfi) continue;
            results.push({
              cfi,
              sectionIndex,
              chapterLabel: chapterLabelForSection(this.toc, sectionIndex),
              before: match.before,
              match: match.match,
              after: match.after,
              excerpt: `${match.before}${match.match}${match.after}`,
            });
          }
        } catch {
          // Documento ilegible: se salta esta sección.
        }
      }

      if (loadedHere) {
        try {
          section.unload();
        } catch {
          // Nada que descargar.
        }
      }
      onProgress?.({ sectionIndex: index + 1, sectionCount: total, found: results.length });
      // Cede el hilo para que la interfaz pueda pintar el progreso.
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }

    return results;
  }

  /** Resalta temporalmente una coincidencia (la capa de anotación no toca el XHTML). */
  highlightSearch(cfi: string): void {
    if (this.destroyed || !cfi) return;
    this.clearSearchHighlight();
    try {
      const styles =
        this.theme === 'dark'
          ? { fill: '#d9a441', 'fill-opacity': '0.5', 'mix-blend-mode': 'screen' }
          : { fill: '#f0b040', 'fill-opacity': '0.5', 'mix-blend-mode': 'multiply' };
      this.rendition.annotations.highlight(cfi, { source: 'search' }, undefined, 'pliego-search-highlight', styles);
      this.searchHighlightCfi = cfi;
    } catch (error) {
      console.warn('[Pliego] No se pudo resaltar la coincidencia', error);
    }
  }

  clearSearchHighlight(): void {
    if (!this.searchHighlightCfi) return;
    const cfi = this.searchHighlightCfi;
    this.searchHighlightCfi = null;
    try {
      this.rendition.annotations.remove(cfi, 'highlight');
    } catch {
      // La vista ya se había descargado.
    }
  }

  // ------------------------------------------------------------- localizaciones

  /**
   * Calcula en segundo plano las «localizaciones» del libro (cada 1500
   * caracteres) para que el porcentaje sea exacto y el deslizante de progreso
   * salte a cualquier punto. Mientras tanto se usa una estimación por secciones.
   */
  private generateLocations(): Promise<void> {
    if (this.locationsGeneration) return this.locationsGeneration;
    this.locationsGeneration = (async () => {
      try {
        await this.book.locations.generate(LOCATION_CHARS);
        if (this.destroyed) return;
        if (this.lastLocation) this.handleRelocated(this.lastLocation);
      } catch {
        // Sin localizaciones exactas se sigue usando la estimación por secciones.
      }
    })();
    return this.locationsGeneration;
  }

  /** true cuando el porcentaje ya es exacto (localizaciones calculadas). */
  hasExactLocations(): boolean {
    try {
      return !this.destroyed && this.book.locations.length() > 0;
    } catch {
      return false;
    }
  }

  // ------------------------------------------------------------------ consulta

  getPosition(): ReaderPosition | null {
    return this.position;
  }

  getToc(): TocEntry[] {
    return this.toc;
  }

  getSectionCount(): number {
    return this.spineHrefs.length;
  }

  getLayout(): ReadingPreferences['layout'] {
    return this.reading.layout;
  }

  // ------------------------------------------------------ lectura en voz alta

  /** Bloques con texto del capítulo que se está viendo, en orden de lectura. */
  getSpeechChunks(): SpeechChunk[] {
    if (this.destroyed) return [];
    const sectionIndex = this.position?.sectionIndex ?? null;
    if (sectionIndex === null) return [];
    const contents = this.contentsList();
    const current =
      contents.find((item) => item.sectionIndex === sectionIndex) ??
      (contents.length === 1 ? contents[0] : undefined);
    const doc = current?.document;
    if (!doc) return [];
    return extractSpeechChunks(doc);
  }

  /**
   * Índice del primer bloque visible en la página actual, para empezar a
   * escuchar desde donde se está leyendo. Devuelve 0 si no se puede medir.
   */
  getSpeechStartIndex(): number {
    if (this.destroyed) return 0;
    const chunks = this.getSpeechChunks();
    if (chunks.length === 0) return 0;
    const view = this.container.getBoundingClientRect();
    const scrolled = this.reading.layout === 'scrolled';
    for (let index = 0; index < chunks.length; index += 1) {
      const rect = this.elementClientRect(chunks[index].element);
      if (!rect) return 0;
      if (scrolled) {
        if (rect.bottom > view.top + 4) return index;
      } else if (rect.right > view.left + 4 && rect.left < view.right - 4 && rect.bottom > view.top + 4) {
        return index;
      }
    }
    return 0;
  }

  /**
   * Marca el bloque que se está escuchando y, si quedó fuera de la página
   * visible, pasa página hasta mostrarlo (hasta 8 intentos).
   */
  async revealSpeechChunk(element: Element | null): Promise<void> {
    if (this.destroyed || !element) return;
    this.clearSpeechHighlight();
    if (!element.isConnected) return;
    try {
      element.classList.add('pliego-tts-current');
    } catch {
      return;
    }
    this.speechHighlight = element;

    if (this.reading.layout === 'scrolled') {
      try {
        element.scrollIntoView({ block: 'center', behavior: 'auto' });
      } catch {
        // Sin scrollIntoView el texto se sigue leyendo igualmente.
      }
      return;
    }

    for (let attempt = 0; attempt < 8; attempt += 1) {
      if (this.destroyed || !element.isConnected) return;
      const rect = this.elementClientRect(element);
      if (!rect) return;
      const view = this.container.getBoundingClientRect();
      const visible =
        rect.right > view.left + 4 &&
        rect.left < view.right - 4 &&
        rect.bottom > view.top + 4 &&
        rect.top < view.bottom - 4;
      if (visible) return;
      const before = this.lastCfi;
      try {
        if (rect.left >= view.right - 4) await this.rendition.next();
        else await this.rendition.prev();
      } catch {
        return;
      }
      if (this.lastCfi === before) return;
    }
  }

  /** Quita la marca del bloque que se estaba escuchando. */
  clearSpeechHighlight(): void {
    if (!this.speechHighlight) return;
    try {
      this.speechHighlight.classList.remove('pliego-tts-current');
    } catch {
      // El documento ya se descargó.
    }
    this.speechHighlight = null;
  }

  /** Rectángulo de un elemento del libro en coordenadas de la ventana del lector. */
  private elementClientRect(element: Element): { left: number; right: number; top: number; bottom: number } | null {
    try {
      const frame = element.ownerDocument?.defaultView?.frameElement as HTMLElement | null | undefined;
      if (!frame || !this.container.contains(frame)) return null;
      const frameRect = frame.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      return {
        left: frameRect.left + rect.left,
        right: frameRect.left + rect.right,
        top: frameRect.top + rect.top,
        bottom: frameRect.top + rect.bottom,
      };
    } catch {
      return null;
    }
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  // ------------------------------------------------------------------ limpieza

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.resizeTimer != null) {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.clearSpeechHighlight();
    for (const cleanup of this.cleanups.splice(0)) {
      try {
        cleanup();
      } catch {
        // Nada que limpiar.
      }
    }
    try {
      this.rendition.off('relocated', this.onRelocatedEvent);
      this.rendition.off('displayError', this.onDisplayErrorEvent);
      this.rendition.off('selected', this.onSelectedEvent);
    } catch {
      // Sin emisores que apagar.
    }
    try {
      this.rendition.destroy();
    } catch {
      // El iframe ya no existía.
    }
    // EPUB.js sustituye sus recursos (CSS, imágenes) de forma asíncrona al abrir
    // el libro y vuelve a usar `this.resources` al terminar. Si se destruye antes
    // de que acabe, esa promesa interna falla y lo registra por consola. Por eso
    // se espera a que la apertura se asiente (o falle) antes de liberar el libro.
    const book = this.book;
    const release = () => {
      try {
        book.destroy();
      } catch {
        // Recursos ya liberados.
      }
    };
    Promise.resolve(book.opened).then(release, release);
  }
}
