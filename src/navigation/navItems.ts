import { Cloud, Languages, Layers, LibraryBig, NotebookPen, Settings, Wrench, type LucideIcon } from 'lucide-react';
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

/** Herramientas vive en la barra lateral; en móvil se abre desde la cabecera. */
export const TOOLS_NAV: NavItem = { to: ROUTES.tools, label: copy.nav.tools, icon: Wrench };

/** Navegación de la barra lateral de escritorio (incluye Herramientas). */
export const SIDEBAR_NAV: NavItem[] = [...PRIMARY_NAV, TOOLS_NAV];

export const SETTINGS_NAV: NavItem = { to: ROUTES.settings, label: copy.nav.settings, icon: Settings };
