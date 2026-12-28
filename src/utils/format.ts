/** Utilidades de formato para fechas, números, tamaños e idiomas. */

const DATE_FORMATTER = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

/** «12 de noviembre de 2026». Devuelve «—» si la fecha no es válida. */
export function formatDate(value?: string | Date | null): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return DATE_FORMATTER.format(date);
}

/** «12 nov 2026». */
export function formatShortDate(value?: string | Date | null): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return SHORT_DATE_FORMATTER.format(date);
}

/** «Hoy», «Ayer», «Hace 4 días» o la fecha corta a partir de una semana. */
export function formatRelativeDate(value?: string | Date | null, now: Date = new Date()): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (diffDays <= 0) return 'Hoy';
  if (diffDays === 1) return 'Ayer';
  if (diffDays < 7) return `Hace ${diffDays} días`;
  if (diffDays < 14) return 'Hace una semana';
  if (diffDays < 30) return `Hace ${Math.floor(diffDays / 7)} semanas`;
  return formatShortDate(date);
}

/** «3,4 MB», «820 KB». */
export function formatBytes(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded.toLocaleString('es-ES')} ${units[unit]}`;
}

/** «42 %». */
export function formatPercent(value: number): string {
  return `${Math.round(value).toLocaleString('es-ES')} %`;
}

/** Nombre legible de un idioma a partir de su código BCP 47. */
export function formatLanguage(code?: string | null): string {
  if (!code) return '—';
  try {
    const names = new Intl.DisplayNames(['es'], { type: 'language' });
    const name = names.of(code);
    if (!name) return code.toUpperCase();
    return name.charAt(0).toUpperCase() + name.slice(1);
  } catch {
    return code.toUpperCase();
  }
}

/** Fecha de publicación aproximada: «1605» o «12 de marzo de 1887». */
export function formatPublicationDate(value?: string | null): string {
  if (!value) return '—';
  if (/^\d{4}$/.test(value)) return value;
  return formatDate(value);
}
