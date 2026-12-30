import { describe, expect, it } from 'vitest';
import type { ExtractedBook } from '@/services/translations/book/types';
import { extractQuotePhrases, normalizePhrase, scorePhrase, splitSentences } from './quoteExtractor';
function block(text: string, kind: 'paragraph' | 'heading' | 'quote' | 'list' = 'paragraph') {
  return { kind, sourceText: text, sourcePlain: text, sourceHash: `h-${text.length}` };
}
function bookWith(blocks: Array<ReturnType<typeof block>>, title = 'Capítulo uno'): ExtractedBook {
  return {
    format: 'epub',
    title: 'Libro de prueba',
    language: 'es',
    languageSource: 'metadata',
    chapters: [{ index: 0, title, blocks }],
  };
}
describe('extractor de frases para la portada', () => {
  it('normaliza espacios y quita las comillas de los extremos (la interfaz pone las suyas)', () => {
    expect(normalizePhrase('  «Hola   mundo» \n')).toBe('Hola mundo');
    expect(normalizePhrase('“Hola”')).toBe('Hola');
    expect(normalizePhrase('"Hola"')).toBe('Hola');
    expect(normalizePhrase('Dijo «hola» y se fue.')).toBe('Dijo «hola» y se fue.');
    expect(normalizePhrase('   ')).toBe('');
  });
  it('separa frases por punto, interrogación o exclamación sin romper abreviaturas', () => {
    const sentences = splitSentences('El señor Pérez llegó tarde. ¿Y ahora qué? ¡Vaya día! Fin.');
    expect(sentences).toEqual(['El señor Pérez llegó tarde.', '¿Y ahora qué?', '¡Vaya día!', 'Fin.']);
  });
  it('puntúa mejor una frase reflexiva y larga que un diálogo o una frase corta', () => {
    const reflexiva = 'La vida es el tiempo que pasa mientras buscamos el sentido de las palabras.';
    const dialogo = '—¿Vienes conmigo? —preguntó ella sin mirar el reloj.';
    const corta = 'Hola.';
    expect(scorePhrase(reflexiva)).toBeGreaterThan(0);
    expect(scorePhrase(reflexiva)).toBeGreaterThan(scorePhrase(dialogo));
    expect(scorePhrase(reflexiva)).toBeGreaterThan(scorePhrase(corta));
  });
  it('extrae frases reflexivas de los párrafos y las ordena por puntuación', () => {
    const book = bookWith(
      [
        block('Había una vez un tren que salía siempre a las siete de la estación.'),
        block('La vida es el tiempo que pasa mientras buscamos el sentido de las palabras.'),
        block('—¿Vienes conmigo? —preguntó ella sin mirar el reloj.'),
        block('El silencio de la memoria guarda la verdad que el corazón no sabe decir.'),
        block('Capítulo dos', 'heading'),
      ],
      'Capítulo uno',
    );
    const phrases = extractQuotePhrases(book);
    expect(phrases.length).toBeGreaterThanOrEqual(2);
    expect(phrases[0].text).toBe('La vida es el tiempo que pasa mientras buscamos el sentido de las palabras.');
    expect(phrases[0].chapter).toBe('Capítulo uno');
    const texts = phrases.map((phrase) => phrase.text);
    expect(texts).toContain('El silencio de la memoria guarda la verdad que el corazón no sabe decir.');
    expect(texts.some((text) => text.startsWith('—'))).toBe(false);
    expect(texts.some((text) => text === 'Capítulo dos')).toBe(false);
  });
  it('no repite frases iguales y respeta el máximo pedido', () => {
    const repeated = 'La verdad del corazón es la libertad del alma que recuerda.';
    const book = bookWith([
      block(repeated),
      block(repeated),
      block('El camino de la vida siempre guarda un recuerdo que cambia el destino.'),
      block('La esperanza es la fuerza que vence al miedo en el silencio de la noche.'),
    ]);
    const phrases = extractQuotePhrases(book, 2);
    expect(phrases).toHaveLength(2);
    expect(new Set(phrases.map((phrase) => phrase.text)).size).toBe(2);
  });
  it('devuelve una lista vacía si el libro no tiene bloques de texto', () => {
    expect(extractQuotePhrases(bookWith([]))).toEqual([]);
    expect(extractQuotePhrases({ ...bookWith([]), chapters: [] })).toEqual([]);
  });
  it('es determinista: dos extracciones del mismo libro dan el mismo resultado', () => {
    const book = bookWith([
      block('La vida es el tiempo que pasa mientras buscamos el sentido de las palabras.'),
      block('El silencio de la memoria guarda la verdad que el corazón no sabe decir.'),
    ]);
    expect(extractQuotePhrases(book)).toEqual(extractQuotePhrases(book));
  });
  it('divide un párrafo largo en frases y descarta las que son demasiado cortas', () => {
    const largo =
      'La vida es el tiempo que pasa mientras buscamos el sentido de las palabras. ' +
      'Cada recuerdo es una luz pequeña en el camino del corazón. ' +
      'El silencio guarda la verdad que el corazón no sabe decir todavía. ' +
      'La esperanza es la fuerza que vence al miedo en la noche más oscura. Hola.';
    const phrases = extractQuotePhrases(bookWith([block(largo)]));
    const texts = phrases.map((phrase) => phrase.text);
    expect(texts).toHaveLength(4);
    expect(texts).toContain('La vida es el tiempo que pasa mientras buscamos el sentido de las palabras.');
    expect(texts).toContain('Cada recuerdo es una luz pequeña en el camino del corazón.');
    expect(texts).toContain('El silencio guarda la verdad que el corazón no sabe decir todavía.');
    expect(texts).toContain('La esperanza es la fuerza que vence al miedo en la noche más oscura.');
    expect(texts).not.toContain('Hola.');
  });
});
