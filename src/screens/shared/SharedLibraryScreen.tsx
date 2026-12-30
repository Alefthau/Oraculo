import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Download,
  FileArchive,
  Info,
  ListChecks,
  LoaderCircle,
  Plus,
  Search,
  Share2,
  ShieldAlert,
  TriangleAlert,
} from 'lucide-react';
import { BookCover } from '@/components/book/BookCover';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/Progress';
import { EmptyState, ErrorState } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { PageHeader } from '@/components/layout/PageHeader';
import { useLibrary } from '@/library/LibraryContext';
import { ROUTES } from '@/navigation/routes';
import { formatLabel, type BookFile } from '@/models';
import { filesRepository } from '@/storage/repositories';
import {
  MAX_SHARED_BOOK_LABEL,
  describeOversizeWarning,
  describeShareCandidate,
  generateSharedLibrary,
  type ShareCandidate,
} from '@/services/sharedLibrary';
import type { SharedLibraryProgress } from '@/services/sharedLibrary/sharedLibraryZip';
import { cn } from '@/utils/cn';
import { downloadBlob } from '@/utils/download';
import { formatBytes } from '@/utils/format';

const CLOUDFLARE_DOCS_URL = 'https://developers.cloudflare.com/pages/get-started/direct-upload/';
const DEFAULT_LIBRARY_NAME = 'Mi biblioteca';

interface GeneratedResult {
  fileName: string;
  zipBytes: number;
  books: number;
  covers: number;
  totalBytes: number;
  blob: Blob;
}

/**
 * Pantalla «Compartir biblioteca»: elige libros de la biblioteca local y
 * genera un ZIP con un catálogo OPDS 1.2 estático (página, feeds, portadas y
 * archivos) que se puede subir a cualquier alojamiento estático.
 */
