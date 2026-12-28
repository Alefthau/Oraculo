import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, FolderHeart, FolderPen, Pencil, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/States';
import { useToast } from '@/components/ui/Toast';
import { BookGrid } from '@/components/book/BookCard';
import { CollectionFormDialog } from '@/components/feedback/CollectionFormDialog';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { useLibrary } from '@/library/LibraryContext';
import { getCollectionBooks } from '@/library/selectors';
import { ROUTES } from '@/navigation/routes';
import { usePreferences } from '@/settings/PreferencesContext';
import { formatRelativeDate } from '@/utils/format';

export function CollectionDetailScreen() {
  const { collectionId = '' } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { status, error, collections, books, reload, deleteCollection } = useLibrary();
  const { preferences } = usePreferences();
  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const collection = useMemo(() => collections.find((item) => item.id === collectionId), [collections, collectionId]);
  const collectionBooks = useMemo(() => getCollectionBooks(collection, books), [collection, books]);

  if (status === 'loading') {
    return (
      <div aria-busy="true" aria-label="Cargando colección">
        <div className="skeleton-head">
          <Skeleton width={120} height={16} radius={6} />
          <Skeleton width={320} height={42} radius={10} />
          <Skeleton width={420} height={18} radius={8} />
        </div>
        <div className="book-grid">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="book-card">
              <div className="skeleton-cover" />
              <Skeleton width="80%" height={16} radius={6} />
              <Skeleton width="55%" height={13} radius={6} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (status === 'error') {
    return <ErrorState title="No se pudo abrir la colección" text={error ?? undefined} onRetry={() => void reload()} />;
  }

  if (!collection) {
    return (
      <EmptyState
        icon={<FolderHeart size={26} />}
        title="No encontramos esta colección"
        text="Puede que la hayas eliminado o que el enlace no sea correcto."
        actions={
          <Button variant="primary" icon={<ChevronLeft size={17} />} onClick={() => navigate(ROUTES.collections)}>
            Ver todas las colecciones
          </Button>
        }
      />
    );
  }

  const count = collectionBooks.length;

  const handleDelete = async () => {
    setBusy(true);
    try {
      await deleteCollection(collection.id);
      toast(`Colección «${collection.name}» eliminada. Los libros siguen en tu biblioteca.`);
      navigate(ROUTES.collections, { replace: true });
    } catch {
      toast('No se pudo eliminar la colección.', { tone: 'error' });
      setBusy(false);
      setDeleteOpen(false);
    }
  };

  return (
    <div className="collection-detail">
      <nav className="detail__crumbs" aria-label="Migas de pan">
        <Link to={ROUTES.collections} className="text-link text-link--back">
          <ChevronLeft size={16} aria-hidden="true" />
          Colecciones
        </Link>
      </nav>

      <header className="collection-hero">
        <div className="collection-hero__text">
          <div className="detail__eyebrow">
            <span className="page-head__eyebrow">Colección</span>
            {collection.isDemo && <Badge tone="brass">Demostración</Badge>}
          </div>
          <h1 className="collection-hero__title">{collection.name}</h1>
          {collection.description ? (
            <p className="collection-hero__desc">{collection.description}</p>
          ) : (
            <p className="collection-hero__desc collection-hero__desc--muted">
              Sin descripción. Puedes añadir o quitar libros desde la ficha de cada uno.
            </p>
          )}
          <p className="collection-hero__meta">
            {count} {count === 1 ? 'libro' : 'libros'} · Actualizada {formatRelativeDate(collection.updatedAt)}
          </p>
        </div>
        <div className="collection-hero__actions">
          <Button variant="secondary" icon={<Pencil size={16} />} onClick={() => setRenameOpen(true)}>
            Renombrar
          </Button>
          <Button variant="ghost" icon={<Trash2 size={16} />} onClick={() => setDeleteOpen(true)}>
            Eliminar
          </Button>
        </div>
      </header>

      {count === 0 ? (
        <EmptyState
          icon={<FolderPen size={26} />}
          title="Esta colección aún está vacía"
          text="Abre cualquier libro de tu biblioteca y pulsa «Añadir a colección» para traerlo aquí."
          actions={
            <Button variant="primary" onClick={() => navigate(ROUTES.library)}>
              Ir a la biblioteca
            </Button>
          }
        />
      ) : (
        <BookGrid books={collectionBooks} showProgress={preferences.showProgress} />
      )}

      <CollectionFormDialog open={renameOpen} onClose={() => setRenameOpen(false)} collection={collection} />
      <ConfirmDialog
        open={deleteOpen}
        title="¿Eliminar esta colección?"
        description={
          <>
            <p>
              Se eliminará la colección <strong>«{collection.name}»</strong>.
            </p>
            <p>
              {count === 0
                ? 'No tiene libros dentro.'
                : `Sus ${count} ${count === 1 ? 'libro seguirá' : 'libros seguirán'} en tu biblioteca: solo se quita la agrupación.`}
            </p>
          </>
        }
        confirmLabel="Eliminar colección"
        busy={busy}
        onConfirm={() => void handleDelete()}
        onClose={() => setDeleteOpen(false)}
      />
    </div>
  );
}
