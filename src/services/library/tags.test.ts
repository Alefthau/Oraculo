import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllData } from '@/storage/db';
import { booksRepository, tagsRepository } from '@/storage/repositories';
import { makeBook } from '@/test/metadataFixtures';
import { cleanTagName, filterBooksByTag, findTagByName, sortTags, tagKey, tagUsageCounts } from './tags';
import { assignTagToBook, deleteTag, removeTagFromBook, renameTag } from './libraryService';

beforeEach(async () => {
  await clearAllData();
});

describe('normalización de etiquetas', () => {
  it('limpia el nombre visible y pone la primera letra en mayúscula', () => {
    expect(cleanTagName('  favoritos  ')).toBe('Favoritos');
    expect(cleanTagName('clásicos')).toBe('Clásicos');
    expect(cleanTagName('ciencia   ficción')).toBe('Ciencia ficción');
    expect(cleanTagName('   ')).toBe('');
    expect(cleanTagName('x'.repeat(60))).toHaveLength(48);
  });
  it('ignora mayúsculas, acentos y signos al comparar', () => {
    expect(tagKey('Ciencia Ficción')).toBe('ciencia ficcion');
    expect(tagKey('  ciencia   ficción!! ')).toBe('ciencia ficcion');
    expect(tagKey('Ciencia Ficcion')).toBe(tagKey('CIENCIA FICCIÓN'));
    expect(tagKey('  ')).toBe('');
  });

  it('ordena alfabéticamente sin distinguir mayúsculas y cuenta usos', () => {
    const tags = [
      { id: 'a', name: 'Zeta' },
      { id: 'b', name: 'álbum' },
      { id: 'c', name: 'Beta' },
    ];
    expect(sortTags(tags).map((tag) => tag.name)).toEqual(['álbum', 'Beta', 'Zeta']);
    expect(findTagByName(tags, 'ALBUM')?.id).toBe('b');
    const books = [makeBook({ id: 'b1', tagIds: ['a', 'b'] }), makeBook({ id: 'b2', tagIds: ['a'] }), makeBook({ id: 'b3' })];
    expect(tagUsageCounts(books)).toEqual({ a: 2, b: 1 });
    expect(filterBooksByTag(books, 'a').map((book) => book.id)).toEqual(['b1', 'b2']);
    expect(filterBooksByTag(books, null)).toHaveLength(3);
  });
});

describe('etiquetas en la biblioteca', () => {
  it('crear una etiqueta nueva la guarda en el almacén y la asigna al libro', async () => {
    const book = makeBook({ id: 'b1', tagIds: [] });
    await booksRepository.save(book);
    const result = await assignTagToBook(book, '  Ciencia Ficción ');
    expect(result.created).toBe(true);
    expect(result.duplicate).toBe(false);
    expect(result.tag.name).toBe('Ciencia Ficción');
    expect((await tagsRepository.getAll()).map((tag) => tag.name)).toEqual(['Ciencia Ficción']);
    expect((await booksRepository.get('b1'))?.tagIds).toEqual([result.tag.id]);
  });

  it('no duplica etiquetas ni asignaciones aunque cambien mayúsculas o acentos', async () => {
    let book = makeBook({ id: 'b1', tagIds: [] });
    await booksRepository.save(book);
    const first = await assignTagToBook(book, 'Ciencia ficción');
    book = first.book;
    const second = await assignTagToBook(book, 'CIENCIA FICCION');
    expect(second.created).toBe(false);
    expect(second.duplicate).toBe(true);
    expect(second.tag.id).toBe(first.tag.id);
    expect((await tagsRepository.getAll())).toHaveLength(1);
    expect((await booksRepository.get('b1'))?.tagIds).toEqual([first.tag.id]);
  });

  it('reutiliza una etiqueta existente al añadirla a otro libro', async () => {
    const bookA = makeBook({ id: 'a', tagIds: [] });
    const bookB = makeBook({ id: 'b', tagIds: [] });
    await booksRepository.saveMany([bookA, bookB]);
    const created = await assignTagToBook(bookA, 'Historia');
    const reused = await assignTagToBook(bookB, 'historia');
    expect(reused.created).toBe(false);
    expect(reused.tag.id).toBe(created.tag.id);
    expect((await tagsRepository.getAll())).toHaveLength(1);
  });

  it('quitar una etiqueta de un libro no la borra del catálogo', async () => {
    const book = makeBook({ id: 'b1', tagIds: [] });
    await booksRepository.save(book);
    const { book: withTag, tag } = await assignTagToBook(book, 'Novela negra');
    const cleaned = await removeTagFromBook(withTag, tag.id);
    expect(cleaned.tagIds).toEqual([]);
    expect((await booksRepository.get('b1'))?.tagIds).toEqual([]);
    expect(await tagsRepository.get(tag.id)).toBeDefined();
  });

  it('renombrar una etiqueta cambia su nombre y rechaza choques normalizados', async () => {
    const book = makeBook({ id: 'b1', tagIds: [] });
    await booksRepository.save(book);
    const { book: b, tag } = await assignTagToBook(book, 'Historia');
    const { tag: second } = await assignTagToBook(b, 'Poesía');
    const renamed = await renameTag(tag, 'Historia universal');
    expect(renamed.name).toBe('Historia universal');
    await expect(renameTag(second, 'HISTORIA UNIVERSAL')).rejects.toThrow('Ya existe una etiqueta llamada «Historia universal».');
  });

  it('eliminar una etiqueta la quita del catálogo y de todos los libros', async () => {
    const bookA = makeBook({ id: 'a', tagIds: [] });
    const bookB = makeBook({ id: 'b', tagIds: [] });
    await booksRepository.saveMany([bookA, bookB]);
    const { book: a, tag } = await assignTagToBook(bookA, 'Viajes');
    await assignTagToBook(bookB, 'Viajes');
    await deleteTag(tag.id);
    expect(await tagsRepository.getAll()).toHaveLength(0);
    expect((await booksRepository.get('a'))?.tagIds).toEqual([]);
    expect((await booksRepository.get('b'))?.tagIds).toEqual([]);
    expect(a.tagIds).toEqual([tag.id]);
  });

  it('rechaza nombres vacíos o sin letras ni números', async () => {
    const book = makeBook({ id: 'b1', tagIds: [] });
    await expect(assignTagToBook(book, '   ')).rejects.toThrow('La etiqueta necesita un nombre.');
    await expect(assignTagToBook(book, '¿¡!?')).rejects.toThrow('La etiqueta necesita un nombre.');
  });
});
