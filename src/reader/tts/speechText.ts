/**
 * Texto que se lee en voz alta: extrae los bloques de un capítulo del EPUB y
 * los parte en fragmentos cortos para que la voz del dispositivo no se corte
 * en párrafos largos y la pausa o el cambio de velocidad respondan pronto.
 */

export interface SpeechChunk {
  /** Texto plano del bloque, con los espacios normalizados. */
  text: string;
  /** Elemento del documento del libro que se resalta mientras se escucha. */
  element: Element;
}

/** Bloques con texto propio. Un bloque con otros bloques dentro se salta (se leen los hijos). */
const BLOCK_SELECTOR =
  'p, li, blockquote, dd, dt, figcaption, h1, h2, h3, h4, h5, h6, pre, td, th, div';

/** Elementos que nunca se leen: código, navegación y traducciones bilingües insertadas. */
const SKIP_SELECTOR = 'script, style, noscript, nav, svg, template, [hidden], [aria-hidden="true"], .pliego-bilingual-translation';

/** Longitud máxima recomendada de cada fragmento hablado. */
export const SPEECH_PART_MAX_LENGTH = 220;

export function normalizeSpeechText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Parte un texto en fragmentos de como mucho `maxLength` caracteres, cortando
 * por frases y, si una frase es más larga, por palabras. No pierde texto: la
 * unión de los fragmentos contiene todas las palabras en orden.
 */
export function splitSpeechText(text: string, maxLength: number = SPEECH_PART_MAX_LENGTH): string[] {
  const clean = normalizeSpeechText(text);
  if (!clean) return [];
  const limit = Math.max(40, Math.floor(maxLength));
  const sentences = clean
    .split(/(?<=[.!?…;:])\s+/)
    .map((piece) => piece.trim())
    .filter(Boolean);
  const parts: string[] = [];
  let current = '';

  const flush = () => {
    if (current) parts.push(current);
    current = '';
  };

  for (const sentence of sentences) {
    if (sentence.length > limit) {
      flush();
      let line = '';
      for (const word of sentence.split(' ')) {
        if (!word) continue;
        if (line && line.length + 1 + word.length > limit) {
          parts.push(line);
          line = word;
        } else {
          line = line ? `${line} ${word}` : word;
        }
      }
      if (line) parts.push(line);
      continue;
    }
    if (current && current.length + 1 + sentence.length > limit) flush();
    current = current ? `${current} ${sentence}` : sentence;
  }
  flush();
  return parts;
}

function isSkipped(element: Element): boolean {
  return element.matches(SKIP_SELECTOR) || element.closest(SKIP_SELECTOR) !== null;
}

function blockText(element: Element): string {
  if (!element.querySelector('.pliego-bilingual-translation')) return normalizeSpeechText(element.textContent ?? '');
  // Un bloque que contenga traducciones bilingües insertadas se lee sin ellas.
  const clone = element.cloneNode(true) as Element;
  for (const translation of Array.from(clone.querySelectorAll('.pliego-bilingual-translation'))) {
    translation.remove();
  }
  return normalizeSpeechText(clone.textContent ?? '');
}

/**
 * Devuelve los bloques con texto del documento del libro, en orden de lectura.
 * Los párrafos, títulos, elementos de lista y celdas son los bloques que se
 * resaltan; si el documento no tiene ninguno se usa el texto completo.
 */
export function extractSpeechChunks(doc: Document): SpeechChunk[] {
  const body = doc.body ?? doc.documentElement;
  if (!body) return [];
  const chunks: SpeechChunk[] = [];
  for (const element of Array.from(body.querySelectorAll(BLOCK_SELECTOR))) {
    if (isSkipped(element)) continue;
    if (element.querySelector(BLOCK_SELECTOR)) continue;
    const text = blockText(element);
    if (!text) continue;
    chunks.push({ text, element });
  }
  if (chunks.length === 0) {
    const text = normalizeSpeechText(body.textContent ?? '');
    if (text) chunks.push({ text, element: body });
  }
  return chunks;
}
