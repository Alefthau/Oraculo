import { beforeEach, describe, expect, it } from 'vitest';
import type { Annotation, Author, Book, BookFile, CoverFile, ReadingProgress } from '@/models';
import { buildInternalEpub } from '@/services/import/internalEpub';
import {
  annotationsRepository,
  booksRepository,
  coverFilesRepository,
  filesRepository,
  progressRepository,
} from '@/storage/repositories';
import { analyzeLibrary, deleteBooks, formatSize, SMALL_FILE_BYTES } from './libraryReview';

const NOW = '2026-01-01T10:00:00.000Z';

function makeBook(overrides: Partial<Book> & { id: string }): Book {
  return {
    title: `Libro ${overrides.id}`,
    format: 'epub',
    authorIds: [],
    tagIds: [],
    addedAt: NOW,
    updatedAt: NOW,
    readingStatus: 'unread',
    favorite: false,
    fileRef: `file-${overrides.id}`,
    ...overrides,
  };
}

function makeFile(id: string, bookId: string, size: number): BookFile {
  return { id, bookId, name: `${id}.epub`, mimeType: 'application/epub+zip', size, blob: new Blob([new Uint8Array(size)]), createdAt: NOW };
}

async function healthyEpub(title = 'Cuaderno de faros'): Promise<Uint8Array> {
  const built = await buildInternalEpub({
    title,
    author: 'Elena Marín',
    language: 'es',
    chapters: [{ title: 'Uno', html: '<p>Contenido suficiente para leer.</p>' }],
  });
  return built.data;
}

function bigText(): Uint8Array {
  const paragraph = 'El faro iluminaba la costa cada noche. '.repeat(160);
  return new TextEncoder().encode(paragraph);
}

const authors: Record<string, Author> = {
  'author-1': {
    id: 'author-1',
    name: 'Elena Marín',
    createdAt: NOW,
    updatedAt: NOW,
  } as Author,
};

beforeEach(async () => {
  await Promise.all([
    booksRepository.clear(),
    filesRepository.clear(),
    coverFilesRepository.clear(),
    annotationsRepository.clear(),
    progressRepository.clear(),
  ]);
});

describe('Revisión · duplicados', () => {
  it('detecta dos libros con el mismo SHA-256 y recomienda conservar el que tiene portada y más metadatos', async () => {
    const bytes = await healthyEpub();
    const a = makeBook({
      id: 'a',
      title: 'Cuaderno de faros',
      format: 'epub',
      checksum: 'hash-igual',
      fileSize: bytes.byteLength,
      coverRef: 'data:image/png;base64,AAAA',
      publisher: 'Faro',
      isbn: '9780000000001',
    });
    const b = makeBook({ id: 'b', title: 'Cuaderno de faros (copia)', format: 'epub', checksum: 'hash-igual', fileSize: bytes.byteLength });
    const report = await analyzeLibrary({ books: [a, b], readFile: async () => bytes });
    const group = report.groups.find((g) => g.kind === 'duplicate');
    expect(group).toBeTruthy();
    expect(group!.items).toHaveLength(2);
    const keep = group!.items.find((item) => item.recommendedKeep)!;
    const other = group!.items.find((item) => !item.recommendedKeep)!;
    expect(keep.bookId).toBe('a');
    expect(keep.checked).toBe(false);
    expect(other.bookId).toBe('b');
    expect(other.checked).toBe(true);
    expect(keep.reason).toMatch(/Recomendado para conservar/);
    expect(other.detail).toMatch(/Duplicado de/);
    expect(report.checkedCount).toBe(1);
    expect(report.checkedBytes).toBe(bytes.byteLength);
  });

  it('detecta misma edición por título normalizado, autoría, formato y tamaño parecido', async () => {
    const bytes = await healthyEpub();
    const a = makeBook({
      id: 'a',
      title: 'El nombre del viento',
      authorIds: ['author-1'],
      format: 'epub',
      checksum: 'hash-1',
      fileSize: 9000,
    });
    const b = makeBook({
      id: 'b',
      title: '  EL NOMBRE DEL VIENTO! ',
      authorIds: ['author-1'],
      format: 'epub',
      checksum: 'hash-2',
      fileSize: 9400,
    });
    const report = await analyzeLibrary({ books: [a, b], authorsById: authors, readFile: async () => bytes });
    const group = report.groups.find((g) => g.kind === 'duplicate');
    expect(group).toBeTruthy();
    expect(group!.items.map((item) => item.bookId).sort()).toEqual(['a', 'b']);
    expect(group!.description).toMatch(/Misma edición/);
    expect(group!.items.find((item) => item.recommendedKeep)!.bookId).toBe('b');
  });

  it('no considera duplicados a libros con distinto título, autoría, formato o tamaño muy distinto', async () => {
    const bytes = await healthyEpub();
    const base = { format: 'epub' as const, checksum: 'h', fileSize: 9000 };
    const books = [
      makeBook({ ...base, id: 'a', title: 'El nombre del viento', authorIds: ['author-1'] }),
      makeBook({ ...base, id: 'b', title: 'Otra historia', authorIds: ['author-1'], checksum: 'h2' }),
      makeBook({ ...base, id: 'c', title: 'El nombre del viento', authorIds: ['author-2'], checksum: 'h3' }),
      makeBook({ ...base, id: 'd', title: 'El nombre del viento', authorIds: ['author-1'], format: 'pdf', checksum: 'h4' }),
      makeBook({ ...base, id: 'e', title: 'El nombre del viento', authorIds: ['author-1'], checksum: 'h5', fileSize: 40000 }),
    ];
    const report = await analyzeLibrary({
      books,
      authorsById: { ...authors, 'author-2': { id: 'author-2', name: 'Otra Persona', createdAt: NOW, updatedAt: NOW } as Author },
      readFile: async () => bytes,
    });
    expect(report.groups.some((g) => g.kind === 'duplicate')).toBe(false);
  });

  it('no marca como duplicado problemático una versión editada ni a su original', async () => {
    const bytes = await healthyEpub();
    const original = makeBook({ id: 'orig', title: 'Cuaderno de faros', checksum: 'mismo', fileSize: 8000 });
    const edited = makeBook({
      id: 'edit',
      title: 'Cuaderno de faros',
      checksum: 'mismo',
      fileSize: 8000,
      editedFromId: 'orig',
    });
    const report = await analyzeLibrary({ books: [original, edited], readFile: async () => bytes });
    expect(report.groups).toHaveLength(0);
    expect(report.analyzed).toBe(2);
  });

  it('detecta duplicados por contenido cuando el checksum falta y se calcula del binario', async () => {
    const bytes = await healthyEpub();
    const a = makeBook({ id: 'a', title: 'Uno', checksum: undefined, fileSize: 8000 });
    const b = makeBook({ id: 'b', title: 'Dos', checksum: undefined, fileSize: 8000 });
    const report = await analyzeLibrary({ books: [a, b], readFile: async () => bytes });
    const group = report.groups.find((g) => g.kind === 'duplicate');
    expect(group).toBeTruthy();
    expect(group!.description).toMatch(/Archivos idénticos/);
  });
});

