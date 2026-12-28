import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { useLibrary } from '@/library/LibraryContext';
import { EpubReaderScreen } from './EpubReaderScreen';
import { PdfReaderScreen } from './PdfReaderScreen';

/**
 * Punto de entrada de la lectura. Decide qué lector usar según el formato del
 * libro guardado: PDF (motor PDF.js) o EPUB (motor epubjs). El EPUB gestiona
 * por sí mismo el caso de libro inexistente, por lo que solo esperamos a que
 * la biblioteca termine de cargar antes de elegir.
 */
export function ReaderScreen() {
  const { bookId = '' } = useParams();
  const { status, books } = useLibrary();
  const book = useMemo(() => books.find((item) => item.id === bookId), [books, bookId]);

  if (book?.format === 'pdf') {
    return <PdfReaderScreen />;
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
