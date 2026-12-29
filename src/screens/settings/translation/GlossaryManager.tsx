import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Download, Pencil, Plus, Trash2, Upload, X } from 'lucide-react';
import { Button, IconButton } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import type { GlossaryEntry } from '@/models';
import {
  GLOSSARY_LIMITS,
  glossaryKey,
  glossaryToCsv,
  glossaryToJson,
  parseGlossaryImport,
  type GlossaryDraft,
  type GlossaryFormat,
} from '@/services/translations/glossary';

function formatOfFile(name: string): GlossaryFormat | undefined {
  const lower = name.toLowerCase();
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.txt')) return 'text';
  return undefined;
}

function downloadText(fileName: string, content: string, type: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Gestor del glosario de traducción (Fase 11): lista de términos «original →
 * traducción preferida» con nota opcional. Permite añadir, editar, eliminar,
 * importar JSON/CSV/texto y exportar el glosario a JSON o CSV. Se guarda en
 * IndexedDB y se envía al modelo en cada petición de traducción.
 */
export function GlossaryManager() {
  const { glossary, saveGlossaryEntry, removeGlossaryEntry, importGlossary } = useLibrary();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState('');
  const [target, setTarget] = useState('');
  const [note, setNote] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [replaceOnImport, setReplaceOnImport] = useState(false);
  const [busy, setBusy] = useState(false);

  const sorted = useMemo(
    () => [...glossary].sort((a, b) => a.source.localeCompare(b.source, 'es', { sensitivity: 'base' })),
    [glossary],
  );

  const resetForm = () => {
    setSource('');
    setTarget('');
    setNote('');
    setEditingId(null);
  };

  const startEdit = (entry: GlossaryEntry) => {
    setEditingId(entry.id);
    setSource(entry.source);
    setTarget(entry.target);
    setNote(entry.note ?? '');
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const cleanSource = source.replace(/\s+/g, ' ').trim();
    const cleanTarget = target.replace(/\s+/g, ' ').trim();
    if (!cleanSource || !cleanTarget) {
      toast('Escribe el término original y su traducción preferida.', { tone: 'error' });
      return;
    }
    setBusy(true);
    try {
      const editing = editingId ? glossary.find((entry) => entry.id === editingId) : undefined;
      if (editing && glossaryKey(editing.source) !== glossaryKey(cleanSource)) {
        // Si cambia el término original, se sustituye la entrada antigua.
        await removeGlossaryEntry(editing.id);
      }
      await saveGlossaryEntry({ source: cleanSource, target: cleanTarget, note: note.trim() || undefined });
      toast(editing ? 'Término actualizado.' : 'Término añadido al glosario.');
      resetForm();
    } catch {
      toast('No se pudo guardar el término del glosario.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (entry: GlossaryEntry) => {
    try {
      await removeGlossaryEntry(entry.id);
      if (editingId === entry.id) resetForm();
      toast(`«${entry.source}» eliminado del glosario.`);
    } catch {
      toast('No se pudo eliminar el término.', { tone: 'error' });
    }
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      const text = await file.text();
      const drafts: GlossaryDraft[] = parseGlossaryImport(text, formatOfFile(file.name));
      if (drafts.length === 0) {
        toast('No se encontraron términos en el archivo. Revisa el formato (JSON, CSV o «original = traducción»).', {
          tone: 'error',
        });
        return;
      }
      await importGlossary(drafts, replaceOnImport ? 'replace' : 'merge');
      toast(
        replaceOnImport
          ? `Glosario sustituido con ${drafts.length} ${drafts.length === 1 ? 'término' : 'términos'}.`
          : `Se importaron ${drafts.length} ${drafts.length === 1 ? 'término' : 'términos'}.`,
      );
    } catch {
      toast('No se pudo importar el glosario.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleExport = (format: 'json' | 'csv') => {
    if (sorted.length === 0) return;
    if (format === 'json') {
      downloadText('glosario-pliego.json', glossaryToJson(sorted), 'application/json;charset=utf-8');
    } else {
      downloadText('glosario-pliego.csv', glossaryToCsv(sorted), 'text/csv;charset=utf-8');
    }
    toast(`Glosario exportado en ${format.toUpperCase()}.`);
  };

  return (
    <div className="glossary">
      <div className="glossary__head">
        <p className="glossary__count" role="status">
          {sorted.length === 0
            ? 'Aún no hay términos en el glosario.'
            : `${sorted.length} ${sorted.length === 1 ? 'término' : 'términos'} en el glosario.`}
        </p>
        <div className="glossary__tools">
          <input
            ref={fileRef}
            id="glossary-import"
            className="visually-hidden"
            type="file"
            accept=".json,.csv,.txt,application/json,text/csv,text/plain"
            onChange={(event) => void handleImportFile(event)}
          />
          <Button
            variant="secondary"
            size="sm"
            icon={<Upload size={15} />}
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            Importar JSON o CSV
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={<Download size={15} />}
            disabled={sorted.length === 0}
            onClick={() => handleExport('json')}
          >
            Exportar JSON
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={<Download size={15} />}
            disabled={sorted.length === 0}
            onClick={() => handleExport('csv')}
          >
            Exportar CSV
          </Button>
        </div>
      </div>
      <label className="glossary__replace">
        <input
          type="checkbox"
          checked={replaceOnImport}
          onChange={(event) => setReplaceOnImport(event.target.checked)}
        />
        <span>Al importar, sustituir el glosario actual en vez de añadir términos</span>
      </label>

      <form className="glossary__form" onSubmit={(event) => void handleSubmit(event)}>
        <div className="field">
          <label className="field__label" htmlFor="glossary-source">
            Término original
          </label>
          <input
            id="glossary-source"
            className="input"
            type="text"
            maxLength={GLOSSARY_LIMITS.sourceLength}
            placeholder="lighthouse"
            value={source}
            onChange={(event) => setSource(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="glossary-target">
            Traducción preferida
          </label>
          <input
            id="glossary-target"
            className="input"
            type="text"
            maxLength={GLOSSARY_LIMITS.targetLength}
            placeholder="faro del puerto"
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          />
        </div>
        <div className="field glossary__form-note">
          <label className="field__label" htmlFor="glossary-note">
            Nota <span className="field__optional">(opcional)</span>
          </label>
          <input
            id="glossary-note"
            className="input"
            type="text"
            maxLength={GLOSSARY_LIMITS.noteLength}
            placeholder="Solo en el puerto; en el campo, «faro»"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        <div className="glossary__form-actions">
          <Button
            type="submit"
            variant="primary"
            size="sm"
            icon={editingId ? <Pencil size={15} /> : <Plus size={15} />}
            disabled={busy}
          >
            {editingId ? 'Guardar cambios' : 'Añadir término'}
          </Button>
          {editingId && (
            <Button type="button" variant="ghost" size="sm" icon={<X size={15} />} onClick={resetForm}>
              Cancelar edición
            </Button>
          )}
        </div>
      </form>

      {sorted.length > 0 && (
        <ul className="glossary__list" aria-label="Términos del glosario">
          {sorted.map((entry) => (
            <li key={entry.id} className="glossary__item">
              <div className="glossary__text">
                <p className="glossary__terms">
                  <span className="glossary__source">{entry.source}</span>
                  <span className="glossary__arrow" aria-hidden="true">
                    →
                  </span>
                  <span className="glossary__target">{entry.target}</span>
                </p>
                {entry.note && <p className="glossary__note">{entry.note}</p>}
              </div>
              <div className="glossary__item-actions">
                <IconButton label={`Editar término ${entry.source}`} variant="soft" onClick={() => startEdit(entry)}>
                  <Pencil size={15} />
                </IconButton>
                <IconButton
                  label={`Eliminar término ${entry.source}`}
                  variant="soft"
                  onClick={() => void handleDelete(entry)}
                >
                  <Trash2 size={15} />
                </IconButton>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
