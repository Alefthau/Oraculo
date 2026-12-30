import { useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import { formatRelativeDate } from '@/utils/format';

/**
 * Citas guardadas de un libro: las seleccionadas en el lector y las escritas
 * a mano. Se pueden añadir, editar y borrar; son del perfil activo.
 */
export function BookQuotesPanel({ bookId }: { bookId: string }) {
  const { quotes, addQuote, updateQuote, removeQuote } = useLibrary();
  const { toast } = useToast();
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');

  const list = quotes
    .filter((quote) => quote.bookId === bookId)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));

  const handleAdd = async () => {
    if (!text.trim()) return;
    setSaving(true);
    try {
      await addQuote({ bookId, text, source: 'manual' });
      setText('');
      toast('Cita guardada.', { tone: 'success' });
    } catch (error) {
      toast(error instanceof Error ? error.message : 'No se pudo guardar la cita.', { tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editingId || !editText.trim()) return;
    try {
      await updateQuote(editingId, editText);
      setEditingId(null);
      setEditText('');
      toast('Cita actualizada.', { tone: 'success' });
    } catch (error) {
      toast(error instanceof Error ? error.message : 'No se pudo actualizar la cita.', { tone: 'error' });
    }
  };

  const handleRemove = async (quoteId: string) => {
    try {
      await removeQuote(quoteId);
      if (editingId === quoteId) setEditingId(null);
      toast('Cita borrada.', { tone: 'success' });
    } catch {
      toast('No se pudo borrar la cita.', { tone: 'error' });
    }
  };

  return (
    <div className="quotes-panel" data-testid="book-quotes">
      {list.length === 0 ? (
        <p className="detail__muted">
          Aún no hay citas guardadas de este libro. Selecciona texto en el lector y pulsa «Guardar cita», o escribe una aquí debajo.
        </p>
      ) : (
        <ul className="quotes-panel__list" data-testid="book-quotes-list">
          {list.map((quote) => (
            <li key={quote.id} className="quote-item" data-testid="book-quote-item">
              {editingId === quote.id ? (
                <div className="quote-form">
                  <textarea
                    className="input"
                    aria-label="Editar cita"
                    value={editText}
                    rows={3}
                    onChange={(event) => setEditText(event.target.value)}
                  />
                  <div className="quote-item__actions" style={{ marginLeft: 0 }}>
                    <Button variant="primary" size="sm" onClick={() => void handleSaveEdit()} disabled={!editText.trim()}>
                      Guardar
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingId(null);
                        setEditText('');
                      }}
                    >
                      Cancelar
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  <blockquote className="quote-item__text">«{quote.text}»</blockquote>
                  <div className="quote-item__meta">
                    <span>{quote.source === 'selection' ? 'Del lector' : 'A mano'}</span>
                    {quote.chapter && <span>{quote.chapter}</span>}
                    {quote.page != null && <span>Página {quote.page}</span>}
                    <span>{formatRelativeDate(quote.createdAt)}</span>
                    <span className="quote-item__actions">
                      <button
                        type="button"
                        aria-label="Editar cita"
                        title="Editar cita"
                        onClick={() => {
                          setEditingId(quote.id);
                          setEditText(quote.text);
                        }}
                      >
                        <Pencil size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="is-danger"
                        aria-label="Borrar cita"
                        title="Borrar cita"
                        onClick={() => void handleRemove(quote.id)}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </span>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="quote-form">
        <label className="field__label" htmlFor="quote-new">
          Añadir una cita a mano
        </label>
        <textarea
          id="quote-new"
          className="input"
          placeholder="Escribe una frase del libro que quieras guardar"
          value={text}
          rows={3}
          onChange={(event) => setText(event.target.value)}
        />
        <div>
          <Button variant="secondary" size="sm" onClick={() => void handleAdd()} loading={saving} disabled={!text.trim()}>
            Guardar cita
          </Button>
        </div>
      </div>
    </div>
  );
}
