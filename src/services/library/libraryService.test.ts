import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllData } from '@/storage/db';
import {
  annotationsRepository,
  booksRepository,
  collectionsRepository,
  progressRepository,
  loadLibrarySnapshot,
  quotesRepository,
  ratingsRepository,
  sourcesRepository,
} from '@/storage/repositories';
import { getActiveProfileId, resetActiveProfile, setActiveProfileId } from '@/profiles/activeProfile';
import {
  clearEverything,
  cleanQuoteText,
  createAnnotation,
  createQuote,
  deleteQuote,
  loadDemoLibrary,
  LOCAL_SOURCE_ID,
  removeBook,
  removeDemoLibrary,
  saveReadingProgress,
  setBookRating,
  setReadingStatus,
  toggleFavorite,
  updateAnnotation,
  updateQuote,
} from './libraryService';

beforeEach(async () => {
  await clearAllData();
  resetActiveProfile();
});

describe('servicio de biblioteca', () => {
  it('crea la fuente local y carga la demostración completa', async () => {
    const snapshot = await loadDemoLibrary(new Date('2026-06-01T12:00:00.000Z'));
    expect(snapshot.books).toHaveLength(12);
    expect(snapshot.authors).toHaveLength(12);
    expect(snapshot.collections).toHaveLength(3);
    expect(snapshot.sources.map((s) => s.id)).toContain(LOCAL_SOURCE_ID);
    expect(snapshot.books.every((b) => b.isDemo)).toBe(true);
  });

  it('retirar la demostración no deja rastros', async () => {
    await loadDemoLibrary();
    const snapshot = await removeDemoLibrary();
    expect(snapshot.books).toHaveLength(0);
    expect(snapshot.authors).toHaveLength(0);
    expect(snapshot.tags).toHaveLength(0);
    expect(snapshot.collections).toHaveLength(0);
    expect(snapshot.progress).toHaveLength(0);
    // La fuente del dispositivo se conserva.
    expect(snapshot.sources.some((s) => s.id === LOCAL_SOURCE_ID)).toBe(true);
  });

  it('marcar y desmarcar un favorito persiste el cambio', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books.find((b) => !b.favorite)!;
    const updated = await toggleFavorite(book);
    expect(updated.favorite).toBe(true);
    expect((await booksRepository.get(book.id))?.favorite).toBe(true);
    await toggleFavorite(updated);
    expect((await booksRepository.get(book.id))?.favorite).toBe(false);
  });

  it('borrar un libro limpia su progreso y las colecciones que lo contienen', async () => {
    const snapshot = await loadDemoLibrary();
    const bookId = 'demo-book-quijote';
    expect(snapshot.collections.some((c) => c.bookIds.includes(bookId))).toBe(true);
    expect(await progressRepository.get(bookId)).toBeDefined();

    await removeBook(bookId);

    expect(await booksRepository.get(bookId)).toBeUndefined();
    expect(await progressRepository.get(bookId)).toBeUndefined();
    for (const collection of await collectionsRepository.getAll()) {
      expect(collection.bookIds).not.toContain(bookId);
    }
  });

  it('borrar todo vacía la biblioteca y los ajustes, y recrea la fuente local', async () => {
    await loadDemoLibrary();
    const snapshot = await clearEverything();
    expect(snapshot.books).toHaveLength(0);
    expect(snapshot.collections).toHaveLength(0);
    expect(snapshot.progress).toHaveLength(0);
    expect(await sourcesRepository.get(LOCAL_SOURCE_ID)).toBeDefined();
  });

  it('guarda el progreso de un PDF con página y total de páginas', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books[0];
    const { book: updated, progress } = await saveReadingProgress(book, undefined, {
      locator: 'page:7',
      chapter: 'Página 7 de 120',
      percentage: 5.8,
      page: 7,
      totalPages: 120,
    });
    expect(updated.readingStatus).toBe('reading');
    expect(progress.locator).toBe('page:7');
    expect(progress.chapter).toBe('Página 7 de 120');
    expect(progress.page).toBe(7);
    expect(progress.totalPages).toBe(120);
    expect(progress.percentage).toBeCloseTo(5.8);
    const stored = await progressRepository.get(book.id);
    expect(stored?.page).toBe(7);
    expect(stored?.totalPages).toBe(120);
    expect((await booksRepository.get(book.id))?.readingStatus).toBe('reading');
  });

  it('marcar un libro como sin leer borra también página y total de páginas', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books[0];
    const { book: withProgress, progress } = await saveReadingProgress(book, undefined, {
      locator: 'page:12',
      chapter: 'Página 12 de 50',
      percentage: 24,
      page: 12,
      totalPages: 50,
    });
    const result = await setReadingStatus(withProgress, progress, 'unread');
    expect(result.progress.percentage).toBe(0);
    expect(result.progress.locator).toBeUndefined();
    expect(result.progress.page).toBeUndefined();
    expect(result.progress.totalPages).toBeUndefined();
    const stored = await progressRepository.get(book.id);
    expect(stored?.page).toBeUndefined();
    expect(stored?.totalPages).toBeUndefined();
  });

  it('borrar un libro elimina sus marcadores guardados', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books[0];
    await annotationsRepository.save({
      id: 'bm-test',
      bookId: book.id,
      type: 'bookmark',
      locator: 'page:3',
      chapter: 'Página 3 de 40',
      percentage: 7.5,
      createdAt: '2026-06-01T12:00:00.000Z',
      updatedAt: '2026-06-01T12:00:00.000Z',
    });
    expect(await annotationsRepository.get('bm-test')).toBeDefined();
    await removeBook(book.id);
    expect(await annotationsRepository.get('bm-test')).toBeUndefined();
  });

  it('crea anotaciones PDF con página y rectángulos válidos', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books[0];
    const created = await createAnnotation({
      bookId: book.id,
      type: 'highlight',
      locator: 'page:4',
      page: 4,
      quote: '  La presión atmosférica desciende  ',
      color: 'blue',
      chapter: 'Página 4 de 40',
      percentage: 10.04,
      rects: [
        { x0: 10, y0: 20, x1: 60, y1: 32 },
        { x0: 10, y0: 20, x1: 10, y1: 32 },
        { x0: 10, y0: 20, x1: Number.NaN, y1: 32 },
      ],
    });
    expect(created.page).toBe(4);
    expect(created.quote).toBe('La presión atmosférica desciende');
    expect(created.percentage).toBe(10);
    expect(created.rects).toEqual([{ x0: 10, y0: 20, x1: 60, y1: 32 }]);
    const stored = await annotationsRepository.get(created.id);
    expect(stored?.page).toBe(4);
    expect(stored?.rects).toHaveLength(1);

    const withoutRects = await createAnnotation({
      bookId: book.id,
      type: 'note',
      locator: 'page:5',
      page: 5.4,
      note: '  Recordar este dato  ',
      rects: [{ x0: 5, y0: 5, x1: 5, y1: 9 }],
    });
    expect(withoutRects.page).toBe(5);
    expect(withoutRects.note).toBe('Recordar este dato');
    expect(withoutRects.rects).toBeUndefined();

    const noPage = await createAnnotation({
      bookId: book.id,
      type: 'note',
      locator: 'epubcfi(/6/2!/4/2)',
      page: -3,
    });
    expect(noPage.page).toBeUndefined();
  });

  it('edita el color y la nota de una anotación, y permite vaciar la nota', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books[0];
    const created = await createAnnotation({
      bookId: book.id,
      type: 'highlight',
      locator: 'page:2',
      page: 2,
      quote: 'Una cita',
      color: 'yellow',
    });
    expect(created.note).toBeUndefined();
    const withNote = await updateAnnotation(created, { note: '  Comentario nuevo  ', color: 'green' });
    expect(withNote.note).toBe('Comentario nuevo');
    expect(withNote.color).toBe('green');
    expect(withNote.updatedAt >= created.updatedAt).toBe(true);
    expect((await annotationsRepository.get(created.id))?.note).toBe('Comentario nuevo');

    const cleared = await updateAnnotation(withNote, { note: '' });
    expect(cleared.note).toBeUndefined();
    expect(cleared.color).toBe('green');
    expect((await annotationsRepository.get(created.id))?.note).toBeUndefined();

    const untouched = await updateAnnotation(cleared, { color: 'pink' });
    expect(untouched.note).toBeUndefined();
    expect(untouched.color).toBe('pink');
  });

  it('retirar la demostración borra también las anotaciones de sus libros', async () => {
    await loadDemoLibrary();
    const demo = await createAnnotation({
      bookId: 'demo-book-quijote',
      type: 'highlight',
      locator: 'epubcfi(/6/2!/4/2)',
      quote: 'En un lugar de la Mancha',
      color: 'yellow',
    });
    const snapshot = await removeDemoLibrary();
    expect(snapshot.annotations.some((item) => item.id === demo.id)).toBe(false);
    expect(await annotationsRepository.get(demo.id)).toBeUndefined();
  });
});

