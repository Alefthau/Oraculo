import type { ID, ISODateString } from './common';

/**
 * Perfiles de usuario del dispositivo. Los libros son compartidos por todos
 * los perfiles; cada uno guarda su propio progreso, diario, anotaciones,
 * citas y valoraciones.
 */
export const PROFILE_COLORS = ['terracotta', 'olive', 'indigo', 'plum', 'ochre', 'teal'] as const;
export type ProfileColorKey = (typeof PROFILE_COLORS)[number];

export const PROFILE_COLOR_HEX: Record<ProfileColorKey, string> = {
  terracotta: '#b4552d',
  olive: '#6b7f3a',
  indigo: '#3f5a8a',
  plum: '#7a4468',
  ochre: '#b07d1f',
  teal: '#2f7d7a',
};

export const PROFILE_COLOR_LABELS: Record<ProfileColorKey, string> = {
  terracotta: 'Terracota',
  olive: 'Oliva',
  indigo: 'Índigo',
  plum: 'Ciruela',
  ochre: 'Ocre',
  teal: 'Verde azulado',
};

export function isProfileColor(value: unknown): value is ProfileColorKey {
  return typeof value === 'string' && (PROFILE_COLORS as readonly string[]).includes(value);
}

export interface UserProfile {
  id: ID;
  /** Nombre que aparece en el saludo y en la lista de usuarios. */
  name: string;
  /** Color del avatar y de las marcas del perfil. */
  color: ProfileColorKey;
  /** Ciudad para el tiempo del saludo (se busca con la geocodificación de Open-Meteo). */
  city?: string;
  /** Si el usuario lo permite, usar la ubicación del dispositivo antes que la ciudad. */
  useDeviceLocation?: boolean;
  createdAt: ISODateString;
  updatedAt: ISODateString;
}

/** Identificador fijo del perfil que existe siempre. */
export const DEFAULT_PROFILE_ID = 'default';
export const DEFAULT_PROFILE_NAME = 'Lector';
export const PROFILE_NAME_MAX = 40;
export const PROFILE_CITY_MAX = 80;
