/**
 * Sincronización desatendida de los widgets nativos de Android.
 *
 * La app lee la biblioteca del perfil activo, construye el JSON de los widgets
 * (ver widgetData.ts), resuelve las portadas como data URL y lo entrega al
 * puente PliegoAndroid.updateWidgets. El contenedor Android guarda el JSON y
 * las portadas en su almacenamiento privado para que los widgets los lean sin
 * abrir la app. En la web y en Windows estas funciones no hacen nada.
 */
import {
  annotationsRepository,
  authorsRepository,
  booksRepository,
  progressRepository,
  ratingsRepository,
} from '@/storage/repositories';
import { getActiveProfileId } from '@/profiles/activeProfile';
import { resolveCoverUrl } from '@/services/metadata/coverRefs';
import { listDiaryEntries } from '@/services/diary/diaryService';
import { androidBridge } from '@/utils/env';
import {
  buildWidgetData,
  serializeWidgetData,
  type WidgetPayload,
} from './widgetData';

export type AndroidWidgetKind = 'nowReading' | 'diary' | 'notes' | 'topRated';

/** Tope de tamaño de una portada en data URL para no engordar el puente. */
export const MAX_WIDGET_COVER_CHARS = 900_000;

/** Retardo para agrupar varios cambios seguidos antes de sincronizar. */
export const WIDGET_SYNC_DELAY_MS = 500;

/** True si estamos en el APK Android y su puente sabe actualizar widgets. */
export function supportsAndroidWidgets(): boolean {
  const bridge = androidBridge();
  return Boolean(bridge && typeof bridge.updateWidgets === 'function');
}

/** True si el contenedor Android puede abrir el diálogo de añadir un widget. */
export function supportsAndroidWidgetPin(): boolean {
  const bridge = androidBridge();
  return Boolean(bridge && typeof bridge.pinWidget === 'function');
}

/** Pide al sistema añadir un widget a la pantalla de inicio. */
export function pinAndroidWidget(kind: AndroidWidgetKind): boolean {
  const bridge = androidBridge();
  if (!bridge || typeof bridge.pinWidget !== 'function') return false;
  try {
    return Boolean(bridge.pinWidget(kind));
  } catch {
    return false;
  }
}

function blobToDataUrl(blob: Blob): Promise<string | undefined> {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
      reader.onerror = () => resolve(undefined);
      reader.readAsDataURL(blob);
    } catch {
      resolve(undefined);
    }
  });
}

/** Convierte la referencia de portada de un libro en una data URL para Android. */
export async function resolveWidgetCover(ref?: string | null): Promise<string | undefined> {
  if (!ref) return undefined;
  try {
    if (ref.startsWith('data:image/')) {
      return ref.length <= MAX_WIDGET_COVER_CHARS ? ref : undefined;
    }
    const url = await resolveCoverUrl(ref);
    if (!url) return undefined;
    if (url.startsWith('data:image/')) {
      return url.length <= MAX_WIDGET_COVER_CHARS ? url : undefined;
    }
    const response = await fetch(url);
    if (!response.ok) return undefined;
    const blob = await response.blob();
    const dataUrl = await blobToDataUrl(blob);
    if (!dataUrl || !dataUrl.startsWith('data:image/')) return undefined;
    return dataUrl.length <= MAX_WIDGET_COVER_CHARS ? dataUrl : undefined;
  } catch {
    return undefined;
  }
}

/** Lee la biblioteca del perfil activo y devuelve el JSON listo para el puente. */
export async function collectWidgetData(): Promise<WidgetPayload> {
  const profileId = getActiveProfileId();
  const [books, authors, progress, annotations, ratings, diaryEntries] = await Promise.all([
    booksRepository.getAll(),
    authorsRepository.getAll(),
    progressRepository.getByProfile(profileId),
    annotationsRepository.getByProfile(profileId),
    ratingsRepository.getByProfile(profileId),
    listDiaryEntries(profileId),
  ]);
  const authorsById: Record<string, (typeof authors)[number]> = {};
  for (const author of authors) authorsById[author.id] = author;

  const base = buildWidgetData({ books, authorsById, progress, annotations, ratings, diaryEntries });
  const needed = new Set<string>();
  for (const item of base.nowReading) needed.add(item.id);
  for (const item of base.topRated) needed.add(item.id);

  const booksById = new Map(books.map((book) => [book.id, book]));
  const coversByBookId: Record<string, string | undefined> = {};
  await Promise.all(
    [...needed].map(async (bookId) => {
      const cover = await resolveWidgetCover(booksById.get(bookId)?.coverRef);
      if (cover) coversByBookId[bookId] = cover;
    }),
  );

  return buildWidgetData({
    books,
    authorsById,
    progress,
    annotations,
    ratings,
    diaryEntries,
    coversByBookId,
    now: new Date(),
  });
}

/** Copia los datos de los widgets al APK Android. Devuelve true si se entregó. */
export async function syncAndroidWidgets(): Promise<boolean> {
  const bridge = androidBridge();
  if (!bridge || typeof bridge.updateWidgets !== 'function') return false;
  try {
    const payload = await collectWidgetData();
    const result = bridge.updateWidgets(serializeWidgetData(payload));
    return result !== false;
  } catch (error) {
    console.warn('[widgets] No se pudieron actualizar los widgets de Android', error);
    return false;
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let pendingAgain = false;

async function runScheduledSync(): Promise<void> {
  if (running) {
    pendingAgain = true;
    return;
  }
  running = true;
  try {
    await syncAndroidWidgets();
  } finally {
    running = false;
    if (pendingAgain) {
      pendingAgain = false;
      void runScheduledSync();
    }
  }
}

/** Programa una sincronización agrupando varios cambios seguidos. */
export function scheduleAndroidWidgetsSync(delay: number = WIDGET_SYNC_DELAY_MS): void {
  if (!supportsAndroidWidgets()) return;
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void runScheduledSync();
  }, Math.max(0, delay));
}

/** Cancela una sincronización programada que aún no ha empezado. */
export function cancelScheduledWidgetsSync(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

/** Solo para pruebas: deja el módulo sin trabajos pendientes. */
export function resetWidgetSyncState(): void {
  cancelScheduledWidgetsSync();
  running = false;
  pendingAgain = false;
}
