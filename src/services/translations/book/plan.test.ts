import { describe, expect, it } from 'vitest';
import { hashTranslationSource, normalizeMarkup, stripMarkup } from '../translationFormat';
import { MAX_CHARS_PER_REQUEST, buildTranslationPlan, chunkBlocks, splitTextBySentences } from './plan';
import type { ExtractedBook } from './types';

function block(text: string) {
  const sourceText = normalizeMarkup(text);
  return { kind: 'paragraph' as const, sourceText, sourcePlain: stripMarkup(sourceText), sourceHash: hashTranslationSource(sourceText) };
}

function bookWith(chapters: Array<{ title: string; paragraphs: string[] }>): ExtractedBook {
  return {
    format: 'epub',
    title: 'Prueba',
    language: 'es',
    languageSource: 'metadata',
    chapters: chapters.map((chapter, index) => ({
      index,
      title: chapter.title,
      href: `cap${index + 1}.xhtml`,
      blocks: chapter.paragraphs.map(block),
    })),
  };
}

describe('splitTextBySentences', () => {
  it('no corta si cabe en el máximo', () => {
    expect(splitTextBySentences('Una frase corta. Otra más.', 100)).toEqual(['Una frase corta. Otra más.']);
  });

  it('parte por frases completas sin perder texto', () => {
    const text = 'Primera frase larga del libro. Segunda frase que también ocupa su espacio. Tercera frase final.';
    const parts = splitTextBySentences(text, 45);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(45);
    expect(parts.every((part) => /[.!?]$/.test(part))).toBe(true);
    expect(parts.join(' ')).toBe(text);
  });

  it('corta por palabras como último recurso si una frase es desmesurada', () => {
    const text = `${'palabra '.repeat(40)}fin.`;
    const parts = splitTextBySentences(text, 50);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(50);
  });
});

describe('chunkBlocks', () => {
  it('no mezcla capítulos y respeta el tamaño de bloque', () => {
    const plan = buildTranslationPlan(
      bookWith([
        { title: 'Uno', paragraphs: ['A'.repeat(300), 'B'.repeat(300), 'C'.repeat(300)] },
        { title: 'Dos', paragraphs: ['D'.repeat(300), 'E'.repeat(300)] },
      ]),
      1000,
    );
    expect(plan.chunks.length).toBe(2);
    expect(plan.chunks[0].chapterIndex).toBe(0);
    expect(plan.chunks[1].chapterIndex).toBe(1);
    expect(plan.chunks[0].blockIndexes).toEqual([0, 1, 2]);
    expect(plan.chunks[1].blockIndexes).toEqual([3, 4]);
    // Con un tamaño menor, el tercer bloque abre una tanda propia sin salir del capítulo.
    const smaller = chunkBlocks(plan.blocks, 800);
    expect(smaller.map((chunk) => chunk.blockIndexes)).toEqual([[0, 1], [2], [3, 4]]);
  });

  it('nunca supera el máximo por petición aunque el tamaño pedido sea enorme', () => {
    const plan = buildTranslationPlan(
      bookWith([{ title: 'Uno', paragraphs: ['x'.repeat(3000), 'y'.repeat(3000)] }]),
      99999,
    );
    expect(plan.chunks.length).toBe(2);
    for (const chunk of plan.chunks) expect(chunk.characters).toBeLessThanOrEqual(MAX_CHARS_PER_REQUEST + 1);
  });
});

describe('buildTranslationPlan', () => {
  it('cuenta bloques y caracteres y renumera capítulos sin bloques', () => {
    const book = bookWith([
      { title: 'Portadilla', paragraphs: [] },
      { title: 'Uno', paragraphs: ['Hola mundo.'] },
      { title: 'Imágenes', paragraphs: [] },
      { title: 'Dos', paragraphs: ['Otra cosa.'] },
    ]);
    const plan = buildTranslationPlan(book, 1500);
    expect(plan.totalChapters).toBe(2);
    expect(plan.totalBlocks).toBe(2);
    expect(plan.chapters.map((chapter) => chapter.index)).toEqual([0, 1]);
    expect(plan.chapters.map((chapter) => chapter.title)).toEqual(['Uno', 'Dos']);
    expect(plan.blocks.map((b) => b.chapterIndex)).toEqual([0, 1]);
    expect(plan.blocks[0].sourceHash).toBe(hashTranslationSource('Hola mundo.'));
    expect(plan.characters).toBe('Hola mundo.'.length + 'Otra cosa.'.length);
    expect(plan.estimatedRequests).toBe(2);
    expect(plan.estimatedMinutes).toBe(1);
  });

  it('avisa cuando la estimación supera los límites gratuitos típicos', () => {
    const paragraphs = Array.from({ length: 500 }, (_, index) => `Párrafo ${index} con texto suficiente para contar.`);
    const plan = buildTranslationPlan(bookWith([{ title: 'Largo', paragraphs }]), 400);
    expect(plan.estimatedRequests).toBeGreaterThan(50);
    expect(plan.exceedsFreeDay).toBe(true);
    expect(plan.exceedsFreeMinute).toBe(true);
    const small = buildTranslationPlan(bookWith([{ title: 'Corto', paragraphs: ['Uno.', 'Dos.'] }]), 1500);
    expect(small.exceedsFreeDay).toBe(false);
    expect(small.exceedsFreeMinute).toBe(false);
  });

  it('parte en varias unidades un bloque desmesurado para que quepa en una petición', () => {
    const huge = `${'Frase de relleno con palabras. '.repeat(260)}`; // > 5000 caracteres
    expect(huge.length).toBeGreaterThan(MAX_CHARS_PER_REQUEST);
    const plan = buildTranslationPlan(bookWith([{ title: 'Enorme', paragraphs: [huge] }]), 1500);
    expect(plan.totalBlocks).toBeGreaterThan(1);
    for (const block of plan.blocks) {
      expect(block.sourceText.length).toBeLessThanOrEqual(MAX_CHARS_PER_REQUEST);
      expect(block.chapterIndex).toBe(0);
    }
    expect(plan.chapters[0].blockCount).toBe(plan.totalBlocks);
  });

  it('chunkBlocks mantiene índices correlativos', () => {
    const plan = buildTranslationPlan(bookWith([{ title: 'Uno', paragraphs: ['a'.repeat(500), 'b'.repeat(500), 'c'.repeat(500)] }]), 600);
    expect(plan.chunks.map((chunk) => chunk.index)).toEqual(plan.chunks.map((_, index) => index));
  });
});
