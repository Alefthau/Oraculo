/**
 * Formato, hash y validación de las traducciones breves (Fase 11).
 *
 * El original y la traducción viajan con un marcado mínimo permitido:
 * `<em>` (cursivas), `<strong>` (negritas) y `<a href="…">` (enlaces). Todo lo
 * demás se trata como texto plano. Aquí se limpia y valida lo que devuelve el
 * modelo (respuesta vacía, preámbulos o comentarios, comillas, pérdida de
 * etiquetas) y se calcula un hash SHA-256 síncrono y estable del original para
 * guardar y reutilizar la traducción sin volver a llamar a la API.
 */
import type { TranslationWarning } from '@/models';

/** Error de contenido: el modelo no devolvió una traducción utilizable. */
export class TranslationOutputError extends Error {
  readonly code: 'empty' | 'commentary';
  constructor(code: 'empty' | 'commentary', message: string) {
    super(message);
    this.name = 'TranslationOutputError';
    this.code = code;
  }
}

/** Etiquetas que se conservan del original y de la traducción. */
export const ALLOWED_MARKUP_TAGS = ['em', 'strong', 'a'] as const;
export type AllowedMarkupTag = (typeof ALLOWED_MARKUP_TAGS)[number];

export function normalizeWhitespace(text: string): string {
  return String(text ?? '')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Normaliza los espacios de un texto con marcado sin tocar las etiquetas. */
export function normalizeMarkup(markup: string): string {
  const parts = String(markup ?? '').split(/(<\/?(?:em|strong|a)\b[^>]*>)/i);
  let result = '';
  for (const part of parts) {
    if (/^<\/?(?:em|strong|a)\b[^>]*>$/i.test(part)) result += part;
    else result += part.replace(/\s+/g, ' ');
  }
  return result.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
}

/**
 * Normaliza cada párrafo de un texto con marcado conservando la separación en
 * párrafos (una línea en blanco entre ellos). Es lo que usa la traducción de
 * libros completos, donde una tanda lleva varios bloques a la vez: dentro de
 * cada párrafo los espacios se colapsan, pero los saltos dobles se respetan.
 */
export function normalizeParagraphs(markup: string, preserveTags = true): string {
  const parts = String(markup ?? '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((part) => (preserveTags ? normalizeMarkup(part) : normalizeWhitespace(stripMarkup(part))))
    .filter(Boolean);
  return parts.join('\n\n');
}

export function escapeHtmlText(text: string): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttribute(value: string): string {
  return escapeHtmlText(value).replace(/"/g, '&quot;');
}

export function decodeHtmlEntities(text: string): string {
  return String(text ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, '&');
}

/** Quita el marcado permitido y devuelve texto plano normalizado. */
export function stripMarkup(markup: string): string {
  return normalizeWhitespace(decodeHtmlEntities(String(markup ?? '').replace(/<\/?(?:em|strong|a)\b[^>]*>/gi, '')));
}

/**
 * Serializa un nodo del DOM al marcado mínimo permitido. Las etiquetas no
 * permitidas se desenvuelven (se conserva su texto) y los enlaces solo
 * mantienen `href` si es http(s) o relativo.
 */
export function serializeMarkupNode(node: Node): string {
  if (node.nodeType === 3) return escapeHtmlText(node.nodeValue ?? '');
  if (node.nodeType !== 1) return '';
  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  if (tag === 'script' || tag === 'style' || tag === 'noscript') return '';
  if (tag === 'br') return ' ';
  if (tag === 'em' || tag === 'i') return `<em>${serializeChildren(element)}</em>`;
  if (tag === 'strong' || tag === 'b') return `<strong>${serializeChildren(element)}</strong>`;
  if (tag === 'a') {
    const href = (element.getAttribute('href') ?? '').trim();
    if (href && !/^\s*(javascript|data|vbscript):/i.test(href)) {
      return `<a href="${escapeAttribute(href)}">${serializeChildren(element)}</a>`;
    }
    return serializeChildren(element);
  }
  return serializeChildren(element);
}

function serializeChildren(element: Element): string {
  let result = '';
  for (const child of Array.from(element.childNodes)) result += serializeMarkupNode(child);
  return result;
}

/** Convierte el marcado recibido en nodos seguros del documento indicado. */
export function markupToFragment(markup: string, doc: Document): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  const html = String(markup ?? '');
  if (!html.trim()) return fragment;
  // Un <template> parsea HTML sin ejecutar scripts ni cargar imágenes.
  const template = doc.createElement('template');
  template.innerHTML = html;
  const append = (source: Node, target: Node) => {
    for (const child of Array.from(source.childNodes)) {
      if (child.nodeType === 3) {
        target.appendChild(doc.createTextNode(child.nodeValue ?? ''));
        continue;
      }
      if (child.nodeType !== 1) continue;
      const element = child as Element;
      const tag = element.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'noscript') continue;
      if (tag === 'br') {
        target.appendChild(doc.createTextNode(' '));
        continue;
      }
      if (tag === 'em' || tag === 'i' || tag === 'strong' || tag === 'b') {
        const next = doc.createElement(tag === 'i' ? 'em' : tag === 'b' ? 'strong' : tag);
        append(element, next);
        target.appendChild(next);
        continue;
      }
      if (tag === 'a') {
        const href = (element.getAttribute('href') ?? '').trim();
        if (href && !/^\s*(javascript|data|vbscript):/i.test(href)) {
          const link = doc.createElement('a');
          link.setAttribute('href', href);
          link.setAttribute('target', '_blank');
          link.setAttribute('rel', 'noopener noreferrer');
          append(element, link);
          target.appendChild(link);
          continue;
        }
      }
      append(element, target);
    }
  };
  append(template.content, fragment);
  return fragment;
}

/** Limpia un marcado dejando solo las etiquetas permitidas y espacios normales. */
export function sanitizeMarkup(markup: string): string {
  const html = String(markup ?? '');
  if (typeof document !== 'undefined' && document.createElement) {
    const container = document.createElement('div');
    container.appendChild(markupToFragment(html, document));
    return normalizeMarkup(serializeChildren(container));
  }
  return normalizeMarkup(html.replace(/<(?!\/?(?:em|strong|a)\b)[^>]+>/gi, ''));
}

export interface MarkupTagCounts {
  em: number;
  strong: number;
  a: number;
  total: number;
}

/** Cuenta las etiquetas de formato del marcado (para detectar pérdidas). */
export function countMarkupTags(markup: string): MarkupTagCounts {
  const counts = { em: 0, strong: 0, a: 0, total: 0 };
  const pattern = /<(em|strong|a)\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(String(markup ?? ''))) !== null) {
    const tag = match[1].toLowerCase() as AllowedMarkupTag;
    counts[tag] += 1;
    counts.total += 1;
  }
  return counts;
}

