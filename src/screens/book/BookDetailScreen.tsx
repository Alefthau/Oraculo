import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  BookOpen,
  ChevronLeft,
  Download,
  FolderPlus,
  Heart,
  Languages,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button, IconButton } from '@/components/ui/Button';
import { Select } from '@/components/ui/Controls';
import { ProgressRing } from '@/components/ui/Progress';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { BookCover } from '@/components/book/BookCover';
import { CollectionPickerDialog } from '@/components/feedback/CollectionPickerDialog';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { PendingFeatureDialog } from '@/components/feedback/PendingFeatureDialog';
import { useLibrary } from '@/library/LibraryContext';
import { getAuthorLine, getBookProgressPercent, getTagNames } from '@/library/selectors';
import {
  BOOK_FORMAT_LABELS,
  READING_STATUSES,
  READING_STATUS_LABELS,
  type ReadingStatus,
} from '@/models';
import { ROUTES } from '@/navigation/routes';
import type { FeatureId } from '@/translations';
import { formatBytes, formatDate, formatLanguage, formatPublicationDate, formatRelativeDate } from '@/utils/format';

interface PendingState {
  feature: FeatureId;
  title?: string;
  phase?: number;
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
    reload,
    toggleFavorite,
    setReadingStatus,
    removeFromCollection,
    removeBook,
  } = library;

  const [pending, setPending] = useState<PendingState | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const book = useMemo(() => books.find((item) => item.id === bookId), [books, bookId]);
  const lookup = useMemo(() => ({ authorsById, tagsById }), [authorsById, tagsById]);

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
  const tags = getTagNames(book, lookup);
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
        summary: `«${book.title}» es una ficha de demostración: no incluye ningún archivo legible, así que no se puede abrir en el lector. Importa un EPUB o un PDF propio desde «Añadir libros» para leerlo aquí.`,
      });
      return;
    }
    if ((book.format === 'epub' || book.format === 'pdf') && book.fileRef) {
      navigate(ROUTES.reader(book.id));
      return;
    }
    if (book.format === 'epub' || book.format === 'pdf') {
      const label = BOOK_FORMAT_LABELS[book.format];
      setPending({
        feature: 'reader',
        summary: `No encontramos el archivo ${label} de «${book.title}» en este dispositivo. Vuelve a importarlo desde «Añadir libros».`,
      });
      return;
    }
    setPending({
      feature: 'reader',
      title: `Leer ${BOOK_FORMAT_LABELS[book.format]}`,
      phase: 5,
      summary: `El lector integrado ya abre archivos EPUB y PDF. La lectura de ${BOOK_FORMAT_LABELS[book.format]} llegará en fases posteriores; hasta entonces este libro se conserva en tu biblioteca sin abrirse.`,
    });
  };

  const readLabel = percent >= 100 ? 'Volver a leer' : percent > 0 ? 'Seguir leyendo' : 'Leer';

  const handleRemoveBook = async () => {
    setBusy(true);
    try {
      await removeBook(book.id);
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
    { label: 'Formato', value: BOOK_FORMAT_LABELS[book.format] },
    { label: 'Publicación', value: formatPublicationDate(book.publicationDate) },
    { label: 'Añadido', value: formatDate(book.addedAt) },
    { label: 'Origen', value: source?.displayName ?? 'Biblioteca local' },
  ];
  if (book.metadata?.pageCount) detailRows.push({ label: 'Páginas', value: String(book.metadata.pageCount) });
  if (book.fileSize != null) detailRows.push({ label: 'Tamaño', value: formatBytes(book.fileSize) });

  const downloadSummary = book.isDemo
    ? 'Los libros de demostración son fichas de ejemplo: no incluyen ningún archivo descargable. La descarga bajo demanda llegará al conectar fuentes en la nube (Fases 7 y 8).'
    : 'La descarga bajo demanda se activará al conectar fuentes en la nube (Fases 7 y 8). Los libros de la biblioteca local ya están en este dispositivo.';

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
            {book.coverRef
              ? 'Portada tomada del archivo'
              : book.isDemo
                ? 'Portada generada · Datos de demostración'
                : 'Portada generada por Pliego'}
          </p>
        </aside>

        <div className="detail__info">
          <div className="detail__eyebrow">
            <Badge tone="outline">{BOOK_FORMAT_LABELS[book.format]}</Badge>
            {book.isDemo && <Badge tone="brass">Demostración</Badge>}
          </div>

          <div className="detail__heading">
            <div>
              <h1 className="detail__title">{book.title}</h1>
              {book.subtitle && <p className="detail__subtitle">{book.subtitle}</p>}
              <p className="detail__author">{authorLine}</p>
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
              phase={7}
              onClick={() => setPending({ feature: 'download', summary: downloadSummary })}
            >
              Descargar
            </Button>
            <Button variant="secondary" size="lg" icon={<Languages size={17} />} phase={10} onClick={() => setPending({ feature: 'translate' })}>
              Traducir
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
            <Button variant="secondary" icon={<Pencil size={16} />} phase={3} onClick={() => setPending({ feature: 'metadata' })}>
              Editar metadatos
            </Button>
          </div>

          <div className="detail__columns">
            <div className="detail__main">
              <section className="detail-section" aria-labelledby="synopsis-title">
                <h2 id="synopsis-title" className="detail-section__title">
                  Sinopsis
                </h2>
                {book.description ? (
                  <p className="detail__synopsis">{book.description}</p>
                ) : (
                  <p className="detail__muted">Este libro aún no tiene sinopsis. Podrás añadirla al editar sus metadatos (Fase 3).</p>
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

              <section className="detail-section" aria-labelledby="tags-title">
                <h2 id="tags-title" className="detail-section__title">
                  Etiquetas
                </h2>
                {tags.length > 0 ? (
                  <ul className="tag-list">
                    {tags.map((tag) => (
                      <li key={tag} className="tag">
                        {tag}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="detail__muted">Sin etiquetas.</p>
                )}
              </section>
            </div>

            <div className="detail__side">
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
                  {(book.format === 'epub' || book.format === 'pdf') && !book.isDemo && book.fileRef
                    ? 'El lector guarda tu posición automáticamente mientras lees.'
                    : 'Abre un EPUB o un PDF importado para que el lector registre tu posición automáticamente.'}
                </p>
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

      <PendingFeatureDialog
        feature={pending?.feature ?? null}
        title={pending?.title}
        phase={pending?.phase}
        summary={pending?.summary}
        bullets={pending?.bullets}
        onClose={() => setPending(null)}
      />
      <CollectionPickerDialog open={pickerOpen} bookId={book.id} onClose={() => setPickerOpen(false)} />
      <ConfirmDialog
        open={removeOpen}
        title="¿Quitar este libro de tu biblioteca?"
        description={
          <>
            <p>
              <strong>«{book.title}»</strong> dejará de aparecer en tu biblioteca junto con su progreso, sus anotaciones y el archivo{' '}
              {BOOK_FORMAT_LABELS[book.format]} guardado en este dispositivo.
            </p>
            <p>El archivo original, si lo tienes, no se modifica.</p>
          </>
        }
        confirmLabel="Quitar libro"
        busy={busy}
        onConfirm={() => void handleRemoveBook()}
        onClose={() => setRemoveOpen(false)}
      />
    </article>
  );
}
