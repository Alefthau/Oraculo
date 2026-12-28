import { useEffect, useState, type FormEvent } from 'react';
import { FolderPlus, Pencil } from 'lucide-react';
import type { Collection } from '@/models';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';

interface CollectionFormDialogProps {
  open: boolean;
  onClose: () => void;
  /** Si se pasa, el diálogo renombra esa colección; si no, crea una nueva. */
  collection?: Collection;
  onSaved?: (collection: Collection) => void;
}

/** Diálogo para crear una colección o cambiarle el nombre. */
export function CollectionFormDialog({ open, onClose, collection, onSaved }: CollectionFormDialogProps) {
  const { collections, createCollection, renameCollection } = useLibrary();
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isEdit = Boolean(collection);

  useEffect(() => {
    if (!open) return;
    setName(collection?.name ?? '');
    setDescription(collection?.description ?? '');
    setError(null);
    setBusy(false);
  }, [open, collection]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const clean = name.trim().replace(/\s+/g, ' ');
    if (!clean) {
      setError('Ponle un nombre a la colección.');
      return;
    }
    const duplicated = collections.some(
      (item) => item.id !== collection?.id && item.name.trim().toLocaleLowerCase('es') === clean.toLocaleLowerCase('es'),
    );
    if (duplicated) {
      setError('Ya tienes una colección con ese nombre.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (collection) {
        await renameCollection(collection.id, clean);
        toast('Nombre actualizado.');
        onSaved?.({ ...collection, name: clean });
      } else {
        const created = await createCollection({ name: clean, description: description.trim() || undefined });
        toast(`Colección «${created.name}» creada.`);
        onSaved?.(created);
      }
      onClose();
    } catch {
      setError(isEdit ? 'No se pudo cambiar el nombre.' : 'No se pudo crear la colección.');
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={busy ? () => undefined : onClose}
      title={isEdit ? 'Renombrar colección' : 'Nueva colección'}
      description={isEdit ? 'Cambia el nombre de esta colección' : 'Agrupa libros por tema, autor o momento'}
      icon={isEdit ? <Pencil size={20} /> : <FolderPlus size={20} />}
      size="sm"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button variant="primary" type="submit" form="collection-form" loading={busy}>
            {isEdit ? 'Guardar nombre' : 'Crear colección'}
          </Button>
        </>
      }
    >
      <form id="collection-form" className="form" onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label className="field__label" htmlFor="collection-name">
            Nombre
          </label>
          <input
            id="collection-name"
            className="input"
            type="text"
            value={name}
            maxLength={60}
            autoComplete="off"
            placeholder="Por ejemplo: Clásicos para releer"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'collection-name-error' : undefined}
            onChange={(event) => {
              setName(event.target.value);
              if (error) setError(null);
            }}
          />
        </div>

        {!isEdit && (
          <div className="field">
            <label className="field__label" htmlFor="collection-description">
              Descripción <span className="field__optional">(opcional)</span>
            </label>
            <textarea
              id="collection-description"
              className="input input--textarea"
              rows={3}
              value={description}
              maxLength={240}
              placeholder="¿Qué tienen en común estos libros?"
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
        )}

        {error && (
          <p className="field__error" id="collection-name-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