export function SharedLibraryScreen() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { status, error, books, authorsById, reload } = useLibrary();
  const [filesByBook, setFilesByBook] = useState<Record<string, BookFile>>({});
  const [filesReady, setFilesReady] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set<string>());
  const [libraryName, setLibraryName] = useState(DEFAULT_LIBRARY_NAME);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<SharedLibraryProgress | null>(null);
  const [result, setResult] = useState<GeneratedResult | null>(null);

  // Los archivos (blobs) viven en su propio almacén: se leen al abrir la pantalla.
  useEffect(() => {
    if (status !== 'ready') return;
    let cancelled = false;
    setFilesReady(false);
    void filesRepository
      .getAll()
      .then((files) => {
        if (cancelled) return;
        const map: Record<string, BookFile> = {};
        for (const file of files) {
          if (!map[file.bookId]) map[file.bookId] = file;
        }
        setFilesByBook(map);
        setFilesReady(true);
      })
      .catch(() => {
        if (!cancelled) setFilesReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [status]);

  const candidates = useMemo<ShareCandidate[]>(() => {
    const list = books.map((book) => {
      const authors = book.authorIds
        .map((id) => authorsById[id]?.name)
        .filter((name): name is string => Boolean(name));
      return describeShareCandidate(book, filesByBook[book.id], authors);
    });
    return list.sort((a, b) =>
      (a.book.title || '').localeCompare(b.book.title || '', 'es', { sensitivity: 'base' }),
    );
  }, [books, authorsById, filesByBook]);

  const shareable = useMemo(() => candidates.filter((candidate) => candidate.shareable), [candidates]);
  const shareableCount = shareable.length;

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return candidates;
    return candidates.filter((candidate) => {
      const haystack = [candidate.book.title, ...candidate.authors, formatLabel(candidate.book.format)]
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [candidates, query]);

  const selectedCandidates = useMemo(
    () => candidates.filter((candidate) => candidate.shareable && selected.has(candidate.book.id)),
    [candidates, selected],
  );
  const selectedCount = selectedCandidates.length;
  const selectedSize = selectedCandidates.reduce((sum, candidate) => sum + candidate.size, 0);
  const oversizeSelected = selectedCandidates.filter((candidate) => candidate.tooLarge).length;

  const toggle = (bookId: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(bookId)) next.delete(bookId);
      else next.add(bookId);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelected((current) => {
      const next = new Set(current);
      for (const candidate of visible) {
        if (candidate.shareable) next.add(candidate.book.id);
      }
      return next;
    });
  };

  const clearSelection = () => setSelected(new Set<string>());

  const excludeOversize = () => {
    setSelected((current) => {
      const next = new Set(current);
      for (const candidate of candidates) {
        if (candidate.tooLarge) next.delete(candidate.book.id);
      }
      return next;
    });
  };

  const handleGenerate = async () => {
    if (busy || selectedCandidates.length === 0) return;
    setBusy(true);
    setResult(null);
    setProgress({ percent: 0, label: 'Preparando la biblioteca…' });
    try {
      const archive = await generateSharedLibrary({
        name: libraryName.trim() || DEFAULT_LIBRARY_NAME,
        items: selectedCandidates,
        onProgress: (update) => setProgress(update),
      });
      downloadBlob(archive.fileName, archive.blob);
      setResult({
        fileName: archive.fileName,
        zipBytes: archive.bytes.byteLength,
        books: archive.stats.books,
        covers: archive.stats.covers,
        totalBytes: archive.stats.totalBytes,
        blob: archive.blob,
      });
      toast('Biblioteca compartida generada y descargada.', { tone: 'success' });
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : 'No se pudo generar la biblioteca compartida.', {
        tone: 'error',
      });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const handleDownloadAgain = () => {
    if (!result) return;
    downloadBlob(result.fileName, result.blob);
    toast('Descargando de nuevo la biblioteca compartida.', { tone: 'info' });
  };

  if (status === 'loading') {
    return (
      <div className="share-screen">
        <PageHeader
          eyebrow="Compartir"
          title="Compartir biblioteca"
          subtitle="Elige libros de tu biblioteca y genera un ZIP con una biblioteca estática que puedes subir a un alojamiento gratuito."
        />
        <p className="share-docs">Cargando tu biblioteca…</p>
      </div>
    );
  }
  if (status === 'error') {
    return (
      <div className="share-screen">
        <PageHeader eyebrow="Compartir" title="Compartir biblioteca" />
        <ErrorState title="No se pudo abrir tu biblioteca" text={error ?? undefined} onRetry={() => void reload()} />
      </div>
    );
  }

  const header = (
    <PageHeader
      eyebrow="Compartir"
      title="Compartir biblioteca"
      subtitle="Elige libros de tu biblioteca y genera un ZIP con una biblioteca estática: catálogo OPDS, portadas, archivos y una página para abrirla en Pliego."
      actions={
        <Button variant="ghost" icon={<ArrowLeft size={16} />} onClick={() => navigate(ROUTES.library)}>
          Volver a la biblioteca
        </Button>
      }
    />
  );

  if (books.length === 0) {
    return (
      <div className="share-screen">
        {header}
        <EmptyState
          icon={<Share2 size={26} />}
          title="No hay libros que compartir"
          text="Cuando añadas libros a tu biblioteca podrás elegir cuáles compartir y generar un ZIP con un catálogo OPDS para subirlo a un alojamiento gratuito."
          actions={
            <Button variant="primary" icon={<Plus size={17} />} onClick={() => navigate(ROUTES.library)}>
              Ir a la biblioteca
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="share-screen">
      {header}

      <div className="share-notice" role="note" aria-label="Aviso: la biblioteca compartida es pública">
        <span className="share-notice__icon" aria-hidden="true">
          <ShieldAlert size={20} />
        </span>
        <p className="share-notice__text">
          <strong>Todo lo que subas a esta biblioteca queda público:</strong> cualquiera con el enlace puede verlo y
          descargarlo. Comparte solo libros que puedas dar a conocer.
        </p>
      </div>

      <ol className="share-steps" aria-label="Cómo funciona">
        <li className="share-step">
          <div className="share-step__body">
            <span className="share-step__title">Elige libros y genera el ZIP</span>
            Marca los que quieras compartir (EPUB y PDF) y pulsa «Generar biblioteca compartida». Se descargará un ZIP
            con el catálogo, las portadas, los archivos y una página de presentación.
          </div>
        </li>
        <li className="share-step">
          <div className="share-step__body">
            <span className="share-step__title">Súbelo a un alojamiento gratuito</span>
            Descomprime el ZIP y sube la carpeta a Cloudflare Pages (gratis, sin tarjeta) o a un repositorio público de
            GitHub con Pages.
          </div>
        </li>
        <li className="share-step">
          <div className="share-step__body">
            <span className="share-step__title">Pasa el enlace</span>
            Quien lo abra podrá pulsar «Abrir en Pliego» o añadir la dirección del catálogo como fuente OPDS en Pliego ›
            Fuentes.
          </div>
        </li>
      </ol>
      <p className="share-docs">
        Cómo subir archivos a Cloudflare Pages:{' '}
        <a href={CLOUDFLARE_DOCS_URL} target="_blank" rel="noreferrer noopener">
          {CLOUDFLARE_DOCS_URL}
        </a>
      </p>

      <section className="share-panel" aria-label="Nombre y selección de libros">
        <div className="share-panel__row">
          <div className="field share-name">
            <label className="field__label" htmlFor="share-library-name">
              Nombre de la biblioteca
            </label>
            <input
              id="share-library-name"
              name="library-name"
              className="input"
              type="text"
              autoComplete="off"
              maxLength={80}
              placeholder={DEFAULT_LIBRARY_NAME}
              value={libraryName}
              disabled={busy}
              onChange={(event) => setLibraryName(event.target.value)}
            />
            <p className="field__hint">Aparece como título del catálogo y en la página de presentación.</p>
          </div>
        </div>

        <div className="share-toolbar">
          <div className="share-search">
            <Search size={16} aria-hidden="true" />
            <label className="sr-only" htmlFor="share-filter">
              Filtrar libros
            </label>
            <input
              id="share-filter"
              className="input"
              type="search"
              placeholder="Filtrar por título o autor"
              autoComplete="off"
              value={query}
              disabled={busy}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <Button
            variant="secondary"
            size="sm"
            icon={<ListChecks size={15} />}
            onClick={selectAllVisible}
            disabled={busy || !filesReady || visible.every((candidate) => !candidate.shareable)}
          >
            Seleccionar todos
          </Button>
          <Button variant="ghost" size="sm" onClick={clearSelection} disabled={busy || selected.size === 0}>
            Ninguno
          </Button>
          <span className="share-toolbar__spacer" />
          <span className="share-counter" aria-live="polite">
            <strong>
              {selectedCount} de {shareableCount}
            </strong>{' '}
            seleccionados
            {selectedCount > 0 && <span className="share-counter__size">· {formatBytes(selectedSize)}</span>}
          </span>
        </div>
      </section>

      {visible.length === 0 ? (
        <EmptyState
          className="empty--inline"
          icon={<Search size={24} />}
          title="Ningún libro coincide con el filtro"
          text={`No hay libros que contengan «${query.trim()}».`}
          actions={
            <Button variant="secondary" onClick={() => setQuery('')}>
              Quitar filtro
            </Button>
          }
        />
      ) : (
        <ul className="share-list" aria-label="Libros de tu biblioteca">
          {visible.map((candidate) => {
            const book = candidate.book;
            const isSelected = candidate.shareable && selected.has(book.id);
            const authorLine = candidate.authors.join(', ');
            return (
              <li key={book.id}>
                <label
                  className={cn(
                    'share-item',
                    isSelected && 'share-item--selected',
                    !candidate.shareable && 'share-item--disabled',
                  )}
                  data-book-id={book.id}
                  data-shareable={candidate.shareable ? 'true' : 'false'}
                >
                  <input
                    type="checkbox"
                    className="share-item__check"
                    checked={isSelected}
                    disabled={!candidate.shareable || busy}
                    onChange={() => toggle(book.id)}
                    aria-label={`Compartir «${book.title}»`}
                  />
                  <span className="share-item__cover">
                    <BookCover book={book} authorLine={authorLine} />
                  </span>
                  <span className="share-item__main">
                    <span className="share-item__title">{book.title}</span>
                    <span className="share-item__meta">
                      {authorLine && <span className="share-item__author">{authorLine}</span>}
                      <Badge tone="outline">{formatLabel(book.format)}</Badge>
                      {book.isDemo && <Badge tone="neutral">Demo</Badge>}
                      {candidate.tooLarge && (
                        <Badge tone="warning" icon={<TriangleAlert size={12} />}>
                          Supera {MAX_SHARED_BOOK_LABEL}
                        </Badge>
                      )}
                      {candidate.shareable && (
                        <span className="share-item__size share-item__size--mobile">{formatBytes(candidate.size)}</span>
                      )}
                    </span>
                    {!candidate.shareable && (
                      <span className="share-item__reason">
                        <Info size={13} aria-hidden="true" />
                        {candidate.reason}
                      </span>
                    )}
                  </span>
                  <span className="share-item__side">
                    <span className="share-item__size">{candidate.shareable ? formatBytes(candidate.size) : '—'}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      {oversizeSelected > 0 && (
        <div className="share-warning" role="status">
          <span className="share-warning__icon" aria-hidden="true">
            <TriangleAlert size={18} />
          </span>
          <div className="share-warning__body">
            <p>{describeOversizeWarning(oversizeSelected)}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={excludeOversize} disabled={busy}>
            Quitarlos de la selección
          </Button>
        </div>
      )}

      <div className="share-actionbar">
        {busy && progress && (
          <div className="share-progress">
            <div className="share-progress__label">
              <span>
                <LoaderCircle size={13} className="open-catalog__spinner" aria-hidden="true" />
                {progress.label}
              </span>
              <span className="share-progress__percent">{progress.percent} %</span>
            </div>
            <ProgressBar value={progress.percent} label="Progreso de la generación" />
          </div>
        )}
        <div className="share-actionbar__info">
          <p className="share-actionbar__title">
            {selectedCount === 0
              ? 'Ningún libro seleccionado'
              : `${selectedCount} ${selectedCount === 1 ? 'libro seleccionado' : 'libros seleccionados'} · ${formatBytes(selectedSize)}`}
          </p>
          <p className="share-actionbar__hint">EPUB y PDF · catálogo OPDS 1.2 · portadas y página de presentación</p>
        </div>
        <div className="share-actionbar__buttons">
          <Button
            variant="primary"
            size="lg"
            icon={<FileArchive size={18} />}
            onClick={() => void handleGenerate()}
            loading={busy}
            disabled={selectedCount === 0 || !filesReady}
          >
            {busy ? 'Generando…' : 'Generar biblioteca compartida'}
          </Button>
        </div>
      </div>

      {result && (
        <section className="share-result" aria-label="Biblioteca compartida generada" role="status">
          <span className="share-result__icon" aria-hidden="true">
            <FileArchive size={24} />
          </span>
          <div className="share-result__body">
            <h2 className="share-result__title">Biblioteca compartida lista</h2>
            <p className="share-result__text">
              {result.books === 1 ? '1 libro' : `${result.books} libros`}
              {result.covers > 0
                ? ` · ${result.covers === 1 ? '1 portada' : `${result.covers} portadas`}`
                : ' · sin portadas'}{' '}
              · ZIP de {formatBytes(result.zipBytes)} ({formatBytes(result.totalBytes)} de libros). Se ha descargado en tu
              dispositivo.
            </p>
            <span className="share-result__file">{result.fileName}</span>
            <div className="share-result__actions">
              <Button variant="secondary" icon={<Download size={16} />} onClick={handleDownloadAgain}>
                Descargar otra vez
              </Button>
            </div>
            <ol className="share-result__next">
              <li>Descomprime el ZIP: dentro están index.html, opds/, files/, covers/ y LEEME.txt.</li>
              <li>
                Sube la carpeta a Cloudflare Pages (Workers &amp; Pages › Create › Pages › Upload assets) o a un
                repositorio público de GitHub con Pages.
              </li>
              <li>
                Pasa la dirección de index.html: quien la abra podrá pulsar «Abrir en Pliego» o copiar el enlace del
                catálogo (…/opds/catalog.xml) y añadirlo en Fuentes.
              </li>
            </ol>
          </div>
        </section>
      )}
    </div>
  );
}
