/**
 * Tipos del catálogo OPDS (1.2 Atom/XML y 2.0 JSON).
 * El cliente real se implementará en la Fase 9.
 */
export type OpdsVersion = '1.2' | '2.0';

export interface OpdsLink {
  rel: string;
  href: string;
  type?: string;
  title?: string;
}

export interface OpdsEntry {
  id: string;
  title: string;
  authors: string[];
  summary?: string;
  language?: string;
  links: OpdsLink[];
  /** True si la entrada es una sección navegable y no una publicación. */
  isNavigation: boolean;
}

export interface OpdsFeed {
  id: string;
  title: string;
  version: OpdsVersion;
  links: OpdsLink[];
  entries: OpdsEntry[];
  nextHref?: string;
}

export interface OpdsClient {
  fetchFeed(url: string): Promise<OpdsFeed>;
  search?(url: string, query: string): Promise<OpdsFeed>;
}
