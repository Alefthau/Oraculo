import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Globe, ImageOff, ImagePlus, LoaderCircle, RefreshCw, Search, Upload } from 'lucide-react';
import type { Book } from '@/models';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { useToast } from '@/components/ui/Toast';
import { useLibrary } from '@/library/LibraryContext';
import { setBookCoverFromCandidate, setBookCoverFromFile } from '@/services/metadata/coverChange';
import { getCandidateThumbSync, loadCandidateThumb, subscribeCandidateThumbs } from '@/services/metadata/covers';
import { notifyLibraryChanged } from '@/services/metadata/events';
import type { RankedCandidate } from '@/services/metadata/matcher';
import { describeProviderError } from '@/services/metadata/providers/errors';
import { searchMetadataForBook } from '@/services/metadata/search';
import { cn } from '@/utils/cn';

type Tab = 'file' | 'online';
type OnlinePhase = 'idle' | 'loading' | 'ready' | 'error';

function Thumb({ coverId, title, className }: { coverId?: number; title: string; className?: string }) {
  const url = useSyncExternalStore(
    subscribeCandidateThumbs,
    () => getCandidateThumbSync(coverId),
    () => getCandidateThumbSync(coverId),
  );
  useEffect(() => {
    if (coverId && !url) void loadCandidateThumb(coverId);
  }, [coverId, url]);
  if (url) return <img className={className} src={url} alt={`Portada de ${title}`} loading="lazy" decoding="async" />;
  return (
    <span className={cn(className, 'cover-change__thumb--empty')} aria-hidden="true">
      <ImageOff size={22} />
    </span>
  );
}

export interface CoverChangeDialogProps {
  open: boolean;
  book: Book | null;
  onClose: () => void;
}

/**
 * Cambiar la portada de un libro: desde una imagen o un EPUB del dispositivo,
 * o buscando en Open Library (cualquier resultado con portada). Respeta el
 * bloqueo del campo «cover».
 */
