import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllData, runTransaction } from '@/storage/db';
import {
  authorsRepository,
  booksRepository,
  editionsRepository,
  externalIdsRepository,
  fieldSourcesRepository,
  seriesRepository,
  workSeriesRepository,
  worksRepository,
} from '@/storage/repositories';
import { makeAuthor, makeBook, makeCandidate } from '@/test/metadataFixtures';
import {
  applyCandidateToBook,
  applyPatternSeries,
  fieldSourceLabel,
  markBookMetadataStatus,
  MetadataApplyError,
  saveManualSeries,
  toggleFieldLock,
} from './apply';

const NOW = () => new Date('2026-01-02T10:00:00.000Z');
const SHA = 'a'.repeat(64);

async function seed(overrides: Parameters<typeof makeBook>[0] = {}) {
  await authorsRepository.save(makeAuthor('author-1', 'Patrick Rothfuss'));
  await booksRepository.save(makeBook(overrides));
}

beforeEach(async () => {
  await clearAllData();
});

describe('aplicar un candidato a la ficha', () => {
  it('aplica todos los campos en una transacción y deja la fuente de cada uno', async () => {
    await seed();
    const result = await applyCandidateToBook('book-1', makeCandidate(), {
      score: 97,
      cover: { sha256: SHA, sourceUrl: 'https://covers.openlibrary.org/b/id/15768272-L.jpg?default=false' },
      now: NOW,
    });
    expect(result.applied).toEqual(
      expect.arrayContaining(['title', 'authors', 'publisher', 'publicationDate', 'language', 'isbn', 'description', 'pageCount', 'cover', 'series']),
    );
    expect(result.skipped).toEqual([]);
    expect(result.book).toMatchObject({
      title: 'El nombre del viento',
      publisher: 'Debolsillo',
      publicationDate: '2024',
      publishYear: 2024,
      language: 'es',
      isbn: '9788466354028',
      description: 'Kvothe narra su historia.',
      metadataStatus: 'matched',
      metadataConfidence: 97,
      coverRef: `coverfile:${SHA}`,
      coverHash: SHA,
      coverSourceUrl: 'https://covers.openlibrary.org/b/id/15768272-L.jpg?default=false',
      seriesIndex: 1,
      workId: 'openlibrary:/works/OL8479867W',
      editionId: 'openlibrary:/books/OL63888934M',
    });
    expect(result.book.metadata).toMatchObject({ pageCount: 880 });
    const stored = await booksRepository.get('book-1');
    expect(stored?.title).toBe('El nombre del viento');
    expect(stored?.updatedAt).toBe('2026-01-02T10:00:00.000Z');
    // Fuentes de campo
    const sources = await fieldSourcesRepository.getByBook('book-1');
    const byField = Object.fromEntries(sources.map((row) => [row.field, row]));
    expect(byField.title).toMatchObject({ source: 'provider', providerId: 'openlibrary', value: 'El nombre del viento' });
    expect(byField.cover.value).toBe('https://covers.openlibrary.org/b/id/15768272-L.jpg?default=false');
    expect(byField.series.source).toBe('provider');
    expect(byField.authors.value).toBe('Patrick Rothfuss');
    // Obra, edición e identificadores externos
    expect(await worksRepository.get('openlibrary:/works/OL8479867W')).toMatchObject({ title: 'El nombre del viento', authors: ['Patrick Rothfuss'], coverId: 15768272 });
    expect(await editionsRepository.get('openlibrary:/books/OL63888934M')).toMatchObject({ workId: 'openlibrary:/works/OL8479867W', publisher: 'Debolsillo', isbn: '9788466354028', pageCount: 880 });
    const external = await externalIdsRepository.getByBook('book-1');
    expect(external.map((row) => `${row.type}:${row.value}`).sort()).toEqual(
      ['cover:15768272', 'edition:/books/OL63888934M', 'isbn:9788466354028', 'work:/works/OL8479867W'].sort(),
    );
    // Serie
    expect(result.series).toMatchObject({ name: 'The Kingkiller Chronicle', normalizedName: 'kingkiller chronicle', authorName: 'Patrick Rothfuss' });
    expect(result.seriesLink).toMatchObject({ position: 1, kind: 'series', source: 'provider', confidence: 97, isPrimary: true });
    expect(result.book.seriesId).toBe(result.series?.id);
    const links = await workSeriesRepository.getBySeries(result.series!.id);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ bookId: 'book-1', position: 1, positionLabel: '1' });
  });

  it('no pisa los campos bloqueados y los marca como omitidos', async () => {
    await seed({ title: 'Mi título a mano', lockedFields: ['title', 'authors', 'series'] });
    const result = await applyCandidateToBook('book-1', makeCandidate(), { score: 99, now: NOW });
    expect(result.applied).not.toContain('title');
    expect(result.applied).not.toContain('authors');
    expect(result.applied).not.toContain('series');
    expect(result.skipped).toEqual(expect.arrayContaining(['title', 'authors', 'series']));
    expect(result.book.title).toBe('Mi título a mano');
    expect(result.book.authorIds).toEqual(['author-1']);
    expect(result.book.seriesId).toBeUndefined();
    expect(result.book.publisher).toBe('Debolsillo');
    const titleRow = result.fields.find((row) => row.field === 'title');
    expect(titleRow).toMatchObject({ locked: true, applied: false });
    expect(await workSeriesRepository.getAll()).toHaveLength(0);
    expect((await fieldSourcesRepository.getByBook('book-1')).some((row) => row.field === 'title')).toBe(false);
  });

  it('no duplica autores que ya existen con otro orden o acentos', async () => {
    await authorsRepository.save(makeAuthor('author-2', 'Gabriel García Márquez'));
    await booksRepository.save(makeBook({ authorIds: ['author-2'] }));
    const result = await applyCandidateToBook('book-1', makeCandidate({ authors: ['García Márquez, Gabriel', 'Gabriel Garcia Marquez'] }), { now: NOW });
    expect(result.book.authorIds).toHaveLength(1);
    expect(result.book.authorIds?.[0]).toBe('author-2');
    expect(await authorsRepository.getAll()).toHaveLength(1);
  });

  it('crea autores nuevos que no existían', async () => {
    await seed();
    const result = await applyCandidateToBook('book-1', makeCandidate({ authors: ['Patrick Rothfuss', 'Otro Autor'] }), { now: NOW });
    const authors = await authorsRepository.getAll();
    expect(authors.map((author) => author.name).sort()).toEqual(['Otro Autor', 'Patrick Rothfuss']);
    expect(result.book.authorIds).toHaveLength(2);
  });

  it('la serie editada a mano sobrevive a una búsqueda posterior aunque el candidato traiga otra', async () => {
    await seed();
    await saveManualSeries('book-1', { name: 'Crónica del asesino de reyes', position: 1, total: 3, isComplete: false });
    const manual = await booksRepository.get('book-1');
    expect(manual?.lockedFields).toContain('series');
    const result = await applyCandidateToBook('book-1', makeCandidate(), { score: 96, now: NOW });
    expect(result.skipped).toContain('series');
    expect(result.book.seriesId).toBe(manual?.seriesId);
    expect(result.book.seriesIndex).toBe(1);
    const series = await seriesRepository.get(manual!.seriesId!);
    expect(series?.name).toBe('Crónica del asesino de reyes');
    // El vínculo manual se traslada a la obra de Open Library.
    const link = await workSeriesRepository.get('openlibrary:/works/OL8479867W', manual!.seriesId!);
    expect(link).toMatchObject({ bookId: 'book-1', source: 'manual', position: 1 });
    expect(await worksRepository.get('local:book-1')).toBeUndefined();
  });

  it('al cambiar la serie a mano elimina la serie anterior que se queda sin libros', async () => {
    await seed();
    const applied = await applyCandidateToBook('book-1', makeCandidate(), { score: 98, now: NOW });
    const providerSeriesId = applied.series?.id;
    expect(providerSeriesId).toBeTruthy();
    expect((await seriesRepository.getAll()).map((series) => series.name)).toEqual(['The Kingkiller Chronicle']);
    await saveManualSeries('book-1', { name: 'Crónica del asesino de reyes', position: 1, total: 3 });
    expect((await seriesRepository.getAll()).map((series) => series.name)).toEqual(['Crónica del asesino de reyes']);
    expect(await seriesRepository.get(providerSeriesId!)).toBeUndefined();
  });

  it('conserva la serie que ya tenía el libro si el candidato no trae ninguna', async () => {
    await seed();
    const saved = await saveManualSeries('book-1', { name: 'Saga Propia', position: 2 });
    await toggleFieldLock('book-1', 'series', false);
    const candidate = makeCandidate({ title: 'El nombre del viento', seriesName: undefined, seriesPosition: undefined });
    const result = await applyCandidateToBook('book-1', candidate, { now: NOW });
    expect(result.applied).not.toContain('series');
    expect(result.book.seriesId).toBe(saved.series?.id);
    const link = await workSeriesRepository.get('openlibrary:/works/OL8479867W', saved.series!.id);
    expect(link).toMatchObject({ bookId: 'book-1', position: 2 });
  });

  it('detecta la serie por el patrón del título cuando el candidato no la trae', async () => {
    await seed({ title: 'Harry Potter y la piedra filosofal (Harry Potter #1)' });
    await authorsRepository.save(makeAuthor('author-3', 'J.K. Rowling'));
    const result = await applyCandidateToBook(
      'book-1',
      makeCandidate({ title: 'Harry Potter y la piedra filosofal', authors: ['J.K. Rowling'], seriesName: undefined, seriesPosition: undefined, workKey: '/works/OL9W', providerKey: '/works/OL9W', editionKey: undefined }),
      { now: NOW },
    );
    expect(result.applied).toContain('series');
    expect(result.series).toMatchObject({ name: 'Harry Potter', authorName: 'J.K. Rowling' });
    expect(result.seriesLink).toMatchObject({ position: 1, source: 'pattern', confidence: 60 });
  });

  it('fusiona series con el mismo nombre normalizado y autor', async () => {
    await seed();
    const first = await applyCandidateToBook('book-1', makeCandidate(), { now: NOW });
    await booksRepository.save(makeBook({ id: 'book-2', title: 'El temor de un hombre sabio' }));
    const second = await applyCandidateToBook(
      'book-2',
      makeCandidate({ title: 'El temor de un hombre sabio', workKey: '/works/OL2W', providerKey: '/works/OL2W', editionKey: undefined, seriesName: 'the kingkiller chronicle', seriesPosition: 2 }),
      { now: NOW },
    );
    expect(second.series?.id).toBe(first.series?.id);
    const links = await workSeriesRepository.getBySeries(first.series!.id);
    expect(links).toHaveLength(2);
  });

  it('solo aplica los campos permitidos cuando se pasa fields', async () => {
    await seed();
    const result = await applyCandidateToBook('book-1', makeCandidate(), { fields: ['publisher'], now: NOW });
    expect(result.applied).toEqual(['publisher']);
    expect(result.skipped).toEqual([]);
    expect(result.book.title).toBe('El nombre del viento');
    expect(result.book.publisher).toBe('Debolsillo');
  });

  it('falla con book_not_found si el libro no existe y no escribe nada', async () => {
    await expect(applyCandidateToBook('no-existe', makeCandidate())).rejects.toBeInstanceOf(MetadataApplyError);
    await expect(applyCandidateToBook('no-existe', makeCandidate())).rejects.toMatchObject({ code: 'book_not_found' });
    expect(await worksRepository.getAll()).toHaveLength(0);
    expect(await fieldSourcesRepository.getAll()).toHaveLength(0);
  });

  it('una transacción que falla a medias no deja nada escrito (rollback)', async () => {
    await seed();
    await expect(
      runTransaction(['books', 'works', 'fieldSources'], 'readwrite', async (tx) => {
        const book = await tx.get<ReturnType<typeof makeBook>>('books', 'book-1');
        await tx.put('books', { ...book!, title: 'Cambio a medias' });
        await tx.put('works', { id: 'x', providerId: 'openlibrary', providerKey: 'x', title: 'x', authors: [], createdAt: 'ahora', updatedAt: 'ahora' });
        throw new Error('fallo simulado');
      }),
    ).rejects.toThrow('fallo simulado');
    expect((await booksRepository.get('book-1'))?.title).toBe('El nombre del viento');
    expect(await worksRepository.getAll()).toHaveLength(0);
  });
});

