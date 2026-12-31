import { describe, expect, it } from 'vitest';
import type { Annotation, Author, Book, BookRating, DiaryEntry, ReadingProgress } from '@/models';
import { buildWidgetData, plainSnippet, serializeWidgetData, WIDGET_DATA_VERSION, WIDGET_LIMITS } from './widgetData';

const NOW = new Date('2026-12-31T09:00:00.000Z');

function makeBook(id: string, title: string, overrides: Partial<Book> = {}): Book {
  return {
    id,
    title,
    format: 'epub',
    authorIds: ['a1'],
    tagIds: [],
    addedAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    readingStatus: 'reading',
    favorite: false,
    ...overrides,
  };
}

function makeProgress(bookId: string, percentage: number, lastOpenedAt: string): ReadingProgress {
  return { bookId, profileId: 'p1', percentage, lastOpenedAt };
}

function makeDiary(id: string, title: string, plainText: string, updatedAt: string): DiaryEntry {
  return {
    id,
    profileId: 'p1',
    title,
    html: `<p>${plainText}</p>`,
    plainText,
    createdAt: updatedAt,
    updatedAt,
  };
}

function makeAnnotation(id: string, bookId: string, overrides: Partial<Annotation> = {}): Annotation {
  return {
    id,
    bookId,
    profileId: 'p1',
    type: 'note',
    locator: 'cfi(/6/2)',
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    ...overrides,
  };
}

function makeRating(bookId: string, rating: number, updatedAt: string): BookRating {
  return {
    id: `p1:${bookId}`,
    bookId,
    profileId: 'p1',
    rating,
    createdAt: updatedAt,
    updatedAt,
  };
}

const authorsById: Record<string, Author | undefined> = {
  a1: { id: 'a1', name: 'Marta Salgado' },
  a2: { id: 'a2', name: 'Iván Roldán' },
  a3: { id: 'a3', name: 'Clara Nieto' },
};

describe('buildWidgetData · Leyendo ahora', () => {
  it('ordena por última lectura, redondea el progreso y limita a tres libros', () => {
    const books = [
      makeBook('b1', 'Cuaderno de faros'),
      makeBook('b2', 'La casa de las mareas'),
      makeBook('b3', 'El último tren'),
      makeBook('b4', 'Un libro más'),
    ];
    const progress = [
      makeProgress('b1', 42.6, '2026-12-30T10:00:00.000Z'),
      makeProgress('b2', 10, '2026-12-29T10:00:00.000Z'),
      makeProgress('b3', 5, '2026-12-28T10:00:00.000Z'),
      makeProgress('b4', 1, '2026-12-27T10:00:00.000Z'),
    ];
    const data = buildWidgetData({
      books,
      authorsById,
      progress,
      annotations: [],
      ratings: [],
      diaryEntries: [],
      now: NOW,
    });
    expect(data.nowReading).toHaveLength(WIDGET_LIMITS.nowReading);
    expect(data.nowReading.map((item) => item.id)).toEqual(['b1', 'b2', 'b3']);
    expect(data.nowReading[0]).toEqual({
      id: 'b1',
      title: 'Cuaderno de faros',
      author: 'Marta Salgado',
      progress: 43,
      route: '/read/b1',
    });
  });

  it('excluye terminados, abandonados y libros sin empezar', () => {
    const books = [
      makeBook('b1', 'En curso'),
      makeBook('b2', 'Terminado', { readingStatus: 'finished' }),
      makeBook('b3', 'Abandonado', { readingStatus: 'abandoned' }),
      makeBook('b4', 'Sin abrir', { readingStatus: 'unread' }),
      makeBook('b5', 'Al 100 %'),
      makeBook('b6', 'En pausa con progreso', { readingStatus: 'paused' }),
    ];
    const progress = [
      makeProgress('b1', 20, '2026-12-30T10:00:00.000Z'),
      makeProgress('b2', 50, '2026-12-30T10:00:00.000Z'),
      makeProgress('b3', 30, '2026-12-30T10:00:00.000Z'),
      makeProgress('b4', 0, '2026-12-30T10:00:00.000Z'),
      makeProgress('b5', 100, '2026-12-30T10:00:00.000Z'),
      makeProgress('b6', 15, '2026-12-30T10:00:00.000Z'),
    ];
    const data = buildWidgetData({
      books,
      authorsById,
      progress,
      annotations: [],
      ratings: [],
      diaryEntries: [],
      now: NOW,
    });
    expect(data.nowReading.map((item) => item.id).sort()).toEqual(['b1', 'b6']);
  });

  it('incluye un libro en estado «Leyendo» aunque aún marque 0 % y une varios autores', () => {
    const books = [makeBook('b1', 'Recién abierto', { authorIds: ['a1', 'a2', 'desconocido'] })];
    const progress = [makeProgress('b1', 0, '2026-12-30T10:00:00.000Z')];
    const data = buildWidgetData({
      books,
      authorsById,
      progress,
      annotations: [],
      ratings: [],
      diaryEntries: [],
      now: NOW,
    });
    expect(data.nowReading).toHaveLength(1);
    expect(data.nowReading[0].progress).toBe(0);
    expect(data.nowReading[0].author).toBe('Marta Salgado, Iván Roldán');
  });

  it('añade la portada solo a los libros que la tienen resuelta', () => {
    const books = [makeBook('b1', 'Con portada'), makeBook('b2', 'Sin portada')];
    const progress = [
      makeProgress('b1', 30, '2026-12-30T10:00:00.000Z'),
      makeProgress('b2', 20, '2026-12-29T10:00:00.000Z'),
    ];
    const data = buildWidgetData({
      books,
      authorsById,
      progress,
      annotations: [],
      ratings: [],
      diaryEntries: [],
      coversByBookId: { b1: 'data:image/png;base64,AAAA', b2: undefined },
      now: NOW,
    });
    expect(data.nowReading[0].cover).toBe('data:image/png;base64,AAAA');
    expect('cover' in data.nowReading[1]).toBe(false);
  });
});