/** True si el marcado contiene alguna etiqueta permitida. */
export function hasMarkup(markup: string): boolean {
  return countMarkupTags(markup).total > 0;
}

const PREAMBLE_PATTERN =
  /^(?:aqu[ií] (?:tienes|est[aá]|va)|claro(?: que s[ií])?|por supuesto|con gusto|de acuerdo|cierto|traducci[oó]n(?: al [^:]+)?|translation(?: to [^:]+)?|here(?:'s| is| are)?(?: the)? translation(?: to [^:]+)?|sure(?: thing)?|of course|below is the translation|certainly)\b[^\n]*$/i;
const BOLD_LABEL_PATTERN = /^\*\*[^*\n]{1,60}:?\*\*:?\s*$/;
const REFUSAL_PATTERN =
  /(no puedo traducir|no puedo ayudar(?:te)? con|no me es posible traducir|i (?:can(?:'|no)t|am unable to|won't be able to) (?:translate|help)|as an ai\b|como modelo de lenguaje|como (?:una )?ia\b|lo siento,? pero no puedo)/i;
const TRAILING_COMMENT_PATTERN = /^(?:\((?:nota|note|traducci[oó]n|translation)\b[^\n]*\)|(?:nota|note)\s*:[^\n]*)$/i;

function stripPreamble(raw: string): { text: string; removed: boolean } {
  const lines = raw.split('\n');
  let removed = false;
  while (lines.length > 0) {
    const first = lines[0].trim();
    if (!first) {
      lines.shift();
      continue;
    }
    const isLabel = PREAMBLE_PATTERN.test(first) && (first.endsWith(':') || first.length <= 90);
    if (isLabel || BOLD_LABEL_PATTERN.test(first)) {
      lines.shift();
      removed = true;
      continue;
    }
    break;
  }
  return { text: lines.join('\n').trim(), removed };
}

function stripTrailingComment(text: string): { text: string; removed: boolean } {
  const lines = text.split('\n');
  let removed = false;
  while (lines.length > 0) {
    const last = lines[lines.length - 1].trim();
    if (!last) {
      lines.pop();
      continue;
    }
    if (TRAILING_COMMENT_PATTERN.test(last)) {
      lines.pop();
      removed = true;
      continue;
    }
    break;
  }
  return { text: lines.join('\n').trim(), removed };
}

function unquote(text: string, sourceMarkup: string): { text: string; removed: boolean } {
  const pairs: Array<[string, string]> = [
    ['"', '"'],
    ['«', '»'],
    ['“', '”'],
    ["'", "'"],
  ];
  for (const [open, close] of pairs) {
    if (text.length > 2 && text.startsWith(open) && text.endsWith(close)) {
      const inner = text.slice(open.length, text.length - close.length).trim();
      // Solo se quitan si el original no iba entrecomillado igual.
      if (inner && !sourceMarkup.trim().startsWith(open)) return { text: inner, removed: true };
    }
  }
  return { text, removed: false };
}

export interface CleanTranslationResult {
  text: string;
  warnings: TranslationWarning[];
  sourceTags: MarkupTagCounts;
  outputTags: MarkupTagCounts;
}

/**
 * Valida y limpia la respuesta del modelo. Lanza `TranslationOutputError` si
 * no hay traducción (vacía, negativa o solo un comentario). Los avisos no
 * bloqueantes (preámbulo, comillas, pérdida de etiquetas) se devuelven para
 * que la interfaz los muestre sin descartar una traducción válida.
 */
export function cleanModelTranslation(
  raw: string,
  sourceMarkup: string,
  options: { preserveTags?: boolean } = {},
): CleanTranslationResult {
  const preserveTags = options.preserveTags !== false;
  const warnings: TranslationWarning[] = [];
  let text = String(raw ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) throw new TranslationOutputError('empty', 'El modelo devolvió una traducción vacía.');

  const fence = text.match(/^```[a-zA-Z]*\n([\s\S]*?)\n```$/);
  if (fence) {
    text = fence[1].trim();
    warnings.push('code-fence-removed');
  } else {
    text = text.replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```$/, '').trim();
  }

  if (REFUSAL_PATTERN.test(text)) {
    throw new TranslationOutputError('commentary', 'El modelo respondió con un comentario en vez de una traducción.');
  }

  const preamble = stripPreamble(text);
  if (preamble.removed) {
    warnings.push('preamble-removed');
    text = preamble.text;
  }
  const trailing = stripTrailingComment(text);
  if (trailing.removed) {
    warnings.push('commentary-removed');
    text = trailing.text;
  }
  const unquoted = unquote(text, sourceMarkup);
  if (unquoted.removed) {
    warnings.push('quotes-removed');
    text = unquoted.text;
  }
  if (!text.trim()) {
    throw new TranslationOutputError('commentary', 'El modelo respondió con un comentario en vez de una traducción.');
  }
  if (REFUSAL_PATTERN.test(text)) {
    throw new TranslationOutputError('commentary', 'El modelo respondió con un comentario en vez de una traducción.');
  }

  const sourceTags = countMarkupTags(sourceMarkup);
  const rawOutputTags = countMarkupTags(text);
  let result: string;
  if (preserveTags) {
    result = sanitizeMarkup(text);
    const finalTags = countMarkupTags(result);
    if (
      sourceTags.total > 0 &&
      ((sourceTags.em > 0 && finalTags.em < sourceTags.em) ||
        (sourceTags.strong > 0 && finalTags.strong < sourceTags.strong) ||
        (sourceTags.a > 0 && finalTags.a < sourceTags.a))
    ) {
      warnings.push('tags-lost');
    }
  } else {
    result = stripMarkup(text);
    if (sourceTags.total > 0) warnings.push('tags-lost');
  }
  if (!result.trim()) {
    throw new TranslationOutputError('empty', 'El modelo devolvió una traducción vacía.');
  }
  return { text: result, warnings, sourceTags, outputTags: preserveTags ? countMarkupTags(result) : rawOutputTags };
}

/**
 * Igual que `cleanModelTranslation`, pero para una tanda con varios párrafos
 * (una petición de la traducción completa lleva varios bloques del libro):
 * cada párrafo de la respuesta se limpia por separado y se vuelven a unir con
 * una línea en blanco, de modo que la cola pueda repartirlos entre sus bloques.
 * Si el modelo devolvió un solo párrafo, se limpia como uno solo (la cola
 * reparte entonces todo el texto en el primer bloque, sin perder nada).
 */
export function cleanParagraphTranslations(
  raw: string,
  sourceMarkup: string,
  options: { preserveTags?: boolean } = {},
): CleanTranslationResult {
  const rawParagraphs = String(raw ?? '')
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (rawParagraphs.length <= 1) return cleanModelTranslation(raw, sourceMarkup, options);
  const sourceParagraphs = String(sourceMarkup ?? '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((part) => part.trim())
    .filter(Boolean);
  const cleanAll = (paragraphs: string[]) =>
    paragraphs.map((paragraph, index) => cleanModelTranslation(paragraph, sourceParagraphs[index] ?? '', options));
  let cleaned: CleanTranslationResult[];
  try {
    cleaned = cleanAll(rawParagraphs);
  } catch (error) {
    // El modelo puede anteponer un preámbulo como párrafo suelto
    // («Aquí tienes la traducción:»): se descarta y se siguen limpiando los
    // párrafos reales, que vuelven a corresponderse con los del original.
    if (error instanceof TranslationOutputError && error.code === 'commentary') {
      cleaned = cleanAll(rawParagraphs.slice(1));
    } else {
      throw error;
    }
  }
  const warnings: TranslationWarning[] = [];
  for (const item of cleaned) {
    for (const warning of item.warnings) {
      if (!warnings.includes(warning)) warnings.push(warning);
    }
  }
  const sumTags = (pick: (item: CleanTranslationResult) => MarkupTagCounts): MarkupTagCounts => ({
    em: cleaned.reduce((total, item) => total + pick(item).em, 0),
    strong: cleaned.reduce((total, item) => total + pick(item).strong, 0),
    a: cleaned.reduce((total, item) => total + pick(item).a, 0),
    total: cleaned.reduce((total, item) => total + pick(item).total, 0),
  });
  return {
    text: cleaned.map((item) => item.text).join('\n\n'),
    warnings,
    sourceTags: sumTags((item) => item.sourceTags),
    outputTags: sumTags((item) => item.outputTags),
  };
}

// ------------------------------------------------------------------ SHA-256
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/** SHA-256 síncrono (hex) de un texto UTF-8; estable en navegador y pruebas. */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(String(input ?? ''));
  const bitLength = bytes.length * 8;
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const data = new Uint8Array(paddedLength);
  data.set(bytes);
  data[bytes.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(paddedLength - 4, bitLength >>> 0);
  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }
  return Array.from(hash)
    .map((value) => value.toString(16).padStart(8, '0'))
    .join('');
}

/** Hash estable del texto original normalizado (con su marcado permitido). */
export function hashTranslationSource(sourceText: string): string {
  return sha256Hex(normalizeMarkup(sourceText));
}
