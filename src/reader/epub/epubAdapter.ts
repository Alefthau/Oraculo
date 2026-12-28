/**
 * Adaptador del lector EPUB según el contrato `ReaderAdapter`.
 *
 * La pantalla del lector usa el motor directamente (necesita más control:
 * índice, búsqueda, marcadores…), pero este adaptador mantiene el contrato
 * común del registro: permite saber que el formato EPUB ya se puede leer y
 * abrir un libro desde cualquier punto de la app con la misma interfaz que
 * usarán los motores de las fases siguientes.
 */
import type { Book } from '@/models';
import { loadResumePoint } from '@/services/reading/readingProgressService';
import { DEFAULT_PREFERENCES, normalizePreferences } from '@/settings/preferences';
import { filesRepository } from '@/storage/repositories';
import { getSetting, SETTING_KEYS } from '@/storage/settingsStorage';
import type { ReaderAdapter, ReaderLocation, ReaderSession } from '../types';
import { ReaderError } from './epubErrors';
import type { ReaderPosition } from './EpubReaderEngine';

export const EPUB_ADAPTER_ID = 'epub-epubjs';

export const epubAdapter: ReaderAdapter = {
  id: EPUB_ADAPTER_ID,
  formats: ['epub'],

  async open(book: Book, container: HTMLElement): Promise<ReaderSession> {
    if (!book.fileRef) throw new ReaderError('file-missing');
    const file = await filesRepository.get(book.fileRef);
    if (!file?.blob) throw new ReaderError('file-missing');

    const buffer = await file.blob.arrayBuffer();

    let preferences = DEFAULT_PREFERENCES;
    try {
      preferences = normalizePreferences(await getSetting(SETTING_KEYS.preferences));
    } catch {
      // Sin preferencias guardadas se usan las de por defecto.
    }
    const resume = await loadResumePoint(book.id);

    const { EpubReaderEngine } = await import('./EpubReaderEngine');
    let latest: ReaderPosition | null = null;
    const engine = await EpubReaderEngine.open({
      container,
      buffer,
      reading: preferences.reading,
      theme: preferences.theme,
      initialLocator: resume.locator,
      onRelocated: (position) => {
        latest = position;
      },
    });

    return {
      getLocation(): ReaderLocation {
        return {
          locator: latest?.cfi ?? resume.locator ?? '',
          percentage: latest?.percentage ?? resume.percentage,
          chapter: latest?.chapterLabel ?? resume.chapter,
        };
      },
      async goTo(locator: string): Promise<void> {
        await engine.goToCfi(locator);
      },
      next: () => engine.next(),
      previous: () => engine.prev(),
      destroy: () => engine.destroy(),
    };
  },
};
