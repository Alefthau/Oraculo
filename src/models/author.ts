import type { ID } from './common';

/** Persona que escribe (o traduce) un libro. */
export interface Author {
  id: ID;
  name: string;
  /** Forma de ordenación, por ejemplo «Cervantes, Miguel de». */
  sortName?: string;
  bio?: string;
  isDemo?: boolean;
}

/** Crea la clave de ordenación a partir del nombre («Miguel de Cervantes» → «Cervantes, Miguel de»). */
export function toSortName(name: string): string {
  const clean = name.trim().replace(/\s+/g, ' ');
  const parts = clean.split(' ');
  if (parts.length < 2) return clean;
  const particles = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'van', 'von', 'da', 'di']);
  let split = parts.length - 1;
  while (split > 1 && particles.has(parts[split - 1].toLowerCase())) split -= 1;
  return `${parts.slice(split).join(' ')}, ${parts.slice(0, split).join(' ')}`;
}
