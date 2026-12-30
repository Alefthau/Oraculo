import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { useLibrary } from '@/library/LibraryContext';
import { cleanTagName, findTagByName, sortTags, tagKey } from '@/services/library/tags';
import type { Book, Tag } from '@/models';

/**
 * Etiquetas editables de la ficha: añadir con autocompletado de las existentes,
 * crear una nueva con Enter o con «Crear “…”», quitar con ×, renombrar y
 * eliminar del catálogo. Los nombres se comparan sin mayúsculas ni acentos.
 */
export function TagEditor({ book }: { book: Book }) {
  const { tags, tagsById, addTagToBook, removeTagFromBook, renameTag, deleteTag } = useLibrary();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Tag | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const editRef = useRef<HTMLInputElement>(null);

  const bookTags = useMemo(
    () => (book.tagIds ?? []).map((id) => tagsById[id]).filter((tag): tag is Tag => Boolean(tag)),
    [book.tagIds, tagsById],
  );
  const clean = cleanTagName(query);
  const key = tagKey(clean);
  const existing = key ? findTagByName(tags, clean) : undefined;
  const suggestions = useMemo(() => {
    const assigned = new Set(book.tagIds ?? []);
    return sortTags(tags)
      .filter((tag) => !assigned.has(tag.id))
      .filter((tag) => (key ? tagKey(tag.name).includes(key) : true))
      .slice(0, 8);
  }, [tags, book.tagIds, key]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (editingId) editRef.current?.focus();
  }, [editingId]);

  const submit = async (raw: string) => {
    const name = cleanTagName(raw);
    if (!name || !tagKey(name) || busy) return;
    setBusy(true);
    try {
      const result = await addTagToBook(book.id, name);
      if (result.duplicate) toast(`«${result.tag.name}» ya estaba en el libro.`);
      else if (result.created) toast(`Etiqueta «${result.tag.name}» creada y añadida.`, { tone: 'success' });
      else toast(`Etiqueta «${result.tag.name}» añadida.`, { tone: 'success' });
      setQuery('');
      inputRef.current?.focus();
    } catch (error) {
      toast(error instanceof Error ? error.message : 'No se pudo añadir la etiqueta.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (tag: Tag) => {
    try {
      await removeTagFromBook(book.id, tag.id);
      toast(`Etiqueta «${tag.name}» quitada del libro.`);
    } catch {
      toast('No se pudo quitar la etiqueta.', { tone: 'error' });
    }
  };

  const startRename = (tag: Tag) => {
    setEditingId(tag.id);
    setEditName(tag.name);
  };

  const commitRename = async (tag: Tag) => {
    const name = cleanTagName(editName);
    if (!name || !tagKey(name)) {
      toast('La etiqueta necesita un nombre.', { tone: 'error' });
      return;
    }
    if (name === tag.name) {
      setEditingId(null);
      return;
    }
    try {
      const updated = await renameTag(tag.id, name);
      toast(`Etiqueta renombrada a «${updated.name}».`, { tone: 'success' });
      setEditingId(null);
    } catch (error) {
      toast(error instanceof Error ? error.message : 'No se pudo renombrar la etiqueta.', { tone: 'error' });
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteTag(deleteTarget.id);
      toast(`Etiqueta «${deleteTarget.name}» eliminada.`);
      setDeleteTarget(null);
      setEditingId(null);
    } catch {
      toast('No se pudo eliminar la etiqueta.', { tone: 'error' });
    }
  };

  return (
    <div className="tag-editor" data-testid="tag-editor">
      {bookTags.length > 0 ? (
        <ul className="tag-list tag-list--editable">
          {bookTags.map((tag) => {
            const editing = editingId === tag.id;
            return (
              <li key={tag.id} className="tag tag--editable" data-testid="tag-chip">
                {editing ? (
                  <span className="tag__edit">
                    <input
                      ref={editRef}
                      className="input input--sm tag__input"
                      aria-label={`Nuevo nombre para la etiqueta ${tag.name}`}
                      value={editName}
                      maxLength={48}
                      onChange={(event) => setEditName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void commitRename(tag);
                        } else if (event.key === 'Escape') {
                          setEditingId(null);
                        }
                      }}
                    />
                    <IconButton
                      label={`Guardar el nombre de la etiqueta ${tag.name}`}
                      size="sm"
                      variant="soft"
                      onClick={() => void commitRename(tag)}
                    >
                      <Check size={14} aria-hidden="true" />
                    </IconButton>
                    <IconButton label="Cancelar" size="sm" onClick={() => setEditingId(null)}>
                      <X size={14} aria-hidden="true" />
                    </IconButton>
                    <IconButton
                      label={`Eliminar la etiqueta ${tag.name} del catálogo`}
                      size="sm"
                      variant="ghost"
                      onClick={() => setDeleteTarget(tag)}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </IconButton>
                  </span>
                ) : (
                  <>
                    <span className="tag__name">{tag.name}</span>
                    <button
                      type="button"
                      className="tag__action"
                      aria-label={`Renombrar la etiqueta ${tag.name}`}
                      title={`Renombrar «${tag.name}»`}
                      onClick={() => startRename(tag)}
                    >
                      <Pencil size={12} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="tag__remove"
                      aria-label={`Quitar la etiqueta ${tag.name}`}
                      title={`Quitar «${tag.name}»`}
                      onClick={() => void handleRemove(tag)}
                    >
                      <X size={13} aria-hidden="true" />
                    </button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="detail__muted">Sin etiquetas. Añade la primera para clasificar este libro a tu manera.</p>
      )}

      {open ? (
        <form
          className="tag-add"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(query);
          }}
        >
          <div className="tag-add__row">
            <input
              ref={inputRef}
              className="input input--sm"
              type="text"
              aria-label="Nombre de la etiqueta"
              placeholder="Escribe una etiqueta…"
              value={query}
              maxLength={48}
              autoComplete="off"
              data-testid="tag-input"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setOpen(false);
                  setQuery('');
                }
              }}
            />
            <Button type="submit" variant="primary" size="sm" disabled={!clean || !tagKey(clean)} loading={busy}>
              {existing ? 'Añadir' : clean ? `Crear “${clean}”` : 'Añadir'}
            </Button>
            <IconButton
              label="Cerrar el añadido de etiquetas"
              size="sm"
              onClick={() => {
                setOpen(false);
                setQuery('');
              }}
            >
              <X size={15} aria-hidden="true" />
            </IconButton>
          </div>
          {suggestions.length > 0 && (
            <ul className="tag-suggest" role="listbox" aria-label="Etiquetas existentes">
              {suggestions.map((tag) => (
                <li key={tag.id} role="option" aria-selected={false}>
                  <button
                    type="button"
                    className="tag-suggest__item"
                    data-testid="tag-suggestion"
                    onClick={() => void submit(tag.name)}
                  >
                    {tag.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="tag-add__hint">
            Pulsa Enter para añadir o crear. Las mayúsculas y los acentos no crean duplicados.
          </p>
        </form>
      ) : (
        <Button variant="secondary" size="sm" icon={<Plus size={15} />} onClick={() => setOpen(true)}>
          Añadir etiqueta
        </Button>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        title="¿Eliminar esta etiqueta?"
        description={
          <p>
            «{deleteTarget?.name}» se quitará del catálogo y de todos los libros que la usen. Los libros no se borran.
          </p>
        }
        confirmLabel="Eliminar etiqueta"
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