describe('Revisión · deteriorados, vacíos y avisos', () => {
  it('clasifica EPUB roto, PDF sin cabecera, PDF truncado, CBR ilegible y binario ausente', async () => {
    const healthy = await healthyEpub();
    const books = [
      makeBook({ id: 'epub-roto', title: 'EPUB roto', format: 'epub', checksum: 'e1', fileSize: 8000 }),
      makeBook({ id: 'pdf-sin', title: 'PDF sin cabecera', format: 'pdf', checksum: 'p1', fileSize: 8000 }),
      makeBook({ id: 'pdf-trunc', title: 'PDF truncado', format: 'pdf', checksum: 'p2', fileSize: 8000 }),
      makeBook({ id: 'cbr-malo', title: 'CBR malo', format: 'cbr', checksum: 'c1', fileSize: 8000 }),
      makeBook({ id: 'sin-archivo', title: 'Sin archivo', format: 'epub', checksum: 's1', fileSize: 8000, fileRef: 'no-existe' }),
      makeBook({ id: 'vacio', title: 'Vacío', format: 'epub', checksum: 'v1', fileSize: 0, fileRef: 'vacio-file' }),
      makeBook({ id: 'sano', title: 'Sano', format: 'epub', checksum: 'ok1', fileSize: healthy.byteLength, fileRef: 'sano-file' }),
    ];
    const contents: Record<string, Uint8Array> = {
      'no-existe': undefined as unknown as Uint8Array,
      'vacio-file': new Uint8Array(0),
      'sano-file': healthy,
    };
    const readFile = async (book: Book) => {
      if (book.id === 'epub-roto') return new TextEncoder().encode('esto no es un zip');
      if (book.id === 'pdf-sin') return new TextEncoder().encode('hola, no soy un PDF');
      if (book.id === 'pdf-trunc') return new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
      if (book.id === 'cbr-malo') return new TextEncoder().encode('Rar! esto no es un rar de verdad'.repeat(10));
      if (book.id === 'sin-archivo') return undefined;
      return contents[book.fileRef ?? ''];
    };
    const report = await analyzeLibrary({ books, readFile });
    const damaged = report.groups.find((g) => g.kind === 'damaged')!;
    const empty = report.groups.find((g) => g.kind === 'empty')!;
    const ids = damaged.items.map((item) => item.bookId).sort();
    expect(ids).toEqual(['cbr-malo', 'epub-roto', 'pdf-sin', 'pdf-trunc', 'sin-archivo']);
    expect(damaged.items.every((item) => item.checked)).toBe(true);
    expect(damaged.items.find((item) => item.bookId === 'epub-roto')!.reason).toMatch(/EPUB dañado/);
    expect(damaged.items.find((item) => item.bookId === 'pdf-sin')!.reason).toMatch(/sin cabecera %PDF/);
    expect(damaged.items.find((item) => item.bookId === 'pdf-trunc')!.reason).toMatch(/PDF truncado/);
    expect(damaged.items.find((item) => item.bookId === 'cbr-malo')!.reason).toMatch(/CBR ilegible/);
    expect(damaged.items.find((item) => item.bookId === 'sin-archivo')!.reason).toMatch(/Falta el archivo binario/);
    expect(empty.items.map((item) => item.bookId)).toEqual(['vacio']);
    expect(empty.items[0].reason).toMatch(/0 bytes/);
    expect(empty.items[0].checked).toBe(true);
    // Un libro sano no aparece como problema; como mucho, en el aviso de tamaño.
    const problemIds = report.groups.filter((g) => g.kind !== 'small').flatMap((g) => g.items.map((item) => item.bookId));
    expect(problemIds).not.toContain('sano');
    const small = report.groups.find((g) => g.kind === 'small');
    if (small) expect(small.items.find((item) => item.bookId === 'sano')?.checked).toBe(false);
  });

  it('avisa de archivos muy pequeños sin marcarlos y detecta libros sin contenido legible', async () => {
    const books = [
      makeBook({ id: 'corto', title: 'Corto', format: 'txt', checksum: 't1', fileSize: 120 }),
      makeBook({ id: 'blanco', title: 'En blanco', format: 'txt', checksum: 't2', fileSize: 8000 }),
      makeBook({ id: 'largo', title: 'Largo', format: 'txt', checksum: 't3', fileSize: bigText().byteLength }),
    ];
    const readFile = async (book: Book) => {
      if (book.id === 'corto') return new TextEncoder().encode('Hola.');
      if (book.id === 'blanco') return new TextEncoder().encode('   \n\t  '.repeat(300));
      return bigText();
    };
    const report = await analyzeLibrary({ books, readFile });
    const small = report.groups.find((g) => g.kind === 'small')!;
    expect(small.items.map((item) => item.bookId)).toEqual(['corto']);
    expect(small.items[0].checked).toBe(false);
    expect(small.items[0].detail).toMatch(/Menos de 5 KB/);
    const empty = report.groups.find((g) => g.kind === 'empty')!;
    expect(empty.items.map((item) => item.bookId)).toEqual(['blanco']);
    expect(empty.items[0].reason).toMatch(/Sin contenido legible/);
    expect(report.groups.flatMap((g) => g.items.map((i) => i.bookId))).not.toContain('largo');
  });

  it('reconoce FB2 y Markdown rechazados por el importador', async () => {
    const books = [
      makeBook({ id: 'fb2-malo', title: 'FB2 malo', format: 'fb2', checksum: 'f1', fileSize: 8000 }),
      makeBook({ id: 'fb2-ok', title: 'FB2 bueno', format: 'fb2', checksum: 'f2', fileSize: 8000 }),
      makeBook({ id: 'rtf-malo', title: 'RTF malo', format: 'rtf', checksum: 'r1', fileSize: 8000 }),
    ];
    const readFile = async (book: Book) => {
      if (book.id === 'fb2-malo') return new TextEncoder().encode('<FictionBook><body><p>roto');
      if (book.id === 'fb2-ok') {
        return new TextEncoder().encode(
          '<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><body><section><p>Un texto cualquiera.</p></section></body></FictionBook>',
        );
      }
      return new TextEncoder().encode('esto no es rtf '.repeat(100));
    };
    const report = await analyzeLibrary({ books, readFile });
    const damaged = report.groups.find((g) => g.kind === 'damaged')!;
    expect(damaged.items.map((i) => i.bookId).sort()).toEqual(['fb2-malo', 'rtf-malo']);
    expect(damaged.items.find((i) => i.bookId === 'fb2-malo')!.reason).toMatch(/FB2 rechazado/);
    expect(damaged.items.find((i) => i.bookId === 'rtf-malo')!.reason).toMatch(/RTF rechazado/);
  });

  it('excluye los libros de demostración del análisis', async () => {
    const report = await analyzeLibrary({
      books: [
        makeBook({ id: 'demo-1', title: 'Demo', isDemo: true, format: 'epub' }),
        makeBook({ id: 'real', title: 'Real', format: 'txt', fileSize: bigText().byteLength }),
      ],
      readFile: async () => bigText(),
    });
    expect(report.analyzed).toBe(1);
    expect(report.excludedDemo).toBe(1);
    expect(report.groups).toHaveLength(0);
  });

  it('informa del progreso durante el análisis', async () => {
    const progress: number[] = [];
    const books = [
      makeBook({ id: 'a', title: 'A', format: 'txt', fileSize: bigText().byteLength }),
      makeBook({ id: 'b', title: 'B', format: 'txt', fileSize: bigText().byteLength }),
    ];
    await analyzeLibrary({ books, readFile: async () => bigText(), onProgress: (p) => progress.push(p.done) });
    expect(progress.at(-1)).toBe(2);
    expect(progress.length).toBeGreaterThanOrEqual(3);
  });

  it('formatea tamaños de forma legible', () => {
    expect(formatSize(0)).toBe('0 KB');
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(2048)).toBe('2.0 KB');
    expect(formatSize(1024 * 1024 * 3)).toBe('3.00 MB');
    expect(SMALL_FILE_BYTES).toBe(5120);
  });
});