export function CoverChangeDialog({ open, book, onClose }: CoverChangeDialogProps) {
  const { authors } = useLibrary();
  const { toast } = useToast();
  const [tab, setTab] = useState<Tab>('file');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<OnlinePhase>('idle');
  const [results, setResults] = useState<RankedCandidate[]>([]);
  const [selected, setSelected] = useState(0);
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  const locked = Boolean(book?.lockedFields?.includes('cover'));
  const bookId = book?.id;

  const runSearch = useCallback(async () => {
    if (!book) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setPhase('loading');
    setOnlineError(null);
    try {
      const result = await searchMetadataForBook(book, authors, { limit: 12, signal: controller.signal });
      if (controller.signal.aborted) return;
      const withCover = result.candidates.filter((item) => item.candidate.coverId || item.candidate.coverUrl);
      setResults(withCover);
      setSelected(0);
      setPhase('ready');
    } catch (cause) {
      if (controller.signal.aborted) return;
      setOnlineError(describeProviderError(cause));
      setPhase('error');
    }
  }, [book, authors]);

  useEffect(() => {
    if (!open) {
      controllerRef.current?.abort();
      setTab('file');
      setError(null);
      setOnlineError(null);
      setPhase('idle');
      setResults([]);
      return;
    }
    setTab('file');
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, bookId]);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  const handleFile = async (file: File | undefined) => {
    if (!file || !book || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await setBookCoverFromFile(book.id, file);
      if (!result.ok) {
        setError(result.reason ?? 'No se pudo usar esa imagen.');
        return;
      }
      notifyLibraryChanged();
      toast('Portada cambiada.');
      onClose();
    } catch {
      setError('No se pudo cambiar la portada.');
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleApplyOnline = async () => {
    const chosen = results[selected];
    if (!book || !chosen || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await setBookCoverFromCandidate(book.id, chosen.candidate);
      if (!result.ok) {
        setError(result.reason ?? 'No se pudo descargar la portada.');
        return;
      }
      notifyLibraryChanged();
      toast('Portada cambiada desde Open Library.');
      onClose();
    } catch {
      setError('No se pudo cambiar la portada.');
    } finally {
      setBusy(false);
    }
  };

  const openTab = (next: Tab) => {
    setTab(next);
    setError(null);
    if (next === 'online' && phase === 'idle') void runSearch();
  };

  const chosen = results[selected];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      icon={<ImagePlus size={20} />}
      title="Cambiar portada"
      description={
        book ? `«${book.title}» · Elige una imagen o un EPUB del dispositivo, o busca la portada en Internet.` : undefined
      }
      footer={
        <div className="metadata-search__foot">
          <span className="metadata-search__attribution">Open Library es gratuito y no necesita cuenta ni clave.</span>
          <div className="metadata-search__foot-actions">
            <Button variant="secondary" disabled={busy} onClick={onClose}>
              Cerrar
            </Button>
            {tab === 'online' && (
              <Button
                variant="primary"
                icon={<ImagePlus size={16} />}
                loading={busy}
                disabled={!chosen || locked}
                onClick={() => void handleApplyOnline()}
                data-testid="cover-apply"
              >
                Usar esta portada
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="cover-change" data-testid="cover-change">
        {locked && (
          <p className="metadata-search__warn" role="status" data-testid="cover-locked-note">
            La portada está bloqueada en la tabla de metadatos. Desbloquéala para poder cambiarla.
          </p>
        )}
        <div className="cover-change__tabs" role="tablist" aria-label="Origen de la portada">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'file'}
            className={cn('cover-change__tab', tab === 'file' && 'is-active')}
            onClick={() => openTab('file')}
            data-testid="cover-tab-file"
          >
            <Upload size={15} aria-hidden="true" />
            Desde un archivo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'online'}
            className={cn('cover-change__tab', tab === 'online' && 'is-active')}
            onClick={() => openTab('online')}
            data-testid="cover-tab-online"
          >
            <Globe size={15} aria-hidden="true" />
            Buscar en Internet
          </button>
        </div>

        {error && (
          <p className="metadata-search__warn" role="alert" data-testid="cover-error">
            {error}
          </p>
        )}

        {tab === 'file' && (
          <div className="cover-change__file">
            <label className={cn('cover-change__drop', busy && 'is-busy')} htmlFor="cover-file-input">
              {busy ? <LoaderCircle size={24} className="spin" aria-hidden="true" /> : <Upload size={24} aria-hidden="true" />}
              <span className="cover-change__drop-title">{busy ? 'Preparando la portada…' : 'Elegir imagen o EPUB'}</span>
              <span className="cover-change__drop-text">
                Una imagen (JPG, PNG, WebP…) o un EPUB del que se tomará su portada. También vale la que hayas descargado de
                Internet.
              </span>
            </label>
            <input
              ref={fileInputRef}
              id="cover-file-input"
              type="file"
              accept="image/*,.epub,application/epub+zip"
              className="visually-hidden"
              disabled={busy || locked}
              onChange={(event) => void handleFile(event.target.files?.[0])}
              data-testid="cover-file-input"
            />
            <p className="cover-change__hint">La imagen se guarda dentro de Pliego; el archivo original no se modifica.</p>
          </div>
        )}

        {tab === 'online' && (
          <div className="cover-change__online">
            {phase === 'loading' && (
              <div className="metadata-search__state" role="status">
                <LoaderCircle size={22} className="spin" aria-hidden="true" />
                <p>
                  <strong>Buscando portadas en Open Library…</strong>
                </p>
              </div>
            )}
            {phase === 'error' && (
              <div className="metadata-search__error" role="alert">
                <Globe size={22} aria-hidden="true" />
                <div>
                  <p>
                    <strong>No se pudo consultar Open Library.</strong>
                  </p>
                  <p className="metadata-search__state-text">{onlineError}</p>
                  <Button variant="secondary" size="sm" icon={<RefreshCw size={15} />} onClick={() => void runSearch()}>
                    Reintentar
                  </Button>
                </div>
              </div>
            )}
            {phase === 'ready' && results.length === 0 && (
              <div className="metadata-search__state" role="status">
                <Search size={22} aria-hidden="true" />
                <p>
                  <strong>Sin portadas en Open Library</strong>
                </p>
                <p className="metadata-search__state-text">
                  No hay resultados con portada para «{book?.title}». Prueba con «Desde un archivo».
                </p>
              </div>
            )}
            {phase === 'ready' && results.length > 0 && (
              <>
                <p className="metadata-search__hint">
                  Elige una portada de cualquier resultado; no importa el porcentaje de coincidencia.
                </p>
                <ul className="cover-change__grid" role="radiogroup" aria-label="Portadas de Open Library">
                  {results.map((item, index) => {
                    const { candidate, match } = item;
                    const isSelected = index === selected;
                    return (
                      <li key={`${candidate.providerKey}-${candidate.editionKey ?? index}`}>
                        <label
                          className={cn('cover-change__option', isSelected && 'is-selected')}
                          data-testid="cover-result"
                        >
                          <input
                            type="radio"
                            name="cover-result"
                            className="visually-hidden"
                            checked={isSelected}
                            onChange={() => setSelected(index)}
                          />
                          <Thumb coverId={candidate.coverId} title={candidate.title} className="cover-change__thumb" />
                          <span className="cover-change__option-body">
                            <span className="cover-change__option-title">{candidate.title}</span>
                            <span className="cover-change__option-meta">
                              {candidate.authors.length > 0 ? candidate.authors.join(', ') : 'Autoría desconocida'}
                              {candidate.publishYear ? ` · ${candidate.publishYear}` : ''}
                            </span>
                            <Badge tone={match.decision === 'apply' ? 'success' : match.decision === 'review' ? 'warning' : 'outline'}>
                              {match.score} %
                            </Badge>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
                <Button variant="ghost" size="sm" icon={<RefreshCw size={15} />} disabled={busy} onClick={() => void runSearch()}>
                  Buscar de nuevo
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
