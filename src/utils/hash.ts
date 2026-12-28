/**
 * Hash determinista (FNV-1a de 32 bits) para derivar colores de portada,
 * motivos decorativos y otros valores estables a partir de un texto.
 */
export function hashString(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Devuelve un entero estable en el rango [0, max). */
export function hashPick(value: string, max: number, salt = ''): number {
  if (max <= 1) return 0;
  return hashString(`${salt}:${value}`) % max;
}
