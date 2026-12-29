/**
 * Glosario de traducción (Fase 11).
 *
 * Un glosario es una lista de términos «original → traducción preferida» con
 * una nota opcional. Aquí viven el parseo y la exportación (texto, JSON y CSV)
 * y la comprobación de qué términos del glosario aparecían en el original y el
 * modelo no respetó. Este módulo no toca IndexedDB ni la red: es puro.
 */
import type { GlossaryEntry } from '@/models';

/** Límites razonables para que un glosario importado no rompa la interfaz. */
export const GLOSSARY_LIMITS = {
  maxEntries: 500,
  sourceLength: 120,
  targetLength: 200,
  noteLength: 240,
} as const;

/** Entrada sin identificar (para añadir o importar antes de guardarla). */
export interface GlossaryDraft {
  source: string;
  target: string;
  note?: string;
}

export type GlossaryFormat = 'json' | 'csv' | 'text';

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Normaliza una entrada; devuelve null si le falta el término o la traducción. */
export function normalizeGlossaryDraft(draft: Partial<GlossaryDraft> | null | undefined): GlossaryDraft | null {
  if (!draft) return null;
  const source = clean(String(draft.source ?? '')).slice(0, GLOSSARY_LIMITS.sourceLength);
  const target = clean(String(draft.target ?? '')).slice(0, GLOSSARY_LIMITS.targetLength);
  if (!source || !target) return null;
  const note = clean(String(draft.note ?? '')).slice(0, GLOSSARY_LIMITS.noteLength);
  return note ? { source, target, note } : { source, target };
}

/** Clave para comparar términos sin distinguir mayúsculas ni tildes. */
export function glossaryKey(term: string): string {
  return term
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parsea el glosario en texto: una línea por término, con «=», «->», «→»,
 * «:» o tabulador como separador. Las líneas vacías y las que empiezan por «#»
 * se ignoran. Formato antiguo del campo de preferencias: «lighthouse = faro».
 */
export function parseGlossaryText(text: string): GlossaryDraft[] {
  const drafts: GlossaryDraft[] = [];
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(.*?)\s*(?:=>|->|→|=|\t|:)\s*(.*)$/);
    if (!match) continue;
    const entry = normalizeGlossaryDraft({ source: match[1], target: match[2] });
    if (entry) drafts.push(entry);
  }
  return drafts.slice(0, GLOSSARY_LIMITS.maxEntries);
}

/** Parsea el CSV del glosario: columnas «original, traducción, notas» (con o sin cabecera). */
export function parseGlossaryCsv(text: string): GlossaryDraft[] {
  const rows = parseCsvRows(String(text ?? ''));
  if (rows.length === 0) return [];
  const header = rows[0].map((cell) => glossaryKey(cell));
  const hasHeader = header.some((cell) => ['original', 'source', 'termino', 'term', 'palabra'].includes(cell));
  const start = hasHeader ? 1 : 0;
  let sourceIndex = 0;
  let targetIndex = 1;
  let noteIndex = 2;
  if (hasHeader) {
    const find = (names: string[], fallback: number) => {
      const found = header.findIndex((cell) => names.includes(cell));
      return found >= 0 ? found : fallback;
    };
    sourceIndex = find(['original', 'source', 'termino', 'term', 'palabra'], 0);
    targetIndex = find(['traduccion', 'target', 'translation', 'preferida'], 1);
    noteIndex = find(['notas', 'nota', 'note', 'notes', 'comentario'], 2);
  }
  const drafts: GlossaryDraft[] = [];
  for (let index = start; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row || row.every((cell) => !cell.trim())) continue;
    const entry = normalizeGlossaryDraft({
      source: row[sourceIndex] ?? '',
      target: row[targetIndex] ?? '',
      note: row[noteIndex] ?? '',
    });
    if (entry) drafts.push(entry);
    if (drafts.length >= GLOSSARY_LIMITS.maxEntries) break;
  }
  return drafts;
}

/** Divide un CSV respetando comillas dobles y saltos de línea dentro de comillas. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',' || char === ';') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (char !== '\r') {
      cell += char;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Parsea el JSON del glosario: lista de objetos o mapa { original: traducción }. */
export function parseGlossaryJson(text: string): GlossaryDraft[] {
  let payload: unknown;
  try {
    payload = JSON.parse(String(text ?? ''));
  } catch {
    return [];
  }
  const drafts: GlossaryDraft[] = [];
  const push = (item: unknown) => {
    if (typeof item === 'string') {
      const parsed = parseGlossaryText(item)[0];
      if (parsed) drafts.push(parsed);
      return;
    }
    if (!item || typeof item !== 'object') return;
    const raw = item as Record<string, unknown>;
    const pick = (...keys: string[]): string => {
      for (const key of keys) {
        const value = raw[key];
        if (typeof value === 'string' && value.trim()) return value;
      }
      return '';
    };
    const entry = normalizeGlossaryDraft({
      source: pick('source', 'original', 'termino', 'term', 'palabra'),
      target: pick('target', 'traduccion', 'translation', 'preferida'),
      note: pick('note', 'nota', 'notes', 'notas'),
    });
    if (entry) drafts.push(entry);
  };
  if (Array.isArray(payload)) {
    for (const item of payload) push(item);
  } else if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.entries)) {
      for (const item of record.entries) push(item);
    } else {
      for (const [source, value] of Object.entries(record)) {
        if (typeof value === 'string') {
          const entry = normalizeGlossaryDraft({ source, target: value });
          if (entry) drafts.push(entry);
        } else if (value && typeof value === 'object') {
          push({ source, ...(value as Record<string, unknown>) });
        }
      }
    }
  }
  return drafts.slice(0, GLOSSARY_LIMITS.maxEntries);
}

