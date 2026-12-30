import {
  BookOpenText,
  Cloud,
  CloudCog,
  HardDrive,
  Info,
  Languages,
  LibraryBig,
  Palette,
  RefreshCw,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';

/** Secciones de Ajustes, en el orden en que aparecen en la navegación. */
export const SETTINGS_SECTION_IDS = [
  'apariencia',
  'lectura',
  'biblioteca',
  'usuarios',
  'fuentes',
  'nube',
  'sincronizacion',
  'traduccion',
  'seguridad',
  'almacenamiento',
  'informacion',
] as const;

export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

export interface SettingsSectionInfo {
  id: SettingsSectionId;
  label: string;
  summary: string;
  icon: LucideIcon;
}

export const SETTINGS_SECTIONS: SettingsSectionInfo[] = [
  { id: 'apariencia', label: 'Apariencia', summary: 'Tema, color y movimiento', icon: Palette },
  { id: 'lectura', label: 'Lectura', summary: 'Tipografía, tamaño y márgenes', icon: BookOpenText },
  { id: 'biblioteca', label: 'Biblioteca', summary: 'Vista, orden y progreso', icon: LibraryBig },
  { id: 'usuarios', label: 'Usuarios', summary: 'Perfiles locales y datos por lector', icon: Users },
  { id: 'fuentes', label: 'Fuentes', summary: 'Conectores y estado', icon: Cloud },
  { id: 'nube', label: 'Nube', summary: 'Google Drive y Box: credenciales y conexión', icon: CloudCog },
  { id: 'sincronizacion', label: 'Sincronización', summary: 'Entre dispositivos y copias', icon: RefreshCw },
  { id: 'traduccion', label: 'Traducción', summary: 'OpenRouter e idioma de destino', icon: Languages },
  { id: 'seguridad', label: 'Seguridad', summary: 'Privacidad y datos locales', icon: ShieldCheck },
  { id: 'almacenamiento', label: 'Almacenamiento', summary: 'Uso del dispositivo y limpieza', icon: HardDrive },
  { id: 'informacion', label: 'Información', summary: 'Versión, instalación y créditos', icon: Info },
];

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = 'apariencia';

export function isSettingsSection(value: unknown): value is SettingsSectionId {
  return typeof value === 'string' && (SETTINGS_SECTION_IDS as readonly string[]).includes(value);
}

export function getSettingsSection(id: SettingsSectionId): SettingsSectionInfo {
  return SETTINGS_SECTIONS.find((section) => section.id === id) ?? SETTINGS_SECTIONS[0];
}
