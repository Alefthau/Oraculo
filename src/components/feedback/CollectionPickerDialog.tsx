import { useMemo, useState, type FormEvent } from 'react';
import { Check, FolderPlus, Plus } from 'lucide-react';
import type { Collection } from '@/models';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import { cn } from '@/utils/cn';

interface CollectionPickerDialogProps {
  open: boolean;
  bookId: string;
  onClose: () => void;
}

/** Marca o desmarca un libro en las colecciones y permite crear una nueva. */
export function CollectionPickerDialog({ open, bookId, onClose }: CollectionPickerDialogProps) {
  const { collections, addToCollection, removeFromCollection, createCollection } = useLibrary();
  const { toast } = useToast();
  const [newName, setNewName] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const sorted = useMemo(() => [...collections].sort((a, b) => a.name.localeCompare(b.name, 'es')), [collections]);

  const toggle = async (collection: Collection) => {
    setBusyId(collection.id);
    try {
      if (collection.bookIds.includes(bookId)) await removeFromCollection(collection.id, bookId);
      else await addToCollection(collection.id, bookId);
    } catch {
      toast('No se pudo actualizar la colección.', { tone: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setCreating(true);
    try {
      const created = await createCollection({ name });
      await addToCollection(created.id, bookId);
      setNewName('');
      toast(`Colección «${name}» creada y añadida.`);
    } catch {
      toast('No se pudo crear la colección.', { tone: 'error' });
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Añadir a colección"
      description="Marca las colecciones a las que pertenece este libro"
      icon={<FolderPlus size={20} />}
      size="sm"
      footer={
        <Button variant="primary" onClick={onClose}>
          Hecho
        </Button>
      }
    >
      {sorted.length === 0 ? (
        <p className="panel__empty">Aún no tienes colecciones. Crea la primera aquí abajo.</p>
      ) : (
        <ul className="picker-list">
          {sorted.map((collection) => {
            const checked = collection.bookIds.includes(bookId);
            return (
              <li key={collection.id}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  className={cn('picker-item', checked && 'is-checked')}
                  disabled={busyId === collection.id}
                  onClick={() => void toggle(collection)}
                >
                  <span className="picker-item__box" aria-hidden="true">
                    {checked && <Check size={14} strokeWidth={2.6} />}
                  </span>
                  <span className="picker-item__text">
                    <span className="picker-item__name">{collection.name}</span>
                    <span className="picker-item__meta">
                      {collection.bookIds.length} {collection.bookIds.length === 1 ? 'libro' : 'libros'}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <form className="picker-new" onSubmit={handleCreate}>
        <label className="field__label" htmlFor="new-collection-name">
          Nueva colección
        </label>
        <div className="picker-new__row">
          <input
            id="new-collection-name"
            className="input"
            type="text"
            placeholder="Por ejemplo: Para releer"
            value={newName}
            maxLength={60}
            onChange={(event) => setNewName(event.target.value)}
          />
          <Button type="submit" variant="secondary" icon={<Plus size={16} />} loading={creating} disabled={!newName.trim()}>
            Crear
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
