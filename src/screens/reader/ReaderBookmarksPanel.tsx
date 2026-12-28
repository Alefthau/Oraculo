import { useMemo, useState, type FormEvent } from 'react';
import { BookmarkPlus, Check, Pencil, Trash2, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import type { Annotation } from '@/models';
import type { ReaderPosition } from '@/reader/epub/EpubReaderEngine';
import { formatRelativeDate } from '@/utils/format';

export interface ReaderBookmarksPanelProps {
  bookId: string;
  position: ReaderPosition | null;
  onJump: (locator: string) => void;
}

/** Marcadores persistentes: añadir en la posición actual, ir, renombrar y eliminar. */
export function ReaderBookmarksPanel({ bookId, position, onJump }: ReaderBookmarksPanelProps) {
  const { annotations, addAnnotation, updateAnnotation, removeAnnotation } = useLibrary();
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const bookmarks = useMemo(
    () =>
      annotations
        .filter((item) => item.bookId === bookId && item.type === 'bookmark')
        .sort((a, b) => (a.percentage ?? 0) - (b.percentage ?? 0) || a.createdAt.localeCompare(b.createdAt)),
    [annotations, bookId],
  );

  const alreadyHere = Boolean(position && bookmarks.some((item) => item.locator === position.cfi));

  const handleAdd = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!position || busy) return;
    setBusy(true);
    try {
      await addAnnotation({
        bookId,
        type: 'bookmark',
        locator: position.cfi,
        note: title.trim() || undefined,
        chapter: position.chapterLabel ?? undefined,
        percentage: position.percentage,
      });
      setTitle('');
      toast('Marcador añadido.');
    } catch {
      toast('No se pudo guardar el marcador.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (annotation: Annotation) => {
    setEditingId(annotation.id);
    setDraft(annotation.note ?? '');
  };

  const saveEdit = async (annotation: Annotation) => {
    try {
      await updateAnnotation(annotation.id, { note: draft.trim() || undefined });
      setEditingId(null);
      toast('Título del marcador actualizado.');
    } catch {
      toast('No se pudo actualizar el marcador.', { tone: 'error' });
    }
  };

  const handleRemove = async (annotation: Annotation) => {
    try {
      await removeAnnotation(annotation.id);
      if (editingId === annotation.id) setEditingId(null);
      toast('Marcador eliminado.');
    } catch {
      toast('No se pudo eliminar el marcador.', { tone: 'error' });
    }
  };

  return (
    <div className="reader-bm-panel">
      <form className="reader-bm-add" onSubmit={handleAdd}>
        <p className="reader-bm-add__where">
          <span>Posición actual</span>
          <strong>
            {position?.chapterLabel ?? (position ? `Capítulo ${position.chapterIndex + 1}` : 'Cargando…')}
            {position ? ` · ${Math.round(position.percentage)} %` : ''}
          </strong>
        </p>
        <label className="sr-only" htmlFor="reader-bm-title">
          Título del marcador (opcional)
        </label>
        <input
          id="reader-bm-title"
          className="reader-input"
          type="text"
          value={title}
          maxLength={120}
          placeholder="Título del marcador (opcional)"
          disabled={!position || busy}
          onChange={(event) => setTitle(event.currentTarget.value)}
        />
        <Button
          type="submit"
          variant="primary"
          size="sm"
          block
          icon={<BookmarkPlus size={16} />}
          disabled={!position || busy}
        >
          Añadir marcador aquí
        </Button>
        {alreadyHere && <p className="reader-note">Ya tienes un marcador en esta posición.</p>}
      </form>

      {bookmarks.length === 0 ? (
        <p className="reader-empty">
          Aún no hay marcadores en este libro. Añade uno en la posición en la que estás para volver a ella cuando quieras.
        </p>
      ) : (
        <ul className="reader-bm-list">
          {bookmarks.map((annotation) => {
            const editing = editingId === annotation.id;
            const label = annotation.note?.trim() || 'Marcador';
            return (
              <li key={annotation.id} className="reader-bm">
                {editing ? (
                  <form
                    className="reader-bm-edit"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void saveEdit(annotation);
                    }}
                  >
                    <label className="sr-only" htmlFor={`reader-bm-edit-${annotation.id}`}>
                      Título del marcador
                    </label>
                    <input
                      id={`reader-bm-edit-${annotation.id}`}
                      className="reader-input"
                      type="text"
                      value={draft}
                      maxLength={120}
                      placeholder="Título del marcador"
                      onChange={(event) => setDraft(event.currentTarget.value)}
                    />
                    <div className="reader-bm-edit__actions">
                      <IconButton label="Guardar título" variant="soft" type="submit">
                        <Check size={17} />
                      </IconButton>
                      <IconButton label="Cancelar edición" variant="ghost" onClick={() => setEditingId(null)}>
                        <X size={17} />
                      </IconButton>
                    </div>
                  </form>
                ) : (
                  <div className="reader-bm__main">
                    <p className="reader-bm__title">{label}</p>
                    <p className="reader-bm__meta">
                      {annotation.chapter ?? 'Sin capítulo'}
                      {annotation.percentage != null ? ` · ${Math.round(annotation.percentage)} %` : ''} ·{' '}
                      {formatRelativeDate(annotation.createdAt)}
                    </p>
                  </div>
                )}
                <div className="reader-bm__actions">
                  <Button variant="secondary" size="sm" onClick={() => onJump(annotation.locator)}>
                    Ir
                  </Button>
                  <IconButton label={`Editar título de «${label}»`} variant="ghost" onClick={() => startEdit(annotation)}>
                    <Pencil size={16} />
                  </IconButton>
                  <IconButton label={`Eliminar marcador «${label}»`} variant="ghost" onClick={() => void handleRemove(annotation)}>
                    <Trash2 size={16} />
                  </IconButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
