/**
 * Perfiles de usuario del dispositivo.
 *
 * Los libros son compartidos por todos los perfiles; cada perfil tiene su
 * propio progreso de lectura, diario, anotaciones, citas y valoraciones.
 * El perfil por defecto (`default`) existe siempre y recibe los datos que ya
 * había antes de existir los perfiles.
 */
import {
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  PROFILE_CITY_MAX,
  PROFILE_NAME_MAX,
  isProfileColor,
  type ProfileColorKey,
  type UserProfile,
} from '@/models';
import {
  annotationsRepository,
  diaryRepository,
  profilesRepository,
  progressRepository,
  quotesRepository,
  ratingsRepository,
} from '@/storage/repositories';
import { newId } from '@/utils/id';

function nowIso(): string {
  return new Date().toISOString();
}

/** Limpia el nombre del perfil: espacios simples y longitud máxima. */
export function cleanProfileName(raw: string): string {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PROFILE_NAME_MAX);
}

/** Limpia la ciudad del perfil (vacía = sin ciudad). */
export function cleanProfileCity(raw: string | undefined | null): string {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PROFILE_CITY_MAX);
}

export interface ProfileInput {
  name: string;
  color?: ProfileColorKey;
  city?: string;
  useDeviceLocation?: boolean;
}

/** Crea el perfil por defecto si aún no existe y lo devuelve. */
export async function ensureDefaultProfile(): Promise<UserProfile> {
  const existing = await profilesRepository.get(DEFAULT_PROFILE_ID);
  if (existing) return existing;
  const now = nowIso();
  const profile: UserProfile = {
    id: DEFAULT_PROFILE_ID,
    name: DEFAULT_PROFILE_NAME,
    color: 'terracotta',
    createdAt: now,
    updatedAt: now,
  };
  await profilesRepository.save(profile);
  return profile;
}

/** Todos los perfiles, con el perfil por defecto siempre primero. */
export async function listProfiles(): Promise<UserProfile[]> {
  await ensureDefaultProfile();
  const profiles = await profilesRepository.getAll();
  return profiles.sort((a, b) => {
    if (a.id === DEFAULT_PROFILE_ID) return -1;
    if (b.id === DEFAULT_PROFILE_ID) return 1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.name.localeCompare(b.name, 'es');
  });
}

export async function getProfile(id: string): Promise<UserProfile | undefined> {
  return profilesRepository.get(id);
}

/** Crea un perfil nuevo con nombre, color y ciudad. */
export async function createProfile(input: ProfileInput, now: () => Date = () => new Date()): Promise<UserProfile> {
  const name = cleanProfileName(input.name);
  if (!name) throw new Error('El perfil necesita un nombre.');
  const timestamp = now().toISOString();
  const city = cleanProfileCity(input.city);
  const profile: UserProfile = {
    id: newId('profile'),
    name,
    color: isProfileColor(input.color) ? input.color : 'olive',
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  if (city) profile.city = city;
  if (input.useDeviceLocation) profile.useDeviceLocation = true;
  await profilesRepository.save(profile);
  return profile;
}

/** Edita nombre, color, ciudad o permiso de ubicación de un perfil. */
export async function updateProfile(
  profile: UserProfile,
  patch: Partial<ProfileInput>,
  now: () => Date = () => new Date(),
): Promise<UserProfile> {
  const next: UserProfile = { ...profile, updatedAt: now().toISOString() };
  if (patch.name !== undefined) {
    const name = cleanProfileName(patch.name);
    if (!name) throw new Error('El perfil necesita un nombre.');
    next.name = name;
  }
  if (patch.color !== undefined && isProfileColor(patch.color)) next.color = patch.color;
  if (patch.city !== undefined) {
    const city = cleanProfileCity(patch.city);
    if (city) next.city = city;
    else delete next.city;
  }
  if (patch.useDeviceLocation !== undefined) {
    if (patch.useDeviceLocation) next.useDeviceLocation = true;
    else delete next.useDeviceLocation;
  }
  await profilesRepository.save(next);
  return next;
}

/** Borra los datos personales de un perfil (progreso, anotaciones, citas, valoraciones y diario). */
export async function deleteProfileData(profileId: string): Promise<void> {
  await progressRepository.removeByProfile(profileId);
  for (const annotation of await annotationsRepository.getByProfile(profileId)) {
    await annotationsRepository.remove(annotation.id);
  }
  for (const quote of await quotesRepository.getByProfile(profileId)) {
    await quotesRepository.remove(quote.id);
  }
  for (const rating of await ratingsRepository.getByProfile(profileId)) {
    await ratingsRepository.remove(rating.profileId, rating.bookId);
  }
  for (const entry of await diaryRepository.getByProfile(profileId)) {
    await diaryRepository.remove(entry.id);
  }
}

/**
 * Borra un perfil y todo lo suyo. El perfil por defecto no se puede borrar:
 * siempre debe quedar uno al que volver.
 */
export async function deleteProfile(profileId: string): Promise<void> {
  if (profileId === DEFAULT_PROFILE_ID) throw new Error('El perfil por defecto no se puede borrar.');
  const existing = await profilesRepository.get(profileId);
  if (!existing) return;
  await deleteProfileData(profileId);
  await profilesRepository.remove(profileId);
}
