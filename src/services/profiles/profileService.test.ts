import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PROFILE_ID, DEFAULT_PROFILE_NAME } from '@/models';
import { clearAllData } from '@/storage/db';
import {
  annotationsRepository,
  diaryRepository,
  progressRepository,
  profilesRepository,
  quotesRepository,
  ratingsRepository,
} from '@/storage/repositories';
import {
  createProfile,
  deleteProfile,
  deleteProfileData,
  ensureDefaultProfile,
  listProfiles,
  updateProfile,
} from './profileService';
import {
  getActiveProfileId,
  resetActiveProfile,
  setActiveProfileId,
  subscribeActiveProfile,
} from '@/profiles/activeProfile';
beforeEach(async () => {
  await clearAllData();
  resetActiveProfile();
});
describe('servicio de perfiles', () => {
  it('crea el perfil por defecto una sola vez y con nombre Lector', async () => {
    const first = await ensureDefaultProfile();
    expect(first.id).toBe(DEFAULT_PROFILE_ID);
    expect(first.name).toBe(DEFAULT_PROFILE_NAME);
    const second = await ensureDefaultProfile();
    expect(second.createdAt).toBe(first.createdAt);
    expect(await profilesRepository.getAll()).toHaveLength(1);
  });
  it('lista los perfiles con el perfil por defecto siempre primero', async () => {
    await ensureDefaultProfile();
    const ana = await createProfile({ name: '  Ana  ', color: 'teal', city: '  Madrid ' });
    const luis = await createProfile({ name: 'Luis', color: 'indigo' });
    const list = await listProfiles();
    expect(list.map((p) => p.id)).toEqual([DEFAULT_PROFILE_ID, ana.id, luis.id]);
    expect(ana.name).toBe('Ana');
    expect(ana.city).toBe('Madrid');
    expect(ana.color).toBe('teal');
    expect(luis.city).toBeUndefined();
  });
  it('exige un nombre para crear o editar un perfil', async () => {
    await expect(createProfile({ name: '   ' })).rejects.toThrow('nombre');
    const profile = await createProfile({ name: 'Ana' });
    await expect(updateProfile(profile, { name: '  ' })).rejects.toThrow('nombre');
  });
  it('edita nombre, color, ciudad y permiso de ubicación', async () => {
    const profile = await createProfile({ name: 'Ana', color: 'olive', city: 'Sevilla' });
    const updated = await updateProfile(profile, {
      name: ' Ana María ',
      color: 'plum',
      city: 'Valencia',
      useDeviceLocation: true,
    });
    expect(updated.name).toBe('Ana María');
    expect(updated.color).toBe('plum');
    expect(updated.city).toBe('Valencia');
    expect(updated.useDeviceLocation).toBe(true);
    expect(updated.id).toBe(profile.id);
    expect((await profilesRepository.get(profile.id))?.name).toBe('Ana María');
    const cleared = await updateProfile(updated, { city: '', useDeviceLocation: false });
    expect(cleared.city).toBeUndefined();
    expect(cleared.useDeviceLocation).toBeUndefined();
  });
  it('no permite borrar el perfil por defecto', async () => {
    await ensureDefaultProfile();
    await expect(deleteProfile(DEFAULT_PROFILE_ID)).rejects.toThrow('por defecto');
    expect(await profilesRepository.get(DEFAULT_PROFILE_ID)).toBeDefined();
  });
  it('borrar un perfil elimina solo sus datos personales y deja los libros y los demás perfiles', async () => {
    await ensureDefaultProfile();
    const ana = await createProfile({ name: 'Ana' });
    const luis = await createProfile({ name: 'Luis' });
    await progressRepository.save({ bookId: 'libro-1', percentage: 40, lastOpenedAt: '2026-12-01T10:00:00.000Z' }, ana.id);
    await progressRepository.save({ bookId: 'libro-1', percentage: 80, lastOpenedAt: '2026-12-01T10:00:00.000Z' }, luis.id);
    await annotationsRepository.save({
      id: 'ann-ana',
      bookId: 'libro-1',
      profileId: ana.id,
      type: 'note',
      locator: 'cfi',
      quote: 'Hola',
      color: 'yellow',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    await annotationsRepository.save({
      id: 'ann-luis',
      bookId: 'libro-1',
      profileId: luis.id,
      type: 'note',
      locator: 'cfi',
      quote: 'Hola',
      color: 'yellow',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    await quotesRepository.save({
      id: 'quote-ana',
      bookId: 'libro-1',
      profileId: ana.id,
      text: 'Una cita de Ana.',
      source: 'manual',
      createdAt: '2026-12-01T10:00:00.000Z',
    });
    await quotesRepository.save({
      id: 'quote-luis',
      bookId: 'libro-1',
      profileId: luis.id,
      text: 'Una cita de Luis.',
      source: 'manual',
      createdAt: '2026-12-01T10:00:00.000Z',
    });
    await ratingsRepository.save({
      id: `${ana.id}:libro-1`,
      bookId: 'libro-1',
      profileId: ana.id,
      rating: 4,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    await ratingsRepository.save({
      id: `${luis.id}:libro-1`,
      bookId: 'libro-1',
      profileId: luis.id,
      rating: 5,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    await diaryRepository.save({
      id: 'diary-ana',
      profileId: ana.id,
      title: 'Ana',
      html: '<p>Hola</p>',
      plainText: 'Hola',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    await diaryRepository.save({
      id: 'diary-luis',
      profileId: luis.id,
      title: 'Luis',
      html: '<p>Hola</p>',
      plainText: 'Hola',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    await deleteProfile(ana.id);
    expect(await profilesRepository.get(ana.id)).toBeUndefined();
    expect(await profilesRepository.get(luis.id)).toBeDefined();
    expect(await progressRepository.getAll()).toHaveLength(1);
    expect(await progressRepository.get('libro-1', luis.id)).toBeDefined();
    expect(await progressRepository.get('libro-1', ana.id)).toBeUndefined();
    expect((await annotationsRepository.getAll()).map((a) => a.id)).toEqual(['ann-luis']);
    expect((await quotesRepository.getAll()).map((q) => q.id)).toEqual(['quote-luis']);
    expect((await ratingsRepository.getAll()).map((r) => r.id)).toEqual([`${luis.id}:libro-1`]);
    expect((await diaryRepository.getAll()).map((d) => d.id)).toEqual(['diary-luis']);
  });
  it('deleteProfileData limpia los datos personales sin borrar el perfil', async () => {
    const ana = await createProfile({ name: 'Ana' });
    await progressRepository.save({ bookId: 'libro-1', percentage: 40, lastOpenedAt: '2026-12-01T10:00:00.000Z' }, ana.id);
    await deleteProfileData(ana.id);
    expect(await progressRepository.getByProfile(ana.id)).toEqual([]);
    expect(await profilesRepository.get(ana.id)).toBeDefined();
  });
  it('borrar un perfil que no existe no falla', async () => {
    await expect(deleteProfile('no-existe')).resolves.toBeUndefined();
  });
});
describe('perfil activo', () => {
  it('empieza en el perfil por defecto, avisa a los suscriptores y se puede reiniciar', () => {
    expect(getActiveProfileId()).toBe(DEFAULT_PROFILE_ID);
    const listener = vi.fn();
    const unsubscribe = subscribeActiveProfile(listener);
    setActiveProfileId('perfil-ana');
    expect(getActiveProfileId()).toBe('perfil-ana');
    expect(listener).toHaveBeenCalledTimes(1);
    // Repetir el mismo valor no vuelve a avisar.
    setActiveProfileId('perfil-ana');
    expect(listener).toHaveBeenCalledTimes(1);
    resetActiveProfile();
    expect(getActiveProfileId()).toBe(DEFAULT_PROFILE_ID);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    setActiveProfileId('perfil-luis');
    expect(listener).toHaveBeenCalledTimes(2);
  });
  it('un valor vacío vuelve al perfil por defecto', () => {
    setActiveProfileId('perfil-ana');
    setActiveProfileId('');
    expect(getActiveProfileId()).toBe(DEFAULT_PROFILE_ID);
  });
});
