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
