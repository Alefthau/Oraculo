import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Author, Book, Series } from '@/models';
import type { DeviceFolderEntry, DeviceFolderHandle } from './deviceFolder';
import { readEpubMetadata, writeEpubMetadata, type EpubMetadataSnapshot } from './epubMetadata';
import { applyFolderMetadataPlan, normalizeForCompare, planChangesForBook, planFolderMetadata } from './folderMetadata';

function fixtureBytes(name = 'cuaderno-de-faros.epub'): Uint8Array {
  return new Uint8Array(readFileSync(resolve(process.cwd(), 'tests/fixtures', name)));
}
const AUTHORS: Record<string, Author> = {
  'author-1': { id: 'author-1', name: 'Marta Salgado' },
  'author-2': { id: 'author-2', name: 'Otra Autora' },
};
const SERIES: Record<string, Series> = {
  'series-1': {
    id: 'series-1',
    name: 'Crónicas del faro',
    normalizedName: 'cronicas del faro',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
  },
};
function makeBook(overrides: Partial<Book> = {}): Book {
  const now = '2026-01-01T10:00:00.000Z';
  return {
    id: 'book-1',
    title: 'Cuaderno de faros',
    format: 'epub',
    authorIds: ['author-1'],
    tagIds: [],
    addedAt: now,
    updatedAt: now,
    readingStatus: 'unread',
    favorite: false,
    ...overrides,
  };
}
const CURRENT: EpubMetadataSnapshot = {
  title: 'Cuaderno de faros',
  authors: ['Marta Salgado'],
  publisher: 'Ediciones del Acantilado',
  language: 'es',
  description: 'Cuatro capítulos sobre un farero.',
  publishDate: '2024-03-15',
  hasCover: true,
};

describe('comparación de metadatos', () => {
  it('normaliza tildes, mayúsculas y signos', () => {
    expect(normalizeForCompare('  El Niño  de los Ojos ')).toBe('el nino de los ojos');
    expect(normalizeForCompare('Crónicas-del-faro')).toBe('cronicas del faro');
    expect(normalizeForCompare(undefined)).toBe('');
  });
});

describe('plan de cambios para un libro', () => {
  it('propone solo los campos que difieren', () => {
    const book = makeBook({
      title: 'Cuaderno de faros (edición revisada)',
      publisher: 'Ediciones del Acantilado',
      language: 'es',
      description: 'Cuatro capítulos sobre un farero.',
      publicationDate: '2024-03-15',
      isbn: '9788401234567',
      seriesId: 'series-1',
      seriesIndex: 2,
    });
    const plan = planChangesForBook(book, CURRENT, AUTHORS, SERIES);
    expect(plan.lockedFields).toEqual([]);
    expect(plan.changes.map((change) => change.field)).toEqual(['title', 'isbn', 'series']);
    expect(plan.changes.find((change) => change.field === 'isbn')).toMatchObject({ label: 'ISBN', to: '9788401234567' });
    expect(plan.changes.find((change) => change.field === 'series')).toMatchObject({ to: 'Crónicas del faro · 2' });
    expect(plan.update.title).toBe('Cuaderno de faros (edición revisada)');
    expect(plan.update.seriesName).toBe('Crónicas del faro');
    expect(plan.update.seriesIndex).toBe(2);
    expect(plan.update.publisher).toBeUndefined();
  });
  it('no toca los campos bloqueados y los apunta aparte', () => {
    const book = makeBook({
      title: 'Otro título',
      publisher: 'Otra editorial',
      lockedFields: ['title', 'publisher'],
    });
    const plan = planChangesForBook(book, CURRENT, AUTHORS, SERIES);
    expect(plan.changes).toEqual([]);
    expect(plan.lockedFields.sort()).toEqual(['publisher', 'title']);
    expect(plan.update).toEqual({});
  });
  it('añade la autoría nueva como lista', () => {
    const book = makeBook({ authorIds: ['author-1', 'author-2'] });
    const plan = planChangesForBook(book, CURRENT, AUTHORS, SERIES);
    expect(plan.changes).toHaveLength(1);
    expect(plan.changes[0]).toMatchObject({ field: 'authors', label: 'Autoría', to: 'Marta Salgado, Otra Autora' });
    expect(plan.update.authors).toEqual(['Marta Salgado', 'Otra Autora']);
  });
});

