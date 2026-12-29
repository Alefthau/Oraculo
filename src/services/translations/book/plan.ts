/**
 * Planificación de la traducción de un libro (Fase 12).
 *
 * Convierte el libro extraído en bloques persistibles y en «tandas» (chunks)
 * que se envían en una petición cada una. Reglas:
 * - Nunca se corta una frase: los bloques son párrafos, títulos, elementos de
 *   lista, citas o notas completos. Solo si un bloque supera el máximo por
 *   petición se parte por límites de frase (signos de puntuación).
 * - Las tandas no mezclan capítulos, para que el progreso «Capítulo X de N»
 *   sea real.
 * - El tamaño de bloque se cuenta sobre el texto original con marcado; la
 *   tanda se cierra antes de superar `blockSize` (y nunca supera el máximo de
 *   caracteres que acepta el prompt de la Fase 11).
 */
import type { TranslationBlockKind, TranslationJobChapter } from '@/models';
import { MAX_TRANSLATION_CHARS } from '../translationPrompt';
import { hashTranslationSource, normalizeMarkup, stripMarkup } from '../translationFormat';
import type { ExtractedBook } from './types';

/** Margen para el marcado y el prompt: por debajo del máximo de la Fase 11. */
export const MAX_CHARS_PER_REQUEST = Math.min(5000, MAX_TRANSLATION_CHARS - 500);
/** Tiempo medio conservador por petición (segundos) para la estimación. */
export const SECONDS_PER_REQUEST = 7;

/** Bloque ya normalizado, listo para guardarse en la cola. */
export interface PlannedBlock {
  chapterIndex: number;
  chapterTitle: string;
  kind: TranslationBlockKind;
  sourceText: string;
  sourcePlain: string;
  sourceHash: string;
}

/** Tanda de bloques que viaja en una petición (índices sobre la lista plana). */
export interface PlannedChunk {
  index: number;
  chapterIndex: number;
  /** Índices (0-based) de los bloques de esta tanda. */
  blockIndexes: number[];
  characters: number;
}

/** Plan completo: bloques, capítulos y tandas. */
export interface TranslationPlan {
  blocks: PlannedBlock[];
  chunks: PlannedChunk[];
  chapters: TranslationJobChapter[];
  totalChapters: number;
  totalBlocks: number;
  totalChunks: number;
  characters: number;
  estimatedRequests: number;
  estimatedMinutes: number;
  /** true si la estimación supera con holgura el cupo diario gratuito típico. */
  exceedsFreeDay: boolean;
  /** true si la estimación supera el límite por minuto típico. */
  exceedsFreeMinute: boolean;
}

/** Parte un texto largo por frases sin perder contenido (para bloques enormes). */
export function splitTextBySentences(text: string, maxChars: number): string[] {
  const clean = text.trim();
  if (clean.length <= maxChars) return [clean];
  const parts = clean.match(/[^.!?…]+[.!?…]+["»”’')\]]*\s*|[^.!?…]+$/g) ?? [clean];
  const pieces: string[] = [];
  let current = '';
  for (const part of parts) {
    if ((current + part).trim().length > maxChars && current.trim()) {
      pieces.push(current.trim());
      current = part;
    } else {
      current += part;
    }
  }
  if (current.trim()) pieces.push(current.trim());
  // Si una sola frase supera el máximo, se corta por palabras como último recurso.
  const result: string[] = [];
  for (const piece of pieces) {
    if (piece.length <= maxChars) {
      result.push(piece);
      continue;
    }
    let rest = piece;
    while (rest.length > maxChars) {
      let cut = rest.lastIndexOf(' ', maxChars);
      if (cut < maxChars * 0.5) cut = maxChars;
      result.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) result.push(rest);
  }
  return result.filter(Boolean);
}

/** Aplana el libro extraído en bloques planos, partiendo solo lo desmesurado. */
export function flattenExtractedBook(book: ExtractedBook): PlannedBlock[] {
  const blocks: PlannedBlock[] = [];
  for (const chapter of book.chapters) {
    for (const block of chapter.blocks) {
      if (block.sourceText.length > MAX_CHARS_PER_REQUEST) {
        for (const piece of splitTextBySentences(block.sourceText, MAX_CHARS_PER_REQUEST)) {
          const sourceText = normalizeMarkup(piece);
          const sourcePlain = stripMarkup(sourceText);
          if (!sourcePlain) continue;
          blocks.push({
            chapterIndex: chapter.index,
            chapterTitle: chapter.title,
            kind: block.kind,
            sourceText,
            sourcePlain,
            sourceHash: hashTranslationSource(sourceText),
          });
        }
        continue;
      }
      blocks.push({
        chapterIndex: chapter.index,
        chapterTitle: chapter.title,
        kind: block.kind,
        sourceText: block.sourceText,
        sourcePlain: block.sourcePlain,
        sourceHash: block.sourceHash,
      });
    }
  }
  return blocks;
}

/** Agrupa bloques consecutivos del mismo capítulo en tandas sin cortar ninguno. */
export function chunkBlocks(blocks: PlannedBlock[], blockSize: number): PlannedChunk[] {
  const budget = Math.max(400, Math.min(blockSize || 1500, MAX_CHARS_PER_REQUEST));
  const chunks: PlannedChunk[] = [];
  let current: PlannedChunk | null = null;
  blocks.forEach((block, index) => {
    const size = block.sourceText.length + 1;
    if (
      current &&
      (current.chapterIndex !== block.chapterIndex || current.characters + size > budget)
    ) {
      chunks.push(current);
      current = null;
    }
    if (!current) {
      current = { index: chunks.length, chapterIndex: block.chapterIndex, blockIndexes: [], characters: 0 };
    }
    current.blockIndexes.push(index);
    current.characters += size;
  });
  if (current) chunks.push(current);
  return chunks.map((chunk, index) => ({ ...chunk, index }));
}

/** Construye el plan completo (bloques, tandas, capítulos y estimación). */
export function buildTranslationPlan(book: ExtractedBook, blockSize: number): TranslationPlan {
  const flat = flattenExtractedBook(book);
  // Los capítulos sin bloques (portada, imágenes…) no se traducen ni cuentan;
  // se renumeran para que «Capítulo X de N» sea siempre correlativo.
  const chapters: TranslationJobChapter[] = [];
  const remap = new Map<number, number>();
  for (const chapter of book.chapters) {
    const blockCount = flat.filter((block) => block.chapterIndex === chapter.index).length;
    if (blockCount === 0) continue;
    remap.set(chapter.index, chapters.length);
    chapters.push({ index: chapters.length, title: chapter.title, href: chapter.href, blockCount });
  }
  const blocks: PlannedBlock[] = flat.map((block) => ({
    ...block,
    chapterIndex: remap.get(block.chapterIndex) ?? 0,
  }));
  const chunks = chunkBlocks(blocks, blockSize);
  const characters = blocks.reduce((sum, block) => sum + block.sourcePlain.length, 0);
  const estimatedRequests = chunks.length;
  const estimatedMinutes = Math.max(1, Math.round((estimatedRequests * SECONDS_PER_REQUEST) / 60));
  return {
    blocks,
    chunks,
    chapters,
    totalChapters: chapters.length,
    totalBlocks: blocks.length,
    totalChunks: chunks.length,
    characters,
    estimatedRequests,
    estimatedMinutes,
    exceedsFreeDay: estimatedRequests > 50,
    exceedsFreeMinute: estimatedRequests > 20,
  };
}
