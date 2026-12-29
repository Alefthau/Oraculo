/**
 * Análisis de texto plano (TXT): título, autor, párrafos y capítulos.
 *
 * No existe un estándar para los capítulos en un TXT, así que se aplican
 * heurísticas prudentes: líneas que empiezan por «Capítulo», «Chapter»,
 * «Parte», «Libro»…, numerales romanos sueltos o títulos en mayúsculas
 * aislados entre líneas en blanco. Si no se reconocen al menos dos capítulos,
 * el texto se reparte en partes de longitud razonable cortando siempre entre
 * párrafos, para que el lector y el índice sigan siendo manejables.
 */
import { escapeHtmlText } from '@/services/translations/translationFormat';
import { titleFromFileName } from './epubImporter';
import type { ParsedChapter, ParsedDocument } from './parsedDocument';

export interface PlainTextChapter {
  title: string;
  paragraphs: string[];
}

export interface PlainTextResult {
  title?: string;
  author?: string;
  chapters: PlainTextChapter[];
  wordCount: number;
}

/** Longitud máxima aproximada de cada parte cuando no hay capítulos reconocibles. */
export const MAX_PART_CHARS = 40_000;

const HEADING_KEYWORD_RE =
  /^(cap[ií]tulo|cap[ií]tul|chapter|parte|part|libro|book|secci[oó]n|section|ep[ií]logo|pr[oó]logo|pr[oó]leg|introducci[oó]n|prefacio|ap[eé]ndice|conclusi[oó]n)\b[\s.:–—-]*(.*)$/i;

const ORDINAL_WORD_RE = /^(uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|primero|primer|segundo|tercero|tercer|cuarto|quinto|sexto|s[eé]ptimo|octavo|noveno|d[eé]cimo|first|second|third|fourth|fifth|one|two|three|four|five)\b/i;

const ROMAN_RE = /^[IVXLCDM]{1,7}\.?$/;

const TITLE_META_RE = /^(?:t[ií]tulo|title)\s*[:：]\s*(.+)$/i;
const AUTHOR_META_RE = /^(?:autor(?:a|es)?|author)\s*[:：]\s*(.+)$/i;
const BYLINE_RE = /^by\s+(.+)$/i;

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function cleanHeadingTitle(value: string): string {
  return collapse(value).replace(/[.:]\s*$/, '');
}

/** ¿La línea parece un título de capítulo o de parte? */
export function isChapterHeading(line: string): boolean {
  const trimmed = collapse(line);
  if (!trimmed || trimmed.length > 90) return false;
  if (ROMAN_RE.test(trimmed)) return true;

  const keyword = trimmed.match(HEADING_KEYWORD_RE);
  if (keyword) {
    const rest = (keyword[2] ?? '').trim();
    if (!rest) return true;
    if (/^[0-9]+\b/.test(rest)) return true;
    if (/^[IVXLCDM]{1,7}\b/.test(rest)) return true;
    if (ORDINAL_WORD_RE.test(rest)) return true;
    if (/^[A-ZÁÉÍÓÚÜÑ][A-ZÁÉÍÓÚÜÑ\s'’-]{1,}$/.test(rest)) return true;
    return false;
  }

  // Título en mayúsculas: al menos tres letras, sin minúsculas y sin punto final.
  const letters = trimmed.replace(/[^A-Za-zÁÉÍÓÚÜÑa-záéíóúüñ]/g, '');
  if (letters.length < 3) return false;
  if (trimmed !== trimmed.toUpperCase()) return false;
  if (letters !== letters.toUpperCase()) return false;
  if (/[.!?]$/.test(trimmed)) return false;
  if (/^[0-9\s.,;:-]+$/.test(trimmed)) return false;
  return true;
}

/** ¿La línea puede ser el título del libro cuando no hay metadatos explícitos? */
function looksLikeBookTitle(line: string): boolean {
  const trimmed = collapse(line);
  if (!trimmed || trimmed.length > 90) return false;
  if (/[.,;:!?]$/.test(trimmed)) return false;
  if (/^["'«“(\-–—•*]/.test(trimmed)) return false;
  if (isChapterHeading(trimmed)) return false;
  return true;
}

/** Agrupa líneas en párrafos separados por líneas en blanco. */
export function splitParagraphs(lines: string[]): string[] {
  const paragraphs: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length > 0) {
      const text = collapse(current.join(' '));
      if (text) paragraphs.push(text);
      current = [];
    }
  };
  for (const line of lines) {
    if (!line.trim()) flush();
    else current.push(line.trim());
  }
  flush();
  return paragraphs;
}

function countWords(lines: string[]): number {
  let count = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed) count += trimmed.split(/\s+/).length;
  }
  return count;
}