describe('estado, bloqueos y serie manual', () => {
  it('marca el estado de metadatos sin tocar el resto de la ficha', async () => {
    await seed();
    await markBookMetadataStatus('book-1', 'not_found');
    expect(await booksRepository.get('book-1')).toMatchObject({ metadataStatus: 'not_found', title: 'El nombre del viento' });
    await markBookMetadataStatus('book-1', 'review', 82);
    expect(await booksRepository.get('book-1')).toMatchObject({ metadataStatus: 'review', metadataConfidence: 82 });
    await markBookMetadataStatus('no-existe', 'error');
  });

  it('bloquea y desbloquea campos', async () => {
    await seed();
    await toggleFieldLock('book-1', 'title', true);
    await toggleFieldLock('book-1', 'title', true);
    expect((await booksRepository.get('book-1'))?.lockedFields).toEqual(['title']);
    await toggleFieldLock('book-1', 'title', false);
    expect((await booksRepository.get('book-1'))?.lockedFields).toEqual([]);
    expect(await toggleFieldLock('no-existe', 'title', true)).toBeUndefined();
  });

  it('guarda la serie a mano, la bloquea y etiqueta la trilogía solo si está terminada', async () => {
    await seed();
    const partial = await saveManualSeries('book-1', { name: 'Crónica del asesino de reyes', position: 2, total: 3, isComplete: false });
    expect(partial.book.lockedFields).toContain('series');
    expect(partial.book.seriesIndex).toBe(2);
    expect(partial.series).toMatchObject({ name: 'Crónica del asesino de reyes', authorName: 'Patrick Rothfuss' });
    expect(partial.link).toMatchObject({ position: 2, totalBooks: 3, kind: 'series', source: 'manual', confidence: 100, positionLabel: '2' });
    expect(partial.link?.isComplete).toBeFalsy();
    expect(partial.label).toBe('2 de 3 publicados');
    const source = await fieldSourcesRepository.get('book-1:series');
    expect(source).toMatchObject({ source: 'manual', value: 'Crónica del asesino de reyes · 2 de 3 publicados' });
    const complete = await saveManualSeries('book-1', { name: 'Crónica del asesino de reyes', position: 1, total: 3, isComplete: true });
    expect(complete.label).toBe('Trilogía');
    expect(complete.series?.id).toBe(partial.series?.id);
    expect(await workSeriesRepository.getAll()).toHaveLength(1);
  });

  it('con el nombre vacío quita la serie y libera el bloqueo', async () => {
    await seed();
    await saveManualSeries('book-1', { name: 'Saga X', position: 1 });
    const removed = await saveManualSeries('book-1', { name: '  ', position: null });
    expect(removed.book.seriesId).toBeUndefined();
    expect(removed.book.lockedFields).not.toContain('series');
    expect(await workSeriesRepository.getAll()).toHaveLength(0);
    expect(await worksRepository.get('local:book-1')).toBeUndefined();
    expect(await fieldSourcesRepository.get('book-1:series')).toBeUndefined();
  });

  it('rechaza guardar la serie de un libro que no existe', async () => {
    await expect(saveManualSeries('no-existe', { name: 'Saga', position: 1 })).rejects.toMatchObject({ code: 'book_not_found' });
  });

  it('detecta la serie por patrón solo si no hay serie ni bloqueo', async () => {
    await seed({ title: 'Saga X (libro 2)' });
    const applied = await applyPatternSeries('book-1');
    expect(applied?.series).toMatchObject({ name: 'Saga X' });
    expect(applied?.link).toMatchObject({ position: 2, source: 'pattern', confidence: 60 });
    expect(applied?.label).toBe('Libro 2');
    expect(await applyPatternSeries('book-1')).toBeNull();
    await booksRepository.save(makeBook({ id: 'book-2', title: 'Saga Y (libro 1)', lockedFields: ['series'] }));
    expect(await applyPatternSeries('book-2')).toBeNull();
    await booksRepository.save(makeBook({ id: 'book-3', title: 'Sin patrón' }));
    expect(await applyPatternSeries('book-3')).toBeNull();
  });

  it('traduce la fuente de cada campo para la interfaz', () => {
    expect(fieldSourceLabel('provider')).toBe('Open Library');
    expect(fieldSourceLabel('manual')).toBe('Manual');
    expect(fieldSourceLabel('pattern')).toBe('Detectado en el título');
    expect(fieldSourceLabel('import')).toBe('Archivo importado');
  });
});
