import type { ReactNode } from 'react';
import { useId } from 'react';
import { useToast } from '@/components/ui/Toast';
import { usePreferences } from '@/settings/PreferencesContext';
import type { Preferences, ReadingPreferences, TranslationPreferences } from '@/models';

interface SettingsBlockProps {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  tone?: 'default' | 'danger';
}

/** Bloque con título y descripción dentro de una sección de Ajustes. */
export function SettingsBlock({ title, description, children, tone = 'default' }: SettingsBlockProps) {
  const id = useId();
  return (
    <section className={`settings-block${tone === 'danger' ? ' settings-block--danger' : ''}`} aria-labelledby={id}>
      <header className="settings-block__head">
        <h3 className="settings-block__title" id={id}>
          {title}
        </h3>
        {description && <p className="settings-block__desc">{description}</p>}
      </header>
      <div className="settings-block__body">{children}</div>
    </section>
  );
}

/** Guarda preferencias mostrando un aviso si IndexedDB falla. */
export function usePreferenceActions() {
  const { updatePreferences, updateReading, updateTranslation, resetPreferences } = usePreferences();
  const { toast } = useToast();
  const fail = () => toast('No se pudo guardar el ajuste. Inténtalo de nuevo.', { tone: 'error' });

  return {
    setPreference: async (patch: Partial<Preferences>) => {
      try {
        await updatePreferences(patch);
      } catch {
        fail();
      }
    },
    setReading: async (patch: Partial<ReadingPreferences>) => {
      try {
        await updateReading(patch);
      } catch {
        fail();
      }
    },
    setTranslation: async (patch: Partial<TranslationPreferences>) => {
      try {
        await updateTranslation(patch);
      } catch {
        fail();
      }
    },
    resetAll: async () => {
      try {
        await resetPreferences();
        toast('Ajustes restablecidos a los valores de fábrica.');
      } catch {
        fail();
      }
    },
  };
}
