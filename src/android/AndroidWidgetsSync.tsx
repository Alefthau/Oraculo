import { useEffect } from 'react';
import { useLibrary } from '@/library/LibraryContext';
import { useProfiles } from '@/profiles/ProfilesContext';
import { DIARY_CHANGED_EVENT } from '@/services/diary/diaryService';
import {
  cancelScheduledWidgetsSync,
  scheduleAndroidWidgetsSync,
  supportsAndroidWidgets,
} from '@/services/widgets/androidWidgets';

/**
 * Mantiene al día los widgets nativos de Android sin que el usuario haga nada:
 * sincroniza al arrancar la biblioteca y cada vez que cambian los libros,
 * autores, progreso, anotaciones, valoraciones, perfil activo o el diario.
 * En la web y en Windows no hace nada.
 */
export function AndroidWidgetsSync() {
  const { status, books, authors, progress, annotations, ratings } = useLibrary();
  const { activeProfileId } = useProfiles();
  const enabled = status === 'ready' && supportsAndroidWidgets();

  useEffect(() => {
    if (!enabled) return;
    const request = () => scheduleAndroidWidgetsSync();
    const onDiary = () => scheduleAndroidWidgetsSync();
    scheduleAndroidWidgetsSync(60);
    window.addEventListener('pliego:library-changed', request);
    window.addEventListener(DIARY_CHANGED_EVENT, onDiary);
    return () => {
      window.removeEventListener('pliego:library-changed', request);
      window.removeEventListener(DIARY_CHANGED_EVENT, onDiary);
      cancelScheduledWidgetsSync();
    };
  }, [enabled, activeProfileId]);

  useEffect(() => {
    if (!enabled) return;
    scheduleAndroidWidgetsSync();
  }, [enabled, activeProfileId, books, authors, progress, annotations, ratings]);

  return null;
}
