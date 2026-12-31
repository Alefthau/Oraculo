import type { DiaryEntry } from '@/models';
import { DEFAULT_PROFILE_ID, DIARY_HTML_MAX, DIARY_TITLE_MAX } from '@/models';
import { diaryRepository } from '@/storage/repositories';
import { getActiveProfileId } from '@/profiles/activeProfile';
import { newId } from '@/utils/id';
import { normalizeText } from '@/services/metadata/normalize';
import { diaryPlainText, isDiaryContentEmpty, sanitizeDiaryHtml } from './sanitize';

/** Evento global para que los widgets (y otras vistas) se enteren de cambios del diario. */
export const DIARY_CHANGED_EVENT = 'pliego:diary-changed';
function notifyDiaryChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(DIARY_CHANGED_EVENT));
}

/** Limpia el título: espacios simples y longitud máxima. */
export function cleanDiaryTitle(raw: string): string {
  return String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, DIARY_TITLE_MAX);
}
function cleanHtml(raw: string): string {
  const html = sanitizeDiaryHtml(raw);
  return html.length > DIARY_HTML_MAX ? html.slice(0, DIARY_HTML_MAX) : html;
}
/** Todas las entradas de un perfil (por defecto, el activo), de la más reciente a la más antigua. */
export async function listDiaryEntries(profileId: string = getActiveProfileId()): Promise<DiaryEntry[]> {
  const entries = (await diaryRepository.getAll()).filter(
    (entry) => (entry.profileId || DEFAULT_PROFILE_ID) === profileId,
  );
  return entries.sort((a, b) => {
    if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? 1 : -1;
    return a.createdAt < b.createdAt ? 1 : -1;
  });
}
export function getDiaryEntry(id: string): Promise<DiaryEntry | undefined> {
  return diaryRepository.get(id);
}
export interface DiaryEntryInput {
  title?: string;
  html?: string;
}
/** Crea una entrada nueva con el HTML ya saneado y su texto plano. */
export async function createDiaryEntry(input: DiaryEntryInput, now: () => Date = () => new Date()): Promise<DiaryEntry> {
  const timestamp = now().toISOString();
  const html = cleanHtml(input.html ?? '');
  const entry: DiaryEntry = {
    id: newId('diary'),
    profileId: getActiveProfileId(),
    title: cleanDiaryTitle(input.title ?? ''),
    html,
    plainText: diaryPlainText(html),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  await diaryRepository.save(entry);
  notifyDiaryChanged();
  return entry;
}
/**
 * Guarda cambios de una entrada existente. Devuelve undefined si ya no existe
 * (por ejemplo, si se borró en otra pestaña).
 */
export async function saveDiaryEntry(id: string, input: DiaryEntryInput, now: () => Date = () => new Date()): Promise<DiaryEntry | undefined> {
  const current = await diaryRepository.get(id);
  if (!current) return undefined;
  const html = cleanHtml(input.html ?? current.html);
  const next: DiaryEntry = {
    ...current,
    title: input.title != null ? cleanDiaryTitle(input.title) : current.title,
    html,
    plainText: diaryPlainText(html),
    updatedAt: now().toISOString(),
  };
  await diaryRepository.save(next);
  notifyDiaryChanged();
  return next;
}
export async function deleteDiaryEntry(id: string): Promise<void> {
  await diaryRepository.remove(id);
  notifyDiaryChanged();
}
/** ¿Hay algo escrito? (título o texto o casillas). */
export function isDiaryEntryEmpty(input: DiaryEntryInput): boolean {
  return isDiaryContentEmpty(input.title ?? '', input.html ?? '');
}
/** Filtra entradas por texto en el título o en el cuerpo (sin mayúsculas ni acentos). */
export function searchDiaryEntries(entries: DiaryEntry[], query: string): DiaryEntry[] {
  const needle = normalizeText(query);
  if (!needle) return entries;
  return entries.filter((entry) => normalizeText(`${entry.title} ${entry.plainText}`).includes(needle));
}
/** Título visible de una entrada (o «Sin título»). */
export function diaryDisplayTitle(entry: Pick<DiaryEntry, 'title'>): string {
  return entry.title.trim() || 'Sin título';
}
/** Adelanto de texto para el listado. */
export function diaryExcerpt(entry: Pick<DiaryEntry, 'plainText'>, max = 160): string {
  const text = entry.plainText.replace(/\s+/g, ' ').trim();
  if (!text) return 'Sin texto. Entra para escribir.';
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}
