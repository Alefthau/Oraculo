import { HashRouter } from 'react-router-dom';
import { ToastProvider } from '@/components/ui/Toast';
import { TranslationNotice } from '@/components/translation/TranslationNotice';
import { DesktopImportBridge } from '@/desktop/DesktopImportBridge';
import { AndroidWidgetsSync } from '@/android/AndroidWidgetsSync';
import { LibraryProvider } from '@/library/LibraryContext';
import { ProfilesProvider } from '@/profiles/ProfilesContext';
import { AppRoutes } from '@/navigation/AppRouter';
import { PreferencesProvider } from '@/settings/PreferencesContext';
import { PwaUpdater } from '@/pwa/PwaUpdater';
import { AppErrorBoundary } from './AppErrorBoundary';
import { captureBoxCallbackFromLocation } from '@/cloud';

// Vuelta de Box en web: guarda code/state antes de montar el enrutador y deja la URL limpia en Fuentes.
captureBoxCallbackFromLocation();

/**
 * Árbol de la aplicación:
 * preferencias → avisos → biblioteca (IndexedDB) → enrutado por hash → interfaz.
 *
 * HashRouter permite publicar la app en GitHub Pages bajo /Oraculo/ sin
 * configurar reescrituras en el servidor.
 */
export function App() {
  return (
    <AppErrorBoundary>
      <PreferencesProvider>
        <ProfilesProvider>
          <ToastProvider>
            <LibraryProvider>
              <HashRouter>
                <AppRoutes />
                <TranslationNotice />
                <PwaUpdater />
                <DesktopImportBridge />
                <AndroidWidgetsSync />
              </HashRouter>
            </LibraryProvider>
          </ToastProvider>
        </ProfilesProvider>
      </PreferencesProvider>
    </AppErrorBoundary>
  );
}