describe('buildWidgetData · Último diario', () => {
  it('ordena por última edición, pasa el texto a plano y limita a tres entradas', () => {
    const entries = [
      makeDiary('d1', 'Lunes', 'Primera entrada', '2026-12-27T10:00:00.000Z'),
      makeDiary('d2', 'Martes', 'Segunda   entrada\ncon salto', '2026-12-28T10:00:00.000Z'),
      makeDiary('d3', '', 'Sin título', '2026-12-29T10:00:00.000Z'),
      makeDiary('d4', 'Jueves', 'La más reciente', '2026-12-30T10:00:00.000Z'),
    ];
    const data = buildWidgetData({
      books: [],
      authorsById,
      progress: [],
      annotations: [],
      ratings: [],
      diaryEntries: entries,
      now: NOW,
    });
    expect(data.diary).toHaveLength(WIDGET_LIMITS.diary);
    expect(data.diary.map((item) => item.id)).toEqual(['d4', 'd3', 'd2']);
    expect(data.diary[1].title).toBe('Sin título');
    expect(data.diary[2].excerpt).toBe('Segunda entrada con salto');
    expect(data.diary[0].route).toBe('/diario/d4');
    expect(data.diary[0].date).toBe('2026-12-30T10:00:00.000Z');
  });
});

describe('buildWidgetData · Últimas notas', () => {
  it('incluye notas, resaltados y subrayados con texto y descarta marcadores vacíos', () => {
    const books = [makeBook('b1', 'Cuaderno de faros')];
    const annotations = [
      makeAnnotation('n1', 'b1', {
        type: 'note',
        note: '  Esto  es\nuna nota ',
        quote: 'Pasaje citado',
        updatedAt: '2026-12-30T10:00:00.000Z',
      }),
      makeAnnotation('n2', 'b1', {
        type: 'highlight',
        quote: 'Solo un pasaje subrayado',
        updatedAt: '2026-12-29T10:00:00.000Z',
      }),
      makeAnnotation('n3', 'b1', { type: 'bookmark', updatedAt: '2026-12-31T10:00:00.000Z' }),
      makeAnnotation('n4', 'b1', {
        type: 'note',
        note: 'Nota en un libro que ya no está',
        updatedAt: '2026-12-28T10:00:00.000Z',
      }),
    ];
    annotations[3].bookId = 'borrado';
    const data = buildWidgetData({
      books,
      authorsById,
      progress: [],
      annotations,
      ratings: [],
      diaryEntries: [],
      now: NOW,
    });
    expect(data.notes.map((item) => item.id)).toEqual(['n1', 'n2', 'n4']);
    expect(data.notes[0]).toEqual({
      id: 'n1',
      bookId: 'b1',
      bookTitle: 'Cuaderno de faros',
      text: 'Esto es una nota',
      quote: 'Pasaje citado',
      date: '2026-12-30T10:00:00.000Z',
      route: '/book/b1',
    });
    expect(data.notes[1].text).toBe('Solo un pasaje subrayado');
    expect(data.notes[1].quote).toBeUndefined();
    expect(data.notes[2].bookTitle).toBe('Libro');
  });

  it('limita a cuatro notas y recorta los textos muy largos', () => {
    const books = [makeBook('b1', 'Libro')];
    const annotations = Array.from({ length: 6 }, (_, index) =>
      makeAnnotation(`n${index}`, 'b1', {
        note: `${index} ${'palabra '.repeat(60)}`,
        updatedAt: `2026-12-2${index}T10:00:00.000Z`,
      }),
    );
    const data = buildWidgetData({
      books,
      authorsById,
      progress: [],
      annotations,
      ratings: [],
      diaryEntries: [],
      now: NOW,
    });
    expect(data.notes).toHaveLength(WIDGET_LIMITS.notes);
    expect(data.notes[0].id).toBe('n5');
    expect(data.notes[0].text.length).toBeLessThanOrEqual(220);
    expect(data.notes[0].text.endsWith('…')).toBe(true);
  });
});

