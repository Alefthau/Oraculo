/**
 * Extracción del marcado de una selección y del párrafo que la contiene dentro
 * del iframe del capítulo EPUB.
 *
 * El marcado conserva solo lo que el prompt puede pedir al modelo (cursivas,
 * negritas y enlaces) gracias a `serializeMarkupNode`; el párrafo se busca en
 * el bloque más cercano al inicio de la selección para poder ofrecer «traducir
 * el párrafo completo» sin depender del CFI.
 */
import {
  normalizeMarkup,
  normalizeWhitespace,
  serializeMarkupNode,
  stripMarkup,
} from '@/services/translations/translationFormat';

export interface EpubParagraphInfo {
  /** Párrafo completo con marcado básico permitido (em, strong, a). */
  text: string;
  /** Párrafo en texto plano normalizado. */
  plain: string;
  /** Párrafo anterior (texto plano) como contexto opcional. */
  contextBefore?: string;
  /** Párrafo siguiente (texto plano) como contexto opcional. */
  contextAfter?: string;
}

const BLOCK_SELECTOR =
  'p, li, blockquote, dd, dt, figcaption, h1, h2, h3, h4, h5, h6, td, th, pre, div';

/** Elemento padre de un nodo (el propio nodo si ya es un elemento). */
function parentElementOf(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

/** Texto plano normalizado de un elemento. */
function plainOf(element: Element | null): string {
  return normalizeWhitespace(element?.textContent ?? '');
}

/** Busca el bloque de texto más cercano que contiene el inicio de la selección. */
function blockForRange(range: Range): Element | null {
  const start = parentElementOf(range.startContainer);
  if (!start) return null;
  const doc = start.ownerDocument;
  // Primero un bloque semántico (párrafo, elemento de lista, cita…).
  const semantic = start.closest('p, li, blockquote, dd, dt, figcaption, h1, h2, h3, h4, h5, h6, td, th, pre');
  if (semantic && semantic !== doc.body) return semantic;
  // Si no, el ancestro más pequeño con texto suficiente (libros con divs sueltos).
  let current: Element | null = start.closest(BLOCK_SELECTOR);
  let fallback: Element | null = null;
  while (current && current !== doc.body && current !== doc.documentElement) {
    const plain = plainOf(current);
    if (plain.length > 0) fallback = current;
    if (plain.length >= 25) return current;
    current = current.parentElement ? current.parentElement.closest(BLOCK_SELECTOR) : null;
  }
  return fallback;
}

/** Hermanos con texto antes y después de un bloque (contexto de traducción). */
function siblingContext(block: Element): { before?: string; after?: string } {
  let before: string | undefined;
  let after: string | undefined;
  let previous = block.previousElementSibling;
  while (previous && !before) {
    const text = plainOf(previous);
    if (text.length > 0) before = text;
    previous = previous.previousElementSibling;
  }
  let next = block.nextElementSibling;
  while (next && !after) {
    const text = plainOf(next);
    if (text.length > 0) after = text;
    next = next.nextElementSibling;
  }
  return { before, after };
}

/** Extrae el párrafo (bloque) que contiene el inicio de una selección. */
export function extractEpubParagraph(range: Range): EpubParagraphInfo | null {
  try {
    const block = blockForRange(range);
    if (!block) return null;
    const plain = plainOf(block);
    if (!plain) return null;
    const text = normalizeMarkup(serializeMarkupNode(block));
    const context = siblingContext(block);
    return {
      text: text || plain,
      plain: stripMarkup(text) || plain,
      contextBefore: context.before,
      contextAfter: context.after,
    };
  } catch {
    return null;
  }
}

/** Marcado mínimo de la selección (texto + em/strong/a), sin bloques. */
export function extractSelectionMarkup(range: Range): string {
  try {
    const fragment = range.cloneContents();
    let markup = '';
    for (const child of Array.from(fragment.childNodes)) markup += serializeMarkupNode(child);
    return normalizeMarkup(markup);
  } catch {
    return '';
  }
}

/** Texto plano de la selección a partir del rango. */
export function selectionPlain(range: Range): string {
  return normalizeWhitespace(range.toString());
}