describe('Revisión · borrado en lote', () => {
  it('borra libros con todo lo asociado y elimina solo las portadas huérfanas', async () => {
    const bytes = bigText();
    const a = makeBook({
      id: 'a',
      title: 'A',
      format: 'txt',
      checksum: 'a',
      fileRef: 'file-a',
      fileSize: bytes.byteLength,
      coverHash: 'cover-a',
      coverRef: 'coverfile:cover-a',
    });
    const b = makeBook({ id: 'b', title: 'B', format: 'txt', checksum: 'b', fileRef: 'file-b', fileSize: 3000 });
    const c = makeBook({
      id: 'c',
      title: 'C',
      format: 'txt',
      checksum: 'c',
      fileRef: 'file-c',
      fileSize: 4000,
      coverHash: 'cover-c',
      coverRef: 'coverfile:cover-c',
    });
    await booksRepository.saveMany([a, b, c]);
    await filesRepository.saveMany([
      { ...makeFile('file-a', 'a', bytes.byteLength) },
      { ...makeFile('file-b', 'b', 3000) },
      { ...makeFile('file-c', 'c', 4000) },
    ]);
    const cover = (id: string, size: number): CoverFile => ({
      id,
      sha256: id,
      width: 300,
      height: 450,
      sourceUrl: 'https://example.com/cover.jpg',
      mime: 'image/jpeg',
      size,
      blob: new Blob([new Uint8Array(size)]),
      createdAt: NOW,
    });
    await coverFilesRepository.saveMany([cover('cover-a', 1200), cover('cover-c', 1300)]);
    const annotation: Annotation = {
      id: 'ann-a',
      bookId: 'a',
      type: 'note',
      locator: 'cfi',
      note: 'Hola',
      createdAt: NOW,
      updatedAt: NOW,
    };
    await annotationsRepository.save(annotation);
    const progress: ReadingProgress = {
      bookId: 'a',
      percentage: 40,
      locator: 'cfi',
      updatedAt: NOW,
      lastOpenedAt: NOW,
    };
    await progressRepository.save(progress);

    const result = await deleteBooks(['a', 'b']);
    expect(result.failed).toEqual([]);
    expect(result.deletedIds.sort()).toEqual(['a', 'b']);
    expect(result.freedBytes).toBe(bytes.byteLength + 3000 + 1200);
    expect(result.removedCovers).toBe(1);

    expect(await booksRepository.get('a')).toBeUndefined();
    expect(await booksRepository.get('b')).toBeUndefined();
    expect(await booksRepository.get('c')).toBeTruthy();
    expect(await filesRepository.get('file-a')).toBeUndefined();
    expect(await filesRepository.get('file-b')).toBeUndefined();
    expect(await filesRepository.get('file-c')).toBeTruthy();
    expect(await annotationsRepository.get('ann-a')).toBeUndefined();
    expect(await progressRepository.get('a')).toBeUndefined();
    expect(await coverFilesRepository.get('cover-a')).toBeUndefined();
    expect(await coverFilesRepository.get('cover-c')).toBeTruthy();
  });

  it('ignora ids que no existen y devuelve el resumen vacío', async () => {
    const result = await deleteBooks(['no-existe']);
    expect(result.deletedIds).toEqual([]);
    expect(result.failed).toEqual([]);
    expect(result.freedBytes).toBe(0);
  });
});
