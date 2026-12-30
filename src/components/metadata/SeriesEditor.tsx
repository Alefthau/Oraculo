import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import type { Book } from '@/models';
import { useLibrary } from '@/library/LibraryContext';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { ROUTES } from '@/navigation/routes';
import { saveManualSeries } from '@/services/metadata/apply';
import { notifyLibraryChanged } from '@/services/metadata/events';
import { detectSeriesFromTitle, formatPosition } from '@/services/metadata/series';
import { seriesSummaryForBook } from '@/services/metadata/seriesSelectors';

function parsePosition(raw: string): number | null {
  const clean = raw.trim().replace(',', '.');
  if (!clean) return null;
  const value = Number(clean);
  return Number.isFinite(value) && value >= 0 ? value : null;
}
function parseTotal(raw: string): number | undefined {
  const clean = raw.trim();
  if (!clean) return undefined;
  const value = Number.parseInt(clean, 10);
  return Number.isFinite(value) && value >= 1 ? value : undefined;
}
/**
 * Editor de serie en línea en la ficha: nombre, posición (admite 0 y 0,5),
 * total y si la serie está terminada. Al guardar, el campo «Serie y posición»
 * queda bloqueado para que una búsqueda posterior no lo pise.
 */
export function SeriesEditor({ book }: { book: Book }) {
  const { series, workSeries } = useLibrary();
  const { toast } = useToast();
  const summary = useMemo(() => seriesSummaryForBook(book, series, workSeries), [book, series, workSeries]);
  const detected = useMemo(() => detectSeriesFromTitle(book.title), [book.title]);
  const [name, setName] = useState('');
  const [position, setPosition] = useState('');
  const [total, setTotal] = useState('');
  const [complete, setComplete] = useState(false);
  const [saving, setSaving] = useState(false);
  const summaryKey = summary
    ? `${summary.series.id}|${summary.series.name}|${summary.link.position}|${summary.link.totalBooks ?? ''}|${summary.link.isComplete ? '1' : '0'}`
    : 'none';

  useEffect(() => {
    if (summary) {
      setName(summary.series.name);
      setPosition(summary.link.position != null ? formatPosition(summary.link.position) : '');
      const totalBooks = summary.link.totalBooks ?? summary.series.totalBooks;
      setTotal(totalBooks ? String(totalBooks) : '');
      setComplete(Boolean(summary.link.isComplete ?? summary.series.isComplete));
    } else {
      setName('');
      setPosition('');
      setTotal('');
      setComplete(false);
    }
    // El formulario se reinicia solo cuando cambia la serie guardada, no en cada tecla.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, summaryKey]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      toast('Escribe el nombre de la serie o pulsa «Quitar serie».', { tone: 'error' });
      return;
    }
    setSaving(true);
    try {
      const result = await saveManualSeries(book.id, {
        name: cleanName,
        position: parsePosition(position),
        total: parseTotal(total),
        isComplete: complete,
      });
      notifyLibraryChanged();
      toast(
        result.label
          ? `Serie guardada: ${result.series?.name ?? cleanName} · ${result.label}. Campo bloqueado.`
          : 'Serie guardada. Campo bloqueado.',
      );
    } catch {
      toast('No se pudo guardar la serie.', { tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setSaving(true);
    try {
      await saveManualSeries(book.id, { name: '', position: null });
      notifyLibraryChanged();
      toast('Serie quitada del libro.');
    } catch {
      toast('No se pudo quitar la serie.', { tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const applyDetected = () => {
    if (!detected) return;
    setName(detected.name);
    setPosition(detected.position != null ? formatPosition(detected.position) : '');
    setTotal(detected.total ? String(detected.total) : '');
    setComplete(false);
  };

  return (
    <form className="series-editor" onSubmit={(event) => void handleSubmit(event)} data-testid="series-editor">
      <div className="field">
        <label className="field__label" htmlFor="series-name">
          Nombre de la serie
        </label>
        <input
          id="series-name"
          className="input"
          type="text"
          value={name}
          placeholder="Por ejemplo: Crónica del asesino de reyes"
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      {!summary && detected && (
        <button type="button" className="series-editor__suggest" onClick={applyDetected}>
          <Sparkles size={14} aria-hidden="true" />
          <span>
            Detectada en el título: <strong>{detected.name}</strong>
            {detected.position != null ? ` · Libro ${formatPosition(detected.position)}` : ''}
            {detected.total ? ` de ${detected.total}` : ''}
          </span>
        </button>
      )}
      <div className="series-editor__row">
        <div className="field">
          <label className="field__label" htmlFor="series-position">
            Posición
          </label>
          <input
            id="series-position"
            className="input"
            type="text"
            inputMode="decimal"
            value={position}
            placeholder="1 (o 0,5)"
            autoComplete="off"
            onChange={(event) => setPosition(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="series-total">
            Total de libros
          </label>
          <input
            id="series-total"
            className="input"
            type="text"
            inputMode="numeric"
            value={total}
            placeholder="Opcional"
            autoComplete="off"
            onChange={(event) => setTotal(event.target.value)}
          />
        </div>
      </div>
      <label className="series-editor__check" htmlFor="series-complete">
        <input
          id="series-complete"
          type="checkbox"
          checked={complete}
          onChange={(event) => setComplete(event.target.checked)}
        />
        <span>Serie terminada (ya no se publicarán más libros)</span>
      </label>
      <p className="series-editor__hint">
        La posición admite decimales (0 para precuelas, 0,5 para novelas cortas). Al guardar, la serie queda bloqueada y las
        búsquedas no la sobrescriben. «Trilogía», «Bilogía» o «Saga» solo se muestran si marcas la serie como terminada.
      </p>
      <div className="series-editor__actions">
        <Button type="submit" size="sm" variant="primary" loading={saving}>
          Guardar serie
        </Button>
        {summary && (
          <Button type="button" size="sm" variant="ghost" onClick={() => void handleClear()} disabled={saving}>
            Quitar serie
          </Button>
        )}
        {summary && (
          <Link className="text-link series-editor__link" to={ROUTES.series(summary.series.id)}>
            Ver serie
          </Link>
        )}
      </div>
    </form>
  );
}
