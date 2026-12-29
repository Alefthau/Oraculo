/**
 * Captura de la selección de texto dentro de un PDF.
 *
 * La capa de texto de PDF.js es HTML normal, así que `window.getSelection()`
 * da el texto y los rectángulos en pantalla. Restando la posición de la página
 * y aplicando la matriz inversa del viewport se obtienen los rectángulos en
 * coordenadas del PDF que se guardan en la anotación.
 *
 * Si la selección cruza varias páginas, se guarda solo la parte de la página
 * donde empieza (limitación conocida y documentada en el README).
 */
import { boxToPdfRect, parsePdfTransform, sanitizePdfRects } from './pdfAnnotations';
import type { PdfRect } from './pdfText';
import { normalizeWhitespace } from '@/services/translations/translationFormat';

export interface PdfSelectionInfo {
  text: string;
  /** Página donde empieza la selección (1-based). */
  page: number;
  /** Rectángulos en coordenadas del PDF. */
  rects: PdfRect[];
  /** Rectángulo en pantalla (viewBox) para colocar el menú flotante. */
  rect: { left: number; top: number; right: number; bottom: number };
}

function parentElementOf(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

/** Devuelve la selección actual si empieza dentro de una página renderizada del PDF. */
export function capturePdfSelection(root: HTMLElement | null): PdfSelectionInfo | null {
  if (!root || typeof window === 'undefined') return null;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const fullText = selection.toString().replace(/\s+/g, ' ').trim();
  if (!fullText) return null;

  const startElement = parentElementOf(range.startContainer);
  const pageElement = startElement?.closest('.pdf-page') as HTMLElement | null;
  if (!pageElement || !root.contains(pageElement)) return null;
  const pageNumber = Number(pageElement.dataset.pageNumber);
  if (!Number.isFinite(pageNumber) || pageNumber < 1) return null;
  const transform = parsePdfTransform(pageElement.dataset.pdfTransform);
  if (!transform) return null;

  const pageRect = pageElement.getBoundingClientRect();
  if (pageRect.width <= 0 || pageRect.height <= 0) return null;

  const clientRects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0.5 && rect.height > 0.5);
  if (clientRects.length === 0) return null;

  const rects: PdfRect[] = [];
  for (const rect of clientRects) {
    const left = Math.max(0, rect.left - pageRect.left);
    const top = Math.max(0, rect.top - pageRect.top);
    const right = Math.min(pageRect.width, rect.right - pageRect.left);
    const bottom = Math.min(pageRect.height, rect.bottom - pageRect.top);
    if (right - left <= 0.5 || bottom - top <= 0.5) continue;
    const pdfRect = boxToPdfRect({ left, top, width: right - left, height: bottom - top }, transform);
    if (pdfRect) rects.push(pdfRect);
  }

  // Si la selección termina en otra página, recortamos el texto a la página inicial.
  let text = fullText;
  const endElement = parentElementOf(range.endContainer);
  if (endElement && !pageElement.contains(endElement)) {
    try {
      const partial = document.createRange();
      partial.setStart(range.startContainer, range.startOffset);
      partial.setEnd(pageElement, pageElement.childNodes.length);
      const partialText = partial.toString().replace(/\s+/g, ' ').trim();
      if (partialText) text = partialText;
    } catch {
      // Si no se puede recortar, se conserva el texto completo.
    }
  }

  const anchor = clientRects[clientRects.length - 1];
  return {
    text,
    page: pageNumber,
    rects: sanitizePdfRects(rects),
    rect: { left: anchor.left, top: anchor.top, right: anchor.right, bottom: anchor.bottom },
  };
}

/** Párrafo reconstruido a partir de las líneas de la capa de texto del PDF. */
export interface PdfParagraphInfo {
  text: string;
  contextBefore?: string;
  contextAfter?: string;
}

/** Línea reconstruida de la capa de texto, en coordenadas relativas a la página. */
export interface PdfLineBox {
  top: number;
  bottom: number;
  left: number;
  right: number;
  text: string;
}

const CONTEXT_LIMIT = 500;

function lineBoxesOf(layer: Element, pageRect: DOMRect): PdfLineBox[] {
  const spans = Array.from(layer.querySelectorAll('span')).filter((span) => {
    if (span.getAttribute('role') === 'img') return false;
    if (span.querySelector('span')) return false; // solo las hojas con texto real
    return Boolean((span.textContent ?? '').trim());
  });
  const pieces: Array<{ top: number; bottom: number; left: number; right: number; text: string }> = [];
  for (const span of spans) {
    const rect = span.getBoundingClientRect();
    if (rect.width <= 0.5 || rect.height <= 0.5) continue;
    pieces.push({
      top: rect.top - pageRect.top,
      bottom: rect.bottom - pageRect.top,
      left: rect.left - pageRect.left,
      right: rect.right - pageRect.left,
      text: (span.textContent ?? '').replace(/\s+/g, ' ').trim(),
    });
  }
  pieces.sort((a, b) => a.top - b.top || a.left - b.left);
  const lines: Array<{ top: number; bottom: number; pieces: typeof pieces }> = [];
  for (const piece of pieces) {
    const center = (piece.top + piece.bottom) / 2;
    const height = piece.bottom - piece.top;
    const line = lines.find((candidate) => {
      const candidateCenter = (candidate.top + candidate.bottom) / 2;
      const candidateHeight = candidate.bottom - candidate.top;
      return Math.abs(candidateCenter - center) <= Math.min(height, candidateHeight) * 0.6;
    });
    if (line) {
      line.top = Math.min(line.top, piece.top);
      line.bottom = Math.max(line.bottom, piece.bottom);
      line.pieces.push(piece);
    } else {
      lines.push({ top: piece.top, bottom: piece.bottom, pieces: [piece] });
    }
  }
  lines.sort((a, b) => a.top - b.top);
  return lines
    .map((line) => {
      const sorted = [...line.pieces].sort((a, b) => a.left - b.left);
      return {
        top: line.top,
        bottom: line.bottom,
        left: Math.min(...sorted.map((piece) => piece.left)),
        right: Math.max(...sorted.map((piece) => piece.right)),
        text: normalizeWhitespace(sorted.map((piece) => piece.text).join(' ')),
      };
    })
    .filter((line) => line.text.length > 0);
}

