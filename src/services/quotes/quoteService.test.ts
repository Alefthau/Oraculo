import { beforeEach, describe, expect, it } from 'vitest';
import type { Book, Quote } from '@/models';
import { makeBook } from '@/test/metadataFixtures';
import { clearAllData } from '@/storage/db';
import { saveQuoteCandidates } from '@/services/library/libraryService';
import {
  chooseQuote,
  phraseKey,
  pickHomeQuote,
  quoteSourceFile,
  readRecentQuoteKeys,
  resetQuoteExtractionFailures,
  savedQuoteChoices,
  type QuoteChoice,
} from './quoteService';
function quote(overrides: Partial<Quote> = {}): Quote {
  return {
    id: 'quote-1',
    bookId: 'book-1',
    profileId: 'default',
    text: 'La vida es el tiempo que pasa mientras buscamos el sentido.',
    source: 'manual',
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}
beforeEach(async () => {
  await clearAllData();
  window.localStorage.clear();
  resetQuoteExtractionFailures();
});
describe('elegir cita para la portada', () => {
  it('sin frases no hay cita', () => {
    expect(chooseQuote([], [], () => 0)).toBeNull();
  });
  it('evita repetir las frases mostradas últimamente si hay alternativas', () => {
    const items: QuoteChoice[] = [
      { key: 'a', text: 'Frase A', bookId: 'book-1', source: 'saved' },
      { key: 'b', text: 'Frase B', bookId: 'book-1', source: 'saved' },
    ];
    // Con 'a' reciente, elige siempre 'b' aunque el azar apunte al principio.
    expect(chooseQuote(items, ['a'], () => 0)?.key).toBe('b');
    expect(chooseQuote(items, ['a'], () => 0.99)?.key).toBe('b');
    // Si todas son recientes, vuelve a usar la lista completa en vez de quedarse sin cita.
    expect(['a', 'b']).toContain(chooseQuote(items, ['a', 'b'], () => 0)?.key);
  });
  it('el índice aleatorio nunca se sale de la lista', () => {
    const items: QuoteChoice[] = [
      { key: 'a', text: 'Frase A', bookId: 'book-1', source: 'saved' },
      { key: 'b', text: 'Frase B', bookId: 'book-1', source: 'saved' },
    ];
    expect(chooseQuote(items, [], () => 0.999999)?.key).toBe('b');
    expect(chooseQuote(items, [], () => -1)?.key).toBe('a');
  });
  it('phraseKey es estable y distinta para textos distintos', () => {
    expect(phraseKey('La vida es el tiempo.')).toBe(phraseKey('La vida es el tiempo.'));
    expect(phraseKey('La vida es el tiempo.')).not.toBe(phraseKey('La muerte es el tiempo.'));
    expect(phraseKey('La vida es el tiempo.')).toMatch(/^[0-9a-z]+$/);
  });
});
describe('citas guardadas y archivos de origen', () => {
  it('solo usa citas guardadas de libros que siguen en la biblioteca', () => {
    const books = [makeBook({ id: 'book-1' })];
    const choices = savedQuoteChoices(
      [quote(), quote({ id: 'quote-2', bookId: 'libro-borrado', text: 'Ya no está.' }), quote({ id: 'quote-3', text: '   ' })],
      books,
    );
    expect(choices).toHaveLength(1);
    expect(choices[0]).toMatchObject({ key: 'saved:quote-1', source: 'saved', bookId: 'book-1' });
  });
  it('reconoce el archivo del que se puede extraer texto', () => {
    expect(quoteSourceFile(makeBook({ format: 'epub', fileRef: 'file-1' }))).toEqual({ fileId: 'file-1', format: 'epub' });
    expect(quoteSourceFile(makeBook({ format: 'pdf', fileRef: 'file-2' }))).toEqual({ fileId: 'file-2', format: 'pdf' });
    expect(
      quoteSourceFile(makeBook({ format: 'txt', fileRef: 'file-3', metadata: { convertedFileRef: 'file-4' } as Book['metadata'] })),
    ).toEqual({ fileId: 'file-4', format: 'epub' });
    expect(quoteSourceFile(makeBook({ format: 'txt', fileRef: 'file-3' }))).toBeNull();
    expect(quoteSourceFile(makeBook({ format: 'epub' }))).toBeNull();
  });
});
describe('cita de la portada', () => {
  it('prefiere una cita guardada y la asocia a su libro', async () => {
    const book = makeBook({ id: 'book-1', title: 'El nombre del viento' });
    const result = await pickHomeQuote({
      books: [book],
      quotes: [quote({ text: 'La vida es el tiempo que pasa mientras buscamos el sentido.' })],
      profileId: 'default',
      random: () => 0,
    });
    expect(result?.book.id).toBe('book-1');
    expect(result?.choice.source).toBe('saved');
    expect(result?.choice.text).toBe('La vida es el tiempo que pasa mientras buscamos el sentido.');
    expect(result?.choice.key).toBe('saved:quote-1');
  });
  it('con varias citas guardadas va alternando y recuerda las mostradas por perfil', async () => {
    const book = makeBook({ id: 'book-1' });
    const quotes = [
      quote({ id: 'quote-1', text: 'La vida es el tiempo que pasa mientras buscamos el sentido.' }),
      quote({ id: 'quote-2', text: 'El silencio de la memoria guarda la verdad del corazón.' }),
    ];
    const first = await pickHomeQuote({ books: [book], quotes, profileId: 'ana', random: () => 0 });
    const second = await pickHomeQuote({ books: [book], quotes, profileId: 'ana', random: () => 0 });
    expect(first?.choice.key).toBe('saved:quote-1');
    expect(second?.choice.key).toBe('saved:quote-2');
    expect(readRecentQuoteKeys('ana')).toEqual(['saved:quote-1', 'saved:quote-2']);
    // Otro perfil no ha visto todavía ninguna: puede salirle la primera.
    const other = await pickHomeQuote({ books: [book], quotes, profileId: 'luis', random: () => 0 });
    expect(other?.choice.key).toBe('saved:quote-1');
  });
  it('si no hay citas guardadas usa las frases extraídas del libro en caché', async () => {
    const book = makeBook({ id: 'book-1', format: 'epub', fileRef: 'file-1' });
    const phrase = 'La verdad del corazón es la libertad del alma que recuerda.';
    await saveQuoteCandidates('book-1', [{ text: phrase, chapter: 'Capítulo uno' }]);
    const result = await pickHomeQuote({ books: [book], quotes: [], profileId: 'default', random: () => 0 });
    expect(result?.choice.source).toBe('extracted');
    expect(result?.choice.text).toBe(phrase);
    expect(result?.choice.chapter).toBe('Capítulo uno');
    expect(result?.choice.key).toBe(`extract:book-1:${phraseKey(phrase)}`);
  });
  it('devuelve null si no hay libros ni citas ni frases', async () => {
    expect(await pickHomeQuote({ books: [], quotes: [], profileId: 'default' })).toBeNull();
    const book = makeBook({ id: 'book-2', format: 'txt', fileRef: 'file-2' });
    expect(await pickHomeQuote({ books: [book], quotes: [], profileId: 'default' })).toBeNull();
  });
});