describe('plan de metadatos de una carpeta', () => {
  it('empareja por nombre de archivo, por checksum y por título y autoría', async () => {
    const epub = fixtureBytes();
    const epubName = await writeEpubMetadata(epub, { title: 'Libro por nombre' });
    const epubChecksum = await writeEpubMetadata(epub, { title: 'Libro por checksum' });
    const digest = await crypto.subtle.digest(
      'SHA-256',
      epubChecksum.buffer.slice(epubChecksum.byteOffset, epubChecksum.byteOffset + epubChecksum.byteLength) as ArrayBuffer,
    );
    const checksum = Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    const entries: DeviceFolderEntry[] = [
      { index: 0, path: 'por-nombre.epub', name: 'por-nombre.epub', size: epub.byteLength },
      { index: 1, path: 'por-checksum.epub', name: 'por-checksum.epub', size: epub.byteLength },
      { index: 2, path: 'por-titulo.epub', name: 'por-titulo.epub', size: epub.byteLength },
      { index: 3, path: 'sin-coincidencia.epub', name: 'sin-coincidencia.epub', size: epub.byteLength },
      { index: 4, path: 'roto.epub', name: 'roto.epub', size: 3 },
      { index: 5, path: 'notas.txt', name: 'notas.txt', size: 3 },
    ];
    const otherBook = await writeEpubMetadata(epub, { title: 'Un libro que no está en Pliego', authors: ['Nadie'] });
    const folder: DeviceFolderHandle = { platform: 'desktop', name: 'Carpeta', writable: true, entries };
    const readFile = async (entry: DeviceFolderEntry) => {
      if (entry.name === 'roto.epub') return new Uint8Array([1, 2, 3]);
      if (entry.name === 'sin-coincidencia.epub') return otherBook;
      if (entry.name === 'por-nombre.epub') return epubName;
      if (entry.name === 'por-checksum.epub') return epubChecksum;
      return epub;
    };
    const books: Book[] = [
      makeBook({ id: 'by-name', title: 'Nombre', fileName: 'por-nombre.epub' }),
      makeBook({ id: 'by-checksum', title: 'Checksum', checksum }),
      makeBook({ id: 'by-title', title: 'Cuaderno de faros', authorIds: ['author-1'], fileName: 'otro-nombre.epub' }),
    ];
    const progress = vi.fn();
    const plan = await planFolderMetadata(folder, {
      books,
      authorsById: AUTHORS,
      seriesById: SERIES,
      readFile,
      onProgress: progress,
    });
    expect(progress).toHaveBeenCalled();
    expect(plan.unreadable).toBe(1);
    expect(plan.unmatched).toBe(1);
    expect(plan.items).toHaveLength(3);
    expect(plan.items.find((item) => item.entry.path === 'por-nombre.epub')?.matchReason).toBe('fileName');
    expect(plan.items.find((item) => item.entry.path === 'por-nombre.epub')?.book.id).toBe('by-name');
    expect(plan.items.find((item) => item.entry.path === 'por-checksum.epub')?.matchReason).toBe('checksum');
    expect(plan.items.find((item) => item.entry.path === 'por-titulo.epub')?.matchReason).toBe('title');
    expect(plan.items.find((item) => item.entry.path === 'por-titulo.epub')?.changes).toEqual([]);
  });
  it('empareja por el nombre guardado del archivo y enseña el campo bloqueado que difiere', async () => {
    const epub = fixtureBytes();
    const stored = await writeEpubMetadata(epub, { title: 'Cuaderno de faros (borrador)', publisher: 'Autoedición' });
    const entries: DeviceFolderEntry[] = [
      { index: 0, path: 'cuaderno-de-faros.epub', name: 'cuaderno-de-faros.epub', size: stored.byteLength },
    ];
    const folder: DeviceFolderHandle = { platform: 'desktop', name: 'Carpeta', writable: true, entries };
    const books: Book[] = [
      makeBook({
        id: 'b1',
        title: 'Cuaderno de faros (edición de Pliego)',
        fileRef: 'file-1',
        lockedFields: ['title'],
        publisher: 'Ediciones del Acantilado',
      }),
    ];
    const plan = await planFolderMetadata(folder, {
      books,
      authorsById: AUTHORS,
      seriesById: SERIES,
      fileNames: { 'file-1': 'cuaderno-de-faros.epub' },
      readFile: async () => stored,
    });
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0].matchReason).toBe('fileName');
    expect(plan.items[0].changes.map((change) => change.field)).toEqual(['publisher']);
    expect(plan.items[0].lockedFields).toEqual(['title']);
    expect(plan.items[0].lockedChanges).toEqual([
      {
        field: 'title',
        label: 'Título',
        from: 'Cuaderno de faros (borrador)',
        to: 'Cuaderno de faros (edición de Pliego)',
      },
    ]);
  });
});

