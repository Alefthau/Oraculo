import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Preferences, ReadingPreferences, TranslationPreferences } from '@/models';
import { getSetting, setSetting, SETTING_KEYS } from '@/storage/settingsStorage';
import { DEFAULT_PREFERENCES, applyPreferencesToDocument, normalizePreferences } from './preferences';

interface PreferencesContextValue {
  preferences: Preferences;
  /** False hasta que se han leído de IndexedDB. */
  isLoaded: boolean;
  updatePreferences: (patch: Partial<Preferences>) => Promise<void>;
  updateReading: (patch: Partial<ReadingPreferences>) => Promise<void>;
  updateTranslation: (patch: Partial<TranslationPreferences>) => Promise<void>;
  resetPreferences: () => Promise<void>;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [isLoaded, setIsLoaded] = useState(false);
  const currentRef = useRef(preferences);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const stored = await getSetting<unknown>(SETTING_KEYS.preferences);
        if (cancelled) return;
        const next = normalizePreferences(stored);
        currentRef.current = next;
        setPreferences(next);
      } catch (error) {
        console.warn('[Pliego] No se pudieron leer las preferencias; se usarán las de por defecto.', error);
      } finally {
        if (!cancelled) setIsLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    applyPreferencesToDocument(preferences);
  }, [preferences]);

  const commit = useCallback(async (next: Preferences) => {
    const previous = currentRef.current;
    currentRef.current = next;
    setPreferences(next);
    try {
      await setSetting(SETTING_KEYS.preferences, next);
    } catch (error) {
      currentRef.current = previous;
      setPreferences(previous);
      throw error;
    }
  }, []);

  const updatePreferences = useCallback(
    async (patch: Partial<Preferences>) => {
      await commit(normalizePreferences({ ...currentRef.current, ...patch }));
    },
    [commit],
  );

  const updateReading = useCallback(
    async (patch: Partial<ReadingPreferences>) => {
      await commit(normalizePreferences({ ...currentRef.current, reading: { ...currentRef.current.reading, ...patch } }));
    },
    [commit],
  );

  const updateTranslation = useCallback(
    async (patch: Partial<TranslationPreferences>) => {
      await commit(
        normalizePreferences({
          ...currentRef.current,
          translation: { ...currentRef.current.translation, ...patch },
        }),
      );
    },
    [commit],
  );

  const resetPreferences = useCallback(async () => {
    await commit({
      ...DEFAULT_PREFERENCES,
      reading: { ...DEFAULT_PREFERENCES.reading },
      translation: { ...DEFAULT_PREFERENCES.translation },
    });
  }, [commit]);

  const value = useMemo<PreferencesContextValue>(
    () => ({ preferences, isLoaded, updatePreferences, updateReading, updateTranslation, resetPreferences }),
    [preferences, isLoaded, updatePreferences, updateReading, updateTranslation, resetPreferences],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const context = useContext(PreferencesContext);
  if (!context) throw new Error('usePreferences debe usarse dentro de <PreferencesProvider>');
  return context;
}
