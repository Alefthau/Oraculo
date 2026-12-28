import { Coffee, Moon, Sun } from 'lucide-react';
import { THEME_LABELS, THEMES, type ThemeName } from '@/models';
import { usePreferences } from '@/settings/PreferencesContext';
import { SegmentedControl, type SegmentedOption } from '@/components/ui/Controls';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/utils/cn';

const THEME_ICONS: Record<ThemeName, typeof Sun> = { light: Sun, dark: Moon, sepia: Coffee };

const OPTIONS: Array<SegmentedOption<ThemeName>> = THEMES.map((theme) => {
  const Icon = THEME_ICONS[theme];
  return { value: theme, label: THEME_LABELS[theme], icon: <Icon size={16} strokeWidth={1.9} aria-hidden="true" />, iconOnly: true };
});

/** Selector de tema claro / oscuro / sepia, persistido en preferencias. */
export function ThemeSwitcher({ className }: { className?: string }) {
  const { preferences, updatePreferences } = usePreferences();
  const { toast } = useToast();
  return (
    <SegmentedControl<ThemeName>
      ariaLabel="Tema de la aplicación"
      options={OPTIONS}
      value={preferences.theme}
      size="sm"
      className={cn('theme-switch', className)}
      onChange={(theme) => {
        void updatePreferences({ theme }).catch(() => toast('No se pudo guardar el tema.', { tone: 'error' }));
      }}
    />
  );
}