describe('escritura de los metadatos en la carpeta', () => {
  afterEach(() => {
    delete window.PliegoDesktop;
  });
  function desktopFolder(bytes: Uint8Array) {
    const stored = new Map<number, Uint8Array>([[0, bytes]]);
    const written: Array<{ index: number; base64: string }> = [];
    window.PliegoDesktop = {
      platform: 'win32',
      pickFolder: async () => ({
        name: 'Carpeta',
        path: 'C:/Carpeta',
        files: [{ index: 0, path: 'cuaderno.epub', name: 'cuaderno.epub', size: bytes.byteLength }],
      }),
      readFolderFile: async (index: number) => new Uint8Array(stored.get(index) ?? new Uint8Array()),
      writeFolderFile: async (index: number, data: Uint8Array) => {
        stored.set(index, new Uint8Array(data));
        written.push({ index, base64: btoa(String.fromCharCode(...data)) });
        return { ok: true, backup: 'cuaderno.epub.pliego-bak' };
      },
      deleteFolderFile: async () => ({ ok: true }),
    };
    const folder: DeviceFolderHandle = {
      platform: 'desktop',
      name: 'Carpeta',
      writable: true,
      entries: [{ index: 0, path: 'cuaderno.epub', name: 'cuaderno.epub', size: bytes.byteLength }],
    };
    return { folder, stored, written };
  }
  it('escribe los cambios en el EPUB de la carpeta y respeta los campos bloqueados', async () => {
    const original = fixtureBytes();
    const { folder, stored } = desktopFolder(original);
    const book = makeBook({
      title: 'Cuaderno de faros (revisado)',
      fileName: 'cuaderno.epub',
      publisher: 'Nueva Editorial',
      language: 'es',
      description: 'Cuatro capítulos sobre un farero, una tormenta y la luz que no se apaga.',
      publicationDate: '2024-03-15',
      authorIds: ['author-1'],
      lockedFields: ['publisher'],
      seriesId: 'series-1',
      seriesIndex: 1,
    });
    const plan = await planFolderMetadata(folder, {
      books: [book],
      authorsById: AUTHORS,
      seriesById: SERIES,
      readFile: async () => original,
    });
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0].lockedFields).toEqual(['publisher']);
    expect(plan.items[0].changes.map((change) => change.field).sort()).toEqual(['series', 'title']);
    const result = await applyFolderMetadataPlan(folder, plan.items[0], { authorsById: AUTHORS, seriesById: SERIES });
    expect(result).toEqual({ ok: true, backup: 'cuaderno.epub.pliego-bak' });
    const after = await readEpubMetadata(stored.get(0)!);
    expect(after.title).toBe('Cuaderno de faros (revisado)');
    expect(after.publisher).toBe('Ediciones del Acantilado');
    expect(after.seriesName).toBe('Crónicas del faro');
    expect(after.seriesIndex).toBe(1);
    expect(after.authors).toEqual(['Marta Salgado']);
  });
  it('no reescribe nada si el archivo ya está al día', async () => {
    const original = fixtureBytes();
    const { folder, written } = desktopFolder(original);
    const book = makeBook({ publisher: 'Ediciones del Acantilado', language: 'es', publicationDate: '2024-03-15' });
    const plan = await planFolderMetadata(folder, {
      books: [book],
      authorsById: AUTHORS,
      seriesById: SERIES,
      readFile: async () => original,
    });
    expect(plan.items[0].changes).toEqual([]);
    const result = await applyFolderMetadataPlan(folder, plan.items[0], { authorsById: AUTHORS, seriesById: SERIES });
    expect(result.ok).toBe(true);
    expect(written).toHaveLength(0);
  });
  it('informa del error si la carpeta es de solo lectura', async () => {
    const original = fixtureBytes();
    const { folder } = desktopFolder(original);
    const readonly: DeviceFolderHandle = { ...folder, writable: false };
    const book = makeBook({ title: 'Otro título', fileName: 'cuaderno.epub' });
    const plan = await planFolderMetadata(readonly, {
      books: [book],
      authorsById: AUTHORS,
      seriesById: SERIES,
      readFile: async () => original,
    });
    const result = await applyFolderMetadataPlan(readonly, plan.items[0], { authorsById: AUTHORS, seriesById: SERIES });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/no permite escribir/);
  });
  it('el EPUB escrito por la herramienta se puede volver a leer con el escritor de metadatos', async () => {
    const original = fixtureBytes();
    const next = await writeEpubMetadata(original, { title: 'Ida y vuelta', isbn: '9788401234567' });
    const zip = await JSZip.loadAsync(next);
    const opf = await zip.files['OEBPS/content.opf'].async('string');
    expect(opf).toMatch(/xmlns:opf="http:\/\/www\.idpf\.org\/2007\/opf"/);
    expect((await readEpubMetadata(next)).isbn).toBe('9788401234567');
  });
});
