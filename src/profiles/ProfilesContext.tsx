import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { DEFAULT_PROFILE_ID, type UserProfile } from '@/models';
import {
  cleanProfileName,
  createProfile as createProfileInDb,
  deleteProfile as deleteProfileInDb,
  ensureDefaultProfile,
  listProfiles,
  updateProfile as updateProfileInDb,
  type ProfileInput,
} from '@/services/profiles/profileService';
import { getSetting, setSetting, SETTING_KEYS } from '@/storage/settingsStorage';
import { setActiveProfileId } from './activeProfile';

export interface ProfilesContextValue {
  profiles: UserProfile[];
  activeProfile: UserProfile;
  activeProfileId: string;
  /** False hasta que se han leído los perfiles de IndexedDB. */
  isLoaded: boolean;
  switchProfile: (profileId: string) => Promise<void>;
  createProfile: (input: ProfileInput) => Promise<UserProfile>;
  updateProfile: (profileId: string, patch: Partial<ProfileInput>) => Promise<UserProfile>;
  deleteProfile: (profileId: string) => Promise<void>;
  /** Relee los perfiles y el perfil activo (tras un borrado total de datos). */
  reloadProfiles: () => Promise<void>;
}

const FALLBACK_PROFILE: UserProfile = {
  id: DEFAULT_PROFILE_ID,
  name: 'Lector',
  color: 'terracotta',
  createdAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
};

const ProfilesContext = createContext<ProfilesContextValue | null>(null);

export function ProfilesProvider({ children }: { children: ReactNode }) {
  const [profiles, setProfiles] = useState<UserProfile[]>([FALLBACK_PROFILE]);
  const [activeProfileId, setActiveId] = useState<string>(DEFAULT_PROFILE_ID);
  const [isLoaded, setIsLoaded] = useState(false);
  const profilesRef = useRef(profiles);
  profilesRef.current = profiles;

  const applyProfiles = useCallback(async (preferredId?: string) => {
    const list = await listProfiles();
    let nextId = preferredId;
    if (!nextId) {
      try {
        nextId = await getSetting<string>(SETTING_KEYS.activeProfileId);
      } catch {
        nextId = undefined;
      }
    }
    if (!nextId || !list.some((profile) => profile.id === nextId)) nextId = DEFAULT_PROFILE_ID;
    setActiveProfileId(nextId);
    setProfiles(list);
    setActiveId(nextId);
    return list;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await ensureDefaultProfile();
        const list = await applyProfiles();
        if (cancelled || list.length === 0) return;
      } catch (error) {
        console.warn('[Pliego] No se pudieron leer los perfiles; se usará el perfil por defecto.', error);
      } finally {
        if (!cancelled) setIsLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyProfiles]);

  const switchProfile = useCallback(async (profileId: string) => {
    const exists = profilesRef.current.some((profile) => profile.id === profileId);
    if (!exists) throw new Error('El perfil ya no existe.');
    setActiveProfileId(profileId);
    setActiveId(profileId);
    try {
      await setSetting(SETTING_KEYS.activeProfileId, profileId);
    } catch {
      // El perfil activo ya está aplicado en memoria aunque no se pueda guardar.
    }
  }, []);

  const createProfile = useCallback(async (input: ProfileInput) => {
    const profile = await createProfileInDb(input);
    setProfiles((prev) => [...prev, profile]);
    return profile;
  }, []);

  const updateProfile = useCallback(async (profileId: string, patch: Partial<ProfileInput>) => {
    const current = profilesRef.current.find((profile) => profile.id === profileId);
    if (!current) throw new Error('El perfil ya no existe.');
    if (patch.name !== undefined && !cleanProfileName(patch.name)) throw new Error('El perfil necesita un nombre.');
    const updated = await updateProfileInDb(current, patch);
    setProfiles((prev) => prev.map((profile) => (profile.id === updated.id ? updated : profile)));
    return updated;
  }, []);

  const deleteProfile = useCallback(
    async (profileId: string) => {
      await deleteProfileInDb(profileId);
      setProfiles((prev) => prev.filter((profile) => profile.id !== profileId));
      if (activeProfileId === profileId) {
        await switchProfile(DEFAULT_PROFILE_ID);
      }
    },
    [activeProfileId, switchProfile],
  );

  const reloadProfiles = useCallback(async () => {
    try {
      await ensureDefaultProfile();
      await applyProfiles();
    } catch (error) {
      console.warn('[Pliego] No se pudieron recargar los perfiles.', error);
    }
  }, [applyProfiles]);

  const activeProfile = useMemo(
    () => profiles.find((profile) => profile.id === activeProfileId) ?? profiles[0] ?? FALLBACK_PROFILE,
    [profiles, activeProfileId],
  );

  const value = useMemo<ProfilesContextValue>(
    () => ({
      profiles,
      activeProfile,
      activeProfileId,
      isLoaded,
      switchProfile,
      createProfile,
      updateProfile,
      deleteProfile,
      reloadProfiles,
    }),
    [profiles, activeProfile, activeProfileId, isLoaded, switchProfile, createProfile, updateProfile, deleteProfile, reloadProfiles],
  );

  return <ProfilesContext.Provider value={value}>{children}</ProfilesContext.Provider>;
}

export function useProfiles(): ProfilesContextValue {
  const context = useContext(ProfilesContext);
  if (!context) throw new Error('useProfiles debe usarse dentro de <ProfilesProvider>');
  return context;
}
