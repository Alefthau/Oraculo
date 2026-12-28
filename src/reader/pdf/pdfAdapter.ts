/**
 * Adaptador del lector PDF según el contrato `ReaderAdapter`.
 *
 * La pantalla del lector usa el motor directamente (necesita control fino del
 * lienzo, la búsqueda y los paneles), pero este adaptador mantiene el contrato
 * común del registro: confirma que el formato PDF ya se puede leer y permite
 * abrir un libro desde cualquier punto de la app con la misma interfaz que los
 * demás motores.
 */
import type { Book } from '@/models';
import { loadResumePoint } from '@/services/reading/readingProgressService';
import { filesRepository } from '@/storage/repositories';
import type { ReaderAdapter, ReaderLocation, ReaderSession } from '../types';
import { PdfReaderError } from './pdfErrors';
import { PdfEngine } from './PdfEngine';
import { pageChapterLabel, pageLocator, pagePercentage, parsePageLocator } from './pdfLocator';

export const PDF_ADAPTER_ID = 'pdf-pdfjs';

export const pdfAdapter: ReaderAdapter = {
  id: PDF_ADAPTER_ID,
  formats: ['pdf'],

  async open(book: Book, _container: HTMLElement): Promise<ReaderSession> {
    if (!book.fileRef) throw new PdfReaderError('file-missing');
    const file = await filesRepository.get(book.fileRef);
    if (!file?.blob) throw new PdfReaderError('file-missing');

    const buffer = await file.blob.arrayBuffer();
    const resume = await loadResumePoint(book.id);
    const engine = await PdfEngine.open(buffer);
    const total = engine.pageCount;
    let current = Math.min(total, Math.max(1, parsePageLocator(resume.locator) ?? 1));

    return {
      getLocation(): ReaderLocation {
        return {
          locator: pageLocator(current),
          percentage: pagePercentage(current, total),
          chapter: pageChapterLabel(current, total),
        };
      },
      async goTo(locator: string): Promise<void> {
        const page = parsePageLocator(locator);
        if (page != null) current = Math.min(total, Math.max(1, page));
      },
      async next(): Promise<void> {
        current = Math.min(total, current + 1);
      },
      async previous(): Promise<void> {
        current = Math.max(1, current - 1);
      },
      destroy(): void {
        engine.destroy();
      },
    };
  },
};
