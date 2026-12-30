import type { SourceProvider } from '@/models';

/**
 * Catálogo de tipos de fuente. Cada conector (Drive, Box, OPDS, Calibre) se
 * implementa como servicio independiente; aquí se declara su identidad y si ya
 * está operativo.
 */
export interface SourceProviderInfo {
  provider: SourceProvider;
  name: string;
  tagline: string;
  description: string;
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
    available: true,
    capabilities: ['Sin conexión', 'Portadas y metadatos', 'Progreso de lectura'],
    oauth: false,
  },
  googleDrive: {
    provider: 'googleDrive',
    name: 'Google Drive',
    tagline: 'Carpeta en la nube',
    description:
      'Conecta una carpeta de Google Drive con el inicio de sesión oficial de Google y permiso de solo lectura. Pliego explora la carpeta, lista los libros y los descarga cuando los añades a la biblioteca.',
    available: true,
    capabilities: ['Elegir carpeta', 'Listar archivos y subcarpetas', 'Descarga bajo demanda', 'Importar a la biblioteca'],
    oauth: true,
  },
  box: {
    provider: 'box',
    name: 'Box',
    tagline: 'Carpeta en la nube',
    description:
      'Conecta una carpeta de Box mediante OAuth oficial para navegar por tus archivos, consultar metadatos y descargar libros bajo demanda.',
    available: true,
    capabilities: ['Elegir carpeta', 'Listar archivos y subcarpetas', 'Descarga bajo demanda', 'Importar a la biblioteca'],
    oauth: true,
  },
  opds: {
    provider: 'opds',
    name: 'Catálogos OPDS',
    tagline: 'Bibliotecas en línea',
    description:
      'Añade direcciones de catálogos OPDS 1.2 y 2.0 (bibliotecas públicas, tiendas sin DRM, catálogos propios) para explorarlos, buscarlos y descargar sus publicaciones.',
    available: true,
    capabilities: ['Validar la URL del catálogo', 'Navegar por secciones', 'Buscar', 'Descargar publicaciones'],
    oauth: false,
  },
  calibre: {
    provider: 'calibre',
    name: 'Calibre / servidor compatible',
    tagline: 'Servidor propio',
    description:
      'Calibre-Web y Calibre Content Server publican su catálogo en /opds. Añade la URL del servidor, con usuario y contraseña si lo protege.',
    available: true,
    capabilities: ['Catálogo OPDS', 'Búsqueda', 'Descarga'],
    oauth: false,
  },
};

export const SOURCE_PROVIDER_ORDER: SourceProvider[] = ['local', 'googleDrive', 'box', 'opds', 'calibre'];

export function getProviderInfo(provider: SourceProvider): SourceProviderInfo {
  return SOURCE_PROVIDERS_INFO[provider];
}
