import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Bookmark,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Download,
  FolderPlus,
  Globe,
  Heart,
  Languages,
  Plus,
  Trash2,
  TriangleAlert,
  X,
  ImagePlus,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { Select } from '@/components/ui/Controls';
import { ProgressRing } from '@/components/ui/Progress';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { BookCover } from '@/components/book/BookCover';
import { TagEditor } from '@/components/book/TagEditor';
import { BookQuotesPanel } from '@/components/book/BookQuotesPanel';
import { StarRating } from '@/components/ui/StarRating';
import { CollectionPickerDialog } from '@/components/feedback/CollectionPickerDialog';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { PendingFeatureDialog } from '@/components/feedback/PendingFeatureDialog';
import { MetadataFieldsTable } from '@/components/metadata/MetadataFieldsTable';
import { MetadataSearchDialog } from '@/components/metadata/MetadataSearchDialog';
import { CoverChangeDialog } from '@/components/metadata/CoverChangeDialog';
import { SeriesBadge } from '@/components/metadata/SeriesBadge';
import { SeriesEditor } from '@/components/metadata/SeriesEditor';
import { TranslateBookDialog } from '@/components/translation/TranslateBookDialog';
import { TranslationJobsPanel } from '@/components/translation/TranslationJobsPanel';
import { useLibrary } from '@/library/LibraryContext';
import { getAuthorLine, getBookProgressPercent } from '@/library/selectors';
import {
  ANNOTATION_COLORS,
  ANNOTATION_TYPE_LABELS,
  READING_STATUSES,
  READING_STATUS_LABELS,
  formatLabel,
  isComicFormat,
  isReadableFormat,
  type Annotation,
  type CanonicalCandidate,
  type ReadingStatus,
} from '@/models';
import { ROUTES } from '@/navigation/routes';
import { buildAnnotationsMarkdown, annotationsFileName, downloadTextFile } from '@/services/reading/annotationExport';
import { bookTextAnnotations, normalizeAnnotationColor, sortAnnotations } from '@/services/reading/annotationQueries';
import type { FeatureId } from '@/translations';
import { formatBytes, formatDate, formatLanguage, formatPublicationDate, formatRelativeDate } from '@/utils/format';
import { bookSegments } from '@/services/translations/translationService';
import { seriesSummaryForBook } from '@/services/metadata/seriesSelectors';
import { formatPosition } from '@/services/metadata/series';
import { TRANSLATION_SCOPE_LABELS } from '@/models';
import { jobIsActive, jobsForBook } from '@/services/translations/book/jobView';
import { translationQueue } from '@/services/translations/book/queue';
import { useTranslationQueue } from '@/services/translations/book/useTranslationQueue';
import { useMetadataQueue } from '@/services/metadata/useMetadataQueue';

interface PendingState {
  feature: FeatureId;
  title?: string;
  summary?: string;
  bullets?: string[];
}

