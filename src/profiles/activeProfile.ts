/**
 * Perfil activo en este dispositivo, accesible desde los servicios que no son
 * componentes de React (diario, progreso de lectura, citas…). El contexto de
 * perfiles es quien lo mantiene al día; aquí solo se guarda el valor y se
 * avisa a quien esté suscrito.
 */
import { DEFAULT_PROFILE_ID } from '@/models';

let activeProfileId: string = DEFAULT_PROFILE_ID;
const listeners = new Set<() => void>();

export function getActiveProfileId(): string {
  return activeProfileId;
}

/** Cambia el perfil activo y avisa a los suscriptores. */
export function setActiveProfileId(profileId: string): void {
  const next = profileId || DEFAULT_PROFILE_ID;
  if (next === activeProfileId) return;
  activeProfileId = next;
  for (const listener of listeners) listener();
}

/** Suscripción a los cambios de perfil activo. Devuelve la función para cancelarla. */
export function subscribeActiveProfile(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Vuelve al perfil por defecto (pruebas y borrado total de datos). */
export function resetActiveProfile(): void {
  setActiveProfileId(DEFAULT_PROFILE_ID);
}
