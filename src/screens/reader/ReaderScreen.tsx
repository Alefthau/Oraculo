import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { useLibrary } from '@/library/LibraryContext';
import { ComicReaderScreen } from './ComicReaderScreen';
import { EpubReaderScreen } from './EpubReaderScreen';
import { PdfReaderScreen } from './PdfReaderScreen';

/**
 * Punto de entrada de la lectura. Decide qué lector usar según el formato del
 * libro guardado: PDF (PDF.js), cómic CBZ/CBR (visor de páginas) o texto
 * reflowable (EPUB.js, también para TXT, Markdown, FB2, DOCX y RTF con su
 * copia convertida a EPUB). Los lectores gestionan por sí mismos el caso de
 * libro inexistente, por lo que solo esperamos a que la biblioteca termine de
 * cargar antes de elegir.
 */
export function ReaderScreen() {
  const { bookId = '' } = useParams();
  const { status, books } = useLibrary();
  const book = useMemo(() => books.find((item) => item.id === bookId), [books, bookId]);

  if (book?.format === 'pdf') {
    return <PdfReaderScreen />;
  }
  if (book?.format === 'cbz' || book?.format === 'cbr') {
    return <ComicReaderScreen />;
  }

  if (status === 'loading') {
    return (
      <div className="reader" role="status" aria-live="polite">
        <div className="reader-overlay reader-overlay--loading">
          <LoaderCircle className="reader-overlay__spinner" size={30} aria-hidden="true" />
          <p className="reader-overlay__text">Abriendo tu biblioteca…</p>
        </div>
      </div>
    );
  }

  return <EpubReaderScreen />;
}