export function BookDetailScreen() {
  const { bookId = '' } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const library = useLibrary();
  const {
    status,
    error,
    books,
    authorsById,
    tagsById,
    sources,
    collections,
    progressByBookId,
    ratingsByBookId,
    reload,
    toggleFavorite,
    setReadingStatus,
    setRating,
    removeFromCollection,
    removeBook,
    clearBookTranslations,
    series,
    workSeries,
  } = library;

  const [pending, setPending] = useState<PendingState | null>(null);
  const [downloadInfoOpen, setDownloadInfoOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [clearTranslationsOpen, setClearTranslationsOpen] = useState(false);
  const [translateOpen, setTranslateOpen] = useState(false);
  const [metadataOpen, setMetadataOpen] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [metadataExpanded, setMetadataExpanded] = useState(false);
  const [reviewCandidate, setReviewCandidate] = useState<{ candidate: CanonicalCandidate; score?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [ratingBusy, setRatingBusy] = useState(false);
  const queue = useTranslationQueue();
  const metadataQueueState = useMetadataQueue();
  const [searchParams, setSearchParams] = useSearchParams();
  const reviewRequested = searchParams.get('metadatos') === 'revisar';

  const book = useMemo(() => books.find((item) => item.id === bookId), [books, bookId]);
  const bookRating = ratingsByBookId[bookId] ?? 0;
  const bookQuotesCount = library.quotes.filter((quote) => quote.bookId === bookId).length;
  const metadataSummary = useMemo(() => {
    if (!book) return 'Sin metadatos aplicados';
    const parts: string[] = [];
    const seriesSummary = seriesSummaryForBook(book, series, workSeries);
    if (seriesSummary) {
      const position = seriesSummary.link.position;
      parts.push(`Serie: ${seriesSummary.series.name}${position != null ? ` · ${formatPosition(position)}` : ''}`);
    }
    if (book.category) parts.push(book.category);
    if (parts.length > 0) return parts.join(' · ');
    const hasMetadata = book.metadataStatus === 'matched' || (book.lockedFields?.length ?? 0) > 0;
    return hasMetadata ? 'Sin serie ni categoría' : 'Sin metadatos aplicados';
  }, [book, series, workSeries]);
  const translatedFrom = useMemo(
    () => (book?.originalBookId ? books.find((item) => item.id === book.originalBookId) : undefined),
    [book, books],
  );
  const translatedEditions = useMemo(
    () => (book ? books.filter((item) => item.originalBookId === book.id) : []),
    [book, books],
  );
  const editedFrom = useMemo(
    () => (book?.editedFromId ? books.find((item) => item.id === book.editedFromId) : undefined),
    [book, books],
  );
  const editedVersions = useMemo(
    () => (book ? books.filter((item) => item.editedFromId === book.id) : []),
    [book, books],
  );
  const bookJobs = useMemo(() => (book ? jobsForBook(queue.jobs, book.id) : []), [book, queue.jobs]);
  const runningJob = bookJobs.find((job) => jobIsActive(job));
  const reviewJob = useMemo(() => {
    if (!book) return undefined;
    return metadataQueueState.jobs
      .filter((job) => job.bookId === book.id && job.status === 'review' && job.candidate)
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))[0];
  }, [metadataQueueState.jobs, book]);
  useEffect(() => {
    if (!reviewRequested || !reviewJob?.candidate) return;
    setReviewCandidate({ candidate: reviewJob.candidate, score: reviewJob.score });
    setMetadataOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete('metadatos');
    setSearchParams(next, { replace: true });
  }, [reviewRequested, reviewJob, searchParams, setSearchParams]);
  const lookup = useMemo(() => ({ authorsById, tagsById }), [authorsById, tagsById]);
  const bookAnnotations = useMemo(
    () => (book ? sortAnnotations(bookTextAnnotations(library.annotations, book.id)) : []),
    [book, library.annotations],
  );
  const bookmarks = useMemo(
    () => (book ? library.annotations.filter((item) => item.bookId === book.id && item.type === 'bookmark') : []),
    [book, library.annotations],
  );
  const bookTranslations = useMemo(
    () => (book ? bookSegments(library.translationSegments, book.id) : []),
    [book, library.translationSegments],
  );

  if (status === 'loading') {
    return (
      <div className="detail-skeleton" aria-busy="true" aria-label="Cargando libro">
        <Skeleton width={140} height={16} radius={6} />
        <div className="detail-skeleton__grid">
          <Skeleton width={260} height={390} radius={12} />
          <div className="detail-skeleton__text">
            <Skeleton width={110} height={22} radius={999} />
            <Skeleton width="80%" height={44} radius={10} />
            <Skeleton width="45%" height={20} radius={8} />
            <Skeleton width="100%" height={44} radius={12} />
            <Skeleton width="100%" height={120} radius={16} />
          </div>
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return <ErrorState title="No se pudo abrir la ficha" text={error ?? undefined} onRetry={() => void reload()} />;
  }

  if (!book) {
    return (
      <EmptyState
        icon={<BookOpen size={26} />}
        title="No encontramos este libro"
        text="Puede que lo hayas quitado de tu biblioteca o que el enlace no sea correcto."
        actions={
          <Button variant="primary" icon={<ChevronLeft size={17} />} onClick={() => navigate(ROUTES.library)}>
            Volver a la biblioteca
          </Button>
        }
      />
    );
  }

  const authorLine = getAuthorLine(book, lookup);
  const percent = getBookProgressPercent(book, progressByBookId);
  const progress = progressByBookId[book.id];
  const bookCollections = collections.filter((collection) => collection.bookIds.includes(book.id));
  const source = sources.find((item) => item.id === book.sourceId);

  const handleFavorite = async () => {
    try {
      const favorite = await toggleFavorite(book.id);
      toast(favorite ? 'Añadido a favoritos.' : 'Quitado de favoritos.');
    } catch {
      toast('No se pudo actualizar favoritos.', { tone: 'error' });
    }
  };

  const handleStatus = async (value: string) => {
    try {
      await setReadingStatus(book.id, value as ReadingStatus);
      toast(`Estado de lectura: ${READING_STATUS_LABELS[value as ReadingStatus]}.`);
    } catch {
      toast('No se pudo cambiar el estado de lectura.', { tone: 'error' });
    }
  };

  const handleRemoveFromCollection = async (collectionId: string) => {
    try {
      await removeFromCollection(collectionId, book.id);
    } catch {
      toast('No se pudo quitar de la colección.', { tone: 'error' });
    }
  };

  const handleRead = () => {
    if (book.isDemo) {
      setPending({
        feature: 'reader',
        summary: `«${book.title}» es una ficha de demostración: no incluye ningún archivo legible, así que no se puede abrir en el lector. Importa un libro o un cómic propio desde «Añadir libros» para leerlo aquí.`,
      });
      return;
    }
    if (isReadableFormat(book.format) && book.fileRef) {
      navigate(ROUTES.reader(book.id));
      return;
    }
    if (isReadableFormat(book.format)) {
      const label = formatLabel(book.format);
      setPending({
        feature: 'reader',
        summary: `No encontramos el archivo ${label} de «${book.title}» en este dispositivo. Vuelve a importarlo desde «Añadir libros».`,
      });
      return;
    }
    setPending({
      feature: 'reader',
      title: `Leer ${formatLabel(book.format)}`,
      summary: `El lector integrado no abre archivos ${formatLabel(book.format)}. Formatos admitidos: EPUB, PDF, TXT, Markdown, FB2, cómics CBZ/CBR, DOCX y RTF.`,
    });
  };
  const readLabel = percent >= 100 ? 'Volver a leer' : percent > 0 ? 'Seguir leyendo' : 'Leer';
  const canOpenReader = !book.isDemo && isReadableFormat(book.format) && Boolean(book.fileRef);
  // La traducción del libro completo sigue reservada a EPUB y PDF: los cómics no tienen texto y los formatos convertidos aún no la ofrecen.
  const canTranslate = !book.isDemo && (book.format === 'epub' || book.format === 'pdf') && Boolean(book.fileRef);
  const convertedFrom = book.metadata?.convertedFrom;

  const handleRating = async (value: number | null) => {
    if (!book || ratingBusy) return;
    setRatingBusy(true);
    try {
      await setRating(book.id, value);
      toast(
        value ? `«${book.title}» valorado con ${value} ${value === 1 ? 'estrella' : 'estrellas'}.` : `Valoración de «${book.title}» quitada.`,
        { tone: 'success' },
      );
    } catch {
      toast('No se pudo guardar la valoración.', { tone: 'error' });
    } finally {
      setRatingBusy(false);
    }
  };

  const handleExportAnnotations = () => {
    try {
      const markdown = buildAnnotationsMarkdown(book, bookAnnotations, { authorLine });
      downloadTextFile(annotationsFileName(book), markdown);
      toast('Notas exportadas a Markdown.');
    } catch {
      toast('No se pudieron exportar las notas.', { tone: 'error' });
    }
  };

  const annotationWhere = (annotation: Annotation): string => {
    const parts: string[] = [];
    if (annotation.chapter?.trim()) parts.push(annotation.chapter.trim());
    if (annotation.page != null) parts.push(`Página ${annotation.page}`);
    if (annotation.percentage != null && Number.isFinite(annotation.percentage)) parts.push(`${Math.round(annotation.percentage)} %`);
    return parts.join(' · ');
  };

  const handleClearTranslations = async () => {
    setClearBusy(true);
    try {
      await clearBookTranslations(book.id);
      toast('Traducciones guardadas eliminadas.');
      setClearTranslationsOpen(false);
    } catch {
      toast('No se pudieron eliminar las traducciones guardadas.', { tone: 'error' });
    } finally {
      setClearBusy(false);
    }
  };

  const handleRemoveBook = async () => {
    setBusy(true);
    try {
      // Los trabajos de traducción del libro se descartan antes de quitarlo
      // para que la cola no siga traduciendo un libro que ya no existe.
      for (const job of jobsForBook(queue.jobs, book.id)) {
        if (job.status !== 'completed') await translationQueue.discardJob(job.id);
      }
      await removeBook(book.id);
      await translationQueue.syncJobs();
      toast(`«${book.title}» se quitó de tu biblioteca.`);
      navigate(ROUTES.library, { replace: true });
    } catch {
      toast('No se pudo quitar el libro.', { tone: 'error' });
      setBusy(false);
      setRemoveOpen(false);
    }
  };

  const detailRows: Array<{ label: string; value: string }> = [
    { label: 'Editorial', value: book.publisher ?? '—' },
    { label: 'Idioma', value: formatLanguage(book.language) },
    { label: 'ISBN', value: book.isbn ?? '—' },
    { label: 'Formato', value: formatLabel(book.format) },
    { label: 'Publicación', value: formatPublicationDate(book.publicationDate) },
    { label: 'Añadido', value: formatDate(book.addedAt) },
    { label: 'Origen', value: source?.displayName ?? book.metadata?.sourceName ?? 'Biblioteca local' },
  ];
  if (convertedFrom) {
    detailRows.push({
      label: 'Convertido desde',
      value: `${formatLabel(convertedFrom)} → EPUB interno (el archivo original se conserva intacto)`,
    });
  }
  if (book.metadata?.seriesName) {
    const number = book.metadata.seriesNumber;
    detailRows.push({
      label: 'Serie',
      value: number != null ? `${book.metadata.seriesName} · n.º ${number}` : book.metadata.seriesName,
    });
  } else if (book.metadata?.seriesNumber != null) {
    detailRows.push({ label: 'Serie', value: `n.º ${book.metadata.seriesNumber}` });
  }
  if (book.metadata?.pageCount) {
    detailRows.push({ label: isComicFormat(book.format) ? 'Páginas del cómic' : 'Páginas', value: String(book.metadata.pageCount) });
  }
  if (book.fileSize != null) detailRows.push({ label: 'Tamaño', value: formatBytes(book.fileSize) });
  if (book.originalBookId) {
    detailRows.push({ label: 'Traducción de', value: translatedFrom ? `«${translatedFrom.title}»` : 'Libro original no disponible' });
  }
  if (translatedEditions.length > 0) {
    detailRows.push({
      label: 'Ediciones traducidas',
      value: `${translatedEditions.length} ${translatedEditions.length === 1 ? 'libro' : 'libros'}`,
    });
  }
  if (book.editedFromId) {
    detailRows.push({
      label: 'Versión editada de',
      value: editedFrom ? `«${editedFrom.title}»` : 'Libro original no disponible',
    });
  }
  if (editedVersions.length > 0) {
    detailRows.push({
      label: 'Versiones editadas',
      value: `${editedVersions.length} ${editedVersions.length === 1 ? 'libro' : 'libros'}`,
    });
  }
  if (bookTranslations.length > 0) {
    detailRows.push({
      label: 'Traducciones guardadas',
      value: `${bookTranslations.length} ${bookTranslations.length === 1 ? 'fragmento' : 'fragmentos'}`,
    });
  }

  const downloadSummary = book.isDemo
    ? 'Los libros de demostración son fichas de ejemplo: no incluyen ningún archivo descargable. Para descargar libros de la nube, añade una carpeta de Google Drive o Box en Fuentes y ábrela desde allí.'
    : 'Este libro ya está en tu biblioteca, en este dispositivo. Para descargar libros de la nube, añade una carpeta de Google Drive o Box en Fuentes y ábrela desde allí.';

  return (
    <article className="detail">
      <nav className="detail__crumbs" aria-label="Migas de pan">
        <Link to={ROUTES.library} className="text-link text-link--back">
          <ChevronLeft size={16} aria-hidden="true" />
          Biblioteca
        </Link>
      </nav>

      <div className="detail__grid">
        <aside className="detail__cover-col">
          <div className="detail__cover">
            <BookCover book={book} authorLine={authorLine} />
          </div>
          <p className="detail__cover-caption">
            {book.coverSourceUrl
              ? 'Portada de Open Library'
              : book.coverRef?.startsWith('coverfile:')
                ? 'Portada descargada'
                : book.coverRef
                  ? 'Portada tomada del archivo'
                  : book.isDemo
                    ? 'Portada generada · Datos de demostración'
                    : 'Portada generada por Pliego'}
          </p>
          <Button
            variant="secondary"
            size="sm"
            icon={<ImagePlus size={15} aria-hidden="true" />}
            onClick={() => setCoverOpen(true)}
            data-testid="cover-change-open"
          >
            Cambiar portada
          </Button>
        </aside>

        <div className="detail__info">
          <div className="detail__eyebrow">
            <Badge tone="outline">{formatLabel(book.format)}</Badge>
            {convertedFrom && <Badge tone="accent">Convertido desde {formatLabel(convertedFrom)}</Badge>}
            {book.isDemo && <Badge tone="brass">Demostración</Badge>}
            {book.originalBookId && <Badge tone="accent">Traducción</Badge>}
            {book.editedFromId && <Badge tone="brass">Versión editada</Badge>}
            {runningJob && <Badge tone="brass">Traduciendo…</Badge>}
            {reviewJob && (
              <Badge tone="warning" icon={<TriangleAlert size={12} aria-hidden="true" />}>
                Por revisar
              </Badge>
            )}
            <SeriesBadge book={book} />
          </div>

          <div className="detail__heading">
            <div>
              <h1 className="detail__title">{book.title}</h1>
              {book.subtitle && <p className="detail__subtitle">{book.subtitle}</p>}
              <p className="detail__author">{authorLine}</p>
              {book.originalBookId && (
                <p className="detail__origin">
                  Traducción de{' '}
                  {translatedFrom ? (
                    <Link className="text-link" to={ROUTES.book(translatedFrom.id)}>
                      «{translatedFrom.title}»
                    </Link>
                  ) : (
                    'un libro que ya no está en tu biblioteca'
                  )}
                </p>
              )}
              {book.editedFromId && (
                <p className="detail__origin" data-testid="edited-from">
                  Versión editada de{' '}
                  {editedFrom ? (
                    <Link className="text-link" to={ROUTES.book(editedFrom.id)}>
                      «{editedFrom.title}»
                    </Link>
                  ) : (
                    'un libro que ya no está en tu biblioteca'
                  )}
                </p>
              )}
              {editedVersions.length > 0 && (
                <p className="detail__origin" data-testid="edited-version">
                  {editedVersions.length === 1 ? 'Hay una versión editada: ' : 'Hay versiones editadas: '}
                  {editedVersions.map((edition, index) => (
                    <span key={edition.id}>
                      {index > 0 ? ', ' : ''}
                      <Link className="text-link" to={ROUTES.book(edition.id)}>
                        «{edition.title}»
                      </Link>
                    </span>
                  ))}
                </p>
              )}
            </div>
            <IconButton label="Quitar de la biblioteca" variant="ghost" onClick={() => setRemoveOpen(true)}>
              <Trash2 size={19} strokeWidth={1.8} />
            </IconButton>
          </div>

          <div className="detail__actions detail__actions--primary">
            <Button variant="primary" size="lg" icon={<BookOpen size={18} />} onClick={handleRead}>
              {readLabel}
            </Button>
            <Button
              variant="secondary"
              size="lg"
              icon={<Download size={17} />}
              onClick={() => setDownloadInfoOpen(true)}
            >
              Descargar
            </Button>
            <Button
              variant="secondary"
              size="lg"
              icon={<Languages size={17} />}
              onClick={() => {
                if (canTranslate) {
                  setTranslateOpen(true);
                  return;
                }
                setPending({
                  feature: 'translate',
                  title: 'Traducir libro…',
                  summary: isComicFormat(book.format)
                    ? `La traducción no se aplica a los cómics: «${book.title}» es una colección de páginas de imagen sin texto seleccionable.`
                    : convertedFrom
                      ? `La traducción del libro completo está disponible para EPUB y PDF. «${book.title}» se convirtió desde ${formatLabel(convertedFrom)} a EPUB para leerlo, así que aún no puede traducirse entero; dentro del lector sí puedes traducir una selección o un párrafo.`
                      : `La traducción completa necesita el archivo EPUB o PDF del libro guardado en este dispositivo. «${book.title}» no lo tiene (o es una ficha de demostración). Importa el archivo desde «Añadir libros» y vuelve a abrirlo. La traducción breve de selección o párrafo sigue disponible en el lector.`,
                });
              }}
            >
              Traducir libro…
            </Button>
          </div>

          <div className="detail__actions detail__actions--secondary">
            <Button
              variant={book.favorite ? 'soft' : 'secondary'}
              icon={<Heart size={17} fill={book.favorite ? 'currentColor' : 'none'} />}
              aria-pressed={book.favorite}
              onClick={() => void handleFavorite()}
            >
              {book.favorite ? 'En favoritos' : 'Añadir a favoritos'}
            </Button>
            <Button variant="secondary" icon={<FolderPlus size={17} />} onClick={() => setPickerOpen(true)}>
              Añadir a colección
            </Button>
            <Button
              variant="secondary"
              icon={<Globe size={16} />}
              onClick={() => {
                setReviewCandidate(null);
                setMetadataOpen(true);
              }}
            >
              Buscar metadatos en Internet
            </Button>
            {reviewJob?.candidate && (
              <Button
                variant="soft"
                icon={<TriangleAlert size={16} />}
                onClick={() => {
                  setReviewCandidate({ candidate: reviewJob.candidate!, score: reviewJob.score });
                  setMetadataOpen(true);
                }}
              >
                Revisar candidato
              </Button>
            )}
          </div>

          <section className="detail-section detail-metadata" aria-labelledby="metadata-title">
            <div className="detail-metadata__head">
              <div className="detail-metadata__heading">
                <h2 id="metadata-title" className="detail-section__title">
                  Metadatos y series
                </h2>
                <p className="detail-metadata__summary" data-testid="metadata-summary">
                  {metadataSummary}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                icon={metadataExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                aria-expanded={metadataExpanded}
                aria-controls="metadata-panel"
                data-testid="metadata-toggle"
                onClick={() => setMetadataExpanded((value) => !value)}
              >
                {metadataExpanded ? 'Ocultar' : 'Ver metadatos y series'}
              </Button>
            </div>
            {metadataExpanded && (
              <div id="metadata-panel" className="detail-metadata__panel" data-testid="metadata-panel">
                <MetadataFieldsTable book={book} />
              </div>
            )}
          </section>

          <div className="detail__columns">
            <div className="detail__main">
              <section className="detail-section" aria-labelledby="synopsis-title">
                <h2 id="synopsis-title" className="detail-section__title">
                  Sinopsis
                </h2>
                {book.description ? (
                  <p className="detail__synopsis">{book.description}</p>
                ) : (
                  <p className="detail__muted">Este libro aún no tiene sinopsis. Búscala con «Buscar metadatos en Internet».</p>
                )}
              </section>

              <section className="detail-section" aria-labelledby="details-title">
                <h2 id="details-title" className="detail-section__title">
                  Detalles
                </h2>
                <dl className="detail-list">
                  {detailRows.map((row) => (
                    <div key={row.label} className="detail-list__row">
                      <dt>{row.label}</dt>
                      <dd>{row.value}</dd>
                    </div>
                  ))}
                </dl>
              </section>

              <section className="detail-section detail-anns" aria-labelledby="annotations-title">
                <div className="detail-anns__head">
                  <h2 id="annotations-title" className="detail-section__title">
                    Notas y anotaciones
                    <span className="detail-anns__count">{bookAnnotations.length}</span>
                  </h2>
                  {bookAnnotations.length > 0 && (
                    <Button variant="secondary" size="sm" icon={<Download size={15} />} onClick={handleExportAnnotations}>
                      Exportar a Markdown
                    </Button>
                  )}
                </div>
                {bookAnnotations.length === 0 ? (
                  <p className="detail__muted">
                    Aún no hay resaltados, subrayados ni notas en este libro. Selecciona texto mientras lees para crear los primeros.
                  </p>
                ) : (
                  <ol className="detail-anns__list">
                    {bookAnnotations.map((annotation) => {
                      const colorKey = normalizeAnnotationColor(annotation.color);
                      const color = ANNOTATION_COLORS[colorKey];
                      const where = annotationWhere(annotation);
                      return (
                        <li key={annotation.id} className="detail-ann">
                          <div className="detail-ann__head">
                            <span className="detail-ann__type">
                              <span
                                className={`detail-ann__dot detail-ann__dot--${annotation.type}`}
                                style={{ '--ann-dot': color.hex } as CSSProperties}
                                aria-hidden="true"
                              />
                              {ANNOTATION_TYPE_LABELS[annotation.type]} · {color.label}
                            </span>
                            <span className="detail-ann__date">{formatRelativeDate(annotation.createdAt)}</span>
                          </div>
                          {annotation.quote && <blockquote className="detail-ann__quote">{annotation.quote}</blockquote>}
                          {annotation.note && <p className="detail-ann__note">{annotation.note}</p>}
                          <div className="detail-ann__foot">
                            <span className="detail-ann__where">{where || 'Sin ubicación registrada'}</span>
                            {canOpenReader && (
                              <Link
                                className="text-link detail-ann__jump"
                                to={`${ROUTES.reader(book.id)}?ann=${encodeURIComponent(annotation.id)}`}
                              >
                                <BookOpen size={14} aria-hidden="true" />
                                Abrir en el lector
                              </Link>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
                {bookmarks.length > 0 && (
                  <p className="detail-anns__bookmarks">
                    <Bookmark size={14} aria-hidden="true" />
                    {bookmarks.length === 1 ? 'Tienes 1 marcador de lectura.' : `Tienes ${bookmarks.length} marcadores de lectura.`}
                    {canOpenReader && (
                      <>
                        {' '}
                        <Link className="text-link" to={ROUTES.reader(book.id)}>
                          Abrir el lector
                        </Link>
                      </>
                    )}
                  </p>
                )}
              </section>

              <section className="detail-section detail-quotes" aria-labelledby="quotes-title" data-testid="book-quotes-section">
                <h2 id="quotes-title" className="detail-section__title">
                  Citas
                  <span className="detail-quotes__count">{bookQuotesCount}</span>
                </h2>
                <BookQuotesPanel bookId={book.id} />
              </section>

              {(canTranslate || bookJobs.length > 0) && (
                <section className="detail-section detail-jobs" aria-labelledby="jobs-title">
                  <h2 id="jobs-title" className="detail-section__title">
                    Traducción del libro completo
                    <span className="detail-translations__count">{bookJobs.length}</span>
                  </h2>
                  <TranslationJobsPanel
                    bookId={book.id}
                    emptyText="Sin trabajos todavía. Pulsa «Traducir libro…» para ver la estimación, confirmar el envío y preparar el EPUB traducido en tu idioma."
                  />
                  {translatedEditions.length > 0 && (
                    <p className="detail__muted detail-jobs__editions">
                      Guardadas como libros nuevos:{' '}
                      {translatedEditions.map((edition, index) => (
                        <span key={edition.id}>
                          {index > 0 ? ', ' : ''}
                          <Link className="text-link" to={ROUTES.book(edition.id)}>
                            {edition.title}
                          </Link>
                        </span>
                      ))}
                    </p>
                  )}
                </section>
              )}

              <section className="detail-section detail-translations" aria-labelledby="translations-title">
                <div className="detail-translations__head">
                  <h2 id="translations-title" className="detail-section__title">
                    Traducciones guardadas
                    <span className="detail-translations__count">{bookTranslations.length}</span>
                  </h2>
                  {bookTranslations.length > 0 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<Trash2 size={15} />}
                      onClick={() => setClearTranslationsOpen(true)}
                    >
                      Borrar todas
                    </Button>
                  )}
                </div>
                {bookTranslations.length === 0 ? (
                  <p className="detail__muted">
                    Aún no hay traducciones guardadas de este libro. Selecciona texto en el lector y pulsa «Traducir»: cada traducción
                    se guarda aquí para reutilizarla sin volver a pedirla.
                  </p>
                ) : (
                  <ol className="detail-translations__list">
                    {bookTranslations.map((segment) => (
                      <li key={segment.id} className="detail-translation">
                        <p className="detail-translation__source" lang={segment.languageFrom}>
                          {segment.sourcePlain}
                        </p>
                        <p className="detail-translation__target" lang={segment.languageTo}>
                          {segment.translation}
                        </p>
                        <p className="detail-translation__meta">
                          {TRANSLATION_SCOPE_LABELS[segment.scope]} · {segment.languageFrom.toUpperCase()} →{' '}
                          {segment.languageTo.toUpperCase()} · {segment.model || 'modelo de OpenRouter'} ·{' '}
                          {formatRelativeDate(segment.updatedAt)}
                          {segment.page != null ? ` · Página ${segment.page}` : ''}
                        </p>
                      </li>
                    ))}
                  </ol>
                )}
              </section>

              <section className="detail-section" aria-labelledby="tags-title">
                <h2 id="tags-title" className="detail-section__title">
                  Etiquetas
                </h2>
                <TagEditor book={book} />
              </section>
            </div>

            <div className="detail__side">
              <section className="panel" aria-labelledby="rating-title" data-testid="book-rating-panel">
                <h2 id="rating-title" className="panel__title">
                  Tu valoración
                </h2>
                <div className="rating-panel">
                  <div className="rating-panel__row">
                    <StarRating
                      value={bookRating}
                      onChange={(value) => void handleRating(value)}
                      size="lg"
                      label={`Valorar «${book.title}»`}
                      showValue
                    />
                    {bookRating > 0 && (
                      <button type="button" className="rating-panel__clear" onClick={() => void handleRating(null)}>
                        Quitar
                      </button>
                    )}
                  </div>
                  <p className="rating-panel__hint" data-testid="book-rating-hint">
                    {bookRating > 0
                      ? `Has valorado este libro con ${bookRating} ${bookRating === 1 ? 'estrella' : 'estrellas'}.`
                      : 'Sin valorar. Pulsa una estrella para puntuar este libro.'}
                  </p>
                </div>
              </section>

              <section className="panel progress-card" aria-labelledby="progress-title">
                <div className="progress-card__top">
                  <ProgressRing value={percent} size={70} stroke={5} label={`Progreso de lectura: ${percent} %`}>
                    <span className="progress-card__ring-value">
                      {percent}
                      <small>%</small>
                    </span>
                  </ProgressRing>
                  <div className="progress-card__text">
                    <h2 id="progress-title" className="panel__title">
                      Progreso de lectura
                    </h2>
                    <p className="progress-card__state">{READING_STATUS_LABELS[book.readingStatus]}</p>
                    <p className="progress-card__meta">
                      {progress?.chapter ? `Último punto: ${progress.chapter}` : percent === 0 ? 'Aún sin empezar' : 'Sin capítulo registrado'}
                    </p>
                  </div>
                </div>

                <div className="progress-card__field">
                  <label className="field__label" htmlFor="reading-status">
                    Estado de lectura
                  </label>
                  <Select
                    id="reading-status"
                    ariaLabel="Estado de lectura"
                    size="sm"
                    value={book.readingStatus}
                    options={READING_STATUSES.map((value) => ({ value, label: READING_STATUS_LABELS[value] }))}
                    onChange={(value) => void handleStatus(value)}
                  />
                </div>

                {progress?.lastOpenedAt && (
                  <p className="progress-card__opened">Última actividad: {formatRelativeDate(progress.lastOpenedAt)}</p>
                )}
                <p className="progress-card__note">
                  {canOpenReader
                    ? 'El lector guarda tu posición automáticamente mientras lees.'
                    : 'Abre un libro o un cómic importado para que el lector registre tu posición automáticamente.'}
                </p>
              </section>

              <section className="panel" aria-labelledby="series-panel-title" data-testid="series-panel">
                <h2 id="series-panel-title" className="panel__title">
                  Serie
                </h2>
                <SeriesEditor book={book} />
              </section>

              <section className="panel" aria-labelledby="collections-title">
                <div className="panel__head">
                  <h2 id="collections-title" className="panel__title">
                    Colecciones
                  </h2>
                  <Button variant="ghost" size="sm" icon={<Plus size={15} />} onClick={() => setPickerOpen(true)}>
                    Añadir
                  </Button>
                </div>
                {bookCollections.length === 0 ? (
                  <p className="panel__empty">Este libro no está en ninguna colección.</p>
                ) : (
                  <ul className="collection-tags">
                    {bookCollections.map((collection) => (
                      <li key={collection.id} className="collection-tag">
                        <Link to={ROUTES.collection(collection.id)}>{collection.name}</Link>
                        <button
                          type="button"
                          className="collection-tag__remove"
                          aria-label={`Quitar de la colección ${collection.name}`}
                          onClick={() => void handleRemoveFromCollection(collection.id)}
                        >
                          <X size={13} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>
        </div>
      </div>

      <Dialog
        open={downloadInfoOpen}
        onClose={() => setDownloadInfoOpen(false)}
        title="Descargar"
        description="Copia local"
        icon={<Download size={20} />}
        size="sm"
        footer={
          <Button variant="primary" onClick={() => setDownloadInfoOpen(false)}>
            Entendido
          </Button>
        }
      >
        <p className="pending__summary">{downloadSummary}</p>
      </Dialog>
      <PendingFeatureDialog
        feature={pending?.feature ?? null}
        title={pending?.title}
        summary={pending?.summary}
        bullets={pending?.bullets}
        onClose={() => setPending(null)}
      />
      <TranslateBookDialog open={translateOpen} book={book} onClose={() => setTranslateOpen(false)} />
      <CoverChangeDialog open={coverOpen} book={book} onClose={() => setCoverOpen(false)} />
      <MetadataSearchDialog
        open={metadataOpen}
        book={book}
        initialCandidate={reviewCandidate?.candidate}
        initialScore={reviewCandidate?.score}
        onClose={() => {
          setMetadataOpen(false);
          setReviewCandidate(null);
        }}
      />
      <CollectionPickerDialog open={pickerOpen} bookId={book.id} onClose={() => setPickerOpen(false)} />
      <ConfirmDialog
        open={removeOpen}
        title="¿Quitar este libro de tu biblioteca?"
        description={
          <>
            <p>
              <strong>«{book.title}»</strong> dejará de aparecer en tu biblioteca junto con su progreso, sus anotaciones, sus
              traducciones guardadas, sus trabajos de traducción completa y el archivo {formatLabel(book.format)} guardado en
              este dispositivo.
            </p>
            <p>El archivo original, si lo tienes, no se modifica.</p>
          </>
        }
        confirmLabel="Quitar libro"
        busy={busy}
        onConfirm={() => void handleRemoveBook()}
        onClose={() => setRemoveOpen(false)}
      />
      <ConfirmDialog
        open={clearTranslationsOpen}
        title="¿Borrar las traducciones guardadas?"
        description={
          <p>
            Se eliminarán las {bookTranslations.length}{' '}
            {bookTranslations.length === 1 ? 'traducción guardada' : 'traducciones guardadas'} de «{book.title}». Si vuelves a traducir
            el mismo texto, se pedirá de nuevo a OpenRouter.
          </p>
        }
        confirmLabel="Borrar traducciones"
        busy={clearBusy}
        onConfirm={() => void handleClearTranslations()}
        onClose={() => setClearTranslationsOpen(false)}
      />
    </article>
  );
}