/** Reparte párrafos en partes que no superen `maxChars`, sin cortar párrafos. */
function chunkParagraphs(paragraphs: string[], maxChars: number): string[][] {
  const parts: string[][] = [];
  let current: string[] = [];
  let size = 0;
  for (const paragraph of paragraphs) {
    if (current.length > 0 && size + paragraph.length > maxChars) {
      parts.push(current);
      current = [];
      size = 0;
    }
    current.push(paragraph);
    size += paragraph.length + 2;
  }
  if (current.length > 0) parts.push(current);
  return parts;
}

/**
 * Analiza un texto plano y devuelve los capítulos (o partes) listos para
 * convertirlos en un EPUB interno.
 */
export function parsePlainText(rawText: string, fileName: string): PlainTextResult {
  const lines = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const work = [...lines];

  // 1. Metadatos explícitos en las primeras líneas («Título:», «Autor:», «by …»).
  let title: string | undefined;
  let author: string | undefined;
  let cursor = 0;
  let scannedNonEmpty = 0;
  while (cursor < work.length && scannedNonEmpty < 6) {
    const line = work[cursor].trim();
    if (!line) {
      cursor += 1;
      continue;
    }
    scannedNonEmpty += 1;
    const titleMatch = !title ? line.match(TITLE_META_RE) : null;
    if (titleMatch) {
      title = collapse(titleMatch[1]).slice(0, 300) || undefined;
      work[cursor] = '';
      cursor += 1;
      continue;
    }
    const authorMatch = !author ? line.match(AUTHOR_META_RE) ?? line.match(BYLINE_RE) : null;
    if (authorMatch) {
      author = collapse(authorMatch[1]).slice(0, 200) || undefined;
      work[cursor] = '';
      cursor += 1;
      continue;
    }
    break;
  }

  // 2. Título implícito: primera línea suelta que parece un título.
  if (!title) {
    const firstIndex = work.findIndex((line) => line.trim().length > 0);
    if (firstIndex >= 0 && firstIndex <= cursor + 1) {
      const candidate = work[firstIndex].trim();
      const nextIsBlank = firstIndex + 1 >= work.length || !work[firstIndex + 1].trim();
      if (nextIsBlank && looksLikeBookTitle(candidate)) {
        title = collapse(candidate).slice(0, 300);
        work[firstIndex] = '';
      }
    }
  }

  // 3. Buscar encabezados de capítulo.
  const headingIndexes: number[] = [];
  for (let index = 0; index < work.length; index += 1) {
    const line = work[index];
    if (!line.trim()) continue;
    if (!isChapterHeading(line)) continue;
    const previousBlank = index === 0 || !work[index - 1].trim();
    if (!previousBlank) continue;
    const trimmed = collapse(line);
    // Un título en mayúsculas o un romano suelto solo cuentan si van aislados.
    const keyword = HEADING_KEYWORD_RE.test(trimmed);
    const nextBlank = index + 1 >= work.length || !work[index + 1].trim();
    if (!keyword && !nextBlank) continue;
    headingIndexes.push(index);
  }

  const wordCount = countWords(work);
  const chapters: PlainTextChapter[] = [];

  if (headingIndexes.length > 0) {
    const firstHeading = headingIndexes[0];
    const preamble = splitParagraphs(work.slice(0, firstHeading));
    if (preamble.length > 0) chapters.push({ title: 'Inicio', paragraphs: preamble });
    headingIndexes.forEach((start, position) => {
      const end = position + 1 < headingIndexes.length ? headingIndexes[position + 1] : work.length;
      const headingTitle = cleanHeadingTitle(work[start]) || `Capítulo ${position + 1}`;
      const paragraphs = splitParagraphs(work.slice(start + 1, end));
      chapters.push({ title: headingTitle, paragraphs });
    });
  } else {
    const paragraphs = splitParagraphs(work);
    const parts = chunkParagraphs(paragraphs, MAX_PART_CHARS);
    if (parts.length <= 1) {
      if (paragraphs.length > 0) chapters.push({ title: title || 'Texto completo', paragraphs });
    } else {
      parts.forEach((part, index) => chapters.push({ title: `Parte ${index + 1}`, paragraphs: part }));
    }
  }

  // Si un capítulo reconocido se quedó sin texto (encabezados repetidos), se conserva
  // solo si es el único; así el índice no muestra entradas vacías.
  const nonEmpty = chapters.filter((chapter) => chapter.paragraphs.length > 0);
  const finalChapters = nonEmpty.length > 0 ? nonEmpty : chapters.slice(0, 1);

  return {
    title: title || titleFromFileName(fileName),
    author,
    chapters: finalChapters,
    wordCount,
  };
}

/** Convierte el resultado del análisis en el documento común para el EPUB interno. */
export function plainTextToDocument(result: PlainTextResult, fileName: string): ParsedDocument {
  const chapters: ParsedChapter[] = result.chapters.map((chapter) => ({
    title: chapter.title,
    html: chapter.paragraphs.map((paragraph) => `<p>${escapeHtmlText(paragraph)}</p>`).join('\n'),
  }));
  return {
    title: result.title || titleFromFileName(fileName),
    authors: result.author ? [result.author] : [],
    chapters,
    wordCount: result.wordCount,
  };
}
