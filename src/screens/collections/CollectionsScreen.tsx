import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FolderHeart, FolderPlus, Plus, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { CoverStack } from '@/components/book/BookCard';
import { CollectionFormDialog } from '@/components/feedback/CollectionFormDialog';
import { PageHeader } from '@/components/layout/PageHeader';
import { useLibrary } from '@/library/LibraryContext';
import { ROUTES } from '@/navigation/routes';

export function CollectionsScreen() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { status, error, collections, books, reload, loadDemo } = useLibrary();
  const [formOpen, setFormOpen] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);

  const sorted = useMemo(
    () =>
      [...collections].sort((a, b) => {
        const byCount = b.bookIds.length - a.bookIds.length;
        return byCount !== 0 ? byCount : a.name.localeCompare(b.name, 'es');
      }),
    [collections],
  );

  const booksById = useMemo(() => new Map(books.map((book) => [book.id, book])), [books]);
  const organized = useMemo(() => {
    const ids = new Set<string>();
    for (const collection of collections) for (const id of collection.bookIds) ids.add(id);
    return ids.size;
  }, [collections]);

  const handleDemo = async () => {
    setDemoBusy(true);
    try {
      await loadDemo();
      toast('Datos de demostración cargados.', { tone: 'success' });
    } catch {
      toast('No se pudo cargar la demostración.', { tone: 'error' });
    } finally {
      setDemoBusy(false);
    }
  };

  if (status === 'loading') {
    return (
      <div aria-busy="true" aria-label="Cargando colecciones">
        <div className="skeleton-head">
          <Skeleton width={150} height={14} radius={6} />
          <Skeleton width={280} height={40} radius={10} />
          <Skeleton width={360} height={18} radius={8} />
        </div>
        <div className="collection-grid">
          {[0, 1, 2].map((index) => (
            <div key={index} className="collection-card collection-card--skeleton">
              <Skeleton width="100%" height={168} radius={14} />
              <Skeleton width="60%" height={22} radius={8} />
              <Skeleton width="85%" height={16} radius={6} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return <ErrorState title="No se pudieron cargar las colecciones" text={error ?? undefined} onRetry={() => void reload()} />;
  }

  const subtitle =
    collections.length > 0
      ? `${collections.length} ${collections.length === 1 ? 'colección' : 'colecciones'} · ${organized} ${organized === 1 ? 'libro organizado' : 'libros organizados'}`
      : 'Agrupa tus libros por tema, autor o momento de lectura.';

  return (
    <div className="collections-page">
      <PageHeader
        eyebrow="Organiza"
        title="Colecciones"
        subtitle={subtitle}
        actions={
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setFormOpen(true)}>
            Nueva colección
          </Button>
        }
      />

      {sorted.length === 0 ? (
        <EmptyState
          icon={<FolderHeart size={28} />}
          title="Aún no hay colecciones"
          text="Una colección es una estantería temática: «Clásicos», «Para releer», «Novela negra»… Crea la primera y ve añadiendo libros desde su ficha."
          actions={
            <>
              <Button variant="primary" icon={<Plus size={17} />} onClick={() => setFormOpen(true)}>
                Crear mi primera colección
              </Button>
              {books.length === 0 && (
                <Button variant="secondary" icon={<Sparkles size={16} />} loading={demoBusy} onClick={() => void handleDemo()}>
                  Cargar datos de demostración
                </Button>
              )}
            </>
          }
        />
      ) : (
        <div className="collection-grid">
          {sorted.map((collection) => {
            const collectionBooks = collection.bookIds
              .map((id) => booksById.get(id))
              .filter((book): book is NonNullable<typeof book> => Boolean(book));
            const count = collectionBooks.length;
            return (
              <Link key={collection.id} to={ROUTES.collection(collection.id)} className="collection-card">
                <div className="collection-card__art">
                  <CoverStack books={collectionBooks} />
                </div>
                <div className="collection-card__body">
                  <div className="collection-card__title-row">
                    <h2 className="collection-card__title">{collection.name}</h2>
                    {collection.isDemo && <Badge tone="brass">Demostración</Badge>}
                  </div>
                  {collection.description ? (
                    <p className="collection-card__desc">{collection.description}</p>
                  ) : (
                    <p className="collection-card__desc collection-card__desc--muted">Sin descripción.</p>
                  )}
                  <p className="collection-card__meta">
                    {count} {count === 1 ? 'libro' : 'libros'}
                  </p>
                </div>
              </Link>
            );
          })}

          <button type="button" className="collection-card collection-card--new" onClick={() => setFormOpen(true)}>
            <span className="collection-card__plus" aria-hidden="true">
              <FolderPlus size={26} strokeWidth={1.6} />
            </span>
            <span className="collection-card__new-title">Nueva colección</span>
            <span className="collection-card__new-text">Empieza por un nombre; los libros se añaden desde su ficha.</span>
          </button>
        </div>
      )}

      <CollectionFormDialog
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSaved={(collection) => navigate(ROUTES.collection(collection.id))}
      />
    </div>
  );
}
