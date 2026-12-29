/**
 * Tipos del catálogo OPDS (1.2 Atom/XML y 2.0 JSON).
 *
 * El parser normaliza cualquier feed a `OpdsFeed`: las secciones navegables se
 * marcan con `isNavigation` y las publicaciones con sus enlaces de adquisición
 * ya clasificados por formato (solo EPUB y PDF se pueden importar).
 */
export type OpdsVersion = '1.2' | '2.0';

/** Formatos de publicación que Pliego sabe importar desde un catálogo. */
export type OpdsBookFormat = 'epub' | 'pdf';

export interface OpdsLink {
  rel: string;
  href: string;
  type?: string;
  title?: string;
  templated?: boolean;
  /** Tamaño en bytes declarado en el enlace (`length`), si viene. */
  length?: number;
}

export interface OpdsAcquisition {
  href: string;
  type: string;
  title?: string;
  rel: string;
  /** Formato admitido por Pliego, o null si el tipo MIME no se puede importar. */
  format: OpdsBookFormat | null;
  /** Tamaño en bytes si el catálogo lo declara. */
  size?: number;
}

export interface OpdsEntry {
  id: string;
  title: string;
  authors: string[];
  summary?: string;
  language?: string;
  publisher?: string;
  updated?: string;
  links: OpdsLink[];
  /** Enlaces de descarga normalizados. */
  acquisitions: OpdsAcquisition[];
  /** Tipos MIME de adquisición que Pliego no puede importar (p. ej. HTML). */
  unsupportedTypes: string[];
  /** Portada y miniatura declaradas por el catálogo (http/https o data:image). */
  coverUrl?: string;
  thumbnailUrl?: string;
  /** Tamaño en bytes declarado en la entrada o en su enlace de descarga. */
  size?: number;
  /** True si la entrada abre otro feed (sección o subcategoría). */
  isNavigation: boolean;
  /** URL del feed al que lleva una entrada de navegación. */
  navigationUrl?: string;
}

export interface OpdsFeed {
  id: string;
  title: string;
  subtitle?: string;
  version: OpdsVersion;
  /** URL absoluta del feed. */
  url: string;
  links: OpdsLink[];
  entries: OpdsEntry[];
  nextHref?: string;
  /** Plantilla OpenSearch con `{searchTerms}` para buscar en el catálogo. */
  searchTemplate?: string;
  /** Explicación cuando el catálogo anuncia búsqueda pero no se puede usar. */
  searchNote?: string;
  /** URL de la descripción OpenSearch que declara el feed (se resuelve al pedir el feed). */
  searchDescriptionUrl?: string;
}

export interface OpdsCredentials {
  username: string;
  password: string;
}

export interface OpdsRequestOptions {
  /** Autenticación básica opcional. */
  credentials?: OpdsCredentials;
  /** Tiempo máximo de espera en milisegundos. */
  timeoutMs?: number;
  signal?: AbortSignal;
  /**
   * Origen al que se permite enviar la cabecera Authorization. Si se indica,
   * las peticiones a otros orígenes (CDN de portadas, descargas externas) se
   * hacen sin credenciales para no filtrarlas.
   */
  authOrigin?: string;
}

export interface OpdsClient {
  fetchFeed(url: string, options?: OpdsRequestOptions): Promise<OpdsFeed>;
  /** Busca usando la plantilla OpenSearch del catálogo (`{searchTerms}`). */
  search(searchTemplate: string, query: string, options?: OpdsRequestOptions): Promise<OpdsFeed>;
}

export interface OpdsDownloadResult {
  blob: Blob;
  fileName: string;
  mimeType: string;
  size: number;
  format: OpdsBookFormat | null;
}
