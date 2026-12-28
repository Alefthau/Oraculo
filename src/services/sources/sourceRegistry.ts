import type { SourceProvider } from '@/models';

/**
 * Catálogo de tipos de fuente. Cada conector (Drive, Box, OPDS, Calibre) se
 * implementará como servicio independiente en su fase; aquí se declara su
 * identidad, su fase y si ya está operativo.
 */
export interface SourceProviderInfo {
  provider: SourceProvider;
  name: string;
  tagline: string;
  description: string;
  /** Fase de la hoja de ruta en la que se activa. */
  phase: number;
  available: boolean;
  capabilities: string[];
  /** True si el conector necesita autenticación OAuth. */
  oauth: boolean;
}

export const SOURCE_PROVIDERS_INFO: Record<SourceProvider, SourceProviderInfo> = {
  local: {
    provider: 'local',
    name: 'Biblioteca local',
    tagline: 'Este dispositivo',
    description:
      'Los libros guardados en este dispositivo, en IndexedDB. Funciona sin conexión y es la base de toda tu biblioteca.',
    phase: 1,
    available: true,
    capabilities: ['Sin conexión', 'Portadas y metadatos', 'Progreso de lectura'],
    oauth: false,
  },
  googleDrive: {
    provider: 'googleDrive',
    name: 'Google Drive',
    tagline: 'Carpeta en la nube',
    description:
      'Conecta una carpeta de Google Drive con el inicio de sesión oficial de Google y permisos mínimos. Pliego listará los libros y los descargará cuando los abras.',
    phase: 7,
    available: false,
    capabilities: ['Elegir carpeta', 'Listar archivos y subcarpetas', 'Descarga bajo demanda', 'Sincronizar cambios'],
    oauth: true,
  },
  box: {
    provider: 'box',
    name: 'Box',
    tagline: 'Carpeta en la nube',
    description:
      'Conecta una carpeta de Box mediante OAuth oficial para navegar por tus archivos, consultar metadatos y descargar libros bajo demanda.',
    phase: 8,
    available: false,
    capabilities: ['Elegir carpeta', 'Listar y consultar archivos', 'Descarga bajo demanda', 'Sincronizar cambios'],
    oauth: true,
  },
  opds: {
    provider: 'opds',
    name: 'Catálogos OPDS',
    tagline: 'Bibliotecas en línea',
    description:
      'Añade direcciones de catálogos OPDS 1.2 y 2.0 (bibliotecas públicas, tiendas sin DRM, catálogos propios) para explorarlos, buscarlos y descargar sus publicaciones.',
    phase: 9,
    available: false,
    capabilities: ['Validar la URL del catálogo', 'Navegar por secciones', 'Buscar', 'Descargar publicaciones'],
    oauth: false,
  },
  calibre: {
    provider: 'calibre',
    name: 'Calibre / servidor compatible',
    tagline: 'Servidor propio',
    description:
      'Calibre-Web y otros servidores compatibles publican un catálogo OPDS. Se añadirá como fuente opcional, nunca como dependencia obligatoria.',
    phase: 9,
    available: false,
    capabilities: ['Catálogo OPDS', 'Búsqueda', 'Descarga'],
    oauth: false,
  },
};

export const SOURCE_PROVIDER_ORDER: SourceProvider[] = ['local', 'googleDrive', 'box', 'opds', 'calibre'];

export function getProviderInfo(provider: SourceProvider): SourceProviderInfo {
  return SOURCE_PROVIDERS_INFO[provider];
}