/** Detecta el formato por la extensión o el contenido y parsea el glosario. */
export function parseGlossaryImport(text: string, format?: GlossaryFormat): GlossaryDraft[] {
  const value = String(text ?? '');
  if (format === 'json') return parseGlossaryJson(value);
  if (format === 'csv') return parseGlossaryCsv(value);
  if (format === 'text') return parseGlossaryText(value);
  const trimmed = value.trim();
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) return parseGlossaryJson(value);
  if (trimmed.includes('\n') && (trimmed.includes(',') || trimmed.includes(';')) && trimmed.includes('"')) {
    return parseGlossaryCsv(value);
  }
  return parseGlossaryText(value);
}

function csvCell(value: string): string {
  const text = String(value ?? '');
  return /[",;\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Exporta el glosario a CSV con cabecera en español. */
export function glossaryToCsv(entries: Array<Pick<GlossaryEntry, 'source' | 'target' | 'note'>>): string {
  const lines = ['original,traduccion,notas'];
  for (const entry of entries) {
    lines.push([entry.source, entry.target, entry.note ?? ''].map(csvCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}

/** Exporta el glosario a JSON legible. */
export function glossaryToJson(entries: Array<Pick<GlossaryEntry, 'source' | 'target' | 'note'>>): string {
  return `${JSON.stringify(
    entries.map((entry) => (entry.note ? { source: entry.source, target: entry.target, note: entry.note } : { source: entry.source, target: entry.target })),
    null,
    2,
  )}\n`;
}

/** Exporta el glosario en texto plano («original = traducción»). */
export function glossaryToText(entries: Array<Pick<GlossaryEntry, 'source' | 'target' | 'note'>>): string {
  return `${entries.map((entry) => `${entry.source} = ${entry.target}${entry.note ? ` # ${entry.note}` : ''}`).join('\n')}\n`;
}

/** Fusiona entradas importadas con las actuales (por término original). */
export function mergeGlossaryDrafts(
  current: GlossaryEntry[],
  incoming: GlossaryDraft[],
  mode: 'merge' | 'replace' = 'merge',
): Array<GlossaryDraft & { existingId?: string }> {
  const byKey = new Map<string, GlossaryEntry>();
  if (mode === 'merge') {
    for (const entry of current) byKey.set(glossaryKey(entry.source), entry);
  }
  for (const draft of incoming) {
    const normalized = normalizeGlossaryDraft(draft);
    if (!normalized) continue;
    const key = glossaryKey(normalized.source);
    const existing = byKey.get(key);
    byKey.set(key, {
      id: existing?.id ?? '',
      createdAt: existing?.createdAt ?? '',
      updatedAt: existing?.updatedAt ?? '',
      ...normalized,
    });
  }
  return Array.from(byKey.values()).map((entry) => ({
    source: entry.source,
    target: entry.target,
    note: entry.note,
    existingId: entry.id || undefined,
  }));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True si el término aparece en el texto como palabra o frase (sin distinguir mayúsculas ni tildes). */
export function textContainsTerm(text: string, term: string): boolean {
  const needle = glossaryKey(term);
  if (!needle) return false;
  const haystack = glossaryKey(text);
  if (needle.includes(' ')) return haystack.includes(needle);
  const pattern = new RegExp(`(^|[^a-z0-9áéíóúüñç])${escapeRegExp(needle)}($|[^a-z0-9áéíóúüñç])`, 'i');
  return pattern.test(haystack);
}

/** Entradas del glosario cuyo término original aparece en el texto (o en su contexto). */
export function relevantGlossaryEntries(entries: GlossaryEntry[], text: string, context = ''): GlossaryEntry[] {
  const haystack = `${text}\n${context}`;
  return entries.filter((entry) => textContainsTerm(haystack, entry.source));
}

/**
 * Comprueba qué términos del glosario aparecían en el original y no se
 * respetaron en la traducción (no aparece la forma preferida). Devuelve los
 * términos originales incumplidos.
 */
export function findMissedGlossaryTerms(entries: GlossaryEntry[], sourceText: string, translatedText: string): string[] {
  const missed: string[] = [];
  for (const entry of entries) {
    if (!textContainsTerm(sourceText, entry.source)) continue;
    if (textContainsTerm(translatedText, entry.target)) continue;
    if (!missed.includes(entry.source)) missed.push(entry.source);
  }
  return missed;
}

/** Líneas del glosario que se envían al modelo en el prompt. */
export function glossaryForPrompt(entries: GlossaryEntry[]): string[] {
  return entries.map((entry) => `- «${entry.source}» → «${entry.target}»${entry.note ? ` (${entry.note})` : ''}`);
}
