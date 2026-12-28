/**
 * Búsqueda de texto dentro de un capítulo (documento XHTML del EPUB).
 *
 * No modifica el contenido del libro: recorre los nodos de texto con un
 * TreeWalker, construye un Range por cada coincidencia y deja que EPUB.js lo
 * convierta en un CFI para poder saltar y resaltar.
 *
 * La comparación ignora mayúsculas, acentos y espacios repetidos, de modo que
 * «cancion» encuentra «Canción» y «de la» encuentra «de  la».
 */

export interface TextMatch {
  /** Rango exacto de la coincidencia en el documento. */
  range: Range;
  /** Texto previo (contexto) recortado a un radio de caracteres. */
  before: string;
  /** Texto coincidente tal cual aparece en el libro. */
  match: string;
  /** Texto posterior (contexto) recortado a un radio de caracteres. */
  after: string;
}

export interface FindTextOptions {
  /** Máximo de coincidencias a devolver en este documento. */
  limit?: number;
  /** Caracteres de contexto a cada lado del extracto. */
  radius?: number;
}

export interface NormalizedText {
  /** Texto normalizado (minúsculas, sin diacríticos, espacios colapsados). */
  text: string;
  /** Para cada carácter normalizado, su índice en el texto original. */
  map: number[];
}

const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG']);

/**
 * Normaliza un texto para buscarlo: minúsculas, sin diacríticos y con los
 * espacios en blanco colapsados. Devuelve el mapa de índices al original.
 */
export function normalizeForSearch(input: string): NormalizedText {
  let text = '';
  const map: number[] = [];
  let pendingSpace = false;
  for (let i = 0; i < input.length; i += 1) {
    const char = input[i];
    if (/\s/.test(char)) {
      pendingSpace = text.length > 0;
      continue;
    }
    const folded = char
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (pendingSpace) {
      text += ' ';
      map.push(i);
      pendingSpace = false;
    }
    for (let j = 0; j < folded.length; j += 1) {
      text += folded[j];
      map.push(i);
    }
  }
  return { text, map };
}

/** Normaliza una consulta del usuario con las mismas reglas. */
export function normalizeQuery(query: string): string {
  return normalizeForSearch(query).text.trim();
}

export function buildExcerpt(
  source: string,
  start: number,
  end: number,
  radius = 60,
): { before: string; match: string; after: string } {
  const from = Math.max(0, start - radius);
  const to = Math.min(source.length, end + radius);
  const clean = (value: string) => value.replace(/\s+/g, ' ').trim();
  return {
    before: `${from > 0 ? '…' : ''}${clean(source.slice(from, start))}`,
    match: clean(source.slice(start, end)),
    after: `${clean(source.slice(end, to))}${to < source.length ? '…' : ''}`,
  };
}

/** Recoge los nodos de texto visibles de un documento o elemento, en orden. */
export function collectTextNodes(root: Node): Text[] {
  const doc = root.nodeType === 9 ? (root as Document) : root.ownerDocument;
  if (!doc) return [];
  const nodes: Text[] = [];
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (SKIPPED_TAGS.has(parent.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT;
      if (parent.closest('script,style,noscript,template,svg')) return NodeFilter.FILTER_REJECT;
      return node.nodeValue && node.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  let current = walker.nextNode();
  while (current) {
    nodes.push(current as Text);
    current = walker.nextNode();
  }
  return nodes;
}

/**
 * Busca todas las coincidencias de `query` en el texto del documento.
 * Las coincidencias nunca cruzan de un nodo de texto a otro (evita rangos que
 * abarquen etiquetas y mantiene el resaltado limpio); el texto de cada nodo se
 * normaliza por separado, así que una frase partida por cursivas o enlaces
 * puede no encontrarse como una sola coincidencia.
 */
export function findTextMatches(root: Node, query: string, options: FindTextOptions = {}): TextMatch[] {
  const needle = normalizeQuery(query);
  if (!needle) return [];
  const limit = options.limit ?? Number.POSITIVE_INFINITY;
  const radius = options.radius ?? 60;
  const matches: TextMatch[] = [];

  for (const node of collectTextNodes(root)) {
    if (matches.length >= limit) break;
    const value = node.nodeValue ?? '';
    const { text, map } = normalizeForSearch(value);
    if (!text) continue;
    let from = 0;
    while (matches.length < limit) {
      const found = text.indexOf(needle, from);
      if (found < 0) break;
      const startIndex = map[found];
      const endIndex = map[found + needle.length - 1] + 1;
      if (startIndex != null && endIndex > startIndex) {
        const range = node.ownerDocument.createRange();
        try {
          range.setStart(node, startIndex);
          range.setEnd(node, endIndex);
          const excerpt = buildExcerpt(value, startIndex, endIndex, radius);
          matches.push({ range, ...excerpt });
        } catch {
          // Rango inválido (nodo modificado entre tanto): se ignora.
        }
      }
      from = found + Math.max(1, needle.length);
    }
  }
  return matches;
}

/** Cuenta coincidencias sin construir rangos (para estimar el total). */
export function countTextMatches(root: Node, query: string, cap = 500): number {
  return findTextMatches(root, query, { limit: cap, radius: 0 }).length;
}
