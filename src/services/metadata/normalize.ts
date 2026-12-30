/**
 * Normalización para metadatos (español e inglés): texto, títulos con
 * subtítulo, nombres de autor, idiomas, ISBN-10/13 y nombres de archivo.
 * Son funciones puras y deterministas para poder probarlas y reutilizarlas.
 */
export function stripDiacritics(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}
/** Minúsculas, sin acentos, solo letras/números separados por un espacio. */
export function normalizeText(value: string): string {
  return stripDiacritics(value)
    .toLowerCase()
    .replace(/[’'`´]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
const LEADING_ARTICLES = new Set([
  'el',
  'la',
  'los',
  'las',
  'un',
  'una',
  'unos',
  'unas',
  'lo',
  'the',
  'a',
  'an',
  'l',
  'le',
  'les',
  'der',
  'die',
  'das',
  'il',
  'gli',
  'i',
  'o',
  'os',
  'as',
]);
export function stripLeadingArticle(value: string): string {
  const tokens = value.split(' ').filter(Boolean);
  if (tokens.length > 1 && LEADING_ARTICLES.has(tokens[0])) return tokens.slice(1).join(' ');
  return value;
}
export function startsWithArticle(value: string): boolean {
  const first = normalizeText(value).split(' ')[0] ?? '';
  return LEADING_ARTICLES.has(first);
}
/** Separa el título principal del subtítulo («Título: subtítulo», «Título - subtítulo»). */
export function splitTitle(title: string): { main: string; subtitle?: string } {
  const clean = String(title ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return { main: '' };
  const match = clean.match(/^(.+?)\s*(?::|\s[-–—]\s|\/)\s*(.+)$/);
  if (match && match[1].trim().length >= 2 && match[2].trim().length >= 2) {
    return { main: match[1].trim(), subtitle: match[2].trim() };
  }
  return { main: clean };
}
/** Título normalizado (solo la parte principal, sin artículo inicial). */
export function normalizeTitle(title: string): string {
  return stripLeadingArticle(normalizeText(splitTitle(title).main));
}
/** Título normalizado completo, conservando el subtítulo. */
export function normalizeTitleFull(title: string): string {
  return stripLeadingArticle(normalizeText(title));
}
/** «Apellido, Nombre» → «Nombre Apellido», sin acentos ni puntuación. */
export function normalizeAuthorName(name: string): string {
  const clean = String(name ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  let reordered = clean;
  const comma = clean.indexOf(',');
  if (comma > 0) {
    const last = clean.slice(0, comma).trim();
    const rest = clean.slice(comma + 1).trim();
    if (last && rest && !/^(jr|sr|hijo|hija|ii|iii|iv)$/i.test(rest)) reordered = `${rest} ${last}`;
  }
  return normalizeText(reordered);
}
/** Nombre de serie normalizado (sin artículo inicial). */
export function normalizeSeriesName(name: string): string {
  return stripLeadingArticle(normalizeText(name));
}
// Códigos de Open Library que no identifican un idioma: mejor dejarlo vacío que inventar «un».
const UNKNOWN_LANGUAGES = new Set(['und', 'undetermined', 'unknown', 'zxx', 'mul', 'no linguistic content']);

const LANGUAGE_ALIASES: Record<string, string> = {
  eng: 'en',
  english: 'en',
  ingles: 'en',
  inglés: 'en',
  spa: 'es',
  span: 'es',
  spanish: 'es',
  espanol: 'es',
  español: 'es',
  castellano: 'es',
  fre: 'fr',
  fra: 'fr',
  french: 'fr',
  frances: 'fr',
  francés: 'fr',
  ger: 'de',
  deu: 'de',
  german: 'de',
  aleman: 'de',
  alemán: 'de',
  ita: 'it',
  italian: 'it',
  italiano: 'it',
  por: 'pt',
  portuguese: 'pt',
  portugues: 'pt',
  portugués: 'pt',
  rus: 'ru',
  russian: 'ru',
  jpn: 'ja',
  japanese: 'ja',
  japones: 'ja',
  japonés: 'ja',
  chi: 'zh',
  zho: 'zh',
  chinese: 'zh',
  dut: 'nl',
  nld: 'nl',
  pol: 'pl',
  swe: 'sv',
  lat: 'la',
  latin: 'la',
  latín: 'la',
  cat: 'ca',
  catalan: 'ca',
  catalán: 'ca',
  glg: 'gl',
  eus: 'eu',
  baq: 'eu',
  ara: 'ar',
  cze: 'cs',
  ces: 'cs',
  gre: 'el',
  ell: 'el',
  tur: 'tr',
  dan: 'da',
  nor: 'no',
  fin: 'fi',
  hun: 'hu',
  rum: 'ro',
  ron: 'ro',
};
/** Código de idioma de dos letras («spa» → «es», «Inglés» → «en»). */
export function normalizeLanguage(value?: string | null): string | undefined {
  const clean = normalizeText(String(value ?? ''));
  if (!clean) return undefined;
  if (UNKNOWN_LANGUAGES.has(clean)) return undefined;
  const direct = LANGUAGE_ALIASES[clean];
  if (direct) return direct;
  const first = clean.split(' ')[0];
  if (first && LANGUAGE_ALIASES[first]) return LANGUAGE_ALIASES[first];
  if (first.length === 2) return first;
  return first.slice(0, 2);
}
export function languagesMatch(a?: string | null, b?: string | null): boolean {
  const left = normalizeLanguage(a);
  const right = normalizeLanguage(b);
  if (!left || !right) return false;
  return left === right;
}
export function yearFromDate(value?: string | number | null): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  const match = String(value ?? '').match(/(1[5-9]\d{2}|20\d{2}|21\d{2})/);
  return match ? Number(match[1]) : undefined;
}
const PUBLISHER_NOISE =
  /\b(s\.? ?a\.?|s\.?l\.?|u\.?e\.?|inc\.?|ltd\.?|llc|editions?|ediciones|editorial|grupo|publishing|publishers?|books?|libros?)\b/gi;
/** Editorial normalizada: sin formas jurídicas ni palabras genéricas («Ediciones B» → «b»). */
export function normalizePublisher(value?: string | null): string {
  return normalizeText(String(value ?? '').replace(PUBLISHER_NOISE, ' '));
}
// ------------------------------------------------------------------ ISBN ---
/** Deja solo dígitos (y la X final) y valida longitud 10 o 13. */
export function normalizeIsbn(raw: string): string | null {
  const cleaned = String(raw ?? '')
    .toUpperCase()
    .replace(/[^0-9X]/g, '');
  if (/^\d{9}[\dX]$/.test(cleaned)) return cleaned;
  if (/^\d{13}$/.test(cleaned)) return cleaned;
  return null;
}
export function isbn13CheckDigit(first12: string): string {
  let sum = 0;
  for (let index = 0; index < 12; index += 1) sum += Number(first12[index]) * (index % 2 === 0 ? 1 : 3);
  return String((10 - (sum % 10)) % 10);
}
export function isbn10CheckDigit(first9: string): string {
  let sum = 0;
  for (let index = 0; index < 9; index += 1) sum += Number(first9[index]) * (10 - index);
  const mod = (11 - (sum % 11)) % 11;
  return mod === 10 ? 'X' : String(mod);
}
export function isValidIsbn(raw: string): boolean {
  const isbn = normalizeIsbn(raw);
  if (!isbn) return false;
  if (isbn.length === 10) return isbn10CheckDigit(isbn.slice(0, 9)) === isbn[9];
  return isbn13CheckDigit(isbn.slice(0, 12)) === isbn[12];
}
/** ISBN-10 → ISBN-13 (prefijo 978 y dígito de control recalculado). */
export function isbn10To13(isbn10: string): string | null {
  const isbn = normalizeIsbn(isbn10);
  if (!isbn || isbn.length !== 10) return null;
  const body = `978${isbn.slice(0, 9)}`;
  return `${body}${isbn13CheckDigit(body)}`;
}
/** ISBN-13 (solo los que empiezan por 978) → ISBN-10. */
export function isbn13To10(isbn13: string): string | null {
  const isbn = normalizeIsbn(isbn13);
  if (!isbn || isbn.length !== 13 || !isbn.startsWith('978')) return null;
  const body = isbn.slice(3, 12);
  return `${body}${isbn10CheckDigit(body)}`;
}
/** Cualquier ISBN válido → ISBN-13 (los ISBN-13 existentes se devuelven tal cual). */
export function toIsbn13(raw: string): string | null {
  const isbn = normalizeIsbn(raw);
  if (!isbn) return null;
  if (isbn.length === 13) return isbn;
  return isbn10To13(isbn);
}
export function isbnsEqual(a?: string | null, b?: string | null): boolean {
  const left = a ? toIsbn13(a) : null;
  const right = b ? toIsbn13(b) : null;
  return Boolean(left && right && left === right);
}
// ------------------------------------------------------ nombres de archivo ---
export interface ParsedFileName {
  title: string;
  author?: string;
  year?: number;
}
const NOISE_BRACKETS = /\[[^\]]*\]/g;
const NOISE_BRACES = /\{[^}]*\}/g;
const NOISE_PARENS =
  /\((?:z[- ]?lib[^)]*|libgen[^)]*|calibre[^)]*|retail[^)]*|epub[^)]*|pdf[^)]*|mobi[^)]*|azw3?[^)]*|v\d+(?:\.\d+)*|edici[oó]n[^)]*|edition[^)]*|spanish[^)]*|english[^)]*|unabridged[^)]*)\)/gi;
