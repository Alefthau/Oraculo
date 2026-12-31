import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROFILE_ID, ratingKey } from '@/models';
import type { Annotation, Book, BookRating } from '@/models';
import { clearAllData } from '@/storage/db';
import {
  annotationsRepository,
  authorsRepository,
  booksRepository,
  diaryRepository,
  progressRepository,
  ratingsRepository,
} from '@/storage/repositories';
import { resetActiveProfile } from '@/profiles/activeProfile';
import {
  collectWidgetData,
  pinAndroidWidget,
  resolveWidgetCover,
  resetWidgetSyncState,
  scheduleAndroidWidgetsSync,
  supportsAndroidWidgets,
  syncAndroidWidgets,
  MAX_WIDGET_COVER_CHARS,
} from './androidWidgets';

const COVER = 'data:image/png;base64,iVBORw0KGgo=';

async function seedLibrary(): Promise<void> {
  await authorsRepository.save({ id: 'a1', name: 'Marta Salgado' });
  const book: Book = {
    id: 'b1',
    title: 'Cuaderno de faros',
    format: 'epub',
    authorIds: ['a1'],
    tagIds: [],
    coverRef: COVER,
    addedAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    readingStatus: 'reading',
    favorite: false,
  };
  await booksRepository.save(book);
  await progressRepository.save(
    { bookId: 'b1', profileId: DEFAULT_PROFILE_ID, percentage: 42, lastOpenedAt: '2026-12-30T10:00:00.000Z' },
    DEFAULT_PROFILE_ID,
  );
  const annotation: Annotation = {
    id: 'n1',
    bookId: 'b1',
    profileId: DEFAULT_PROFILE_ID,
    type: 'note',
    locator: 'cfi(/6/2)',
    note: 'Una nota guardada',
    createdAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:00:00.000Z',
  };
  await annotationsRepository.save(annotation);
  const rating: BookRating = {
    id: ratingKey(DEFAULT_PROFILE_ID, 'b1'),
    bookId: 'b1',
    profileId: DEFAULT_PROFILE_ID,
    rating: 5,
    createdAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:00:00.000Z',
  };
  await ratingsRepository.save(rating);
  await diaryRepository.save({
    id: 'd1',
    profileId: DEFAULT_PROFILE_ID,
    title: 'Martes de lluvia',
    html: '<p>Leí un rato.</p>',
    plainText: 'Leí un rato.',
    createdAt: '2026-12-30T10:00:00.000Z',
    updatedAt: '2026-12-30T10:00:00.000Z',
  });
}

beforeEach(async () => {
  resetActiveProfile();
  resetWidgetSyncState();
  await clearAllData();
  delete window.PliegoAndroid;
});

afterEach(() => {
  resetWidgetSyncState();
  delete window.PliegoAndroid;
  vi.restoreAllMocks();
});

describe('detección del puente Android', () => {
  it('no está disponible fuera del APK', () => {
    expect(supportsAndroidWidgets()).toBe(false);
    expect(pinAndroidWidget('nowReading')).toBe(false);
  });

  it('exige el método updateWidgets en el puente', () => {
    window.PliegoAndroid = { setTheme: () => undefined };
    expect(supportsAndroidWidgets()).toBe(false);
    window.PliegoAndroid = { updateWidgets: () => true };
    expect(supportsAndroidWidgets()).toBe(true);
  });

  it('sin puente, syncAndroidWidgets no hace nada', async () => {
    await expect(syncAndroidWidgets()).resolves.toBe(false);
  });
});

describe('collectWidgetData', () => {
  it('lee la biblioteca del perfil activo y resuelve las portadas como data URL', async () => {
    await seedLibrary();
    const payload = await collectWidgetData();
    expect(payload.version).toBe(1);
    expect(Number.isNaN(Date.parse(payload.updatedAt))).toBe(false);
    expect(payload.nowReading).toHaveLength(1);
    expect(payload.nowReading[0]).toMatchObject({
      id: 'b1',
      title: 'Cuaderno de faros',
      author: 'Marta Salgado',
      progress: 42,
      route: '/read/b1',
      cover: COVER,
    });
    expect(payload.diary).toHaveLength(1);
    expect(payload.diary[0]).toMatchObject({ id: 'd1', title: 'Martes de lluvia', excerpt: 'Leí un rato.' });
    expect(payload.notes).toHaveLength(1);
    expect(payload.notes[0]).toMatchObject({ id: 'n1', bookTitle: 'Cuaderno de faros', text: 'Una nota guardada' });
    expect(payload.topRated).toHaveLength(1);
    expect(payload.topRated[0]).toMatchObject({ id: 'b1', rating: 5, route: '/book/b1', cover: COVER });
  });

  it('ignora portadas demasiado grandes', async () => {
    await expect(resolveWidgetCover('data:image/png;base64,' + 'A'.repeat(MAX_WIDGET_COVER_CHARS))).resolves.toBeUndefined();
    await expect(resolveWidgetCover(COVER)).resolves.toBe(COVER);
    await expect(resolveWidgetCover(undefined)).resolves.toBeUndefined();
  });
});

describe('syncAndroidWidgets', () => {
  it('llama a PliegoAndroid.updateWidgets con el JSON serializado de los widgets', async () => {
    await seedLibrary();
    const updateWidgets = vi.fn((_json: string) => true);
    window.PliegoAndroid = { updateWidgets };
    await expect(syncAndroidWidgets()).resolves.toBe(true);
    expect(updateWidgets).toHaveBeenCalledTimes(1);
    const raw = updateWidgets.mock.calls[0][0] as string;
    expect(typeof raw).toBe('string');
    const parsed = JSON.parse(raw);
    expect(parsed.nowReading[0].title).toBe('Cuaderno de faros');
    expect(parsed.nowReading[0].progress).toBe(42);
    expect(parsed.nowReading[0].cover).toBe(COVER);
    expect(parsed.diary[0].excerpt).toBe('Leí un rato.');
    expect(parsed.notes[0].text).toBe('Una nota guardada');
    expect(parsed.topRated[0].rating).toBe(5);
  });

  it('devuelve false si el puente rechaza el JSON', async () => {
    window.PliegoAndroid = { updateWidgets: vi.fn((_json: string) => false) };
    await expect(syncAndroidWidgets()).resolves.toBe(false);
  });

  it('agrupa varios cambios seguidos en una sola llamada', async () => {
    await seedLibrary();
    const updateWidgets = vi.fn((_json: string) => true);
    window.PliegoAndroid = { updateWidgets };
    scheduleAndroidWidgetsSync(0);
    scheduleAndroidWidgetsSync(0);
    scheduleAndroidWidgetsSync(0);
    await vi.waitFor(() => expect(updateWidgets).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(JSON.parse(updateWidgets.mock.calls[0][0] as string).nowReading).toHaveLength(1);
  });

  it('pinAndroidWidget pide al sistema el tipo indicado', () => {
    const pinWidget = vi.fn((_kind: string) => true);
    window.PliegoAndroid = { pinWidget };
    expect(pinAndroidWidget('diary')).toBe(true);
    expect(pinWidget).toHaveBeenCalledWith('diary');
    window.PliegoAndroid = { pinWidget: vi.fn((_kind: string) => false) };
    expect(pinAndroidWidget('notes')).toBe(false);
  });
});
