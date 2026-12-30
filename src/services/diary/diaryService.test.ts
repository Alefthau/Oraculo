import { beforeEach, describe, expect, it } from 'vitest';
import { clearAllData, DB_VERSION, STORES } from '@/storage/db';
import { diaryRepository } from '@/storage/repositories';
import {
  createDiaryEntry,
  deleteDiaryEntry,
  diaryDisplayTitle,
  diaryExcerpt,
  getDiaryEntry,
  isDiaryEntryEmpty,
  listDiaryEntries,
  saveDiaryEntry,
  searchDiaryEntries,
} from './diaryService';

beforeEach(async () => {
  await clearAllData();
});

describe('almacén del diario', () => {
  it('la base de datos sube a la versión 8 y conserva el almacén diaryEntries junto a los demás', () => {
    expect(DB_VERSION).toBe(8);
    expect(STORES.diaryEntries).toBe('diaryEntries');
    expect(STORES.books).toBe('books');
    expect(STORES.fieldSources).toBe('fieldSources');
    expect(STORES.providerCache).toBe('providerCache');
  });
});

describe('repositorio del diario: crear, leer, ordenar, editar y borrar', () => {
  it('crea una entrada, la guarda saneada y la recupera', async () => {
    const entry = await createDiaryEntry({ title: '  Mi primer día  ', html: '<p onclick="x()">Hola <strong>mundo</strong></p><script>mal()</script>' });
    expect(entry.id).toMatch(/^diary_/);
    expect(entry.title).toBe('Mi primer día');
    expect(entry.html).toBe('<p>Hola <strong>mundo</strong></p>');
    expect(entry.plainText).toBe('Hola mundo');
    const stored = await getDiaryEntry(entry.id);
    expect(stored).toEqual(entry);
    expect((await diaryRepository.getAll()).length).toBe(1);
  });

  it('lista las entradas de la más reciente a la más antigua por última edición', async () => {
    const t1 = () => new Date('2026-12-01T10:00:00.000Z');
    const t2 = () => new Date('2026-12-02T10:00:00.000Z');
    const t3 = () => new Date('2026-12-03T10:00:00.000Z');
    const first = await createDiaryEntry({ title: 'Primera', html: '<p>uno</p>' }, t1);
    const second = await createDiaryEntry({ title: 'Segunda', html: '<p>dos</p>' }, t2);
    await createDiaryEntry({ title: 'Tercera', html: '<p>tres</p>' }, t3);
    expect((await listDiaryEntries()).map((entry) => entry.title)).toEqual(['Tercera', 'Segunda', 'Primera']);
    // Editar la primera la sube al principio.
    await saveDiaryEntry(first.id, { title: 'Primera (editada)', html: '<p>uno más</p>' }, () => new Date('2026-12-04T10:00:00.000Z'));
    const ordered = await listDiaryEntries();
    expect(ordered.map((entry) => entry.title)).toEqual(['Primera (editada)', 'Tercera', 'Segunda']);
    expect(ordered[0].id).toBe(first.id);
    expect(ordered[2].id).toBe(second.id);
  });

  it('editar conserva la fecha de creación y actualiza la de modificación', async () => {
    const created = await createDiaryEntry({ title: 'Nota', html: '<p>texto</p>' }, () => new Date('2026-12-01T10:00:00.000Z'));
    const saved = await saveDiaryEntry(created.id, { title: 'Nota 2', html: '<p>texto nuevo</p>' }, () => new Date('2026-12-05T10:00:00.000Z'));
    expect(saved?.createdAt).toBe('2026-12-01T10:00:00.000Z');
    expect(saved?.updatedAt).toBe('2026-12-05T10:00:00.000Z');
    expect(saved?.title).toBe('Nota 2');
    expect(saved?.plainText).toBe('texto nuevo');
  });

  it('guardar una entrada que ya no existe devuelve undefined', async () => {
    expect(await saveDiaryEntry('no-existe', { title: 'x', html: '<p>x</p>' })).toBeUndefined();
  });

  it('borrar elimina la entrada del almacén', async () => {
    const entry = await createDiaryEntry({ title: 'Adiós', html: '<p>hasta luego</p>' });
    await deleteDiaryEntry(entry.id);
    expect(await getDiaryEntry(entry.id)).toBeUndefined();
    expect(await listDiaryEntries()).toEqual([]);
  });

  it('busca por título y por texto sin distinguir mayúsculas ni acentos', async () => {
    await createDiaryEntry({ title: 'Ciencia ficción', html: '<p>Leí Dune otra vez.</p>' });
    await createDiaryEntry({ title: 'Cocina', html: '<p>Receta de tortilla.</p>' });
    const entries = await listDiaryEntries();
    expect(searchDiaryEntries(entries, 'DUNE').map((entry) => entry.title)).toEqual(['Ciencia ficción']);
    expect(searchDiaryEntries(entries, 'ciencia ficcion').map((entry) => entry.title)).toEqual(['Ciencia ficción']);
    expect(searchDiaryEntries(entries, 'tortilla').map((entry) => entry.title)).toEqual(['Cocina']);
    expect(searchDiaryEntries(entries, 'nada')).toEqual([]);
    expect(searchDiaryEntries(entries, '  ')).toHaveLength(2);
  });

  it('detecta entradas vacías y calcula título y adelanto para el listado', async () => {
    expect(isDiaryEntryEmpty({ title: '  ', html: '<p><br></p>' })).toBe(true);
    expect(isDiaryEntryEmpty({ title: '', html: '<p>Algo</p>' })).toBe(false);
    const entry = await createDiaryEntry({ title: '', html: `<p>${'palabra '.repeat(40)}</p>` });
    expect(diaryDisplayTitle(entry)).toBe('Sin título');
    expect(diaryExcerpt(entry, 40).endsWith('…')).toBe(true);
    expect(diaryExcerpt({ plainText: '' })).toBe('Sin texto. Entra para escribir.');
  });
});
