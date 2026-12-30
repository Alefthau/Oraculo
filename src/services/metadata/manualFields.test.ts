import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllData } from '@/storage/db';
import { authorsRepository, booksRepository, fieldSourcesRepository } from '@/storage/repositories';
import { makeAuthor, makeBook, makeCandidate } from '@/test/metadataFixtures';
import { applyCandidateToBook, MetadataApplyError, saveManualField, toggleFieldLock } from './apply';

const NOW = () => new Date('2026-01-02T10:00:00.000Z');
async function seed(overrides: Parameters<typeof makeBook>[0] = {}) {
  await authorsRepository.save(makeAuthor('author-1', 'Patrick Rothfuss'));
  await booksRepository.save(makeBook(overrides));
}

beforeEach(async () => {
  await clearAllData();
});

describe('categoría aplicada desde un candidato', () => {
  it('aplica la categoría inferida, la bloquea si se pide y deja su fuente', async () => {
    await seed();
    const result = await applyCandidateToBook('book-1', makeCandidate({ category: 'Fantasía' }), { score: 98, now: NOW });
    expect(result.applied).toContain('category');
    expect(result.book.category).toBe('Fantasía');
    const source = await fieldSourcesRepository.get('book-1:category');
    expect(source).toMatchObject({ field: 'category', value: 'Fantasía', source: 'provider', providerId: 'openlibrary' });
  });

  it('no aplica categorías fuera de la lista', async () => {
    await seed();
    const result = await applyCandidateToBook('book-1', makeCandidate({ category: 'Categoría inventada' }), { score: 98, now: NOW });
    expect(result.applied).not.toContain('category');
    expect(result.book.category).toBeUndefined();
  });

  it('respeta el bloqueo del campo categoría', async () => {
    await seed({ lockedFields: ['category'], category: 'Novela' });
    const result = await applyCandidateToBook('book-1', makeCandidate({ category: 'Fantasía' }), { score: 98, now: NOW });
    expect(result.skipped).toContain('category');
    expect(result.book.category).toBe('Novela');
  });
});

describe('editar un campo a mano con bloqueo automático', () => {
  it('guarda la editorial, escribe la fuente «Manual» y bloquea el campo', async () => {
    await seed();
    const { book, fieldSource } = await saveManualField('book-1', 'publisher', '  Edhasa  ');
    expect(book.publisher).toBe('Edhasa');
    expect(book.lockedFields).toEqual(['publisher']);
    expect(book.metadataStatus).toBe('matched');
    expect(fieldSource).toMatchObject({ field: 'publisher', value: 'Edhasa', source: 'manual', confidence: 100 });
    const stored = await booksRepository.get('book-1');
    expect(stored?.publisher).toBe('Edhasa');
    expect(stored?.lockedFields).toContain('publisher');
  });

  it('un campo bloqueado a mano ya no se pisa al aplicar un candidato', async () => {
    await seed();
    await saveManualField('book-1', 'publisher', 'Edhasa');
    const result = await applyCandidateToBook('book-1', makeCandidate({ publisher: 'Debolsillo' }), { score: 98, now: NOW });
    expect(result.skipped).toContain('publisher');
    expect(result.book.publisher).toBe('Edhasa');
    expect(result.book.title).toBe('El nombre del viento');
  });

  it('la categoría se elige de la lista y queda bloqueada; una categoría inventada se rechaza', async () => {
    await seed();
    const { book } = await saveManualField('book-1', 'category', 'Novela negra');
    expect(book.category).toBe('Novela negra');
    expect(book.lockedFields).toContain('category');
    await expect(saveManualField('book-1', 'category', 'Inventada')).rejects.toBeInstanceOf(MetadataApplyError);
    expect((await booksRepository.get('book-1'))?.category).toBe('Novela negra');
  });

  it('autoría: crea o reutiliza autores y guarda sus identificadores', async () => {
    await seed();
    const { book } = await saveManualField('book-1', 'authors', 'Bernard Cornwell, Patrick Rothfuss');
    const authors = await authorsRepository.getAll();
    expect(authors.map((author) => author.name).sort()).toEqual(['Bernard Cornwell', 'Patrick Rothfuss']);
    expect(book.authorIds).toHaveLength(2);
    expect(book.lockedFields).toContain('authors');
  });

  it('páginas, año, idioma e ISBN se validan y normalizan', async () => {
    await seed();
    const pages = await saveManualField('book-1', 'pageCount', '432');
    expect(pages.book.metadata?.pageCount).toBe(432);
    const year = await saveManualField('book-1', 'publicationDate', '2003');
    expect(year.book.publicationDate).toBe('2003');
    expect(year.book.publishYear).toBe(2003);
    const language = await saveManualField('book-1', 'language', 'Español');
    expect(language.book.language).toBe('es');
    const isbn = await saveManualField('book-1', 'isbn', '8435035433');
    expect(isbn.book.isbn).toBe('9788435035439');
    await expect(saveManualField('book-1', 'isbn', '123')).rejects.toBeInstanceOf(MetadataApplyError);
    await expect(saveManualField('book-1', 'pageCount', 'muchas')).rejects.toBeInstanceOf(MetadataApplyError);
  });

  it('vaciar un campo lo limpia y borra su procedencia sin tocar el bloqueo', async () => {
    await seed();
    await saveManualField('book-1', 'subtitle', 'Una historia');
    expect(await fieldSourcesRepository.get('book-1:subtitle')).toBeDefined();
    const { book, fieldSource } = await saveManualField('book-1', 'subtitle', '   ');
    expect(book.subtitle).toBeUndefined();
    expect(book.lockedFields).toContain('subtitle');
    expect(fieldSource).toBeUndefined();
    expect(await fieldSourcesRepository.get('book-1:subtitle')).toBeUndefined();
  });

  it('el título no puede quedarse vacío y la portada no se edita a mano', async () => {
    await seed();
    await expect(saveManualField('book-1', 'title', '')).rejects.toBeInstanceOf(MetadataApplyError);
    await expect(saveManualField('book-1', 'cover', 'x')).rejects.toBeInstanceOf(MetadataApplyError);
    await expect(saveManualField('book-1', 'series', 'x')).rejects.toBeInstanceOf(MetadataApplyError);
  });

  it('el bloqueo manual se puede quitar con toggleFieldLock', async () => {
    await seed();
    await saveManualField('book-1', 'title', 'El nombre del viento (edición revisada)');
    const unlocked = await toggleFieldLock('book-1', 'title', false);
    expect(unlocked?.lockedFields).not.toContain('title');
    expect(unlocked?.title).toBe('El nombre del viento (edición revisada)');
  });
});
