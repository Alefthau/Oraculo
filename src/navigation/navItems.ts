import { Cloud, Languages, Layers, LibraryBig, NotebookPen, Settings, type LucideIcon } from 'lucide-react';
import { copy } from '@/translations';
import { ROUTES } from './routes';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

export const PRIMARY_NAV: NavItem[] = [
  { to: ROUTES.library, label: copy.nav.library, icon: LibraryBig, end: true },
  { to: ROUTES.diary, label: copy.nav.diary, icon: NotebookPen },
  { to: ROUTES.collections, label: copy.nav.collections, icon: Layers },
  { to: ROUTES.sources, label: copy.nav.sources, icon: Cloud },
  { to: ROUTES.translations, label: copy.nav.translations, icon: Languages },
];

export const SETTINGS_NAV: NavItem = { to: ROUTES.settings, label: copy.nav.settings, icon: Settings };
