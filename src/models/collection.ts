import type { ID, ISODateString } from './common';

/** Colección personal de libros (equivalente a una estantería temática). */
export interface Collection {
  id: ID;
  name: string;
  description?: string;
  bookIds: ID[];
  createdAt: ISODateString;
  updatedAt: ISODateString;
  isDemo?: boolean;
}

export type NewCollectionInput = Pick<Collection, 'name'> & Partial<Collection>;