describe('citas guardadas', () => {
  it('guarda una cita con el texto limpio y no duplica la misma en el mismo libro y perfil', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books[0];
    const first = await createQuote({ bookId: book.id, text: '  La vida   es el tiempo.  ', source: 'manual' });
    expect(first.text).toBe('La vida es el tiempo.');
    expect(first.profileId).toBe('default');
    expect(first.source).toBe('manual');
    expect(first.id).toMatch(/^quote_/);
    const again = await createQuote({ bookId: book.id, text: 'La vida es el tiempo.' });
    expect(again.id).toBe(first.id);
    expect(await quotesRepository.getAll()).toHaveLength(1);
    // El mismo texto en otro libro sí se guarda.
    const other = await createQuote({ bookId: snapshot.books[1].id, text: 'La vida es el tiempo.' });
    expect(other.id).not.toBe(first.id);
    // El mismo texto en otro perfil también.
    const ana = await createQuote({ bookId: book.id, text: 'La vida es el tiempo.' }, 'perfil-ana');
    expect(ana.id).not.toBe(first.id);
    expect(ana.profileId).toBe('perfil-ana');
  });
  it('guarda la procedencia de una cita seleccionada en el lector', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books[0];
    const quote = await createQuote({
      bookId: book.id,
      text: 'Cita del lector.',
      source: 'selection',
      locator: 'epubcfi(/6/4!/4/2/2)',
      chapter: ' Capítulo II ',
      percentage: 42.4,
      page: 12,
    });
    expect(quote).toMatchObject({
      source: 'selection',
      locator: 'epubcfi(/6/4!/4/2/2)',
      chapter: 'Capítulo II',
      percentage: 42.4,
      page: 12,
    });
  });
  it('rechaza citas vacías y limpia espacios y longitud', () => {
    expect(cleanQuoteText('  Hola   mundo  ')).toBe('Hola mundo');
    expect(cleanQuoteText('x'.repeat(3000))).toHaveLength(2000);
    expect(cleanQuoteText('   ')).toBe('');
  });
  it('rechaza guardar una cita vacía', async () => {
    await expect(createQuote({ bookId: 'b1', text: '   ' })).rejects.toThrow('vacía');
  });
  it('edita y borra citas', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books[0];
    const quote = await createQuote({ bookId: book.id, text: 'Texto original.' });
    const updated = await updateQuote(quote, '  Texto corregido.  ');
    expect(updated.text).toBe('Texto corregido.');
    expect(updated.id).toBe(quote.id);
    expect(updated.updatedAt).toBeDefined();
    expect((await quotesRepository.get(quote.id))?.text).toBe('Texto corregido.');
    await expect(updateQuote(quote, '   ')).rejects.toThrow('vacía');
    await deleteQuote(quote.id);
    expect(await quotesRepository.get(quote.id)).toBeUndefined();
  });
  it('borrar un libro borra sus citas y valoraciones', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books[0];
    await createQuote({ bookId: book.id, text: 'Cita que se va con el libro.' });
    await setBookRating(book.id, 4);
    expect(await quotesRepository.getByBook(book.id)).toHaveLength(1);
    expect(await ratingsRepository.getByBook(book.id)).toHaveLength(1);
    await removeBook(book.id);
    expect(await quotesRepository.getByBook(book.id)).toEqual([]);
    expect(await ratingsRepository.getByBook(book.id)).toEqual([]);
  });
});
describe('valoraciones con estrellas', () => {
  it('guarda, cambia y quita la valoración de un libro por perfil', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books[0];
    const first = await setBookRating(book.id, 4);
    expect(first).toMatchObject({ bookId: book.id, profileId: 'default', rating: 4 });
    expect(first?.id).toBe(`default:${book.id}`);
    const changed = await setBookRating(book.id, 2);
    expect(changed?.rating).toBe(2);
    expect(await ratingsRepository.getAll()).toHaveLength(1);
    expect(await setBookRating(book.id, null)).toBeNull();
    expect(await ratingsRepository.getAll()).toHaveLength(0);
  });
  it('valida que la valoración esté entre 1 y 5', async () => {
    await expect(setBookRating('libro-1', 0)).rejects.toThrow('1 y 5');
    await expect(setBookRating('libro-1', 6)).rejects.toThrow('1 y 5');
    await expect(setBookRating('libro-1', -2)).rejects.toThrow('1 y 5');
    // Las fracciones se redondean a la estrella más cercana.
    expect((await setBookRating('libro-1', 3.6))?.rating).toBe(4);
  });
  it('cada perfil tiene su propia valoración del mismo libro', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books[0];
    await setBookRating(book.id, 5, 'perfil-ana');
    await setBookRating(book.id, 2, 'default');
    expect((await ratingsRepository.get('perfil-ana', book.id))?.rating).toBe(5);
    expect((await ratingsRepository.get('default', book.id))?.rating).toBe(2);
    expect(await ratingsRepository.getByProfile('perfil-ana')).toHaveLength(1);
    const anaSnapshot = await loadLibrarySnapshot('perfil-ana');
    expect(anaSnapshot.ratings.map((r) => r.rating)).toEqual([5]);
  });
});
describe('datos separados por perfil', () => {
  it('el progreso y las citas se guardan en el perfil activo y no se mezclan', async () => {
    const snapshot = await loadDemoLibrary();
    const bookId = snapshot.progress[0].bookId;
    const book = snapshot.books.find((item) => item.id === bookId)!;
    setActiveProfileId('perfil-ana');
    await saveReadingProgress(book, undefined, { locator: 'page:9', chapter: 'Página 9', percentage: 30, page: 9, totalPages: 30 });
    await createQuote({ bookId: book.id, text: 'Cita de Ana.' });
    expect(getActiveProfileId()).toBe('perfil-ana');
    expect((await progressRepository.get(book.id))?.page).toBe(9);
    expect((await quotesRepository.getAll()).every((q) => q.profileId === 'perfil-ana')).toBe(true);
    setActiveProfileId('default');
    // El perfil por defecto conserva su progreso de la demostración, no el de Ana.
    const stored = await progressRepository.get(book.id);
    expect(stored?.profileId).toBe('default');
    expect(stored?.page).toBeUndefined();
    expect(stored?.percentage).toBe(snapshot.progress[0].percentage);
    expect(await quotesRepository.getByProfile('default')).toHaveLength(0);
    expect(await quotesRepository.getByProfile('perfil-ana')).toHaveLength(1);
    const defaultSnapshot = await loadLibrarySnapshot();
    expect(defaultSnapshot.quotes).toHaveLength(0);
    const anaSnapshot = await loadLibrarySnapshot('perfil-ana');
    expect(anaSnapshot.quotes).toHaveLength(1);
    expect(anaSnapshot.progress.some((p) => p.bookId === book.id && p.page === 9)).toBe(true);
  });
  it('borrar todo vuelve al perfil por defecto y deja vacías las citas y valoraciones', async () => {
    const snapshot = await loadDemoLibrary();
    const book = snapshot.books[0];
    setActiveProfileId('perfil-ana');
    await createQuote({ bookId: book.id, text: 'Cita de Ana.' });
    await setBookRating(book.id, 4);
    const cleared = await clearEverything();
    expect(getActiveProfileId()).toBe('default');
    expect(cleared.quotes).toHaveLength(0);
    expect(cleared.ratings).toHaveLength(0);
    expect(await quotesRepository.getAll()).toHaveLength(0);
    expect(await ratingsRepository.getAll()).toHaveLength(0);
  });
});
