/**
 * Series: detección por patrones del título, posición real (0, 0,5, 1, 2…),
 * canonización por nombre normalizado + autoría principal y etiquetas
 * derivadas («Trilogía» solo si la serie está terminada; si no, «2 de 3
 * publicados» o «Libro 2»). Los omnicompilatorios quedan con posición nula.
 */
import type { Series, SeriesKind, WorkSeries } from '@/models';
import { normalizeAuthorName, normalizeSeriesName } from './normalize';
export const ROMAN_NUMERALS: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
  IX: 9,
  X: 10,
  XI: 11,
  XII: 12,
  XIII: 13,
  XIV: 14,
  XV: 15,
  XVI: 16,
  XVII: 17,
  XVIII: 18,
  XIX: 19,
  XX: 20,
};
/** Números romanos de I a XX (sin distinguir mayúsculas). */
export function parseRomanNumeral(token: string): number | null {
  const clean = String(token ?? '')
    .trim()
    .toUpperCase();
  if (!clean) return null;
  return ROMAN_NUMERALS[clean] ?? null;
}
const OMNIBUS_PATTERN = /(?:[óo]mnibus|edici[oó]n\s+completa|edici[oó]n\s+integral|integral|recopilatorio|colecci[oó]n\s+completa|vol[uú]menes\s+\d+\s*[-–a]\s*\d+)/i;
export function isOmnibusTitle(title: string): boolean {
  return OMNIBUS_PATTERN.test(String(title ?? ''));
}
export function formatPosition(position: number): string {
  return Number.isInteger(position) ? String(position) : String(position).replace('.', ',');
}
function toNumber(token: string): number | null {
  const clean = token.trim();
  if (/^\d+[.,]\d+$/.test(clean)) return Number(clean.replace(',', '.'));
  if (/^\d+$/.test(clean)) return Number(clean);
  return parseRomanNumeral(clean);
}
/** Limpia separadores y coletillas del nombre de una serie. */
export function cleanSeriesName(raw: string): string {
  let name = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,:;–—-]+|[\s,:;–—-]+$/g, '')
    .trim();
  name = name.replace(/\s*#\s*\d+(?:[.,]\d+)?\s*$/g, '').trim();
  name = name.replace(/\s*\(\s*\)\s*$/g, '').trim();
  return name.replace(/^[\s,:;–—-]+|[\s,:;–—-]+$/g, '').trim();
}
interface PositionText {
  name: string;
  position: number | null;
  total?: number;
}
/** «Serie #2», «Serie, libro 2», «Serie (2 de 3)», «Serie, 2»… */
export function parsePositionText(text: string): PositionText | null {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  const hash = clean.match(/^(.*?)\s*#\s*(\d+(?:[.,]\d+)?)\s*$/);
  if (hash) {
    const name = cleanSeriesName(hash[1]);
    const position = toNumber(hash[2]);
    if (name.length >= 2 && position != null) return { name, position };
  }
  const keyword = clean.match(
    /^(.*?)[\s,:–—-]+(?:libro|tomo|volumen|vol\.?|book|volume|parte|part)\s+(\d+(?:[.,]\d+)?|[IVX]{1,4})\s*(?:de\s+(\d+))?\s*$/i,
  );
  if (keyword) {
    const name = cleanSeriesName(keyword[1]);
    const position = toNumber(keyword[2]);
    if (name.length >= 2 && position != null) {
      return { name, position, total: keyword[3] ? Number(keyword[3]) : undefined };
    }
  }
  const of = clean.match(/^(.*?)[\s,:–—(]+\s*(\d+(?:[.,]\d+)?)\s*(?:de|\/)\s*(\d+)\s*\)?\s*$/);
  if (of) {
    const name = cleanSeriesName(of[1]);
    const position = toNumber(of[2]);
    const total = Number(of[3]);
    if (name.length >= 2 && position != null && Number.isFinite(total) && total > 0) return { name, position, total };
  }
  const comma = clean.match(/^(.*?),\s*(?:libro|tomo|vol\.?)?\s*(\d+(?:[.,]\d+)?)\s*$/);
  if (comma) {
    const name = cleanSeriesName(comma[1]);
    const position = toNumber(comma[2]);
    if (name.length >= 2 && position != null && position >= 0 && position <= 100) return { name, position };
  }
  return null;
}
/** Texto que es solo una posición: «#2», «libro 2», «2 de 3», «II». */
export function parsePositionOnly(text: string): { position: number; total?: number } | null {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  const bare = clean.match(/^#?\s*(\d+(?:[.,]\d+)?)$/);
  if (bare) {
    const position = toNumber(bare[1]);
    if (position != null && position <= 100) return { position };
  }
  const keyword = clean.match(/^(?:libro|tomo|volumen|vol\.?|book|volume|parte|part)\s+(\d+(?:[.,]\d+)?|[IVX]{1,4})$/i);
  if (keyword) {
    const position = toNumber(keyword[1]);
    if (position != null) return { position };
  }
  const of = clean.match(/^(\d+(?:[.,]\d+)?)\s*(?:de|\/)\s*(\d+)$/);
  if (of) {
    const position = toNumber(of[1]);
    const total = Number(of[2]);
    if (position != null && Number.isFinite(total) && total > 0) return { position, total };
  }
  const roman = parseRomanNumeral(clean);
  if (roman != null) return { position: roman };
  return null;
}
export interface DetectedSeries {
  name: string;
  position: number | null;
  total?: number;
  isOmnibus: boolean;
  confidence: number;
  source: 'pattern';
}
function detected(name: string, position: number | null, total: number | undefined, isOmnibus: boolean): DetectedSeries | null {
  const clean = cleanSeriesName(name);
  if (clean.length < 2) return null;
  return {
    name: clean,
    position,
    total: total && total > 0 ? total : undefined,
    isOmnibus,
    confidence: isOmnibus ? 0.5 : total ? 0.7 : 0.6,
    source: 'pattern',
  };
}
/**
 * Detecta serie y posición en un título:
 * «Saga X (libro 2)», «Saga X #2», «Saga X, 2», «Saga X (2 de 3)»,
 * «Saga X (Crónica #1)», «Saga X: Ómnibus»…
 */
export function detectSeriesFromTitle(rawTitle: string): DetectedSeries | null {
  const title = String(rawTitle ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!title) return null;
  if (isOmnibusTitle(title)) {
    const name = cleanSeriesName(title.replace(OMNIBUS_PATTERN, ' ').replace(/[\(\[]\s*[\)\]]/g, ' '));
    return detected(name || title, null, undefined, true);
  }
  // Paréntesis final: «(Serie #2)», «(libro 2)», «(2 de 3)»…
  const paren = title.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (paren) {
    const outer = cleanSeriesName(paren[1]);
    const inner = paren[2].trim();
    const only = parsePositionOnly(inner);
    if (only) {
      const result = detected(outer, only.position, only.total, false);
      if (result) return result;
    }
    const hash = inner.match(/^(.*?)\s*#\s*(\d+(?:[.,]\d+)?)\s*$/);
    if (hash) {
      const position = toNumber(hash[2]);
      const result = detected(hash[1], position, undefined, false);
      if (result) return result;
    }
    const inside = parsePositionText(inner);
    if (inside) {
      const result = detected(inside.name, inside.position, inside.total, false);
      if (result) return result;
    }
  }
  const parsed = parsePositionText(title);
  if (parsed) return detected(parsed.name, parsed.position, parsed.total, false);
  return null;
}
/**
 * Serie que viene del proveedor: «Harry Potter #1», «The Kingkiller
 * Chronicle, 1», «Saga X; 2». Devuelve nombre y posición si se reconocen.
 */
export function parseProviderSeries(raw: string | undefined | null): { name: string; position: number | null } | null {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  if (isOmnibusTitle(text)) return { name: cleanSeriesName(text.replace(OMNIBUS_PATTERN, ' ')), position: null };
  // «Sharpe's Adventures (8)», «Saga X (#2)», «Saga X (libro 2)»: posición entre paréntesis al final.
  const paren = text.match(
    /^(.*?)\s*\(\s*(?:#|n[ºo°]\.?\s*|núm\.?\s*|num\.?\s*|book\s+|libro\s+|vol\.?\s*|volume\s+)?(\d+(?:[.,]\d+)?)\s*\)\s*$/i,
  );
  if (paren) {
    const name = cleanSeriesName(paren[1]);
    const position = toNumber(paren[2]);
    if (name.length >= 2 && position != null && position > 0 && position <= 200) return { name, position };
  }
  const parsed = parsePositionText(text);
  if (parsed) {
    const name = cleanSeriesName(parsed.name);
    if (isPlausibleSeriesName(name)) return { name, position: parsed.position };
  }
  const name = cleanSeriesName(text);
  return isPlausibleSeriesName(name) ? { name, position: null } : null;
}
/**
 * Descarta nombres que claramente no son una serie sino una colección
 * editorial numerada o un resto («TEA Due -- 972», «Serie 12»).
 */
export function isPlausibleSeriesName(name: string): boolean {
  const clean = String(name ?? '').trim();
  if (clean.length < 2) return false;
  if (/--|—|–/.test(clean) && /\d/.test(clean)) return false;
  if (/\s\d+\s*$/.test(clean)) return false;
  if (!/[a-zA-ZÀ-ÿ]/.test(clean)) return false;
  return true;
}
export interface SeriesLabelInput {
  position: number | null;
  total?: number;
  isComplete?: boolean;
  isOmnibus?: boolean;
}
/**
 * Etiqueta legible de una serie. Solo se usa «Bilogía», «Trilogía»,
 * «Tetralogía» o «Saga» cuando la serie está terminada y se conoce el total.
 */
export function deriveSeriesLabel(input: SeriesLabelInput): string {
  const { position, total, isComplete, isOmnibus } = input;
  if (isOmnibus) return 'Ómnibus';
  if (total === 1) return 'Libro único';
  const pos = position != null && Number.isFinite(position) ? position : null;
  if (isComplete && total && total >= 2) {
    if (total === 2) return 'Bilogía';
    if (total === 3) return 'Trilogía';
    if (total === 4) return 'Tetralogía';
    return 'Saga';
  }
  if (total && total >= 2) {
    return pos != null ? `${formatPosition(pos)} de ${total} publicados` : `${total} publicados`;
  }
  if (pos != null) {
    if (pos === 0 || pos === 0.5) return 'Precuela';
    return `Libro ${formatPosition(pos)}`;
  }
  return 'Serie';
}
/** Clave de canonización: nombre normalizado + autoría principal normalizada. */
export function seriesCanonicalKey(name: string, authorName?: string): string {
  return `${normalizeSeriesName(name)}::${normalizeAuthorName(authorName ?? '')}`;
}
/**
 * Busca una serie existente que equivalga a `name` (mismo nombre normalizado
 * o alias) y, si se conoce, misma autoría principal. Así se fusionan alias
 * como «Saga Harry Potter» y «Harry Potter».
 */
export function pickSeriesMatch(existing: Series[], name: string, authorName?: string): Series | undefined {
  const normalized = normalizeSeriesName(name);
  if (!normalized) return undefined;
  const author = normalizeAuthorName(authorName ?? '');
  const candidates = existing.filter((series) => {
    const names = [series.normalizedName, ...(series.aliases ?? []).map((alias) => normalizeSeriesName(alias))];
    return names.includes(normalized);
  });
  if (candidates.length === 0) return undefined;
  if (author) {
    const sameAuthor = candidates.find((series) => normalizeAuthorName(series.authorName ?? '') === author);
    if (sameAuthor) return sameAuthor;
    const free = candidates.find((series) => !series.authorName);
    if (free) return free;
  }
  return candidates.find((series) => !series.authorName) ?? candidates[0];
}
export function isSeriesKind(value: string): value is SeriesKind {
  return value === 'series' || value === 'omnibus';
}
/** Texto de la insignia de serie: «Harry Potter · Trilogía» o «Libro 2 de 3». */
export function seriesBadgeText(series: Pick<Series, 'name'> | undefined, link: Pick<WorkSeries, 'position' | 'totalBooks' | 'isComplete' | 'kind'>): string {
  const label = deriveSeriesLabel({
    position: link.position,
    total: link.totalBooks,
    isComplete: link.isComplete,
    isOmnibus: link.kind === 'omnibus',
  });
  if (!series || label === 'Libro único' || label === 'Precuela' || label === 'Ómnibus') return label;
  return `${series.name} · ${label}`;
}