/**
 * Limpia un nombre de archivo tipo «Autor - Título (año).epub» o
 * «Título - Autor [Calibre] (2019).epub» y devuelve título, autor y año.
 */
export function parseFileName(fileName: string): ParsedFileName {
  let name = String(fileName ?? '').trim();
  if (!name) return { title: '' };
  name = name.replace(/\.[a-z0-9]{2,5}$/i, '');
  name = name.replace(NOISE_BRACKETS, ' ').replace(NOISE_BRACES, ' ').replace(NOISE_PARENS, ' ');
  name = name
    .replace(/[_\u00a0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Nombres tipo «cien-anos-de-soledad.epub»: sin guiones separados por espacios, los guiones hacen de espacio.
  if (!/\s[-–—]\s/.test(name)) name = name.replace(/[-–—]+/g, ' ');
  let year: number | undefined;
  const yearMatch = name.match(/[\(\[]?\s*((?:18|19|20)\d{2})\s*[\)\]]?\s*$/);
  if (yearMatch && yearMatch.index !== undefined && yearMatch.index > 0) {
    year = Number(yearMatch[1]);
    name = name.slice(0, yearMatch.index).trim();
  }
  name = name
    .replace(/\s*[-–—]\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .replace(/^[-\s]+|[-\s]+$/g, '')
    .trim();
  const parts = name
    .split(' - ')
    .map((part) => part.trim())
    .filter(Boolean);
  let title = name;
  let author: string | undefined;
  if (parts.length >= 2) {
    const first = parts[0];
    const rest = parts.slice(1).join(' - ');
    const firstWords = first.split(' ').length;
    const last = parts[parts.length - 1];
    const lastWords = last.split(' ').length;
    const firstIsTitle = startsWithArticle(first) || (firstWords > lastWords && lastWords <= 3);
    if (firstIsTitle) {
      title = first;
      author = rest;
    } else {
      author = first;
      title = rest;
    }
  }
  title = title.replace(/^["'«]+|["'»]+$/g, '').trim();
  if (author) author = author.replace(/^["'«]+|["'»]+$/g, '').trim();
  return { title, author: author || undefined, year };
}