describe('buildWidgetData · Mejor valorados', () => {
  it('ordena por estrellas y después por fecha, y limita a cinco libros', () => {
    const books = Array.from({ length: 6 }, (_, index) => makeBook(`b${index}`, `Libro ${index}`));
    const ratings = [
      makeRating('b0', 3, '2026-12-30T10:00:00.000Z'),
      makeRating('b1', 5, '2026-12-20T10:00:00.000Z'),
      makeRating('b2', 5, '2026-12-29T10:00:00.000Z'),
      makeRating('b3', 4, '2026-12-28T10:00:00.000Z'),
      makeRating('b4', 1, '2026-12-27T10:00:00.000Z'),
      makeRating('b5', 2, '2026-12-26T10:00:00.000Z'),
      makeRating('b6', 5, '2026-12-25T10:00:00.000Z'),
    ];
    const data = buildWidgetData({
      books,
      authorsById,
      progress: [],
      annotations: [],
      ratings,
      diaryEntries: [],
      coversByBookId: { b2: 'data:image/jpeg;base64,BBBB' },
      now: NOW,
    });
    expect(data.topRated).toHaveLength(WIDGET_LIMITS.topRated);
    expect(data.topRated.map((item) => item.id)).toEqual(['b2', 'b1', 'b3', 'b0', 'b5']);
    expect(data.topRated[0]).toMatchObject({
      id: 'b2',
      rating: 5,
      author: 'Marta Salgado',
      route: '/book/b2',
      cover: 'data:image/jpeg;base64,BBBB',
    });
    expect(data.topRated[1].cover).toBeUndefined();
  });

  it('ignora valoraciones de libros que ya no están en la biblioteca', () => {
    const data = buildWidgetData({
      books: [makeBook('b1', 'Presente')],
      authorsById,
      progress: [],
      annotations: [],
      ratings: [makeRating('b1', 4, '2026-12-20T10:00:00.000Z'), makeRating('fuera', 5, '2026-12-21T10:00:00.000Z')],
      diaryEntries: [],
      now: NOW,
    });
    expect(data.topRated.map((item) => item.id)).toEqual(['b1']);
  });
});

describe('serializeWidgetData', () => {
  it('devuelve un JSON compacto con versión, fecha y las cuatro listas', () => {
    const payload = buildWidgetData({
      books: [makeBook('b1', 'Cuaderno de faros')],
      authorsById,
      progress: [makeProgress('b1', 42, '2026-12-30T10:00:00.000Z')],
      annotations: [],
      ratings: [makeRating('b1', 4, '2026-12-30T10:00:00.000Z')],
      diaryEntries: [makeDiary('d1', 'Hoy', 'Texto', '2026-12-30T10:00:00.000Z')],
      now: NOW,
    });
    const json = serializeWidgetData(payload);
    expect(json).not.toContain('\n');
    const parsed = JSON.parse(json);
    expect(parsed.version).toBe(WIDGET_DATA_VERSION);
    expect(parsed.updatedAt).toBe('2026-12-31T09:00:00.000Z');
    expect(parsed.nowReading).toHaveLength(1);
    expect(parsed.diary).toHaveLength(1);
    expect(parsed.notes).toEqual([]);
    expect(parsed.topRated).toHaveLength(1);
  });

  it('plainSnippet colapsa espacios y recorta con puntos suspensivos', () => {
    expect(plainSnippet('  hola \n  mundo  ', 20)).toBe('hola mundo');
    expect(plainSnippet('abcdefghij', 5)).toBe('abcd…');
    expect(plainSnippet(undefined, 5)).toBe('');
  });
});