/**
 * Tramo de líneas que forma el párrafo alrededor de la selección. Los PDF no
 * guardan párrafos como tales, así que se agrupan las líneas contiguas con el
 * interlineado habitual y se corta cuando:
 *   · el salto vertical supera 1,3 veces el interlineado (hueco de párrafo,
 *     titular o cambio de bloque);
 *   · el alto de la línea cambia más de un 45 % (titular grande junto a texto
 *     corriente, o al revés).
 * El interlineado se toma como el percentil 25 de los saltos de la página: el
 * paso entre líneas de un mismo párrafo es el más pequeño y repetido, mientras
 * que la mediana se contaminaría con los huecos entre párrafos.
 */
export function pdfParagraphRange(
  lines: ReadonlyArray<Pick<PdfLineBox, 'top' | 'bottom'>>,
  startLine: number,
  endLine: number,
): { from: number; to: number } {
  const steps: number[] = [];
  for (let index = 0; index + 1 < lines.length; index += 1) {
    const step = lines[index + 1].top - lines[index].top;
    if (step > 0) steps.push(step);
  }
  const sorted = [...steps].sort((a, b) => a - b);
  const pitch = sorted.length > 0 ? sorted[Math.floor((sorted.length - 1) * 0.25)] : 0;
  const heightOf = (line: Pick<PdfLineBox, 'top' | 'bottom'>) => line.bottom - line.top;
  const isBreak = (index: number): boolean => {
    if (index <= 0 || index >= lines.length) return true;
    if (pitch <= 0) return true;
    const step = lines[index].top - lines[index - 1].top;
    if (step <= 0 || step > pitch * 1.3) return true;
    const previous = heightOf(lines[index - 1]);
    const current = heightOf(lines[index]);
    const shorter = Math.min(previous, current);
    return shorter > 0 && Math.max(previous, current) / shorter > 1.45;
  };
  let from = Math.max(0, Math.min(startLine, lines.length - 1));
  while (from > 0 && !isBreak(from)) from -= 1;
  let to = Math.max(from, Math.min(endLine, lines.length - 1));
  while (to + 1 < lines.length && !isBreak(to + 1)) to += 1;
  return { from, to };
}

/**
 * Reconstruye el párrafo del PDF que contiene la selección actual a partir de
 * las líneas de la capa de texto (los PDF no guardan párrafos como tales). Se
 * agrupan las líneas contiguas con separación normal y se corta en los huecos
 * de párrafo o de titular (ver `pdfParagraphRange`). Devuelve null si no hay
 * capa de texto (PDF escaneado) o la selección no está en una página.
 */
export function capturePdfParagraph(root: HTMLElement | null): PdfParagraphInfo | null {
  if (!root || typeof window === 'undefined') return null;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const startElement = parentElementOf(range.startContainer);
  const pageElement = startElement?.closest('.pdf-page') as HTMLElement | null;
  if (!pageElement || !root.contains(pageElement)) return null;
  const layer = pageElement.querySelector('.textLayer');
  if (!layer) return null;
  const pageRect = pageElement.getBoundingClientRect();
  if (pageRect.width <= 0 || pageRect.height <= 0) return null;
  const lines = lineBoxesOf(layer, pageRect);
  if (lines.length === 0) return null;

  const selectionRects = Array.from(range.getClientRects())
    .filter((rect) => rect.width > 0.5 && rect.height > 0.5)
    .map((rect) => ({
      top: rect.top - pageRect.top,
      bottom: rect.bottom - pageRect.top,
      left: rect.left - pageRect.left,
      right: rect.right - pageRect.left,
    }));
  if (selectionRects.length === 0) return null;

  let startLine = -1;
  let endLine = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineHeight = line.bottom - line.top;
    const touches = selectionRects.some((rect) => {
      const overlap = Math.min(line.bottom, rect.bottom) - Math.max(line.top, rect.top);
      const horizontal = Math.min(line.right, rect.right) - Math.max(line.left, rect.left);
      return overlap > lineHeight * 0.45 && horizontal > -2;
    });
    if (!touches) continue;
    if (startLine === -1) startLine = index;
    endLine = index;
  }
  if (startLine === -1) return null;

  const { from, to } = pdfParagraphRange(lines, startLine, endLine);
  const text = normalizeWhitespace(lines.slice(from, to + 1).map((line) => line.text).join(' '));
  if (!text) return null;
  const before = from > 0 ? lines[from - 1].text.slice(0, CONTEXT_LIMIT) : undefined;
  const after = to + 1 < lines.length ? lines[to + 1].text.slice(0, CONTEXT_LIMIT) : undefined;
  return { text, contextBefore: before, contextAfter: after };
}
