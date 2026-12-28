import type { ID } from './common';

/** Etiqueta libre para describir temas, géneros o estados de un libro. */
export interface Tag {
  id: ID;
  name: string;
  isDemo?: boolean;
}
